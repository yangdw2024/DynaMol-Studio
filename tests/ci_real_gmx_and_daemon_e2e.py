"""End-to-end CI & local smoke verification for DynaMol-Studio:
1. Headless Web Daemon (`gmx-studio-daemon`): Web UI bundle & split vendor chunks, anti-CSRF/Bearer auth gates,
   unified `gmx_core::rpc::dispatch_studio_rpc` endpoints, pure-Rust `.edr` XDR reader, topology `#ifdef` + net-charge
   pre-flight auditor, `opv.qc_couplings.v1` discovery, and `.xtc` + variable-atom `.dmtj` `GMXF` binary streaming.
2. Live GROMACS Physics Gate (`--require-real-gmx`, run on Linux CI with `apt-get install gromacs`):
   - `gmx check -e demo_md.edr` validates our pure-Rust `write_enx_v5_edr` binary output
   - `gmx grompp -maxwarn 0` + `gmx mdrun` executes real PME molecular dynamics on `demo_box`
   - Pure-Rust `inspect_edr_cmd` / `parse_xvg_cmd` decodes the real `gmx mdrun` `.edr` binary energy file
   - Pure-Rust `open_xtc_session_cmd` + `GET /api/xtc/frame` streams the real `gmx mdrun` `.xtc` trajectory
   - `tests/mcp_job_smoke.py` verifies live `gmx-mcp` stdio job submission & reporting against real `gmx`
"""

from __future__ import annotations

import argparse
import http.client
import json
import math
import os
from pathlib import Path
import shutil
import socket
import struct
import subprocess
import sys
import tempfile
import time

REPO_ROOT = Path(__file__).resolve().parent.parent
GMXF_MAGIC_LE = 0x46584D47


def find_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def http_req(
    port: int,
    method: str,
    path: str,
    body: bytes | None = None,
    headers: dict[str, str] | None = None,
) -> tuple[int, bytes]:
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=15)
    try:
        conn.request(method, path, body=body, headers=headers or {})
        resp = conn.getresponse()
        data = resp.read()
        return resp.status, data
    finally:
        conn.close()


def rpc_call(port: int, token: str, cmd: str, args: dict) -> object:
    status, raw = http_req(
        port,
        "POST",
        "/api/invoke",
        body=json.dumps({"cmd": cmd, "args": args}).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {token}",
        },
    )
    payload = json.loads(raw.decode("utf-8"))
    assert status == 200 and payload.get("ok") is True, f"RPC {cmd} failed ({status}): {payload}"
    return payload["data"]


def unpack_gmxf(packet: bytes) -> tuple[int, int, int, float, int, int, list[float]]:
    assert len(packet) >= 72, f"GMXF packet too short: {len(packet)}"
    magic, frame_idx, step, time_ps, atom_count, flags = struct.unpack_from("<IIIffI" if False else "<IIIfII", packet, 0)
    assert magic == GMXF_MAGIC_LE, f"Bad GMXF magic: {hex(magic)}"
    expected_len = 72 + atom_count * 12
    assert len(packet) == expected_len, f"Expected {expected_len} bytes, got {len(packet)}"
    coords = list(struct.unpack_from(f"<{atom_count * 3}f", packet, 72))
    assert all(math.isfinite(c) for c in coords), "Non-finite coordinate in GMXF frame"
    return magic, frame_idx, step, time_ps, atom_count, flags, coords


