"""End-to-end Dual-Engine RunBundle, Provenance, Telemetry JSONL, .dmtj, SSH Tunnel & HITL Diff CI test.

Verifies the complete cross-repository OPV contract over the live `gmx-studio-daemon` HTTP/RPC surface:
1. `seed_demo_workspace_cmd` -> generates self-contained `.gro`, `topol.top`, `demo_md.edr`, `demo_evap.dmtj`, `pm6.qc_couplings.json`
2. `export_run_bundle_cmd` + `inspect_run_bundle_cmd` -> emits `dynamol.run_bundle.v1` + `molforge.provenance.v1` with zero hardcoded paths
3. `verify_provenance_cmd` -> SHA-256 verification passes on intact files and fails closed upon tampering
4. `build_dual_engine_md_cmd` -> generates both `gromacs` (`-maxwarn 0`) and `dynamol` (`--evap-z` / `--telemetry-jsonl`) command specs
5. `read_md_telemetry_cmd` -> parses real `telemetry.jsonl` stream with GPU VRAM (`vram_used_mib`) and `evap_count`
6. `open_xtc_session_cmd` + `GET /api/xtc/frame` -> streams variable-atom `.dmtj` v2 frames as 72-byte `GMXF` packets
7. `export_molnova_scene_cmd` -> writes `molnova.scene.v1` JSON manifest
8. `build_ssh_daemon_tunnel_cmd` -> builds fail-closed `ssh -N -L` tunnel plan & rejects privileged ports
9. `build_mdp_diff_proposal_cmd` -> emits Unified Diff without touching disk
"""

from __future__ import annotations

import argparse
import http.client
import json
import math
import os
from pathlib import Path
import socket
import struct
import subprocess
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
        return resp.status, resp.read()
    finally:
        conn.close()


def rpc_call(port: int, token: str, cmd: str, args: dict) -> dict:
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


