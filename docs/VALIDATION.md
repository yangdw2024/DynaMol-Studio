# DynaMol-Studio Validation & Scientific Boundaries

This document follows the WaveCraft Ecosystem Engineering Standard (`ECOSYSTEM_DESIGN_AND_ENGINEERING_PLAYBOOK.md`): **internal unit tests passing does NOT equal scientific correctness**.

## 1. Internal Automated Regression Coverage

| Layer | Suite | What is verified |
| :--- | :--- | :--- |
| `crates/gmx-core` | `cargo test --workspace` | `-maxwarn 0` policy & override manifest, GRO/log NaN/Inf/LINCS validation, incremental `md.log` & DynaMol `telemetry.jsonl` parser (EM/NPT/evaporation/VRAM/partial-line/UTF-16LE/GBK/temp runaway/volume collapse/benign `epsilon-rf = inf`), `dynamol.run_bundle.v1` portable `#include` validation, `MdEngineAdapter` dual-engine builder (incl. EM CPU-PME/CPU-update safety & DynaMol `--evap-z`), `MDP Performance Doctor` (`tau_p`/`nstcomm`/`nstlist`/`.trr`), `-pinoffset` dual-GPU concurrency guardrails, binary `.xtc` ASCII CRLF corruption detector, `.cpt`-aware smart resume, Physical Equilibration Gatekeeper, `molnova.scene.v1` export, XVG + DynaMol OPV `.csv` typographic parser, `ActiveRunGuard` lifecycle |
| `crates/gmx-mcp` | `cargo test --workspace` | Dual-engine MCP server initialization, exact 22-tool schema exposure, full-parity `gmx-studio-daemon` (`POST /api/invoke` via unified `gmx_core::rpc` + binary `GET /api/xtc/frame` for `.xtc` & `.dmtj`), and standalone `gmx-studio-sa-delete` CLI build |
| Frontend contract | `tests/test_frontend_themes_and_palettes.py` | 9 UI themes, ClearType `auto`, 8 font presets + `12–26px` scaling, zero legacy hardcoded `bg-slate-9`/`border-slate-`/`text-slate-`/CSS `uppercase`, `FloatingPlotCard`, `ecofig.style.v1` JSON import/export + 5 presets & 8 palettes, `LiveMonitorPanel`, `DualEngineEcosystemPanel` (`opv.qc_couplings.v1`), `HardwareTunerPanel`, 22 MCP tool cards, Vite split vendor chunks, unified `0.4.2` across all 6 manifests (incl. `CITATION.cff`) |
| Live Linux GROMACS Physics & Daemon E2E | `tests/ci_real_gmx_and_daemon_e2e.py` (`ubuntu-22.04`) | Real `apt-get install gromacs`: `gmx check -e demo_md.edr`, `gmx grompp -maxwarn 0` + `gmx mdrun` PME NVT run, pure-Rust `.edr` & `.xtc`/`.dmtj` decoding of live `mdrun` outputs, Web UI + anti-CSRF daemon security gates, and live `tests/mcp_job_smoke.py` over MCP `stdio` |
| TypeScript & Bundle | `npm run build` | `tsc` strict compilation & Vite production bundle |
| Headless Browser | Chrome CDP (`1920×1080` & `1280×720`) | Multi-panel & 9-theme sweep including `Live Monitor`, `SSH Profile` modal, and `AI Agent Workspace`: `docOverflow === 0`, contrast `>= 2.2:1`, `legacySlate === 0`, zero console/page/HTTP >= 400 errors |

## 2. External Engine Verification Status

- **Live `v0.3.0` end-to-end checks (sanitized — zero credentials or private hostnames recorded)**:
  - **OpenAI-compatible HTTPS API (stdin `-K -` + `--proto =https --max-redirs 0`)**: Verified against an external HTTPS DeepSeek endpoint (`model: deepseek-chat` → `deepseek-flash`, exit `0`, accurate `LINCS WARNING` diagnosis). API key was held solely in ephemeral process memory and passed via `curl.exe -K -` stdin (never logged, persisted, or passed in argv).
  - **WSL2 `bash -s` read-only cluster probe (`Ubuntu`)**: Returned `SCHEDULER=none`, `CPU_CORES=4`, `GPU_INFO=NVIDIA GeForce RTX 5060 Ti`, `GMX_BIN=none` (exit `0`).
  - **Live remote SGE HPC cluster (`BatchMode=yes` + `StrictHostKeyChecking=yes` + `bash -s`)**: Verified read-only cluster probe accurately identified `SCHEDULER=sge` (distinguished from PBS via `qstat -help`) and `CPU_CORES=16`; `find -maxdepth 1` directory listing and `qstat -u "$USER"` queue query succeeded (exit `0`). Unauthenticated alias failed closed cleanly with exit `255` (no interactive hang).
