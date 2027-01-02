# Changelog

All notable changes to **DynaMol-Studio** (formerly `GROMACS-Studio`) are documented in this file.
Versioning follows [Semantic Versioning](https://semver.org/).

## [0.7.0] - 2027-01-02

### Added
- **2D Boltzmann Free Energy Landscape (FEL) Analyzer (`src/panels/xvgAnalyzer/{xvgFelMath.ts,XvgFelModalCard.tsx}`)**: Joint 2D histogram free-energy surface `G(x, y) = -k_B T ln(P / P_max)`, automatic local-minima basin detection, interactive heatmap modal, CSV export, and `gmx sham` workflow command generation.
- **Block-Averaged Equilibration Convergence QC Matrix (`src/panels/liveMonitor/{equilibrationQc.ts,EquilibrationQcCard.tsx}`)**: Rolling block-mean / standard-error / drift-slope QC diagnostics for Live Monitor with structured Markdown convergence report export.
- **Hydrogen-Bond & Salt-Bridge Contact Occupancy Analyzer (`src/panels/xvgAnalyzer/{xvgContactMath.ts,XvgContactOccupancyBar.tsx}`)**: Contact occupancy statistics, continuous burst-lifetime extraction, and CSV export directly inside the XVG analyzer.
- **3D Per-Residue B-Factor / RMSF Thermal Coloring (`src/panels/viewport3d/{bfactorColoring.ts,useBfactorOverlay.ts}`)**: Parse `rmsf.xvg` per-residue flexibility curves and map thermal color gradients onto the 3D WebGL structure with an interactive legend.
- **Interactive 3D Geometry Measurement & Trajectory Tracking (`src/panels/viewport3d/{geometryMeasure.ts,ViewportOverlayHud.tsx,ViewportToolbar.tsx}`)**: Live distance, bond-angle, and dihedral measurement overlays tracked across scrubbed trajectory frames with TSV export.
- **MM-PBSA Per-Residue Energy Decomposition & Hotspot Ranking (`src/tabs/mmpbsa/{mmpbsaDecompHelpers.ts,MmpbsaDecompPanel.tsx}`)**: Parses per-residue contribution tables, ranks binding hotspots, and exports CSV reports.
- **Alchemical FEP λ-Window & Umbrella Sampling / SMD PMF + WHAM Workflows (`src/tabs/advancedSampling/*`)**: Adds λ-window MDP batch generation and `gmx bar` command building alongside native Umbrella Sampling / SMD PMF & `gmx wham` pipelines; modularizes `AdvancedSamplingTab`.
- **Replicate Ensemble Envelope & XVG Signal Processing (`src/panels/xvgAnalyzer/{xvgEnsembleMath.ts,xvgSignalMath.ts}`)**: Adds multi-replicate `Mean ± 1σ` envelope alignment on a shared linear X grid (with Ensemble CSV export), centered moving-average smoothing overlay, Y-axis normalization (`Min-Max`, `Z-Score`, `Δ vs t₀`), and OLS drift slope (`k = dy/dx`).
- **Protein-Ligand & Membrane Complex Prep Wizard (`src/tabs/structure/{complexPrepHelpers.ts,ComplexPrepSection.tsx}`)**: Generates `index.ndx` group recipes and `posre_lig.itp` restraint workflows for complex preparation.
- **Live Terminal Search, Throughput/Error Diagnostics & Modularization (`src/panels/terminalJobs/*`)**: Adds live log search, throughput/error diagnostics, fixes duplicate `LiveMonitor` mounting, and decomposes `TerminalJobsPanel`.

## [0.6.0] - 2027-01-01

### Added
- **Biomolecular Protein-Ligand / Membrane Presets & PBS Pro Scheduler Support (`crates/gmx-core/src/mdp.rs`, `crates/gmx-core/src/targets.rs`, `crates/gmx-core/tests/scheduler_and_biomol_matrix.rs`)**: Added 5 ready-to-run biomolecular MDP presets (Protein-Ligand NVT/NPT, CHARMM36m Lipid Membrane, Coarse-Grained Martini, and Standard Protein EM) wired end-to-end across Rust RPC, TypeScript bridge, and UI; added fail-closed PBS Pro (`#PBS`) batch script builder and unified Slurm/PBS/SGE scheduler contract matrix (+11 Rust / +3 Vitest tests).
- **Extensive Modular Frontend Architecture & Vitest Suite (`src/tabs/*`, `src/panels/*`, `src/components/*`, `tests/test_architecture_modularity.py`)**: Decomposed all 12 largest frontend monoliths into focused pure helpers, domain sub-components, and architecture size guards (`MdPipelineTab.tsx` 1532→209, `MoleculeViewport3D.tsx` 1212→407, `App.tsx` 1285→405, `ServerChannelModal.tsx` 946→420, `McpStudioTab.tsx` 872→368, `DualEngineEcosystemPanel.tsx` 872→367, `XvgAnalyzerPanel.tsx` 770→367, `LiveMonitorPanel.tsx` 617→271, `HardwareTunerPanel.tsx` 609→244, `StructureTab.tsx` 574→226, `MmpbsaTab.tsx` 517→219, `GmxOmniCommandPanel.tsx` 467→175), expanding Vitest from 18 to **169 tests** across 14 files and Python architecture/contract guards to **25 tests**.
- **Bilingual Product Landing Page (`site/index.html`)**: Rebuilt the GitHub Pages product site with live EN/ZH i18n toggle, `#compare` matrix, 3×2 screenshot lightbox gallery, and 60 FPS trajectory benchmark showcase.

### Fixed & Hardened
- **Headless Daemon HTTP/1.1 Framing & Smuggling Protection (`crates/gmx-mcp/src/bin/gmx-studio-daemon.rs`)**: Hardened HTTP/1.1 header/body parsing against request smuggling, invalid `Content-Length`/`Transfer-Encoding`, DNS rebinding, and path traversal (+10 tests).
- **AI Bridge SSRF, UTF-8 & Secret Redaction Hardening (`crates/gmx-core/src/ai_bridge.rs`, `crates/gmx-core/tests/ai_bridge_security_matrix.rs`)**: Hardened IPv4/IPv6/NAT64 SSRF checks, multibyte UTF-8 truncation, stdin-only API key isolation, and expanded token-family redaction (+9 tests).
- **XTC / DMTJ / XVG / EDR Scientific Data Integrity (`crates/gmx-core/src/{xtc,dmtj,xvg,edr}.rs`, `crates/gmx-core/tests/{xtc_dmtj_hardening_matrix,xvg_edr_hardening_matrix}.rs`)**: Fixed triclinic PBC unwrapping NaN-poisoning & post-unwrap GMXF Z-bound synchronization, XTC frame-0 non-finite timestamp validation, cache-byte accounting on concurrent overwrite, atomic DMTJ v2 writer pre-validation, XVG/CSV NaN column alignment, and EDR legacy v1 / auxiliary histogram frame handling (+22 Rust integration tests, total **151 Rust tests**, `0 .unwrap()` in `gmx-core/src`, `0` clippy warnings).

## [0.5.0] - 2026-12-28

### Added
- **Consolidated `v0.5.0` Milestone**: Consolidates the complete `v0.4.2 -> v0.4.4` upgrade track (`DynaMol-Studio` rebrand & CLI aliases, thin 78-line Tauri shell + 100% unified RPC dispatcher, modular TS/Rust core, `MAX_CONCURRENT_JOBS = 4` multi-job ledger, zero-download HPC SSH daemon tunnel cockpit, HITL Unified Diff MDP patcher, and Dual-Engine RunBundle/Provenance E2E CI).
- **JOSS Publication Readiness & Reproducible Core Benchmarks (`paper/paper.md`, `paper/paper.bib`, `paper/figures/architecture.svg`, `crates/gmx-core/examples/bench_core.rs`)**: Expanded JOSS manuscript with verified bibliography, publication-grade vector architecture diagram, and reproducible release benchmark harness (`cargo run --release -p gmx-core --example bench_core`).
- **GitHub Pages Live Interactive Sandbox (`.github/workflows/pages.yml`, `vite.config.ts`)**: Added zero-install static browser sandbox deployment workflow (`VITE_BASE=/DynaMol-Studio/`) with clearly labeled synthetic preview data.
- **Refreshed `DynaMol-Studio` Visual Gallery (`docs/images/*`)**: Re-verified all 9 themes (`minRatio >= 2.2:1`, `docOverflow=0`, `legacySlate=0`, ClearType `auto`) at `1920x1080` and `1280x720` via headless Chrome CDP and refreshed repository screenshots.

## [0.4.4] - 2026-12-27

### Added
- **Multi-Job Concurrency Ledger (`crates/gmx-core/src/jobs.rs`)**: Upgraded the job manager from single-active-session lock to up to `MAX_CONCURRENT_JOBS = 4` simultaneous jobs across distinct `(target, work_dir)` workspaces (enabling dual-GPU `-pinoffset` and multi-node HPC concurrency) while preserving strict same-workdir mutual exclusion; added `engine` (`gromacs` / `dynamol`) inference and `scheduler_job_id` metadata to `JobSnapshot`.
- **Zero-Download Remote HPC Daemon SSH Tunnel Cockpit (`crates/gmx-core/src/targets.rs`, `src/components/ServerChannelModal.tsx`)**: Added fail-closed `build_ssh_daemon_tunnel_cmd` (`ssh -N -L 127.0.0.1:<local>:127.0.0.1:<remote>` with `BatchMode=yes`, `ExitOnForwardFailure=yes`, `StrictHostKeyChecking=yes`, privileged port `< 1024` rejection) and UI copy-paste generator for zero-download remote `.xtc`/`.dmtj`/`.edr` streaming.
- **HITL AI Unified Diff Patcher (`crates/gmx-core/src/ai_bridge.rs`, `src/tabs/McpStudioTab.tsx`)**: Added read-only `build_mdp_hitl_diff_proposal` computing authentic Unified Diff hunks via `autotuner::lint_and_tune_mdp` without touching disk, paired with explicit human approval UI ("批准并写入（自动 `.bak` 备份）" vs. "忽略").
- **Dual-Engine Cross-Repo E2E CI Suite (`tests/ci_dual_engine_bundle_e2e.py`, `.github/workflows/ci.yml`)**: Added live daemon E2E coverage for `dynamol.run_bundle.v1`, SHA-256 `molforge.provenance.v1` tamper detection, dual-engine command generation, `telemetry.jsonl` (VRAM + `evap_count`), variable-atom `.dmtj` `GMXF` streaming, `molnova.scene.v1`, SSH tunnel guards, and HITL MDP diff verification.

## [0.4.3] - 2026-12-27

### Changed
- **Thin Tauri Shell & 100% Desktop/Daemon RPC Unification (`src-tauri/src/lib.rs`, `src/services/bridge/transport.ts`)**: Reduced `src-tauri/src/lib.rs` from 1,245 lines to a 78-line thin wrapper delegating all 71 non-dialog commands directly to `gmx_core::rpc::dispatch_studio_rpc` (eliminating Desktop vs. Headless Web Daemon command drift permanently).
- **Modular Frontend Bridge (`src/services/bridge/{transport,workspace,visualization,simulation,remoteAndAi,ecosystem}.ts`)**: Decomposed the 2,008-line `tauriBridge.ts` monolith into 6 cohesive domain modules (`< 400` lines each) behind a 13-line backward-compatible barrel export.
- **Modular Rust Ecosystem Core (`crates/gmx-core/src/ecosystem/{mod,bundle,dual_engine,molnova,provenance}.rs`)**: Decomposed the 1,689-line `ecosystem.rs` into 5 clean domain submodules with zero public API breakage.
- **Layout Modularization (`src/layout/dockPresets.ts`, `src/layout/StudioFooter.tsx`)**: Extracted Dockview presets and footer notice drawer from `src/App.tsx`.

### Added
- **Automated Architecture & Modularity Gate (`tests/test_architecture_modularity.py`)**: Enforces `0 .unwrap()` in `gmx-core` production code, `src-tauri/src/lib.rs <= 200` lines, modular bridge/ecosystem size caps, and 100% frontend-to-Rust RPC command parity.

## [0.4.2] - 2026-12-27

### Added
- **Dual Workspace Profile (`src/hooks/useWorkspaceProfile.ts` + `src/App.tsx`)**: Added 1-click `Standard MD` / `OPV Ecosystem` workspace profile switch so general GROMACS users land cleanly on the standard MD workflow while OPV/DynaMol users keep 1-click access to dual-engine ecosystem panels.
- **Expanded Verification Matrices (`crates/gmx-core/tests/hardening_matrix.rs`, `crates/gmx-mcp/tests/mcp_contract_matrix.rs`, `src/utils/__tests__/coreUtils.test.ts`, Vitest)**: Added 34 Rust hardening integration tests, 6 MCP 22-tool contract tests, and 18 Vitest frontend utility unit tests gated in CI.
- **JOSS Paper Draft & DynaMol-Studio CLI Aliases (`paper/paper.md`, `paper/paper.bib`, `package.json`, `bin/launcher.js`)**: Added `dynamol-studio`, `dynamol-mcp`, and `dynamol-daemon` primary CLI aliases alongside 100% compatible legacy `gmx-*` shims; added `DYNAMOL_MCP_BIN`/`DYNAMOL_DAEMON_BIN` overrides and dual archive stem resolution (`dynamol-studio-mcp-*` with legacy fallback).

### Fixed
- **Release Pipeline Brand & Runner Alignment (`.github/workflows/release.yml`, `src-tauri/tauri.conf.json`)**: Aligned GitHub Release titles (`DynaMol-Studio vX.Y.Z`), standalone archive names (`dynamol-studio-mcp-*`), and macOS runners (`macos-15`) with `ci.yml` (`RT-10`).
- **Windows E2E Temp ACL Handling (`tests/ci_real_gmx_and_daemon_e2e.py`, `RT-11`)**: Routed Windows E2E temporary staging under repo-local `.tmp_e2e/` with automatic cleanup.

## [0.4.1] - 2026-12-26

### Added
- **Multi-Platform Tauri v2 & Standalone MCP Binary Release Pipeline (`.github/workflows/ci.yml` + `.github/workflows/release.yml`)**: Upgraded CI to a 3-OS matrix (`windows-latest`, `ubuntu-22.04` WebKit2GTK 4.1, `macos-latest`) with `rustfmt`, `clippy -D warnings`, and full binary linking gates; expanded automated GitHub Releases to publish 4-target Tauri desktop installers (`.msi`/`.exe`, `.deb`/`.rpm`/`.AppImage`, macOS `aarch64`/`x86_64` `.dmg`), 4-target standalone `gmx-mcp` + `gmx-studio-daemon` bundles (with pre-built Web UI `dist/`), unified `SHA256SUMS.txt`, and idempotent `npm` + optional `crates.io` publishing.
- **Zero-Config `npx` Self-Healing CLI Launchers (`bin/launcher.js`, `bin/gmx-mcp.js`, `bin/gmx-studio-daemon.js`)**: Added ESM Node wrappers to `@yangdw2024/gromacs-studio` (`npx @yangdw2024/gromacs-studio` and `npx @yangdw2024/gromacs-studio daemon`) with MCP-safe `stderr`-only diagnostics, automatic GitHub Release binary caching, and bundled `--dist` auto-wiring.

### Fixed
- **MDP Generator Step-Count & Universal `tc-grps` Fix (`crates/gmx-core/src/mdp.rs` + `src-tauri/src/lib.rs`)**: Fixed `1000x` NVT/NPT step-count multiplication overflow (`5e8` steps) to honor caller `nsteps` (with `100 ps` default fallback), replaced hardcoded `tc-grps = Protein Non-Protein` with universal `System` default (plus multi-group `tau_t`/`ref_t` alignment via `build_simple_mdp_with_opts`) so non-protein OPV/organic topologies pass `gmx grompp`, and aligned output intervals with `MDP Performance Doctor`.
- **Transactional SA Solvent Evaporation & `.itp` Residue Alias Verification (`crates/gmx-core/src/sa.rs`)**: Enforced upfront `.top` existence check, strict 1-to-1 `.gro` vs. `[ molecules ]` count verification, automatic `#include "*.itp"` `[ moleculetype ]` residue-to-molecule alias resolution (e.g., `CF` → `CHCl3`), duplicate `[ molecules ]` entry consolidation, and sibling-temp atomic dual-file commit.
- **Packmol `stdin` Script Execution (`src/tabs/StructureTab.tsx`)**: Wired `packmol` tool execution to read the selected `.inp` script (or custom inline `stdin`) and pipe it cleanly into `packmol` standard input instead of spawning with empty arguments.
- **Reproducible Binary Lockfile & Headless Daemon Framing**: Tracked `Cargo.lock` in Git and preserved full `Content-Length` HTTP body framing + MolForge `bundle.json` compatibility in `gmx-studio-daemon`.

## [0.4.0] - 2026-12-26

### Added
- **Dual-Engine Adapter & 8-Repo OPV Ecosystem Contracts (`crates/gmx-core/src/ecosystem.rs` + `src/panels/DualEngineEcosystemPanel.tsx`)**: Native `MdEngineAdapter` unifying `GROMACS (gmx)` and `DynaMol (dynamol CPU/CUDA)` without spinning up a separate DynaMol GUI repository; zero-drive-path `#include` validator and exporter/importer for `dynamol.run_bundle.v1` + `workflow.json`; dual-track solvent evaporation comparison (GROMACS multi-loop stop-and-delete vs. DynaMol `--evap-z` GPU-resident transactional evaporation `.dmtj`); incremental `telemetry.jsonl` streaming with live `VRAM` & `evap_count` metrics; portable `Cloud-Ops-Muse` unattended cloud GPU script generator; and one-click `molnova.scene.v1` 600 DPI Journal Glossy CPK + Tachyon AO handoff to `MolNova`.
- **Hardware-Aware GPU AutoTuner, MDP Performance Doctor & Equilibration Gatekeeper (`crates/gmx-core/src/autotuner.rs` + `src/panels/HardwareTunerPanel.tsx`)**: Blackwell `sm_120` vs. `CUDA targets` PTX `#218` pre-flight check; static `.mdp` linter catching hidden CPU-GPU virial/velocity sync bottlenecks (`Parrinello-Rahman` `tau_p < 2.0` -> `nstpcouple=2`, `nstcomm < 100`, `nstlist < 100`, uncompressed `.trr` I/O floods, non-canonical `Berendsen`) with thermodynamically equivalent auto-patching and stage-aware EM vs. MD GPU flags; 20 ps micro-benchmark builder (`GMX_CUDA_GRAPH=1`); single-GPU `-pin on -pinoffset` dual-job concurrency planner (`< 80% VRAM` & `< 78°C` guards); binary `.xtc/.tpr/.edr/.dmtj` ASCII `CRLF` corruption detector; `.cpt`-existence-aware smart resume; Windows NVMe scratch staging script exporter; and stage-by-stage Physical Equilibration Gatekeeper (`Fmax`, `±5%` target temperature, `0 LINCS warnings`, volume stability) with 3 reproducible OPV workflow templates.
- **Unified `ecofig.style.v1` Publication 2D Plotting & DynaMol CSV Support (`crates/gmx-core/src/xvg.rs` + `src/utils/chartTheme.ts` + `src/panels/XvgAnalyzerPanel.tsx`)**: Native loading of DynaMol `analyze`/`transport` CSVs ($\rho(z)$, $\pi$-$\pi$ $g(r)$, Herman $P_2$, ToF photocurrent, KPM-TLT mobility) with automatic scientific typography, `cn_thesis` & `classic_br` additions, `ecofig.style.v1` JSON import/export, and 1:1 physical print-scale export (`3.25 × 2.45 in` single-column & `6.50 × 4.20 in` full-width @ `600 DPI`).
- **Expanded 18-Tool MCP Server (`crates/gmx-mcp`) & Headless Web Daemon (`gmx-studio-daemon`)**: Added `engine: "gromacs" | "dynamol"` across core MCP tools plus 4 new tools (`audit_and_tune_mdp`, `manage_dynamol_run_bundle`, `evaluate_stage_equilibration_gate`, `export_molnova_scene_bundle`), and added `gmx-studio-daemon` (`127.0.0.1:18430` + Bearer token gate) for headless Linux workstation / SSH port-forwarded browser deployment.

## [0.3.0] - 2026-12-23

### Added
- **Phase A · Live MD Telemetry Monitor (`crates/gmx-core/src/telemetry.rs` + `src/panels/LiveMonitorPanel.tsx`)**: Incremental byte-offset `md.log` parser (`4 MiB` bounded chunk, partial-line safe, BOM + Windows GBK decoding, `OnceLock<Regex>`, `0 .unwrap()`), anomaly grading (`INFO` / `WARNING` / `CRITICAL` for `NaN`/`Inf` excluding benign `epsilon-rf = inf`, Fatal/LINCS surge, 3-consecutive temp runaway > 20%, box volume collapse > 30%, without false-positiving on NPT pressure fluctuations), 4 KPI cards, ECharts 6 mini trend curve (240-point sliding window, ACS white / follow-theme), collapsible single-line alert bar, and human-confirmed `-cpi <deffnm>.cpt -append` resume command preview.
- **Phase B · Remote SSH / HPC Full Loop (`crates/gmx-core/src/targets.rs` + `src/components/ServerChannelModal.tsx`)**: Non-sensitive multi-node SSH Profile persistence (never stores passwords or private keys), read-only `bash -s` cluster probe (`slurm` / `sge` / `pbs` / `none`, `gmx` version, CPU/GPU), bounded remote `md.log` tail streaming reusing `LiveMonitorPanel`, safe `scp` artifact pull (strict extension allowlist, `..` traversal rejection, local `work_dir` containment, `.bak` backup before overwrite), and real `squeue`/`qstat`/`scancel`/`qdel` controls with strict numeric/array job ID validation.
- **Phase C · Embedded AI Agent & Diagnostics Workspace (`crates/gmx-core/src/ai_bridge.rs` + `src/tabs/McpStudioTab.tsx`)**: WaveCraft-aligned 3-mode workspace (`Prompt 接力` zero-key redacted packager | `本机 CLI 桥接` read-only PATH probe for `codex`/`claude`/`gemini` with direct arg-array spawn and process-tree timeout cleanup | `外部 MCP (14 工具)`). Optional OpenAI-compatible HTTPS endpoint guarded by fail-closed SSRF validation (blocks private/loopback/link-local/`169.254.169.254`, DNS fail-closed, `--resolve` IP pinning, `--max-redirs 0`, API key via `curl -K -` stdin only). Pure-text safe rendering, Markdown report export, and human-confirmation preview for all suggested actions.

### Fixed
- Added missing `list_gromacs_jobs` and `generate_scientific_report` cards in `McpStudioTab.tsx` so UI displays all **14 MCP tools** matching `gmx-mcp`.
- Hardened `write_file_cmd` with extension allowlist, `..` path traversal blocking, and mandatory fail-closed `.bak` backup before overwrite.
- Aligned all 6 manifest versions (`Cargo.toml`, `crates/gmx-mcp/Cargo.toml`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`, `package.json`, `CITATION.cff`) to `0.3.0`.

## [0.2.0] - 2026-12-22

### Added
- **WaveCraft-aligned UI/UX Design System**: Expanded to 9 runtime CSS-variable themes (3 light: `light`, `ivory`, `cyan`; 6 neutral-charcoal dark: `graphite`, `nord`, `midnight`, `emerald`, `amber`, `obsidian`), 8 scientific font presets (Arial + Microsoft YaHei default), `12–26px` root font scaling, and Windows ClearType fidelity (`-webkit-font-smoothing: auto`).
- **Publication-Grade 2D Plotting**: Added `FloatingPlotCard` (draggable, resizable, viewport-clamped, `localStorage`-persisted, right-click invoked) and `chartTheme.ts` with 4 decoupled presets (`acs_bold`, `nature_minimal`, `transparent_ink`, `dark_talk`), 7 palettes (including Okabe-Ito), paired `reverseX`/`reverseY`, CSV / LaTeX (`booktabs`) / Word three-line table exports, and stale-curve clearing on workspace switch.
- **3D Molecular Viewport Upgrades**: Added `Licorice (0.16 Å)` render style, `Front / Side / Top / Reset` view presets, independent atom labels (off by default, luminance-adaptive ink), and explicit state reset on structure switch.
- **Environment Probing & Rollback**: Added `probe_environment_cmd` (`available_parallelism()`, `PATH` `gmx`, `wsl -l -q`, `~/.ssh/config`), `rollback_backup_cmd` (`.bak` restore), and `read_manifest_cmd` (`simulation_manifest.json`).
- **Security & Cross-Platform Hardening (`crates/gmx-core/src/text.rs`)**: Added BOM + Windows native GBK (CP936) decoding, `64 MiB` bounded reads & `16 MiB` log tail scanning, `MAX_GRO_ATOMS = 5_000_000` OOM guard, `OnceLock<Regex>` caching, `gmx` executable allowlist with workspace-dir exclusion, `ActiveRunGuard` RAII job cleanup, WSL2 `bash -s` stdin quoting, `#SBATCH` control-char sanitization, and Tauri CSP policy.
- **Documentation & Governance**: Added `docs/USER_MANUAL.md`, `docs/VALIDATION.md`, `README_ZH.md`, `docs/images/*` full-feature screenshots & animated `demo_walkthrough.gif`, `CHANGELOG.md`, `SECURITY.md`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, and `CITATION.cff`.

### Fixed
- Fixed Tauri 2 parameter mismatch in `tauriBridge.ts` (`afterSeq` → `afterSequence`).
- Fixed `build_analysis_command` tool aliases (`rmsd` → `rms`, `mindist`, `rama`).
- Fixed `FileExplorerPanel` search input left padding overlap against the search icon.
- Eliminated all legacy hardcoded `bg-slate-9`/`8`/`border-slate-`/`text-slate-` classes and CSS `uppercase` utilities across `src/`.
- Aligned all 5 manifest versions (`Cargo.toml`, `crates/gmx-mcp/Cargo.toml`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`, `package.json`) to `0.2.0`.

## [0.1.0] - 2026-12-15

### Added
- Initial public release of `@yangdw2024/gromacs-studio` on npm and automated GitHub Actions CI & release workflows.
- Rust `gmx-core` scientific domain core, `gmx-mcp` official `rmcp` stdio server, Tauri 2 desktop shell, Dockview workspace, 3Dmol WebGL viewport, and ECharts 6 XVG plotting.