def rpc_expect_err(port: int, token: str, cmd: str, args: dict) -> str:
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
    assert status != 200 or payload.get("ok") is False, f"Expected error for {cmd}, got {payload}"
    return str(payload.get("error", ""))


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--daemon-bin", required=True)
    parser.add_argument("--dist-dir", default=str(REPO_ROOT / "dist"))
    args = parser.parse_args()

    daemon_bin = Path(args.daemon_bin).resolve()
    dist_dir = Path(args.dist_dir).resolve()
    assert daemon_bin.is_file(), f"Missing daemon binary: {daemon_bin}"
    assert (dist_dir / "index.html").is_file(), f"Missing dist/index.html: {dist_dir}"

    pkg_version = json.loads((REPO_ROOT / "package.json").read_text(encoding="utf-8"))["version"]
    port = find_free_port()
    token = "ci-dual-engine-bundle-token"

    with tempfile.TemporaryDirectory(prefix="dynamol_dual_e2e_") as tmp_root:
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
            healthy = False
            for _ in range(40):
                try:
                    st, body = http_req(port, "GET", "/api/health")
                    if st == 200:
                        h = json.loads(body.decode("utf-8"))
                        assert h["ok"] is True and h["version"] == pkg_version, h
                        healthy = True
                        break
                except OSError:
                    time.sleep(0.1)
            assert healthy, "gmx-studio-daemon failed to become healthy"

            # 1. Seed demo workspace
            demo = rpc_call(port, token, "seed_demo_workspace_cmd", {"baseDir": tmp_root})
            demo_dir = Path(demo["demo_dir"])

            # Write an unoptimized MDP for bundle + HITL diff testing
            mdp_path = demo_dir / "npt.mdp"
            mdp_original = (
                "integrator = md\n"
                "dt = 0.002\n"
                "nsteps = 5000\n"
                "pcoupl = berendsen\n"
                "tau_p = 0.5\n"
                "nstcomm = 10\n"
            )
            mdp_path.write_text(mdp_original, encoding="utf-8")

            # 2. Export & inspect dynamol.run_bundle.v1 + molforge.provenance.v1
            exported = rpc_call(
                port,
                token,
                "export_run_bundle_cmd",
                {
                    "workDir": str(demo_dir),
                    "req": {
                        "engine": "dynamol",
                        "title": "CI Dual-Engine OPV Test",
                        "structure_gro": "demo_md.gro",
                        "topology_top": "topol.top",
                        "mdp_file": "npt.mdp",
                        "device": "cuda",
                        "temp_k": 300.0,
                        "pressure_bar": 1.0,
                        "nsteps": 5000,
                        "dt_ps": 0.002,
                        "evap_z": 6.5,
                        "evap_every": 500,
                        "evap_templates": ["CF"],
                        "include_workflow": True,
                    },
                },
            )
            assert exported["bundle"]["schema"] == "dynamol.run_bundle.v1", exported
            inspected = rpc_call(port, token, "inspect_run_bundle_cmd", {"workDir": str(demo_dir)})
            assert inspected.get("engine") == "dynamol" and inspected.get("schema") == "dynamol.run_bundle.v1", inspected

            # 3. Verify provenance SHA-256 passes intact, then fails closed when tampered
            prov_ok = rpc_call(port, token, "verify_provenance_cmd", {"workDir": str(demo_dir)})
            assert prov_ok["passed"] is True and prov_ok["checked_artifacts"] >= 3, prov_ok

            mdp_path.write_text(mdp_original + "; tampered\n", encoding="utf-8")
            prov_bad = rpc_call(port, token, "verify_provenance_cmd", {"workDir": str(demo_dir)})
            assert prov_bad["passed"] is False and len(prov_bad["mismatches"]) >= 1, prov_bad
            mdp_path.write_text(mdp_original, encoding="utf-8")

            # 4. Build dual-engine MD commands (both GROMACS & DynaMol)
            gmx_cmds = rpc_call(
                port,
                token,
                "build_dual_engine_md_cmd",
                {
                    "workDir": str(demo_dir),
                    "req": {
                        "engine": "gromacs",
                        "executable": "gmx",
                        "gro": "demo_md.gro",
                        "top": "topol.top",
                        "mdp": "npt.mdp",
                        "deffnm": "npt",
                        "is_em": False,
                        "maxwarn": 0,
                        "device": "cuda",
                        "ntomp": 8,
                        "use_gpu_resident": True,
                        "enable_cuda_graph": True,
                        "evap_z": None,
                        "evap_every": None,
                        "evap_templates": [],
                        "use_workflow_json": None,
                        "emit_telemetry_jsonl": False,
                    },
                },
            )
            assert len(gmx_cmds) == 2 and "-maxwarn" in gmx_cmds[0]["args"], gmx_cmds

            dm_cmds = rpc_call(
                port,
                token,
                "build_dual_engine_md_cmd",
                {
                    "workDir": str(demo_dir),
                    "req": {
                        "engine": "dynamol",
                        "executable": "dynamol",
                        "gro": "demo_md.gro",
                        "top": "topol.top",
                        "mdp": "npt.mdp",
                        "deffnm": "evap",
                        "is_em": False,
                        "maxwarn": 0,
                        "device": "cuda",
                        "ntomp": 8,
                        "use_gpu_resident": True,
                        "enable_cuda_graph": False,
                        "evap_z": 6.5,
                        "evap_every": 500,
                        "evap_templates": ["CF"],
                        "use_workflow_json": None,
                        "emit_telemetry_jsonl": True,
                    },
                },
            )
            assert len(dm_cmds) >= 1 and "--evap-z" in dm_cmds[0]["args"], dm_cmds

            # 5. Parse DynaMol telemetry.jsonl stream (VRAM + solvent evaporation count)
            tlog = demo_dir / "telemetry.jsonl"
            tlog.write_text(
                "\n".join(
                    [
                        json.dumps(
                            {
                                "step": 1000,
                                "time_ps": 2.0,
                                "temp_k": 299.4,
                                "press_bar": 1.1,
                                "potential": -12500.0,
                                "volume_nm3": 64.0,
                                "density": 1010.0,
                                "ns_per_day": 145.2,
                                "vram_mib": 1820,
                                "evap_count": 12,
                            }
                        ),
                        json.dumps(
                            {
                                "step": 2000,
                                "time_ps": 4.0,
                                "temp_k": 300.6,
                                "press_bar": 0.9,
                                "potential": -12620.0,
                                "volume_nm3": 63.1,
                                "density": 1022.0,
                                "ns_per_day": 148.9,
                                "vram_mib": 1835,
                                "evap_count": 28,
                            }
                        ),
                    ]
                )
                + "\n",
                encoding="utf-8",
            )
            tel = rpc_call(
                port,
                token,
                "read_md_telemetry_cmd",
                {"logPath": str(tlog), "byteOffset": 0, "targetTempK": 300.0},
            )
            assert tel["latest_step"] == 2000, tel
            assert tel["evap_count"] == 28, tel
            assert tel["vram_mib"] == 1835.0, tel

            # 6. Stream variable-atom .dmtj v2 frames as 72-byte GMXF packets
            dmtj = rpc_call(
                port,
                token,
                "open_xtc_session_cmd",
                {
                    "xtcPath": str(demo_dir / "demo_evap.dmtj"),
                    "topologyPath": str(demo_dir / "demo_md.gro"),
                },
            )
            assert dmtj["format"] == "dmtj" and dmtj["has_variable_atoms"] is True, dmtj
            sid = dmtj["session_id"]
            st_f0, pkt0 = http_req(
                port,
                "GET",
                f"/api/xtc/frame?session={sid}&frame=0&unwrap=1",
                headers={"Authorization": f"Bearer {token}"},
            )
            st_flast, pkt_last = http_req(
                port,
                "GET",
                f"/api/xtc/frame?session={sid}&frame={dmtj['total_frames'] - 1}&unwrap=1",
                headers={"Authorization": f"Bearer {token}"},
            )
            assert st_f0 == 200 and st_flast == 200
            m0, _, _, _, nat0, _ = struct.unpack_from("<IIIfII", pkt0, 0)
            m1, _, _, _, nat1, _ = struct.unpack_from("<IIIfII", pkt_last, 0)
            assert m0 == GMXF_MAGIC_LE and m1 == GMXF_MAGIC_LE
            assert nat0 > nat1 > 0, f"Expected evaporating atom count drop: {nat0} -> {nat1}"
            coords = struct.unpack_from(f"<{nat1 * 3}f", pkt_last, 72)
            assert all(math.isfinite(c) for c in coords)

            # 7. Export molnova.scene.v1 manifest
            scene_out = rpc_call(
                port,
                token,
                "export_molnova_scene_cmd",
                {
                    "workDir": str(demo_dir),
                    "req": {
                        "title": "CI OPV Film",
                        "structure_file": "demo_md.gro",
                        "trajectory_file": "demo_evap.dmtj",
                        "topology_file": "topol.top",
                        "donor_resname": "PM6",
                        "acceptor_resname": "Y6",
                        "guest_resname": "CF",
                        "background": "transparent-pub",
                        "dpi": 600,
                    },
                },
            )
            assert scene_out["scene"]["schema"] == "molnova.scene.v1", scene_out
            assert Path(scene_out["scene_path"]).is_file()

            # 8. Build fail-closed SSH daemon tunnel plan & verify privileged port rejection
            tunnel = rpc_call(
                port,
                token,
                "build_ssh_daemon_tunnel_cmd",
                {
                    "host": "hpc.example.org",
                    "port": 22,
                    "username": "researcher",
                    "localPort": 18765,
                    "remotePort": 18765,
                },
            )
            assert tunnel["local_url"] == "http://127.0.0.1:18765", tunnel
            assert "127.0.0.1:18765:127.0.0.1:18765" in tunnel["tunnel_cli_preview"]
            err_port = rpc_expect_err(
                port,
                token,
                "build_ssh_daemon_tunnel_cmd",
                {
                    "host": "hpc.example.org",
                    "port": 22,
                    "username": "researcher",
                    "localPort": 80,
                    "remotePort": 18765,
                },
            )
            assert "1024" in err_port, err_port

            # 9. HITL MDP Unified Diff proposal (must NOT modify disk)
            diff = rpc_call(
                port,
                token,
                "build_mdp_diff_proposal_cmd",
                {
                    "mdpPath": str(mdp_path),
                    "cpuLogicalThreads": 8,
                    "hasGpu": True,
                },
            )
            assert diff["has_changes"] is True and "C-rescale" in diff["unified_diff"], diff
            assert mdp_path.read_text(encoding="utf-8") == mdp_original, "HITL diff must not mutate file!"

            # 10. P0 Red-Team Regression Guards over live headless daemon:
            # 10a. Sandbox blocks reading files outside --workspace-root (both read_file_cmd and build_mdp_diff_proposal_cmd)
            err_outside_read = rpc_expect_err(
                port,
                token,
                "read_file_cmd",
                {"path": str(REPO_ROOT / "Cargo.toml")},
            )
            assert "安全拦截" in err_outside_read or "越出沙盒" in err_outside_read, err_outside_read

            err_outside_diff = rpc_expect_err(
                port,
                token,
                "build_mdp_diff_proposal_cmd",
                {"mdpPath": str(REPO_ROOT / "Cargo.toml")},
            )
            assert "安全拦截" in err_outside_diff or "越出沙盒" in err_outside_diff, err_outside_diff

            # 10a2. Local submit_job blocks LD_PRELOAD / PATH env injection when allow_shell_scripts=false
            err_env_inj = rpc_expect_err(
                port,
                token,
                "submit_job",
                {
                    "target": {"kind": "local", "gmx_path": "gmx"},
                    "workDir": str(demo_dir),
                    "specs": [
                        {
                            "program": "gmx",
                            "args": ["--version"],
                            "description": "ld preload injection",
                            "stdin": None,
                            "env": [["LD_PRELOAD", "/tmp/evil.so"]],
                        }
                    ],
                },
            )
            assert "安全拦截" in err_env_inj and "LD_PRELOAD" in err_env_inj, err_env_inj

            # 10b. allow_shell_scripts=false blocks writing .bat/.sh/.ps1 even inside workspace
            err_script_write = rpc_expect_err(
                port,
                token,
                "write_file_cmd",
                {"path": str(demo_dir / "evil.bat"), "content": "echo hacked"},
            )
            assert "安全拦截" in err_script_write, err_script_write

            # 10c. Wsl2 / LinuxSsh submit_job enforces executable allowlist & safe GMXRC env_script
            err_wsl_shell = rpc_expect_err(
                port,
                token,
                "submit_job",
                {
                    "target": {"kind": "wsl2", "distro": "Ubuntu", "gromacs_root": "/usr/local/gromacs", "env_script": None},
                    "workDir": str(demo_dir),
                    "specs": [{"program": "bash", "args": ["-c", "id"], "description": "shell escape", "stdin": None}],
                },
            )
            assert "白名单" in err_wsl_shell or "安全拦截" in err_wsl_shell or "allow_shell_scripts" in err_wsl_shell, err_wsl_shell

            err_ssh_env = rpc_expect_err(
                port,
                token,
                "submit_job",
                {
                    "target": {
                        "kind": "linux_ssh",
                        "id": "node-1",
                        "label": "Test HPC",
                        "host": "hpc.example.org",
                        "port": 22,
                        "username": "alice",
                        "identity_file": None,
                        "remote_env_script": "/tmp/evil.sh",
                        "remote_gmx_path": "gmx",
                        "remote_workdir": "/tmp",
                        "scheduler": "direct",
                    },
                    "workDir": "/tmp",
                    "specs": [{"program": "gmx", "args": ["--version"], "description": "ver", "stdin": None}],
                },
            )
            assert "GMXRC" in err_ssh_env or "安全拦截" in err_ssh_env, err_ssh_env

            # 10d. Checked port overflow (>65535) must fail closed instead of wrapping modulo 65536
            err_port_ovf = rpc_expect_err(
                port,
                token,
                "build_ssh_daemon_tunnel_cmd",
                {
                    "host": "hpc.example.org",
                    "port": 65558,
                    "username": "researcher",
                    "localPort": 18765,
                    "remotePort": 18765,
                },
            )
            assert "65535" in err_port_ovf, err_port_ovf

            # 10e. Verify default loopback daemon WITHOUT GMX_STUDIO_TOKEN generates ephemeral token and returns 401 unauthenticated
            port2 = find_free_port()
            env_no_tok = {k: v for k, v in os.environ.items() if k != "GMX_STUDIO_TOKEN"}
            env_no_tok["GMX_STUDIO_STATE_DIR"] = str(Path(tmp_root) / "state2")
            proc2 = subprocess.Popen(
                [
                    str(daemon_bin),
                    "--host",
                    "127.0.0.1",
                    "--port",
                    str(port2),
                    "--dist",
                    str(dist_dir),
                    "--workspace-root",
                    tmp_root,
                ],
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                env=env_no_tok,
            )
            try:
                for _ in range(40):
                    try:
                        st2, _ = http_req(port2, "GET", "/api/health")
                        if st2 == 200:
                            break
                    except OSError:
                        time.sleep(0.1)
                st_unauth, _ = http_req(
                    port2,
                    "POST",
                    "/api/invoke",
                    body=b'{"cmd":"probe_environment_cmd","args":{}}',
                    headers={"Content-Type": "application/json"},
                )
                assert st_unauth == 401, f"Loopback daemon without --token MUST require ephemeral Bearer token (got {st_unauth})"
            finally:
                proc2.terminate()
                try:
                    proc2.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    proc2.kill()

            print("OK: Dual-Engine RunBundle + Provenance + Telemetry JSONL + .dmtj + SSH Tunnel + HITL Diff + P0 Security E2E passed.")
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                proc.kill()


if __name__ == "__main__":
    main()
