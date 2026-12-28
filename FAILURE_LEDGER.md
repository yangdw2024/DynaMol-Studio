# FAILURE_LEDGER.md

Append-only engineering, security, and CI regression ledger for **DynaMol-Studio** (formerly `GROMACS-Studio`). Every resolved bug is converted into a permanent automated check or unit test without relaxing acceptance thresholds.

## 2026-12-27 · `v0.4.1` Red-Team Hardening (`RT-01`..`RT-10`, commit `b6e0881`)

| ID | Component | Root Cause | Permanent Guard / Test |
| --- | --- | --- | --- |
| `RT-01` | `gmx-studio-daemon.rs` | Raw URL path traversal (`%2e%2e`, `\`, `\0`) and loopback DNS-rebinding `Host` header could bypass static checks; slowloris reads lacked timeout. | Added `percent_decode_path`, canonical `dist_dir` containment check, `is_loopback_host_header` guard, and `HTTP_READ_TIMEOUT` (`15s` → `408`). Covered in `tests/ci_real_gmx_and_daemon_e2e.py`. |
| `RT-02` | `gmx-core/src/edr.rs` | Unbounded string subblock counts and unchecked seek past EOF on corrupted `.edr` files. | Added `MAX_TOTAL_SUBBLOCKS_PER_FRAME=4096`, `MAX_STRING_SUBBLOCK_ITEMS=65536`, `file_len`-checked `skip_subblocks`, finite timestamp check, and `fr_nre == 0` histogram skip. Covered by EOF subblock unit test. |
| `RT-03` | `gmx-core/src/dmtj.rs` | Disk mutation between index and frame read (TOCTOU) could pass `u32::MAX` atoms. | Re-validated `time_ps.is_finite()` and `n <= MAX_XTC_ATOMS` inside `read_dmtj_frame_angstrom`. Covered by mutation unit test. |
| `RT-04` | `gmx-core/src/xtc.rs`, `MoleculeViewport3D.tsx` | Missing pre-probe `validate_fs_path` on DMTJ files; stale trajectory frame cache on reload/detach. | Moved `validate_fs_path` ahead of `is_dmtj_file`; cleared `activeFrameAtomsRef` / `activeFrameAtoms` on structure reload and trajectory detach. |
| `RT-05` | `gmx-core/src/topology_lint.rs` | Glued directives (`#ifdefFOO`), unclosed `#ifdef` blocks, backslash continuations, macro token expansion, and `$GMXLIB`/`-I` search paths were incomplete. | Added `strip_cpp_directive`, `join_logical_lines`, bounded `expand_macro_tokens`, and `audit_topology_preflight_with_includes`. Covered by unit tests. |
| `RT-06` | `ecosystem.rs`, `rpc.rs`, `gmx-mcp`, `src-tauri`, `tauriBridge.ts` | Missing `opv.molecule.v1` reader and 4-stage `molforge.provenance.v1` SHA-256 verification chain. | Wired `inspect_opv_molecules_cmd` and `verify_provenance_cmd` across core, RPC, Tauri, MCP (`manage_dynamol_run_bundle action='verify'`), and daemon E2E. |
| `RT-07` | `src-tauri/tauri.conf.json` | CSP lacked `worker-src 'self' blob:` and `https://ipc.localhost`. | Updated CSP and locked assertions in `tests/test_frontend_themes_and_palettes.py`. |
| `RT-08` | `.gitattributes`, `.gitignore` | Scientific binary extensions (`*.xtc`, `*.trr`, `*.tpr`, `*.edr`, `*.dmtj`, `*.cpt`) risked CRLF corruption or accidental commits. | Marked binary in `.gitattributes`; added `*.dmtj` and `*.cpt` to `.gitignore`. |
| `RT-09` | `src/tabs/StructureTab.tsx` | Ad-hoc string path concatenation failed on Windows drive letters, UNC paths, and trailing slashes. | Replaced with `joinWorkspacePath(base, target)`. |
| `RT-10` | `.github/workflows/ci.yml` | `macos-latest` jobs could stall indefinitely without explicit timeout or pinned macOS image. | Pinned `macos-15` and added `timeout-minutes: 25` to both CI jobs. |
| `RT-11` | `tests/ci_real_gmx_and_daemon_e2e.py` | Windows `%TEMP%` inherited ACLs could block `gmx.exe` writing `mdout.mdp` during local E2E runs. | Routed Windows E2E temp dirs to repo-local `.tmp_e2e/` (gitignored) with automatic cleanup. |

## Open / Environment-Specific Observations

- **macOS runner instant cancel (`52147074337`)**: On `2026-12-27`, `Verify (macos-14)` transitioned from `startedAt` to `completedAt` in 1 second with `steps: []` and `conclusion: cancelled` (runner availability/image issue, not a test failure). Windows, Ubuntu, and `Real GROMACS Physics & Daemon E2E (ubuntu-22.04)` all passed.
- **Windows local `gmx grompp` ACL**: Running `tests/ci_real_gmx_and_daemon_e2e.py` with local Windows `gmx.exe` 2026.3 hits `Permission denied` when opening `mdout.mdp` inside temp folders created under certain Windows ACLs. All daemon HTTP security checks and provenance checks pass prior to that step; Linux/CI E2E passes end-to-end.