- **Historical real GROMACS run (recorded in `docs/development/2026-11-18/JOBS.md`)**:
  - Windows `2025.1-SM120-AVX512` and `2026.1-plumed-CUDA` ran ALA-ALA dipeptide smoke tests (`tests/mcp_job_smoke.py`) to exit code `0`.
  - Known upstream runtime issue documented: Windows `2026.3` crashed (`0xC0000142`/`0xC0000005`) on the local GPU environment.
- **Browser preview mode (`!isTauriRuntime()`)**:
  - Displays synthetic example data (clearly marked `浏览器预览`) solely for UI inspection. It **never** claims real molecular dynamics results.

## 3. Honest Limitations & Remaining Scope

1. **Live remote HPC cluster coverage**: Read-only probe, directory listing, and `qstat` query have now been verified against a live **SGE** cluster and **WSL2** (`Ubuntu`). Live job **submission/cancellation** (`sbatch`/`qsub`/`scancel`/`qdel`) and live `scp` artifact pull on production **Slurm/PBS** clusters have **not** yet been executed from this workspace (to avoid mutating shared queues). Stopping a direct (non-scheduler) WSL2/SSH job terminates the local wrapper process and reminds users to verify detached remote descendants.
2. **Optional AI CLI & HTTPS endpoint live calls**: An external OpenAI-compatible HTTPS API call (`curl.exe -K - --proto =https --max-redirs 0`) has been verified live with an ephemeral key; local `codex`/`claude`/`gemini` CLI invocation depends on user-installed auth state and has not been run in CI.
3. **Non-Windows GBK decoding & process tree kill**: Windows builds decode CP936 GBK natively via `kernel32!MultiByteToWideChar` and clean CLI timeout trees via `taskkill /T /F /PID`. Linux/macOS builds currently fall back to UTF-8 lossy for non-BOM GBK files and rely on `kill_on_drop(true)`.
4. **Bounded file parsing & binary `.xtc` streaming**: `.gro`/`.pdb`/`.xvg` parsing caps reads at `64 MiB` (`MAX_GRO_ATOMS = 5_000_000`); incremental `md.log` telemetry reads up to `4 MiB` per poll; `.xtc` binary trajectories are indexed via sparse XDR header seeks and streamed one 72-byte `GMXF` + `Float32Array` frame at a time (`64 MiB` LRU cache in Rust, 24-frame ring cache in JS). Uncompressed `.trr` velocity/force files must be converted to `.xtc` via `gmx trjconv` before 3D timeline streaming. The embedded 3D viewport uses `3Dmol.js` (WebGL) for fast interactive inspection (recommended up to ~100k atoms); heavy/million-atom or ray-traced publication scenes should be exported via `molnova.scene.v1` to `MolNova` or VMD.
5. **Platform CI & Release matrix**: `.github/workflows/ci.yml` and `.github/workflows/release.yml` build and test across `windows-latest`, `ubuntu-22.04`, and `macos-latest` (`aarch64` & `x86_64`), bundling Tauri v2 desktop installers alongside standalone `gmx-mcp`, `gmx-studio-daemon`, and `gmx-studio-sa-delete` binaries with unified `SHA256SUMS.txt`.
6. **Rollback vs. Reuse**:
   - **Rollback** restores `.bak` files created automatically before overwriting disk outputs (`write_file_cmd`, `pull_remote_artifact_cmd`, `delete_solvent_molecules_gro`).
   - **Reuse** loads pre-existing `.xvg`/`.gro` artifacts directly into the 2D/3D viewers without re-running GROMACS.