def verify_dist_chunks(dist_dir: Path) -> None:
    assert (dist_dir / "index.html").is_file(), "dist/index.html missing (run npm run build first)"
    assets = list((dist_dir / "assets").glob("*.js"))
    names = [a.name for a in assets]
    for prefix in ("vendor-3dmol-", "vendor-echarts-", "vendor-dockview-", "App-"):
        assert any(n.startswith(prefix) for n in names), f"Missing split chunk {prefix}* in {names}"
    app_chunks = [a for a in assets if a.name.startswith("App-")]
    assert app_chunks[0].stat().st_size < 650 * 1024, (
        f"App chunk regressed to monolith size: {app_chunks[0].stat().st_size} bytes"
    )


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--daemon-bin", required=True)
    parser.add_argument("--mcp-bin", required=True)
    parser.add_argument("--dist-dir", default=str(REPO_ROOT / "dist"))
    parser.add_argument("--require-real-gmx", action="store_true")
    parser.add_argument("--gmx-bin", default="gmx")
    args = parser.parse_args()

    dist_dir = Path(args.dist_dir).resolve()
    verify_dist_chunks(dist_dir)

    daemon_bin = Path(args.daemon_bin).resolve()
    mcp_bin = Path(args.mcp_bin).resolve()
    assert daemon_bin.is_file(), f"Missing daemon binary: {daemon_bin}"
    assert mcp_bin.is_file(), f"Missing MCP binary: {mcp_bin}"

    port = find_free_port()
    token = "ci-gmx-studio-secret-token"

    tmp_parent: str | None = None
    if os.name == "nt":
        # Avoid Windows %TEMP% inherited ACL restrictions that can block gmx.exe writing mdout.mdp
        nt_tmp = Path(__file__).resolve().parents[1] / ".tmp_e2e"
        nt_tmp.mkdir(parents=True, exist_ok=True)
        tmp_parent = str(nt_tmp)

    with tempfile.TemporaryDirectory(prefix="gmx_studio_e2e_", dir=tmp_parent) as tmp_root:
        env = dict(
            os.environ,
            GMX_STUDIO_STATE_DIR=str(Path(tmp_root) / "state"),
            GMX_STUDIO_TOKEN=token,
        )
        proc = subprocess.Popen(
            [
                str(daemon_bin),
                "--host",
                "127.0.0.1",
                "--port",
                str(port),
                "--dist",
                str(dist_dir),
                "--workspace-root",
                tmp_root,
            ],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            env=env,
        )
        try:
            # 1. Wait for /api/health
            healthy = False
            for _ in range(40):
                try:
                    st, body = http_req(port, "GET", "/api/health")
                    if st == 200:
                        h = json.loads(body.decode("utf-8"))
                        pkg_ver = json.loads((REPO_ROOT / "package.json").read_text(encoding="utf-8"))["version"]
                        assert h["ok"] is True and h["version"] == pkg_ver, h
                        healthy = True
                        break
                except OSError:
                    time.sleep(0.1)
            assert healthy, "gmx-studio-daemon failed to become healthy"

            # 2. Web UI serving & security header gates
            st_html, html_bytes = http_req(port, "GET", "/")
            assert st_html == 200 and b'id="root"' in html_bytes

            st_no_auth, _ = http_req(
                port,
                "POST",
                "/api/invoke",
                body=b'{"cmd":"probe_environment_cmd","args":{}}',
                headers={"Content-Type": "application/json"},
            )
            assert st_no_auth == 401, f"Expected 401 without token, got {st_no_auth}"

            st_csrf, _ = http_req(
                port,
                "POST",
                "/api/invoke",
                body=b'{"cmd":"probe_environment_cmd","args":{}}',
                headers={
                    "Content-Type": "application/json",
                    "Authorization": f"Bearer {token}",
                    "Sec-Fetch-Site": "cross-site",
                },
            )
            assert st_csrf == 403, f"Expected 403 on cross-site Sec-Fetch-Site, got {st_csrf}"

            st_origin, _ = http_req(
                port,
                "POST",
                "/api/invoke",
                body=b'{"cmd":"probe_environment_cmd","args":{}}',
                headers={
                    "Content-Type": "application/json",
                    "Authorization": f"Bearer {token}",
                    "Origin": "http://evil.example",
                },
            )
            assert st_origin == 403, f"Expected 403 on mismatched Origin, got {st_origin}"

            st_415, _ = http_req(
                port,
                "POST",
                "/api/invoke",
                body=b"{}",
                headers={
                    "Content-Type": "text/plain",
                    "Authorization": f"Bearer {token}",
                },
            )
            assert st_415 == 415, f"Expected 415 on text/plain POST, got {st_415}"

            # RT-01a: URL-encoded path traversal (%2e%2e%2f) & backslash injection (%5c) must return 403 Forbidden
            st_trav, _ = http_req(port, "GET", "/%2e%2e/%2e%2e/Cargo.toml")
            assert st_trav == 403, f"Expected 403 on percent-encoded traversal, got {st_trav}"
            st_bslash, _ = http_req(port, "GET", "/assets%5c..%5cCargo.toml")
            assert st_bslash == 403, f"Expected 403 on percent-encoded backslash, got {st_bslash}"

            # RT-01b: DNS-rebinding forged Host header on loopback daemon must return 403 Forbidden
            st_rebind, _ = http_req(
                port,
                "GET",
                "/api/health",
                headers={"Host": "evil.dns-rebind.attacker.example"},
            )
            assert st_rebind == 403, f"Expected 403 on DNS-rebinding Host header, got {st_rebind}"

            # 3. Seed built-in OPV demo workspace & exercise all new 0.4.1 scientific upgrades
            demo = rpc_call(port, token, "seed_demo_workspace_cmd", {"baseDir": tmp_root})
            demo_dir = Path(demo["demo_dir"])
            assert (demo_dir / "demo_md.edr").is_file()
            assert (demo_dir / "demo_evap.dmtj").is_file()
            assert (demo_dir / "pm6.qc_couplings.json").is_file()

            # 3a. Pure-Rust topology pre-flight (#include + #ifdef POSRES + atom parity + net charge)
            top_audit = rpc_call(
                port,
                token,
                "audit_topology_cmd",
                {
                    "topPath": str(demo_dir / "topol.top"),
                    "structurePath": str(demo_dir / "demo_md.gro"),
                    "defines": ["POSRES"],
                },
            )
            assert top_audit["passed"] is True, top_audit
            assert top_audit["total_topology_atoms"] == 24, top_audit
            assert top_audit["atom_count_matched"] is True, top_audit
            assert top_audit["is_charge_neutral"] is True, top_audit

            # 3b. Pure-Rust .edr direct inspection & 600 DPI XVG series extraction
            edr_sum = rpc_call(
                port,
                token,
                "inspect_edr_cmd",
                {"edrPath": str(demo_dir / "demo_md.edr")},
            )
            assert edr_sum["total_frames"] == 24 and len(edr_sum["terms"]) == 5, edr_sum
            edr_xvg = rpc_call(
                port,
                token,
                "parse_xvg_cmd",
                {"xvgPath": str(demo_dir / "demo_md.edr"), "maxPoints": 500},
            )
            assert len(edr_xvg["series"]) == 5, edr_xvg

            # 3c. MolForge v0.13.0 opv.qc_couplings.v1 auto-discovery & pipeline builder
            qc_list = rpc_call(
                port, token, "inspect_qc_couplings_cmd", {"workDir": str(demo_dir)}
            )
            assert len(qc_list) == 1 and qc_list[0]["molecule_name"] == "PM6", qc_list

            mol_list = rpc_call(
                port, token, "inspect_opv_molecules_cmd", {"workDir": str(demo_dir)}
            )
            assert len(mol_list) == 1 and mol_list[0]["schema"] == "opv.molecule.v1", mol_list

            prov_rep = rpc_call(
                port, token, "verify_provenance_cmd", {"workDir": str(demo_dir)}
            )
            assert prov_rep["passed"] is True and prov_rep["provenance"]["schema"] == "molforge.provenance.v1", prov_rep
            pipe = rpc_call(
                port,
                token,
                "build_molforge_pipeline_cmd",
                {"workDir": str(demo_dir), "dynamolExe": "dynamol", "device": "cuda", "ntomp": 4},
            )
            assert len(pipe) == 3 and "pm6.qc_couplings.json" in pipe[2]["args"], pipe

            # 3d. Variable-atom DynaMol .dmtj binary GMXF streaming (24 -> 12 atoms during evaporation)
            dmtj_sess = rpc_call(
                port,
                token,
                "open_xtc_session_cmd",
                {
                    "xtcPath": str(demo_dir / "demo_evap.dmtj"),
                    "topologyPath": str(demo_dir / "demo_md.gro"),
                },
            )
            assert dmtj_sess["format"] == "dmtj" and dmtj_sess["has_variable_atoms"] is True
            sid = dmtj_sess["session_id"]

            st_f0, pkt0 = http_req(
                port,
                "GET",
                f"/api/xtc/frame?session={sid}&frame=0&unwrap=1",
                headers={"Authorization": f"Bearer {token}"},
            )
            assert st_f0 == 200
            _, _, _, _, atoms0, flags0, _ = unpack_gmxf(pkt0)
            assert atoms0 == 24 and (flags0 & 4) == 0

            st_f22, pkt22 = http_req(
                port,
                "GET",
                f"/api/xtc/frame?session={sid}&frame=22&unwrap=1",
                headers={"Authorization": f"Bearer {token}"},
            )
            assert st_f22 == 200
            _, _, _, _, atoms22, flags22, _ = unpack_gmxf(pkt22)
            assert atoms22 == 12 and (flags22 & 4) == 4

            # 4. Live GROMACS Physics Gate (mandatory when --require-real-gmx is set)
            gmx_resolved = shutil.which(args.gmx_bin)
            if args.require_real_gmx:
                assert gmx_resolved, f"Real GROMACS binary '{args.gmx_bin}' not found in PATH"
                print(f"[REAL-GMX] Found GROMACS binary: {gmx_resolved}")

                # 4a. Upstream `gmx check -e` validates our pure-Rust enx v5 .edr writer!
                chk = subprocess.run(
                    [gmx_resolved, "check", "-e", "demo_md.edr"],
                    cwd=demo_dir,
                    capture_output=True,
                    text=True,
                    check=False,
                )
                assert chk.returncode == 0, f"gmx check -e demo_md.edr failed:\n{chk.stderr}\n{chk.stdout}"

                # 4b. Compile & execute real PME NVT molecular dynamics with `-maxwarn 0`
                live_mdp = demo_dir / "live_ci.mdp"
                live_mdp.write_text(
                    "\n".join(
                        [
                            "integrator         = md",
                            "dt                 = 0.001",
                            "nsteps             = 40",
                            "cutoff-scheme      = Verlet",
                            "nstlist            = 10",
                            "coulombtype        = PME",
                            "rcoulomb           = 1.0",
                            "rvdw               = 1.0",
                            "pbc                = xyz",
                            "tcoupl             = V-rescale",
                            "tc-grps            = System",
                            "tau_t              = 0.1",
                            "ref_t              = 300",
                            "gen-vel            = yes",
                            "gen-temp           = 300",
                            "gen-seed           = 2026",
                            "nstxout-compressed = 10",
                            "nstenergy          = 5",
                            "nstlog             = 5",
                        ]
                    )
                    + "\n",
                    encoding="utf-8",
                )
                grompp = subprocess.run(
                    [
                        gmx_resolved,
                        "grompp",
                        "-f",
                        "live_ci.mdp",
                        "-c",
                        "demo_md.gro",
                        "-p",
                        "topol.top",
                        "-o",
                        "live_ci.tpr",
                        "-maxwarn",
                        "0",
                    ],
                    cwd=demo_dir,
                    capture_output=True,
                    text=True,
                    check=False,
                )
                assert grompp.returncode == 0, (
                    f"gmx grompp -maxwarn 0 failed:\n{grompp.stderr}\n{grompp.stdout}"
                )

                mdrun = subprocess.run(
                    [
                        gmx_resolved,
                        "mdrun",
                        "-deffnm",
                        "live_ci",
                        "-ntmpi",
                        "1",
                        "-ntomp",
                        "2",
                    ],
                    cwd=demo_dir,
                    capture_output=True,
                    text=True,
                    check=False,
                )
                assert mdrun.returncode == 0, f"gmx mdrun failed:\n{mdrun.stderr}\n{mdrun.stdout}"

                # 4c. Decode real gmx mdrun-produced live_ci.edr & live_ci.xtc in pure Rust!
                live_edr_sum = rpc_call(
                    port,
                    token,
                    "inspect_edr_cmd",
                    {"edrPath": str(demo_dir / "live_ci.edr")},
                )
                assert live_edr_sum["total_frames"] >= 5, live_edr_sum
                term_names = {t["name"] for t in live_edr_sum["terms"]}
                assert {"Potential", "Temperature"} <= term_names, term_names

                live_edr_xvg = rpc_call(
                    port,
                    token,
                    "parse_xvg_cmd",
                    {"xvgPath": str(demo_dir / "live_ci.edr"), "maxPoints": 500},
                )
                assert len(live_edr_xvg["series"]) >= 5, live_edr_xvg

                live_xtc_sess = rpc_call(
                    port,
                    token,
                    "open_xtc_session_cmd",
                    {
                        "xtcPath": str(demo_dir / "live_ci.xtc"),
                        "topologyPath": str(demo_dir / "demo_md.gro"),
                    },
                )
                assert live_xtc_sess["total_frames"] >= 4, live_xtc_sess
                st_lx, pkt_lx = http_req(
                    port,
                    "GET",
                    f"/api/xtc/frame?session={live_xtc_sess['session_id']}&frame=2&unwrap=1",
                    headers={"Authorization": f"Bearer {token}"},
                )
                assert st_lx == 200
                _, _, _, _, live_atoms, _, _ = unpack_gmxf(pkt_lx)
                assert live_atoms == 24

                # 4d. Run live MCP stdio job submission & scientific report smoke test
                smoke = subprocess.run(
                    [
                        sys.executable,
                        "-B",
                        str(REPO_ROOT / "tests" / "mcp_job_smoke.py"),
                        str(mcp_bin),
                        gmx_resolved,
                        str(demo_dir),
                        "live_ci.tpr",
                        "succeeded",
                    ],
                    cwd=REPO_ROOT,
                    capture_output=True,
                    text=True,
                    check=False,
                )
                assert smoke.returncode == 0, (
                    f"mcp_job_smoke.py failed:\n{smoke.stderr}\n{smoke.stdout}"
                )
                print("[REAL-GMX] Live GROMACS grompp + mdrun + .edr + .xtc + MCP stdio E2E PASSED!")

            print("[E2E-OK] All headless daemon, binary streaming, and scientific contract gates passed.")
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                proc.kill()


if __name__ == "__main__":
    main()
