# DynaMol-Studio Evolution Playbook

Append-only engineering ledger for heavy multi-agent self-evolution runs on `D:\YDW\GROMACS-Studio` (`DynaMol-Studio`).

## Guardrails & Pitfall Blacklist
- **Never** push to remote (`git push`), bump manifest versions, or publish releases without explicit user approval.
- **Never** commit temporary dispatch prompts (e.g., `_evo_*.txt`) or scratch build artifacts.
- **Zero regressions on contracts**:
  - `crates/gmx-core/src` production code must maintain `0 .unwrap()`.
  - `src/` must maintain zero legacy hardcoded `bg-slate-9`/`bg-slate-8`/`border-slate-`/`text-slate-`/`uppercase` classes.
  - All 22 MCP tools and frontend-to-Rust RPC commands must remain 100% in sync.
- **Windows Toolchain Note**:
  - Local `codex` CLI currently errors with `model_not_found: 'gpt-6.3-astra'` under ChatGPT account config; dispatch heavy coding tasks to `doubao.cmd` (`--model person-deepseek-v4-pro-ga-260813 --effort high --permission-mode always_allow --output-format stream-json -p -`) or `agy`/`gemini`.
  - Run memory-intensive test tiers (`vitest`, `vite build`, `cargo test`, `cargo clippy`) sequentially on Windows to avoid resource contention.

---

## Run #1 — Campaign A1: `MdPipelineTab.tsx` Modularization & State Decoupling
- **Date**: 2026-12-30
- **Baseline HEAD**: `75d956f` (v0.5.0)
- **Dispatched Agent**: `doubao` (`person-deepseek-v4-pro-ga-260813`, high effort)
- **Diagnosis**:
  - `src/tabs/MdPipelineTab.tsx` was a 1,532-line monolith with 87 `useState` hooks mixing global pipeline configuration, GROMACS/DynaMol CLI command assembly, navigation state, and 6 distinct workflow step panels.
- **Implementation Summary**:
  - Refactored `src/tabs/MdPipelineTab.tsx` into a thin **209-line** orchestrator (`1 useState`, `-86.4%` LOC, `-98.9%` `useState`).
  - Extracted typed state & reducer into `src/tabs/mdPipeline/types.ts` (183 lines) and `src/tabs/mdPipeline/state.ts` (237 lines).
  - Extracted pure command builders into `src/tabs/mdPipeline/commandBuilders.ts` (294 lines).
  - Split UI into 6 focused section components under `src/tabs/mdPipeline/sections/`: `GlobalConfigSection.tsx` (105), `EditableCmdBox.tsx` (114), `EvapAnnealSection.tsx` (194), `PipelineNavRail.tsx` (205), `DynamicsStepsSection.tsx` (322), `PrepStepsSection.tsx` (323).
  - Added 41 Vitest unit tests in `src/tabs/mdPipeline/__tests__/mdPipeline.test.ts` (398 lines) covering reducer transitions, step validation, and CLI command builders.
  - Added `test_md_pipeline_tab_modularized` architecture guard in `tests/test_architecture_modularity.py` to prevent regression (`MdPipelineTab.tsx <= 400` lines, `<= 10` `useState`).
- **Independent Multi-Tier Promotion Gate**:
  - `npm test` (Vitest): **59/59 passed** (2 test files)
  - `npm run build` (`tsc && vite build`): **Passed** (0 errors, 6.02s)
  - `python -m unittest discover -s tests -p "test_*.py" -v`: **14/14 passed**
  - `cargo fmt --all -- --check`: **Passed**
  - `cargo test --workspace`: **99/99 passed** (`gmx-core` 58 + `hardening_matrix` 34 + `gmx-mcp` 1 + `mcp_contract_matrix` 6)
  - `cargo clippy --workspace --all-targets -- -D warnings`: **Passed** (0 warnings)
- **Next Milestone Queue**:
  - **Campaign A2**: Modularize `src/App.tsx` (1,284 lines) and/or `src/panels/MoleculeViewport3D.tsx` (1,211 lines) with Vitest coverage and contract guards.
  - **Campaign B1**: Harden `crates/gmx-mcp/src/bin/gmx-studio-daemon.rs` HTTP/1.1 streaming & boundary handling + `ai_bridge.rs` regression tests.
  - **Campaign C1**: Mainstream GROMACS community usability (Slurm/PBS scheduler contract tests, protein-ligand presets, JOSS `paper/paper.md` alignment).

---

## Run #2 — Campaign A2: `MoleculeViewport3D.tsx` Modularization & Pure Geometry/Styling Extraction
- **Date**: 2026-12-30
- **Baseline HEAD**: `a5eb6ea` (v0.5.0)
- **Dispatched Agent**: `doubao` (`person-deepseek-v4-pro-ga-260813`, high effort; note: `doubao` monthly quota subsequently exhausted on other workspaces at `2026-12-31T04:12Z` — route future heavy dispatches to `agy` or `gemini` until quota resets)
- **Diagnosis**:
  - `src/panels/MoleculeViewport3D.tsx` was a 1,212-line monolith combining 3Dmol lifecycle, XTC/DMTJ binary trajectory streaming & ring cache, triclinic/orthorhombic unit-cell geometry, Z-cut plane math, toolbar controls, trajectory playback bar, and overlay HUD.
- **Implementation Summary**:
  - Slimmed `src/panels/MoleculeViewport3D.tsx` from **1,212 lines** to **407 lines** (`-66.4%` LOC) while preserving all 4 contract identifiers (`licorice`, `labelScope`, `autoContrastTextColor`, `applyViewPreset`) and all 3Dmol/XTC/DMTJ behaviors.
  - Created 6 focused production modules under `src/panels/viewport3d/` (all `<= 380` lines): `types.ts` (42), `viewportMath.ts` (210), `ViewportOverlayHud.tsx` (151), `TrajectoryPlayerBar.tsx` (164), `ViewportToolbar.tsx` (308), `useViewportStreaming.ts` (359).
  - Added 41 Vitest unit tests in `src/panels/viewport3d/__tests__/viewportMath.test.ts` (270 lines) covering all 9 themes, path joining, orthorhombic & triclinic 12-edge unit-cell geometry, Z-cut bounds, auto-LOD style resolution, style/color specs, frame cache keys, clamping, and prefetch wraparound.
  - Added `test_molecule_viewport_3d_modularized` architecture guard in `tests/test_architecture_modularity.py` enforcing `MoleculeViewport3D.tsx <= 450` lines and each production submodule `<= 380` lines.
- **Independent Multi-Tier Promotion Gate**:
  - `npm test` (Vitest): **100/100 passed** (3 test files: 41 `viewportMath` + 41 `mdPipeline` + 18 `coreUtils`)
  - `npm run build` (`tsc && vite build`): **Passed** (0 errors, 2,284 modules, 5.53s)
  - `python -m unittest discover -s tests -p "test_*.py" -v`: **15/15 passed**
  - `cargo fmt --all -- --check`: **Passed**
  - `cargo test --workspace`: **99/99 passed** (`gmx-core` 58 + `hardening_matrix` 34 + `gmx-mcp` 1 + `mcp_contract_matrix` 6)
  - `cargo clippy --workspace --all-targets -- -D warnings`: **Passed** (0 warnings)
- **Next Milestone Queue**:
  - **Campaign A3**: Modularize `src/App.tsx` (1,284 lines) into dedicated workspace/layout/command hooks and subcomponents with Vitest tests and modularity guards.
  - **Campaign B1**: Harden `crates/gmx-mcp/src/bin/gmx-studio-daemon.rs` (658 lines) HTTP/1.1 streaming & boundary handling + `ai_bridge.rs` regression tests.
  - **Campaign C1**: Mainstream GROMACS community usability (Slurm/PBS scheduler contract tests, protein-ligand presets, JOSS `paper/paper.md` alignment).

---

## Run #3 — Campaign B1: `gmx-studio-daemon.rs` HTTP/1.1 Hardening & Live Async Loopback Test Suite
- **Date**: 2026-12-30
- **Baseline HEAD**: `6167172` (v0.5.0)
- **Execution Mode**: Direct orchestrator implementation (local `doubao` monthly quota exhausted; `codex` model config invalid)
- **Diagnosis**:
  - `crates/gmx-mcp/src/bin/gmx-studio-daemon.rs` (658 lines) had **0 unit or integration tests** and parsed raw HTTP/1.1 requests with minimal framing checks: no header-size cap (`431`), no rejection of `Transfer-Encoding` (`501`) or duplicate `Content-Length`/`Host` headers (`400`) to block CL.TE/TE.CL request smuggling, oversized bodies returned `400` instead of `413 Payload Too Large`, and responses lacked `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`.
- **Implementation Summary**:
  - Added `MAX_HTTP_HEADER_BYTES` (`64 KiB`) cap returning `431 Request Header Fields Too Large` during streaming header reads.
  - Extracted pure `parse_http_headers` + `HeaderParseError` validator: enforces `HTTP/1.x` request line, rejects `Transfer-Encoding` with `501 Not Implemented`, rejects duplicate or non-numeric `Content-Length` and duplicate `Host` with `400 Bad Request`, uses `checked_add` for total request sizing, and returns `413 Payload Too Large` on oversized bodies.
  - Upgraded `write_http` with full status reasons (`413`, `431`, `501`) and security response headers (`X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`) while preserving all existing contract guards (`constant_time_eq`, `sec-fetch-site`, `Unsupported Media Type`, `allow_shell_scripts`).
  - Added `#[cfg(test)] mod tests` with **10 unit & live async loopback `TcpListener` tests** covering constant-time auth comparison, origin/host validation, MIME mapping, percent/query decoding, smuggling & malformed header rejection, `/api/health` + DNS-rebinding guards, `/api/invoke` auth/`Content-Type`/RPC roundtrip (`list_opv_workflow_templates_cmd`), static file serving + path-traversal blocking, and live `501`/`400`/`413`/`431` boundary responses.
- **Independent Multi-Tier Promotion Gate**:
  - `cargo fmt --all -- --check`: **Passed**
  - `cargo test --workspace`: **109/109 passed** (`gmx-core` 58 + `hardening_matrix` 34 + `gmx-mcp` lib 1 + `gmx-studio-daemon` 10 + `mcp_contract_matrix` 6)
  - `cargo clippy --workspace --all-targets -- -D warnings`: **Passed** (0 warnings)
  - `npm test` (Vitest): **100/100 passed** (3 test files)
  - `npm run build` (`tsc && vite build`): **Passed** (0 errors, 2,284 modules, 5.51s)
  - `python -m unittest discover -s tests -p "test_*.py" -v`: **15/15 passed**
- **Next Milestone Queue**:
  - **Campaign A3**: Modularize `src/App.tsx` (1,284 lines) into dedicated workspace/layout/command hooks and subcomponents with Vitest tests and modularity guards.
  - **Campaign C1**: Mainstream GROMACS community usability (Slurm/PBS scheduler contract tests, protein-ligand presets, JOSS `paper/paper.md` alignment).

---

## Run #4 — Campaign A3: `App.tsx` Modularization into `src/layout/*` + Vitest & Architecture Guard
- **Date**: 2026-12-31
- **Baseline HEAD**: `a648c4e` (v0.5.0)
- **Execution Mode**: Direct orchestrator implementation (local `doubao` monthly quota exhausted; `codex` model config invalid)
- **Diagnosis**:
  - `src/App.tsx` was the last remaining frontend monolith (**1,285 lines**), tightly coupling `StudioContext` state/helpers, Dockview group header actions, 15-panel component registry, top 44px StudioHeader bar, 9-theme/font/scale appearance popover, 4 global modal overlays, and job polling/dry-run/execution lifecycle.
- **Implementation Summary**:
  - Slimmed `src/App.tsx` from **1,285 lines** to **405 lines** (`-68.5%` LOC) while preserving all frontend contract identifiers (`dryRunCommands={s.dryRunCommands}`, `useWorkspaceProfile`, `DynaMol-Studio`) and zero legacy `bg-slate-*`/`uppercase` classes.
  - Extracted 7 focused production modules under `src/layout/` (all `<= 380` lines):
    - `src/layout/studioContext.ts` (134 lines): `StudioContextValue`, `StudioContext`, `useStudio`, and pure helpers (`formatTargetBadge`, `formatDryRunCommandLine`, `isTerminalJobStatus`, `formatJobCancelMessage`, `computeFloatingBounds`, `getNextThemeId`).
    - `src/layout/GroupHeaderActions.tsx` (95 lines): Dockview floating pop-out and maximize/restore header actions.
    - `src/layout/panelRegistry.tsx` (239 lines): `CORE_PANEL_COMPONENTS` for 15 dockable panels.
    - `src/layout/StudioHeader.tsx` (295 lines): 44px top header bar (brand, workspace picker, demo seeder, 4 layout presets, profile switcher, dual-engine/GPU tuner/omni/floating-3D buttons, Add Panel menu, Server Channel button).
    - `src/layout/ThemeMenuPopover.tsx` (176 lines): 9-theme switcher, Windows ClearType font presets, and 12–26px site-wide scale slider.
    - `src/layout/StudioModals.tsx` (139 lines): Consolidated `ServerChannelModal`, `MaxwarnAuditModal`, `CommandPalette`, and `WorkspaceFolderModal` wiring.
    - `src/layout/useStudioJobs.ts` (155 lines): Job polling, `nativeReady` probe, `handleDryRun`, `handleExecuteCommands`, and `handleStopActiveJob`.
  - Added 7 Vitest unit tests in `src/layout/__tests__/studioContext.test.ts` (146 lines) covering all pure helpers and `PANEL_CATALOG`.
  - Added `test_app_tsx_modularized` architecture guard in `tests/test_architecture_modularity.py` enforcing `src/App.tsx <= 420` lines, presence of required `src/layout/` modules, and every production module under `src/layout/` `<= 380` lines.
- **Independent Multi-Tier Promotion Gate**:
  - `npm test` (Vitest): **107/107 passed** (4 test files: 41 `viewportMath` + 41 `mdPipeline` + 18 `coreUtils` + 7 `studioContext`)
  - `npm run build` (`tsc && vite build`): **Passed** (0 errors, 2,291 modules, 5.54s)
  - `python -m unittest discover -s tests -p "test_*.py" -v`: **16/16 passed**
  - `cargo fmt --all -- --check`: **Passed**
  - `cargo test --workspace`: **109/109 passed** (`gmx-core` 58 + `hardening_matrix` 34 + `gmx-mcp` lib 1 + `gmx-studio-daemon` 10 + `mcp_contract_matrix` 6)
  - `cargo clippy --workspace --all-targets -- -D warnings`: **Passed** (0 warnings)
- **Next Milestone Queue**:
  - **Campaign C1**: Mainstream GROMACS community usability (Slurm/PBS scheduler contract tests, biomolecular protein-ligand presets, JOSS `paper/paper.md` alignment).
  - **Campaign B2**: `ai_bridge.rs` security & regression test expansion.

---

## Run #5 — Campaign C1: Slurm/PBS Scheduler Suite, Biomolecular Protein-Ligand Presets & JOSS Alignment
- **Date**: 2026-12-31
- **Baseline HEAD**: `f6dfe13` (v0.5.0)
- **Execution Mode**: Direct orchestrator implementation (local `doubao` monthly quota exhausted; `codex` model config invalid)
- **Diagnosis**:
  - `crates/gmx-core/src/targets.rs` supported `build_slurm_sbatch_script` with 0 unit tests and lacked a PBS Pro / Torque (`#PBS`) batch script generator despite advertising `pbs` in `SshProfile.scheduler` and status/cancel commands.
  - `crates/gmx-core/src/mdp.rs` only exposed generic `System`-group templates (`build_simple_mdp`), lacking ready-to-run biomolecular protein-ligand (`-DPOSRES -DPOSRES_LIG`, `C-rescale` NPT, `Parrinello-Rahman` production) and semi-isotropic membrane-protein `.mdp` presets.
  - `paper/paper.md` needed alignment with the newly modularized frontend (`src/layout/*`, `src/tabs/mdPipeline/*`, `src/panels/viewport3d/*`), hardened HTTP/1.1 daemon framing, and biomolecular/PBS capabilities, plus automated JOSS citation integrity checks.
- **Implementation Summary**:
  - Added `PbsJobConfig` and `build_pbs_script` to `crates/gmx-core/src/targets.rs` (`0 .unwrap()`): emits `#PBS -N/-q/-l select=...:ncpus=...:mpiprocs=...[:ngpus=...]/-l walltime=.../-j oe`, neutralizes directive `\r\n\0` injection, clamps zero resource counts to `1`, and POSIX-single-quotes env scripts, workdirs, and commands.
  - Added `BiomolPresetSummary`, `list_biomolecular_mdp_presets`, and `build_biomolecular_mdp_preset` to `crates/gmx-core/src/mdp.rs` (`0 .unwrap()`): 5 community-standard presets (`protein_ligand_em`, `protein_ligand_nvt`, `protein_ligand_npt`, `protein_ligand_md`, `membrane_npt`), all verified clean (`0 findings`) under `autotuner::lint_and_tune_mdp`, with fail-closed validation and NaN/non-positive parameter sanitization.
  - Added dedicated Rust integration matrix `crates/gmx-core/tests/scheduler_and_biomol_matrix.rs` (**8 integration tests**) covering Slurm & PBS script generation, directive injection guards, Slurm/PBS/SGE status & cancel command contracts, array job IDs, biomolecular preset contracts, and MDP Doctor cleanliness.
  - Aligned `paper/paper.md` with current modular architecture, daemon HTTP/1.1 hardening, Slurm/PBS batch generation, and biomolecular presets; strengthened `test_dynamol_studio_brand_and_joss_alignment` in `tests/test_frontend_themes_and_palettes.py` to verify zero dangling `[@Key]` citations against `paper/paper.bib`.
- **Independent Multi-Tier Promotion Gate**:
  - `cargo fmt --all -- --check`: **Passed**
  - `cargo test --workspace`: **117/117 passed** (`gmx-core` 58 + `hardening_matrix` 34 + `scheduler_and_biomol_matrix` 8 + `gmx-mcp` lib 1 + `gmx-studio-daemon` 10 + `mcp_contract_matrix` 6)
  - `cargo clippy --workspace --all-targets -- -D warnings`: **Passed** (0 warnings)
  - `npm test` (Vitest): **107/107 passed** (4 test files)
  - `npm run build` (`tsc && vite build`): **Passed** (0 errors, 2,291 modules, 5.38s)
  - `python -m unittest discover -s tests -p "test_*.py" -v`: **16/16 passed**
- **Next Milestone Queue**:
  - **Campaign B2**: `ai_bridge.rs` security & regression test expansion (DNS-pinning edge cases, redaction fuzzing, HITL diff patch boundary tests).
  - **Campaign C2**: Expose `list_biomolecular_mdp_presets` / `build_biomolecular_mdp_preset` & `build_pbs_script` in UI/RPC with matching Vitest + frontend contract tests.

---

## Run #6 — Campaign B2: `ai_bridge.rs` SSRF/UTF-8/Redaction Hardening & Security Integration Matrix
- **Date**: 2026-12-31
- **Baseline HEAD**: `2c70b51` (v0.5.0)
- **Execution Mode**: Direct orchestrator implementation (local `doubao` monthly quota exhausted; `codex` model config invalid)
- **Diagnosis**:
  - `crates/gmx-core/src/ai_bridge.rs` (780 lines) had 4 concrete hardening gaps:
    1. `stdout.truncate(MAX_AI_RESPONSE_BYTES)` risked panicking when byte offset `524_288` split a multi-byte UTF-8 character (e.g., Chinese diagnostic replies).
    2. `validate_openai_endpoint_url` split authority only on `'/'` (ignoring `'?'`/`'#'`), only blocked exact `localhost` (missing `localhost.` and `*.localhost`), and formatted bracketed IPv6 literals without brackets for `to_socket_addrs`; `is_forbidden_ssrf_ip` missed IPv4 benchmarking `198.18.0.0/15`, IPv6 documentation `2001:db8::/32`, NAT64 `64:ff9b::/96` wrapping forbidden IPv4, and deprecated IPv4-compatible `::/96`.
    3. `redact_sensitive_text` missed macOS `/Users/<USER>` paths and expanded token families (`gho_`, `github_pat_`, `xox[baprs]-`, AWS `AKIA...`).
    4. `run_openai_compatible_chat` inlined curl argument/stdin assembly with a `data-binary = @-` replace workaround, lacked a pure testable request-plan builder, and did not reject `\0` in `prompt` or `\r`/`\n` in `api_key`.
- **Implementation Summary**:
  - Added `truncate_utf8_safe` (`crates/gmx-core/src/ai_bridge.rs`, `0 .unwrap()`) walking back to `is_char_boundary` and wired it into `run_ai_cli_bridge`.
  - Expanded `redact_sensitive_text` to scrub macOS `/Users/<USER>` plus `gho_`, `github_pat_`, `xox[baprs]-`, and case-sensitive `AKIA[0-9A-Z]{16}` tokens while preserving scientific output.
  - Hardened `is_forbidden_ssrf_ip` (`198.18.0.0/15`, `2001:db8::/32`, `64:ff9b::/96` NAT64, `::/96` IPv4-compatible) and `validate_openai_endpoint_url` (authority split on `['/', '?', '#']`, control/whitespace rejection, RFC 6761 `localhost.`/`*.localhost` blocking, bracketed IPv6 resolution).
  - Extracted pure `CurlChatRequestPlan` + `build_openai_curl_request_plan` enforcing `--proto =https`, `--max-redirs 0`, `--max-filesize 2097152`, `--resolve` IPv4/bracketed-IPv6 pinning, API key isolation strictly in stdin `-K -` (never in argv), and rejecting `\r`/`\n`/`"`/`\` in `api_key` and `\0` in `prompt`.
  - Added dedicated Rust integration suite `crates/gmx-core/tests/ai_bridge_security_matrix.rs` (**9 integration tests**) covering UTF-8 truncation boundaries, expanded secret redaction, 27 forbidden + 5 public IPv4/IPv6/NAT64 SSRF cases, 18 URL smuggling/scheme/localhost/fail-closed rejections, IPv4/IPv6 literal validation, curl request-plan DNS pinning & secret isolation, malicious API key characters, HITL MDP diff size/path/>800-line fallback boundaries, and diagnostic prompt assembly.
- **Independent Multi-Tier Promotion Gate**:
  - `cargo fmt --all -- --check`: **Passed**
  - `cargo test --workspace`: **126/126 passed** (`gmx-core` 58 + `ai_bridge_security_matrix` 9 + `hardening_matrix` 34 + `scheduler_and_biomol_matrix` 8 + `gmx-mcp` lib 1 + `gmx-studio-daemon` 10 + `mcp_contract_matrix` 6)
  - `cargo clippy --workspace --all-targets -- -D warnings`: **Passed** (0 warnings)
  - `npm test` (Vitest): **107/107 passed** (4 test files)
  - `npm run build` (`tsc && vite build`): **Passed** (0 errors, 2,291 modules, 5.52s)
  - `python -m unittest discover -s tests -p "test_*.py" -v`: **16/16 passed** (`test_gmx_core_production_zero_unwrap` verified)
- **Next Milestone Queue**:
  - **Campaign C2**: Expose `list_biomolecular_mdp_presets` / `build_biomolecular_mdp_preset` & `build_pbs_script` in Rust RPC, MCP/Tauri bridge, and frontend UI with matching Vitest + architecture/contract tests.
  - **Campaign D1**: Publication plotting & scientific analysis hardening (`xvg.rs`, `edr.rs`, `PlotTab.tsx` modularization & regression coverage).

---

## Run #7 — Campaign C2: End-to-End Biomolecular MDP Presets & PBS Script RPC/Bridge/UI Wiring
- **Date**: 2026-12-31
- **Baseline HEAD**: `5059b4b` (v0.5.0)
- **Dispatched Agent**: `codex` (`D:\nodejs\codex.cmd`, v0.148.0, `gpt-5.6-luna`; auto-fallback to Git Bash on Windows sandbox `pwsh.exe` alias)
- **Diagnosis**:
  - Run #5 implemented `PbsJobConfig` / `build_pbs_script` (`targets.rs`) and 5 community-standard biomolecular `.mdp` presets (`list_biomolecular_mdp_presets` / `build_biomolecular_mdp_preset` in `mdp.rs`), but they were not yet exposed through `dispatch_studio_rpc`, the frontend TypeScript bridge, or the live editor UI.
- **Implementation Summary**:
  - Wired 3 new RPC commands in `crates/gmx-core/src/rpc.rs` (`0 .unwrap()`): `list_biomolecular_mdp_presets_cmd`, `build_biomolecular_mdp_preset_cmd`, and `build_pbs_script_cmd`.
  - Extended `BiomolPresetSummary` in `crates/gmx-core/src/mdp.rs` (`label`, `stage`, `default_nsteps`, `default_dt`, `recommended_tc_grps`) and added frontend wire-alias compatibility to `PbsJobConfig` in `crates/gmx-core/src/targets.rs` while preserving all existing Rust tests.
  - Added 3 async RPC roundtrip integration tests to `crates/gmx-core/tests/scheduler_and_biomol_matrix.rs` (8 → 11 tests).
  - Added `BiomolPresetSummary` & `PbsJobConfig` types in `src/types/gromacs.ts`, exported `listBiomolecularMdpPresets` / `buildBiomolecularMdpPreset` in `src/services/bridge/simulation.ts`, and exported `buildPbsScript` in `src/services/bridge/remoteAndAi.ts` with clean browser-preview fallbacks (all bridge modules well within `<= 550` line bounds).
  - Wired live biomolecular preset selector dropdown into `src/panels/CodeEditorPanel.tsx` using CSS theme variables (zero legacy `bg-slate-*`/`uppercase` classes), marking editor state dirty and logging via `onLog`.
  - Added `src/services/bridge/__tests__/biomolAndSchedulerBridge.test.ts` (3 Vitest tests covering browser-preview fallbacks for biomolecular presets, Slurm, and PBS script builders).
- **Independent Multi-Tier Promotion Gate**:
  - `cargo fmt --all -- --check`: **Passed**
  - `cargo test --workspace`: **129/129 passed** (`gmx-core` 58 + `ai_bridge_security_matrix` 9 + `hardening_matrix` 34 + `scheduler_and_biomol_matrix` 11 + `gmx-mcp` lib 1 + `gmx-studio-daemon` 10 + `mcp_contract_matrix` 6)
  - `cargo clippy --workspace --all-targets -- -D warnings`: **Passed** (0 warnings)
  - `npm test` (Vitest): **110/110 passed** (5 test files)
  - `npm run build` (`tsc && vite build`): **Passed** (0 errors, 2,291 modules, 5.18s)
  - `python -m unittest discover -s tests -p "test_*.py" -v`: **16/16 passed** (`test_gmx_core_production_zero_unwrap` & `test_frontend_rpc_commands_exist_in_rust_dispatcher` verified)
- **Next Milestone Queue**:
  - **Campaign D1**: Publication plotting & scientific analysis hardening (`xvg.rs`, `edr.rs`, `PlotTab.tsx` modularization & Vitest/Rust regression coverage).
  - **Campaign C3**: Wire PBS/Slurm batch script generator preview directly into `ServerChannelModal.tsx` / SSH profile workflow with live browser/desktop rendering QA.

---

## Run #8 — Campaign C3: `ServerChannelModal.tsx` Modularization & Live Slurm/PBS Batch Script Preview
- **Date**: 2026-12-31
- **Baseline HEAD**: `e91ba40` (v0.5.0)
- **Execution Mode**: Dispatched `codex` (`gpt-5.6-luna`), which hit its ChatGPT usage window limit mid-edit (resets 11:53 AM); orchestrator took over cleanly and completed full modularization, tests, and verification.
- **Diagnosis**:
  - `src/components/ServerChannelModal.tsx` was the **#1 largest remaining frontend monolith** (**946 lines**), combining Local/WSL2 configuration, multi-node SSH profile CRUD, remote directory/artifact pulling, scheduler status/cancel, and zero-download SSH daemon tunnel commands, while still lacking a live UI entry point for `buildSlurmScript` / `buildPbsScript`.
- **Implementation Summary**:
  - Slimmed `src/components/ServerChannelModal.tsx` from **946 lines** to **420 lines** (`-55.6%` LOC) by consolidating form state into `ServerChannelFormState` while preserving all 5 required contract identifiers (`probeRemoteCluster`, `pullRemoteArtifact`, `schedulerCancel`, `StrictHostKeyChecking=yes`, `buildSshDaemonTunnel`).
  - Extracted 4 focused production modules under `src/components/serverChannel/` (all `<= 380` lines):
    - `serverChannelHelpers.ts` (178 lines): `isAllowedPullArtifact`, `upsertSshProfile`, `removeSshProfile`, `buildExecutionTargetFromForm`, `buildDefaultSlurmJobConfig`, `buildDefaultPbsJobConfig`.
    - `LocalWslSection.tsx` (136 lines): Environment probe banner, Local/WSL2/SSH mode selector, error banner, and WSL2 config panel.
    - `SshProfileSection.tsx` (205 lines): Multi-node SSH profile CRUD bar, connection form, and SSH/cluster/file probe controls.
    - `SshClusterToolsSection.tsx` (312 lines): Remote artifact puller, scheduler status/cancel controls, **live Slurm (`#SBATCH`) / PBS (`#PBS`) batch script generator & copyable preview**, and zero-download SSH daemon tunnel generator.
  - Added 4 Vitest unit tests in `src/components/serverChannel/__tests__/serverChannelHelpers.test.ts` (140 lines) covering artifact extension & traversal filtering, Local/WSL2/SSH target validation, profile upsert/remove, and clamped Slurm/PBS job config builders.
  - Added `test_server_channel_modal_modularized` architecture guard in `tests/test_architecture_modularity.py` enforcing `ServerChannelModal.tsx <= 420` lines and every production submodule under `src/components/serverChannel/` `<= 380` lines.
- **Independent Multi-Tier Promotion Gate**:
  - `cargo fmt --all -- --check`: **Passed**
  - `cargo test --workspace`: **129/129 passed** (`gmx-core` 58 + `ai_bridge_security_matrix` 9 + `hardening_matrix` 34 + `scheduler_and_biomol_matrix` 11 + `gmx-mcp` lib 1 + `gmx-studio-daemon` 10 + `mcp_contract_matrix` 6)
  - `cargo clippy --workspace --all-targets -- -D warnings`: **Passed** (0 warnings)
  - `npm test` (Vitest): **114/114 passed** (6 test files)
  - `npm run build` (`tsc && vite build`): **Passed** (0 errors, 2,295 modules, 5.08s)
  - `python -m unittest discover -s tests -p "test_*.py" -v`: **17/17 passed** (`test_server_channel_modal_modularized` & `test_v030_live_monitor_ssh_and_14_mcp_tools` verified)
- **Next Milestone Queue**:
  - **Campaign D1**: Modularize `src/panels/XvgAnalyzerPanel.tsx` (769 lines) & harden `crates/gmx-core/src/xvg.rs` / `edr.rs` edge-case regression coverage.
  - **Campaign D2**: Modularize `src/tabs/McpStudioTab.tsx` (871 lines) or `src/panels/DualEngineEcosystemPanel.tsx` (871 lines) with Vitest & architecture guards.

---

## Run #9 — Campaign D1: `XvgAnalyzerPanel.tsx` Modularization, Safe Stats Loop & Publication Plot Regression Guard
- **Date**: 2026-12-31
- **Baseline HEAD**: `847d893` (v0.5.0)
- **Execution Mode**: Direct orchestrator implementation (`codex` ChatGPT usage window resets at 11:53 AM; local `doubao` monthly quota exhausted)
- **Diagnosis**:
  - `src/panels/XvgAnalyzerPanel.tsx` (**770 lines**) mixed workspace file loading, zoomed equilibrium statistics, ECharts option assembly, offscreen 600 DPI PNG / editable SVG export, toolbar chips, statistics strip, and the floating publication controls drawer.
  - Concrete runtime hazard found at lines 155–156: `Math.min(...ys)` / `Math.max(...ys)` risked V8 call-stack overflow on large trajectory/XVG arrays.
- **Implementation Summary**:
  - Slimmed `src/panels/XvgAnalyzerPanel.tsx` from **770 lines** to **367 lines** (`-52.3%` LOC) while preserving all 10 publication plotting contract identifiers (`renderToSVGString`, `pixelRatio: 4`, `fontWeight: 700`, `borderWidth: 1.8`, `reverseX`, `reverseY`, `FloatingPlotCard`, `buildStatsCsv`, `buildStatsLatexTable`, `buildStatsWordThreeLineHtml`).
  - Extracted 3 focused production modules under `src/panels/xvgAnalyzer/` (all `<= 380` lines, zero legacy `bg-slate-*` / `uppercase` classes):
    - `xvgPlotHelpers.ts` (376 lines): `joinPath`, `formatZoomRangeLabel`, `computeZoomedSeriesStats` (explicit `for`-loop min/max + NaN/Infinity filtering), `buildXvgChartOption`, `resolveOffscreenChartSize`, `withOffscreenChartContainer`, `triggerDataUrlDownload`, `pickJsonFileText`, and `TRANSPARENT_CHECKERBOARD_STYLE`.
    - `XvgToolbar.tsx` (129 lines): Workspace XVG/EDR/CSV file chips, open/controls/clear actions, SVG & 600 DPI PNG export triggers.
    - `XvgStatsAndControls.tsx` (227 lines): `XvgStatsStrip` live equilibrium statistics bar and `XvgControlsDrawer` (theme preset, scientific palette, axis/reverse-axis toggles, 1:1 physical print size, `ecofig.style.v1` JSON import/export, CSV/LaTeX/Word three-line table exports).
  - Added 7 Vitest unit tests in `src/panels/xvgAnalyzer/__tests__/xvgPlotHelpers.test.ts` (142 lines), including a **150,000-point trajectory stress test** verifying zero stack overflow, NaN/Infinity filtering, multi-file series prefixing & palette wrapping, ECharts option overrides (`fontWeight: 700`, `borderWidth: 1.8`, reverse axes, `transparent_ink`, `includeDataZoom`), and offscreen PNG/SVG print sizing.
  - Added `test_xvg_analyzer_panel_modularized` in `tests/test_architecture_modularity.py` enforcing `XvgAnalyzerPanel.tsx <= 380` lines, all production submodules `<= 380` lines, and zero `Math.min(...` / `Math.max(...` spread calls.
- **Independent Multi-Tier Promotion Gate**:
  - `npm test` (Vitest): **121/121 passed** (7 test files, +7 new tests)
  - `npm run build` (`tsc && vite build`): **Passed** (0 errors, 2,298 modules, 5.11s)
  - `python -m unittest discover -s tests -p "test_*.py" -v`: **18/18 passed** (`test_xvg_analyzer_panel_modularized` & `test_publication_plotting_palettes_presets_and_exports` verified)
  - `cargo fmt --all -- --check`: **Passed**
  - `cargo test --workspace`: **129/129 passed** (`gmx-core` 58 + `ai_bridge_security_matrix` 9 + `hardening_matrix` 34 + `scheduler_and_biomol_matrix` 11 + `gmx-mcp` lib 1 + `gmx-studio-daemon` 10 + `mcp_contract_matrix` 6)
  - `cargo clippy --workspace --all-targets -- -D warnings`: **Passed** (0 warnings)
- **Next Milestone Queue**:
  - **Campaign D2**: Modularize `src/tabs/McpStudioTab.tsx` (871 lines) or `src/panels/DualEngineEcosystemPanel.tsx` (871 lines) with Vitest & architecture guards (re-engaging `codex` `gpt-5.6-luna` once the 11:53 AM window resets).
  - **Campaign D3**: Harden `crates/gmx-core/src/xvg.rs` / `edr.rs` edge-case regression coverage (malformed Grace directives, mixed precision, huge-file streaming bounds).

---

## Run #10 — Campaign D2: `McpStudioTab.tsx` Modularization, Pure Telemetry/Report Helpers & Architecture Guard
- **Date**: 2026-12-31
- **Baseline HEAD**: `b22a6a0` (v0.5.0)
- **Execution Mode**: Direct orchestrator implementation (serial execution with zero background write conflicts)
- **Diagnosis**:
  - `src/tabs/McpStudioTab.tsx` (**872 lines**) was tied as the largest remaining frontend monolith, coupling mode switching, quick diagnostic triggers, HITL unified diff & command approval cards, Zero-Key Prompt Handoff, Local AI CLI bridge + SSRF-guarded HTTPS endpoint config, and the 22-tool External MCP Studio view in a single component.
- **Implementation Summary**:
  - Slimmed `src/tabs/McpStudioTab.tsx` from **872 lines** to **368 lines** (`-57.8%` LOC) while preserving every contract identifier checked by `tests/test_frontend_themes_and_palettes.py` (`list_gromacs_jobs`, `generate_scientific_report`, `prompt_handoff`, `cli_bridge`, `mcp_tools`, `buildMdpDiffProposal`, `外部 MCP (22 工具)`, all 22 MCP tool cards, and zero `dangerouslySetInnerHTML`).
  - Extracted 6 focused production modules under `src/tabs/mcpStudio/` (all `<= 380` lines, zero legacy `bg-slate-*` / `uppercase` classes):
    - `mcpStudioHelpers.ts` (99 lines): `MCP_TOOLS_CATALOG`, `joinWorkspaceFile`, `pickDefaultLogFile`, `pickDefaultMdpFile`, `formatTelemetrySummary`, `buildDiagnosticReportMarkdown`, `classifyDiffLineTone`.
    - `McpStudioHeader.tsx` (132 lines): Mode switcher bar (`prompt_handoff` / `cli_bridge` / `mcp_tools`) and quick diagnostic trigger toolbar.
    - `PendingApprovalsSection.tsx` (140 lines): HITL MDP unified diff approval panel and AI-suggested command preview panel.
    - `PromptHandoffSection.tsx` (118 lines): Zero-Key Prompt Handoff inputs, sanitized Markdown prompt viewer/copy, and external AI reply capture.
    - `CliBridgeSection.tsx` (227 lines): Local AI CLI PATH detector, provider selector, setup guide, SSRF-guarded OpenAI-compatible HTTPS endpoint config, and plain-text response viewer.
    - `McpToolsSection.tsx` (93 lines): 22-tool External MCP grid and copyable `mcpServers` JSON snippet.
  - Added 6 Vitest unit tests in `src/tabs/mcpStudio/__tests__/mcpStudioHelpers.test.ts` (135 lines) covering 22-tool catalog uniqueness/parity, Windows/POSIX path joining, default log/MDP fallback selection, MD telemetry summary formatting (with/without alerts & null fields), Markdown diagnostic report generation, and unified diff tone classification (`+++`/`---` vs `+`/`-`/`@@`).
  - Added `test_mcp_studio_tab_modularized` in `tests/test_architecture_modularity.py` enforcing `McpStudioTab.tsx <= 380` lines and every production submodule under `src/tabs/mcpStudio/` `<= 380` lines.
- **Independent Multi-Tier Promotion Gate**:
  - `npm test` (Vitest): **127/127 passed** (8 test files, +6 new tests)
  - `npm run build` (`tsc && vite build`): **Passed** (0 errors, 2,304 modules, 5.26s)
  - `python -m unittest discover -s tests -p "test_*.py" -v`: **19/19 passed** (`test_mcp_studio_tab_modularized` & `test_v030_live_monitor_ssh_and_14_mcp_tools` verified)
  - `cargo fmt --all -- --check`: **Passed**
  - `cargo test --workspace`: **129/129 passed** (`gmx-core` 58 + `ai_bridge_security_matrix` 9 + `hardening_matrix` 34 + `scheduler_and_biomol_matrix` 11 + `gmx-mcp` lib 1 + `gmx-studio-daemon` 10 + `mcp_contract_matrix` 6)
  - `cargo clippy --workspace --all-targets -- -D warnings`: **Passed** (0 warnings)
- **Next Milestone Queue**:
  - **Campaign D3**: Modularize `src/panels/DualEngineEcosystemPanel.tsx` (871 lines — now the single largest remaining frontend component) with Vitest & architecture guard.
  - **Campaign D4**: Harden `crates/gmx-core/src/xvg.rs` / `edr.rs` edge-case regression coverage (malformed Grace directives, mixed precision, huge-file streaming bounds).

---

## Run #11 — Campaign D3: `DualEngineEcosystemPanel.tsx` Modularization, Pure Payload Builders & Architecture Guard
- **Date**: 2026-12-31
- **Baseline HEAD**: `940fe4d` (v0.5.0)
- **Execution Mode**: Direct orchestrator implementation (serial execution with zero background write conflicts)
- **Diagnosis**:
  - `src/panels/DualEngineEcosystemPanel.tsx` (**872 lines**, 29 `useState` hooks) was the single largest remaining frontend component, combining dual-engine GROMACS/DynaMol MD adapter forms, RunBundle/Cloud-Ops-Muse export, Equilibration Gatekeeper verdict UI, OPV post-processing & MolForge→DynaMol pipeline controls, 3 workflow templates, and MolNova 600 DPI 3D handoff in one file.
- **Implementation Summary**:
  - Slimmed `src/panels/DualEngineEcosystemPanel.tsx` from **872 lines** to **367 lines** (`-57.9%` LOC) by consolidating 22 form state fields into a typed `DualEngineFormState` (`DEFAULT_DUAL_ENGINE_FORM` + `patchForm`) while preserving all 5 contract identifiers checked by `tests/test_frontend_themes_and_palettes.py` (`dynamol.run_bundle.v1`, `molnova.scene.v1`, `opv.qc_couplings.v1`, `buildMolforgePipeline`, `Equilibration Gatekeeper`).
  - Extracted 4 focused production modules under `src/panels/dualEngine/` (all `<= 380` lines, zero legacy `bg-slate-*` / `uppercase` classes):
    - `dualEngineHelpers.ts` (160 lines): `SectionKey`, `DualEngineFormState`, `DEFAULT_DUAL_ENGINE_FORM`, `parseEvapTemplates`, `joinWorkspaceLogPath`, `resolveOpvOutDir`, `buildDualEngineMdRequest`, `buildRunBundleRequest`, `buildMolnovaSceneRequest`, `resolveDefaultWorkspaceFiles`.
    - `DualEngineAdapterSection.tsx` (233 lines): Engine switcher (`gromacs` / `dynamol`), inputs, OPV SA evaporation dual-engine comparison & `--evap-z` controls, RunBundle export, Dry-Run, Launch, and Cloud-Ops-Muse script export.
    - `WorkflowGateSection.tsx` (206 lines): Physical Equilibration Gatekeeper form & verdict card, OPV morphology/transport post-processing + MolForge→DynaMol pipeline preview + CSV plot triggers, and 3 reproducible OPV workflow template cards.
    - `MolnovaHandoffSection.tsx` (122 lines): MolNova 600 DPI 3D scene handoff form, 3 launch modes (`json_only`, `interactive`, `headless_png`), and formatted `molnova.scene.v1` JSON preview.
  - Added 7 Vitest unit tests in `src/panels/dualEngine/__tests__/dualEngineHelpers.test.ts` (170 lines) covering evaporation template parsing, Windows/POSIX workspace log path joining, DynaMol CUDA+evaporation vs GROMACS CPU payload assembly, RunBundle & MolNova blank-field normalization, OPV output dir mapping, and default workspace file resolution (preferring `jsonl_files` over `log_files`).
  - Added `test_dual_engine_ecosystem_panel_modularized` in `tests/test_architecture_modularity.py` enforcing `DualEngineEcosystemPanel.tsx <= 380` lines and every production submodule under `src/panels/dualEngine/` `<= 380` lines.
- **Independent Multi-Tier Promotion Gate**:
  - `npm test` (Vitest): **134/134 passed** (9 test files, +7 new tests)
  - `npm run build` (`tsc && vite build`): **Passed** (0 errors, 2,308 modules, 5.25s)
  - `python -m unittest discover -s tests -p "test_*.py" -v`: **20/20 passed** (`test_dual_engine_ecosystem_panel_modularized` & `test_v030_live_monitor_ssh_and_14_mcp_tools` verified)
  - `cargo fmt --all -- --check`: **Passed**
  - `cargo test --workspace`: **129/129 passed** (`gmx-core` 58 + `ai_bridge_security_matrix` 9 + `hardening_matrix` 34 + `scheduler_and_biomol_matrix` 11 + `gmx-mcp` lib 1 + `gmx-studio-daemon` 10 + `mcp_contract_matrix` 6)
  - `cargo clippy --workspace --all-targets -- -D warnings`: **Passed** (0 warnings)
- **Next Milestone Queue**:
  - **Campaign D4**: Harden `crates/gmx-core/src/xvg.rs` / `edr.rs` edge-case regression coverage (malformed Grace directives, mixed precision, huge-file streaming bounds).
  - **Campaign D5**: Audit next largest remaining frontend panels (`LiveMonitorPanel.tsx`, `StructureTab.tsx`, `TrajectoryTab.tsx`) and apply modularization + Vitest guards where beneficial.

---

## Run #12 — Campaign D4: `xvg.rs` & `edr.rs` Scientific Parser Hardening & Edge-Case Regression Matrix
- **Date**: 2026-12-31
- **Baseline HEAD**: `fac0b88` (v0.5.0)
- **Execution Mode**: Direct orchestrator implementation (local `codex` busy on unrelated `wavecraft` workspace; avoided concurrent Windows CPU/RAM contention)
- **Diagnosis**:
  - Deep audit of `crates/gmx-core/src/xvg.rs` and `crates/gmx-core/src/edr.rs` surfaced **5 real scientific parser & durability defects**:
    1. **Index-out-of-bounds panic in `parse_csv_as_xvg`**: when row 0 had `NaN`/`Inf` in column 1 followed by a valid number in column 2, `if cols.len() <= idx { cols.push(Vec::new()); }` pushed only 1 vector and panicked indexing `cols[idx]`.
    2. **Silent column-shift corruption in `parse_xvg_file`**: filtering out `NaN`/`Inf` into a flat `Vec<f64>` caused subsequent finite columns on the same row to shift left into earlier series.
    3. **Grace directive bugs**: `@ subtitle "..."` matched `"title"` and overwrote `@ title "..."`; `@ sN legend "..."` pushed sequentially instead of indexing by `N`, mislabeling out-of-order or sparse series.
    4. **Endpoint loss on downsampling**: `step_by(step)` in both `xvg.rs` and `edr.rs` could drop the final converged timestamp (`end_time_ps`).
    5. **EDR durability & OOM bounds**: `parse_edr_with_summary` lacked a `MAX_EDR_POINTS_RAW` cap; `write_enx_v5_edr` did not check `terms.len() <= MAX_EDR_TERMS` and created/partially wrote files on disk before validating frame widths.
- **Implementation Summary**:
  - Hardened `crates/gmx-core/src/xvg.rs` (zero `.unwrap()` in production code):
    - Fixed `parse_csv_as_xvg` and `parse_xvg_file` to preserve exact column alignment via `while cols.len() <= idx` and per-column finite checks (eliminating both the leading-`NaN` panic and silent column shifting).
    - Added whole-directive `is_grace_directive` and indexed `parse_grace_series_legend` backed by `BTreeMap<usize, String>` so `@ subtitle` never overwrites `@ title` and out-of-order/sparse `sN` legends bind to exact series indices.
    - Added shared `pub(crate) fn downsample_points` preserving both first and final endpoints while strictly honoring the `cap` budget.
  - Hardened `crates/gmx-core/src/edr.rs` (zero `.unwrap()` in production code):
    - Added `MAX_EDR_POINTS_RAW = 2_000_000` guard and reused `crate::xvg::downsample_points` so downsampled EDR traces retain `end_time_ps`.
    - Enforced `terms.len() <= MAX_EDR_TERMS` and pre-validated all frame widths before `File::create(path)` in `write_enx_v5_edr` so invalid writes never leave partial corrupt `.edr` files on disk.
  - Added 12 integration tests in `crates/gmx-core/tests/xvg_edr_hardening_matrix.rs` covering Grace `@ subtitle` / malformed directives, out-of-order & sparse `sN` legends, `NaN`/`Inf` column alignment, UTF-16LE BOM + CRLF, leading-`NaN` CSV panic guard, `ecofig` typographic labels, EDR v1 legacy decoding, auxiliary `fr_nre == 0` histogram frames, EDR `NaN`/`Inf` filtering, writer pre-validation bounds, and endpoint-preserving downsampling.
- **Independent Multi-Tier Promotion Gate**:
  - `cargo fmt --all -- --check`: **Passed**
  - `cargo test --workspace`: **141/141 passed** (`gmx-core` 58 + `ai_bridge_security_matrix` 9 + `hardening_matrix` 34 + `scheduler_and_biomol_matrix` 11 + `xvg_edr_hardening_matrix` 12 + `gmx-mcp` lib 1 + `gmx-studio-daemon` 10 + `mcp_contract_matrix` 6; **+12 new tests**)
  - `cargo clippy --workspace --all-targets -- -D warnings`: **Passed** (0 warnings)
  - `npm test` (Vitest): **134/134 passed** (9 test files)
  - `npm run build` (`tsc && vite build`): **Passed** (0 errors, 2,308 modules, 6.03s)
  - `python -m unittest discover -s tests -p "test_*.py" -v`: **20/20 passed** (`test_gmx_core_production_zero_unwrap` verified)
- **Next Milestone Queue**:
  - **Campaign D5**: Audit next largest remaining frontend panels (`LiveMonitorPanel.tsx`, `StructureTab.tsx`, `TrajectoryTab.tsx`) and apply modularization + Vitest + architecture guards where beneficial.
  - **Campaign D6**: Harden `crates/gmx-core/src/xtc.rs` & `dmtj.rs` streaming/PBC/unwrapping edge-case regression matrix.

---

## Run #13 — Campaign D5: `LiveMonitorPanel.tsx` Modularization, Pure Telemetry/Chart Helpers & Architecture Guard
- **Date**: 2026-12-31
- **Baseline HEAD**: `40c54ec` (v0.5.0)
- **Execution Mode**: Direct orchestrator implementation (serial execution with zero background write conflicts)
- **Diagnosis**:
  - `src/panels/LiveMonitorPanel.tsx` (**617 lines**) was the single largest remaining frontend component, combining incremental local/SSH telemetry polling, sliding-window merging, health-status & alert classification, KPI dashboard rendering, ECharts real-time trend option building, and checkpoint resume command preview in one file.
- **Implementation Summary**:
  - Slimmed `src/panels/LiveMonitorPanel.tsx` from **617 lines** to **271 lines** (`-56.1%` LOC) while preserving all 4 contract identifiers checked by `tests/test_frontend_themes_and_palettes.py` (`readMdTelemetry`, `tailRemoteLog`, `buildResumeMdrun`, `CRITICAL`) and keeping zero legacy `bg-slate-*` / `uppercase` classes.
  - Extracted 4 focused production modules under `src/panels/liveMonitor/` (all `<= 380` lines):
    - `liveMonitorHelpers.ts` (163 lines): `MetricKey`, `METRIC_META`, `MAX_WINDOW_POINTS`, `fmtVal`, `getAvailableTelemetryFiles`, `pickDefaultTelemetryLog`, `buildRemoteLogPath`, `buildLocalLogPath`, `deriveResumeDeffnm`, `mergeTelemetryWindow`, `summarizeMonitorHealth`, `extractMetricSeriesData`, `buildLiveTrendChartOption`.
    - `LiveMonitorToolbar.tsx` (117 lines): Log/JSONL selector, target temperature input, live polling toggle, manual refresh, reset-and-read, and checkpoint resume trigger.
    - `LiveMonitorAlertsAndKpis.tsx` (202 lines): Collapsible CRITICAL/WARNING alert banner, error notice, and 6-card real-time MD telemetry KPI strip.
    - `ResumeCommandCard.tsx` (67 lines): Checkpoint (`-cpi -append`) resume command preview with copy and HITL confirm-execute controls.
  - Added 8 Vitest unit tests in `src/panels/liveMonitor/__tests__/liveMonitorHelpers.test.ts` (175 lines) covering numeric/scientific formatting, `telemetry.jsonl` priority over `md.log`, remote/local path resolution, resume `deffnm` derivation, sliding-window reset & 400-point capping, health verdict transitions (`CRITICAL` / `WARNING` / `finished` / `healthy`), metric series filtering, and ECharts option generation in dark/white canvas modes.
  - Added `test_live_monitor_panel_modularized` in `tests/test_architecture_modularity.py` enforcing `LiveMonitorPanel.tsx <= 280` lines and every production submodule under `src/panels/liveMonitor/` `<= 380` lines.
- **Independent Multi-Tier Promotion Gate**:
  - `npm test` (Vitest): **142/142 passed** (10 test files, **+8 new tests**)
  - `npm run build` (`tsc && vite build`): **Passed** (0 errors, 2,312 modules, 6.50s)
  - `python -m unittest discover -s tests -p "test_*.py" -v`: **21/21 passed** (`test_live_monitor_panel_modularized` & `test_v030_live_monitor_ssh_and_14_mcp_tools` verified)
  - `cargo fmt --all -- --check`: **Passed**
  - `cargo test --workspace`: **141/141 passed** (`gmx-core` 58 + `ai_bridge_security_matrix` 9 + `hardening_matrix` 34 + `scheduler_and_biomol_matrix` 11 + `xvg_edr_hardening_matrix` 12 + `gmx-mcp` lib 1 + `gmx-studio-daemon` 10 + `mcp_contract_matrix` 6)
  - `cargo clippy --workspace --all-targets -- -D warnings`: **Passed** (0 warnings)
- **Next Milestone Queue**:
  - **Campaign D6**: Modularize `src/panels/HardwareTunerPanel.tsx` (608 lines — now the #1 largest remaining frontend component) with Vitest & architecture guard.
  - **Campaign D7**: Harden `crates/gmx-core/src/xtc.rs` & `dmtj.rs` streaming/PBC/unwrapping edge-case regression matrix.

---

## Run #14 — Campaign D6: `HardwareTunerPanel.tsx` Modularization, Pure Hardware/MDP Helpers & Architecture Guard
- **Date**: 2026-12-31
- **Baseline HEAD**: `4d15cf6` (v0.5.0)
- **Execution Mode**: Direct orchestrator implementation (serial execution with zero background write conflicts; local `codex`/`agy` usage/credits exhausted in prior runs)
- **Diagnosis**:
  - `src/panels/HardwareTunerPanel.tsx` (**609 lines**) was the single largest remaining frontend component, combining host GPU & Blackwell `sm_120` PTX pre-flight probing, MDP Performance Doctor auditing/patching, 20 ps micro-benchmarking, single-GPU `-pinoffset` dual-job concurrency planning, binary CRLF integrity scanning, smart `.cpt` resume, and Windows NVMe scratch staging script export in one monolith.
- **Implementation Summary**:
  - Slimmed `src/panels/HardwareTunerPanel.tsx` from **609 lines** to **244 lines** (`-59.9%` LOC) while preserving all 3 contract identifiers checked by `tests/test_frontend_themes_and_palettes.py` (`sm_120`, `pinoffset`, `GMX_CUDA_GRAPH`) and maintaining zero legacy `bg-slate-*` / `uppercase` classes.
  - Extracted 5 focused production modules under `src/panels/hardwareTuner/` (all `<= 130` lines):
    - `hardwareTunerHelpers.ts` (80 lines): `SAMPLE_LEGACY_MDP`, `joinWorkspacePath`, `resolveHardwareDefaults`, `describeSm120Status`, `formatRecommendedMdrunCommand`, `buildScratchFilename`, `normalizePositiveNumber`.
    - `HardwareAuditSection.tsx` (94 lines): Host GPU & Blackwell `sm_120` PTX pre-flight header, `gmx` path input, 4-card hardware telemetry strip, and alert list.
    - `MdpDoctorSection.tsx` (121 lines): Workspace `.mdp` loader, source textarea, speedup/stage summary, findings list, patch/open-editor buttons, and recommended `mdrun` parameter preview.
    - `BenchmarkAndConcurrencySection.tsx` (129 lines): 20 ps micro-benchmark form and single-GPU `-pinoffset` dual-job concurrency calculator with VRAM/temperature guard banner.
    - `WindowsGuardrailsSection.tsx` (104 lines): Binary CRLF integrity scanner + report banner, smart `.cpt` resume controls for GROMACS/DynaMol, and NVMe Scratch `.ps1` exporter.
  - Added 7 Vitest unit tests in `src/panels/hardwareTuner/__tests__/hardwareTunerHelpers.test.ts` (131 lines) covering Windows/POSIX workspace path joining, hardware default fallbacks, Blackwell `sm_120` PTX status classification, `GMX_CUDA_GRAPH` command formatting, scratch script naming, positive numeric input guards, and `SAMPLE_LEGACY_MDP` bottleneck directives.
  - Added `test_hardware_tuner_panel_modularized` in `tests/test_architecture_modularity.py` enforcing `HardwareTunerPanel.tsx <= 260` lines and every production submodule under `src/panels/hardwareTuner/` `<= 260` lines.
- **Independent Multi-Tier Promotion Gate**:
  - `npm test` (Vitest): **149/149 passed** (11 test files, **+7 new tests**)
  - `npm run build` (`tsc && vite build`): **Passed** (0 errors, 2,317 modules, 6.82s)
  - `python -m unittest discover -s tests -p "test_*.py" -v`: **22/22 passed** (`test_hardware_tuner_panel_modularized` & `test_v030_live_monitor_ssh_and_14_mcp_tools` verified)
  - `cargo fmt --all -- --check`: **Passed**
  - `cargo test --workspace`: **141/141 passed** (`gmx-core` 58 + `ai_bridge_security_matrix` 9 + `hardening_matrix` 34 + `scheduler_and_biomol_matrix` 11 + `xvg_edr_hardening_matrix` 12 + `gmx-mcp` lib 1 + `gmx-studio-daemon` 10 + `mcp_contract_matrix` 6)
  - `cargo clippy --workspace --all-targets -- -D warnings`: **Passed** (0 warnings)
- **Next Milestone Queue**:
  - **Campaign D7**: Harden `crates/gmx-core/src/xtc.rs` & `dmtj.rs` streaming/PBC/unwrapping edge-case regression matrix.
  - **Campaign D8**: Modularize `src/tabs/StructureTab.tsx` (573 lines — now the #1 largest remaining frontend component) with Vitest & architecture guard.

---

## Run #15 — Campaign D7: `xtc.rs` & `dmtj.rs` Streaming, Triclinic PBC Unwrapping, Bounds & Cache Hardening + 10-Test Regression Matrix
- **Date**: 2026-12-31
- **Baseline HEAD**: `46616bd` (v0.5.0)
- **Execution Mode**: Direct orchestrator implementation (serial execution with zero background write conflicts)
- **Diagnosis**:
  - Full audit of `crates/gmx-core/src/xtc.rs` and `crates/gmx-core/src/dmtj.rs` uncovered 5 silent data-integrity and resource-accounting defects:
    1. `xtc.rs::unwrap_pbc_spans_angstrom` checked `ax <= 2.0 || by <= 2.0 || cz <= 2.0`, which misses `NaN`/`Inf` in triclinic box vectors (`NaN <= 2.0` evaluates `false`) and did not skip non-finite atom coordinates, risking NaN poisoning of finite atoms during PBC unwrapping.
    2. `xtc.rs::get_frame_binary` computed `z_min_a` / `z_max_a` **before** `unwrap_pbc_spans_angstrom`, leaving GMXF binary packet header Z-bounds stale whenever unwrapping shifted wrapped atoms across the Z periodic boundary.
    3. `xtc.rs::scan_or_load_xtc_index` did not validate `time_ps.is_finite()`, allowing corrupted `NaN`/`Inf` timestamps in frame 0 to leak into `XtcTrajectorySummary` JSON serialization.
    4. `xtc.rs::get_frame_binary` did not subtract previous entry bytes or deduplicate `cache_order` on concurrent cache-miss overwrite of an identical `FrameCacheKey`, leaking `cache_bytes`.
    5. `dmtj.rs::scan_dmtj_index` did not validate finiteness of the 6 `f64` cell components during header scanning, and `write_dmtj_v2_trajectory` did not pre-validate empty frames, non-finite cell parameters, `MAX_XTC_ATOMS`, or non-finite coordinates before `File::create(path)` (leaving corrupt partial files on disk on error).
- **Implementation Summary**:
  - Hardened `crates/gmx-core/src/xtc.rs` (zero `.unwrap()`, Rust 1.99 Clippy clean):
    - Added `!time_ps.is_finite()` validation in `scan_or_load_xtc_index` (rejects frame 0 with `XTC 首帧参数校验失败`; cleanly stops before corrupted trailing frames).
    - Hardened `unwrap_pbc_spans_angstrom` to bail out on any non-finite component in `box9_a` and skip non-finite target/reference coordinates.
    - Recomputed `z_min_a` / `z_max_a` post-unwrap in `get_frame_binary` using `coords_a.as_chunks::<3>().0` with finite guard fallback to `0.0`.
    - Deduplicated `cache_map` and `cache_order` before eviction/insertion in `get_frame_binary` so `cache_bytes` stays exact under concurrent cache misses.
  - Hardened `crates/gmx-core/src/dmtj.rs`:
    - Added `cell_finite` validation in `scan_dmtj_index` (rejects corrupted frame 0 cell parameters; cleanly recovers preceding valid frames on trailing corruption).
    - Added atomic pre-validation in `write_dmtj_v2_trajectory` before `File::create(path)` for empty frame lists, non-finite cell components, `MAX_XTC_ATOMS` overflow, and non-finite atom coordinates (preserving `hardening_matrix.rs::dmtj_rejects_nan_timestamp_frame` fixture compatibility intact).
  - Created `crates/gmx-core/tests/xtc_dmtj_hardening_matrix.rs` (**10 new integration tests**) covering: small uncompressed (4/9 atoms) vs 3DF-compressed (10 atoms) XTC streaming, triclinic PBC unwrapping & GMXF Z-bound synchronization, non-finite box-vector NaN-poisoning guard, truncated trailing frame recovery, bad magic / tiny file / NaN frame-0 timestamp rejection, registry OOB / close / `MAX_OPEN_SESSIONS` eviction, atomic DMTJ writer pre-validation, variable evaporation down to 0 atoms (`flags & 4` + finite Z), DMTJ NaN cell & truncated tail recovery, and DMTJ v1 NaN coord / v2 negative span decode rejection.
- **Independent Multi-Tier Promotion Gate**:
  - `cargo fmt --all -- --check`: **Passed**
  - `cargo test --workspace`: **151/151 passed** (`gmx-core` 58 + `ai_bridge_security_matrix` 9 + `hardening_matrix` 34 + `scheduler_and_biomol_matrix` 11 + `xtc_dmtj_hardening_matrix` 10 + `xvg_edr_hardening_matrix` 12 + `gmx-mcp` lib 1 + `gmx-studio-daemon` 10 + `mcp_contract_matrix` 6; **+10 new tests**)
  - `cargo clippy --workspace --all-targets -- -D warnings`: **Passed** (0 warnings)
  - `npm test` (Vitest): **149/149 passed** (11 test files)
  - `npm run build` (`tsc && vite build`): **Passed** (0 errors, 2,317 modules, 10.03s)
  - `python -m unittest discover -s tests -p "test_*.py" -v`: **22/22 passed** (`test_gmx_core_production_zero_unwrap` verified)
- **Next Milestone Queue**:
  - **Release Checkpoint (Pending User Confirmation)**: Campaign D7 deep-dive is complete (local `main` ahead 16 commits); awaiting user confirmation on release version (`v0.6.0` vs `v0.5.1`) before any version bump, `git push`, or GitHub Release.
  - **Campaign D8**: Modularize `src/tabs/StructureTab.tsx` (573 lines — #1 largest remaining frontend component) with Vitest & architecture guard.

---

## Run #16 — Campaign D8: `StructureTab.tsx` Modularization, Pure Structure/CLI Helpers & Architecture Guard
- **Date**: 2027-01-01
- **Baseline HEAD**: `87233cd` (v0.5.0)
- **Execution Mode**: Direct orchestrator implementation (local `codex` busy on another workspace; serial execution avoids CPU/RAM contention and write conflicts)
- **Diagnosis**:
  - `src/tabs/StructureTab.tsx` (**574 lines**) was the single largest remaining frontend component, combining 13 GROMACS/Packmol tool presets, CLI tokenization and workspace path joining, command preview & Packmol stdin loading, directive-safe `.itp` topology merging, pure-Rust topology preflight & net-charge auditing, and `md.log`/`em.log` scientific convergence validation in one monolith.
- **Implementation Summary**:
  - Slimmed `src/tabs/StructureTab.tsx` from **574 lines** to **226 lines** (`-60.6%` LOC) while preserving all 3 contract identifiers checked by `tests/test_frontend_themes_and_palettes.py` (`integrateItpIntoTop`, `auditTopologyPreflight`, `tokenizeCliArgs`), re-exporting `joinWorkspacePath` & `tokenizeCliArgs`, and maintaining zero legacy `bg-slate-*` / `uppercase` classes.
  - Extracted 5 focused production modules under `src/tabs/structure/` (all `<= 165` lines):
    - `structureHelpers.ts` (143 lines): `ToolPreset`, `STRUCTURE_TOOLS` (13 presets), `joinWorkspacePath`, `tokenizeCliArgs`, `defaultStdinForTool`, `buildStructureCommandSpec`, `formatCommandPreview`, `parseDefinesList`, `resolveGroValidationTarget`, `resolveValidationTone`.
    - `StructureToolboxSection.tsx` (164 lines): Header with OPV demo seed button & `gmx` path input, 13-tool preset grid, file/arg/stdin controls, live command preview, and Run / 3D Preview / GRO Validation actions.
    - `ItpMergerSection.tsx` (94 lines): Directive-safe external `.itp` merger form and editor inspection trigger.
    - `TopologyAuditSection.tsx` (129 lines): Pure-Rust topology preflight, net-charge, directive-order, and counter-ion audit card.
    - `LogValidationSection.tsx` (61 lines): Scientific log convergence check & color-coded `ValidationResult` banner.
  - Added 8 Vitest unit tests in `src/tabs/structure/__tests__/structureHelpers.test.ts` (111 lines) covering all 13 tool presets, Windows/POSIX/UNC path joining, quoted/escaped CLI tokenization, interactive tool default stdin, `gmx` and `packmol` command specs & preview formatting, `-D` preprocessor define parsing, GRO target resolution, and status tones.
  - Added `test_structure_tab_modularized` in `tests/test_architecture_modularity.py` enforcing `StructureTab.tsx <= 240` lines and every production submodule under `src/tabs/structure/` `<= 220` lines.
- **Independent Multi-Tier Promotion Gate**:
  - `npm test` (Vitest): **157/157 passed** (12 test files, **+8 new tests**)
  - `npm run build` (`tsc && vite build`): **Passed** (0 errors, 2,322 modules, 16.04s)
  - `python -m unittest discover -s tests -p "test_*.py" -v`: **23/23 passed** (`test_structure_tab_modularized` & `test_3d_viewport_licorice_labels_and_tauri_bridge_fix` verified)
  - `cargo fmt --all -- --check`: **Passed**
  - `cargo test --workspace`: **151/151 passed**
  - `cargo clippy --workspace --all-targets -- -D warnings`: **Passed** (0 warnings)
- **Next Milestone Queue**:
  - **Release Checkpoint (Pending User Confirmation)**: Local `main` is ahead 17 commits (Campaigns A1–D8 complete); awaiting explicit user confirmation on release version (`v0.6.0` vs `v0.5.1`) before any version bump, `git push`, or GitHub Release.
  - **Campaign D9**: Modularize `src/tabs/MmpbsaTab.tsx` (516 lines — now the #1 largest remaining frontend component) with Vitest & architecture guard.

---

## Run #17 — Campaign D9: `MmpbsaTab.tsx` Modularization, Pure MM/PBSA Helpers & Architecture Guard
- **Date**: 2027-01-01
- **Baseline HEAD**: `0d6e736` (v0.5.0)
- **Execution Mode**: Direct orchestrator implementation (serial execution with zero background write conflicts; local `codex`/`agy` usage/credits exhausted in prior runs)
- **Diagnosis**:
  - `src/tabs/MmpbsaTab.tsx` (**517 lines**) was the single largest remaining frontend component, combining default MM/PBSA configuration, force-field/GB presets, workspace file path synchronization, `-cp` topology input validation, `gmx_MMPBSA` configuration form UI, and `mmpbsa.in` preview / thermodynamic ΔG breakdown table rendering in one file.
- **Implementation Summary**:
  - Slimmed `src/tabs/MmpbsaTab.tsx` from **517 lines** to **219 lines** (`-57.6%` LOC) while preserving all 3 contract identifiers checked by `tests/test_frontend_themes_and_palettes.py` (`buildMmpbsaRunCommand`, `parseMmpbsaResults`, `gromacs_tpr_native`) and maintaining zero legacy `bg-slate-*` / `uppercase` classes.
  - Extracted 3 focused production modules under `src/tabs/mmpbsa/` (all `<= 260` lines):
    - `mmpbsaHelpers.ts` (98 lines): `DEFAULT_MMPBSA_CONFIG`, `MMPBSA_FF_PRESETS` (4 presets), `MMPBSA_IGB_OPTIONS` (3 GB models), `joinMmpbsaPath`, `resolveWorkspaceDefaults`, `validateMmpbsaRunInputs`, `isTotalEnergyComponent`, `formatDeltaTotalBadge`.
    - `MmpbsaConfigForm.tsx` (251 lines): Header, frame/temperature/force-field preset controls, GB/PB/IE/per-residue decomposition toggles, 4 `FilePathInput`s (`-cs`, `-ct`, `-ci`, `-cp`), Receptor/Ligand index group selectors, filenames, and 7 action buttons.
    - `MmpbsaResultsPanel.tsx` (96 lines): `mmpbsa.in` `<pre>` preview and publication-style thermodynamic breakdown table with `ΔG_total` badge.
  - Added 6 Vitest unit tests in `src/tabs/mmpbsa/__tests__/mmpbsaHelpers.test.ts` (79 lines) covering defaults/presets, Windows/POSIX/UNC path joining, workspace file synchronization, `gromacs_tpr_native` `-cp` validation, total-row detection, and `ΔG_total` badge formatting.
  - Added `test_mmpbsa_tab_modularized` in `tests/test_architecture_modularity.py` enforcing `MmpbsaTab.tsx <= 240` lines and every production submodule under `src/tabs/mmpbsa/` `<= 260` lines.
- **Independent Multi-Tier Promotion Gate**:
  - `npm test` (Vitest): **163/163 passed** (13 test files, **+6 new tests**)
  - `npm run build` (`tsc && vite build`): **Passed** (0 errors, 2,325 modules, 9.98s)
  - `python -m unittest discover -s tests -p "test_*.py" -v`: **24/24 passed** (`test_mmpbsa_tab_modularized` & `test_3d_viewport_licorice_labels_and_tauri_bridge_fix` verified)
  - `cargo fmt --all -- --check`: **Passed**
  - `cargo test --workspace`: **151/151 passed**
  - `cargo clippy --workspace --all-targets -- -D warnings`: **Passed** (0 warnings)
- **Next Milestone Queue**:
  - **Release Checkpoint (Pending User Confirmation)**: Local `main` is ahead 18 commits (Campaigns A1–D9 complete); awaiting explicit user confirmation on release version (`v0.6.0` vs `v0.5.1`) before any version bump, `git push`, or GitHub Release.
  - **Campaign D10**: Modularize `src/panels/GmxOmniCommandPanel.tsx` (466 lines — now the #1 largest remaining frontend component) with Vitest & architecture guard.

---

## Run #18 — Campaign D10: `GmxOmniCommandPanel.tsx` Modularization, Pure Command Catalog/Runner Helpers & Architecture Guard
- **Date**: 2027-01-01
- **Baseline HEAD**: `2d3b29e` (v0.5.0)
- **Execution Mode**: Direct orchestrator implementation (serial execution with zero background write conflicts; local `codex` in quota cooldown until 5:06 AM)
- **Diagnosis**:
  - `src/panels/GmxOmniCommandPanel.tsx` (**467 lines**) was the single largest remaining frontend component, combining the 69-entry `OFFICIAL_GROMACS_COMMANDS` catalog, category/text filtering, multi-line command batch parsing with `-maxwarn` audit extraction, MRU history deduplication, left catalog sidebar UI, and right interactive runner/history UI in one file.
- **Implementation Summary**:
  - Slimmed `src/panels/GmxOmniCommandPanel.tsx` from **467 lines** to **175 lines** (`-62.5%` LOC) while re-exporting `OFFICIAL_GROMACS_COMMANDS` and `GmxCommandInfo` for full API compatibility and maintaining zero legacy `bg-slate-*` / `uppercase` classes.
  - Extracted 4 focused production modules under `src/panels/omniCommand/` (all `<= 140` lines):
    - `gmxCommandCatalog.ts` (91 lines): `GmxCommandInfo` type and `OFFICIAL_GROMACS_COMMANDS` (69 commands across 7 categories).
    - `omniCommandHelpers.ts` (85 lines): `MAX_COMMAND_HISTORY`, `extractCommandCategories`, `filterGmxCommands`, `formatSampleCommandLine`, `buildHelpCommandSpec`, `parseCustomCommandBatch` (comment/blank stripping + highest `-maxwarn` extraction), and `appendCommandHistory`.
    - `OmniCatalogSidebar.tsx` (70 lines): Left catalog `<aside>` with filtered count, active highlighting, and category badges.
    - `OmniCommandRunner.tsx` (137 lines): Right command brief card (`gmx help`), interactive free-form command editor (restore sample, copy, run), and clickable execution history list.
  - Added 6 Vitest unit tests in `src/panels/omniCommand/__tests__/omniCommandHelpers.test.ts` (94 lines) covering catalog uniqueness & 7-category coverage, category + case-insensitive filtering, sample/help command builders, multi-line comment/pipe batch parsing, `-maxwarn` max-value & invalid-value handling, and MRU history deduplication/capping.
  - Added `test_gmx_omni_command_panel_modularized` in `tests/test_architecture_modularity.py` enforcing `GmxOmniCommandPanel.tsx <= 180` lines and every production submodule under `src/panels/omniCommand/` `<= 180` lines.
- **Independent Multi-Tier Promotion Gate**:
  - `npm test` (Vitest): **169/169 passed** (14 test files, **+6 new tests**)
  - `npm run build` (`tsc && vite build`): **Passed** (0 errors, 2,329 modules, 10.03s)
  - `python -m unittest discover -s tests -p "test_*.py" -v`: **25/25 passed** (`test_gmx_omni_command_panel_modularized` & `test_gmx_core_production_zero_unwrap` verified)
  - `cargo fmt --all -- --check`: **Passed**
  - `cargo test --workspace`: **151/151 passed**
  - `cargo clippy --workspace --all-targets -- -D warnings`: **Passed** (0 warnings)
- **Next Milestone Queue**:
  - **Release Checkpoint (Pending User Confirmation)**: Local `main` is ahead 19 commits (Campaigns A1–D10 complete); awaiting explicit user confirmation on release version (`v0.6.0` vs `v0.5.1`) before any version bump, `git push`, or GitHub Release.
  - **Campaign D11**: Modularize `src/panels/TerminalJobsPanel.tsx` (448 lines — now the #1 largest remaining frontend component) with Vitest & architecture guard.

---

## Run #19 — Campaign E1 (v0.7.0 Feature Expansion #1): Scientific 2D Curve Signal Processing, Moving-Average Overlay, Y-Normalization & OLS Drift Analysis in `XvgAnalyzerPanel`
- **Date**: 2027-01-01
- **Baseline HEAD**: `21deff4` (`v0.6.0` — released & pushed; user approved shifting autonomous runs to high-value feature expansion on the v0.7.0 track)
- **Execution Mode**: Direct orchestrator implementation (serial execution with zero background write conflicts)
- **Diagnosis**:
  - After shipping `v0.6.0`, `XvgAnalyzerPanel` rendered raw XVG/EDR traces with mean/std/min/max over the zoomed window, but lacked core MD convergence-analysis signal tools: centered moving-average (MA) smoothing overlay (to inspect noisy temperature/pressure/RMSD trajectories alongside raw fluctuations), multi-curve Y-axis normalization (`Min-Max [0,1]`, `Z-Score`, `Δ vs t₀`) for comparing heterogeneous physical observables on one canvas, and quantitative equilibrium drift slope (`k = dy/dx`) over the zoomed window.
- **Implementation Summary**:
  - Created `src/panels/xvgAnalyzer/xvgSignalMath.ts` (**214 lines**, guard `<= 380`):
    - Exports `YNormalizationMode` (`"raw" | "minmax" | "zscore" | "delta_t0"`), `Y_NORMALIZATION_OPTIONS`, `MOVING_AVERAGE_WINDOWS` (`[0, 5, 11, 21, 51, 101]`), `normalizeSeriesPoints`, `computeCenteredMovingAverage`, `computeLinearDriftSlope` (OLS `dy/dx` with zero-variance & NaN guards), `formatSlopeBadge`, `resolveNormalizedYAxisLabel`, and `buildNormalizedPlotSeries` (emits dimmed raw trace `opacity: 0.28` + bold `MA-N` overlay when `maWindow > 1`).
  - Updated `src/panels/xvgAnalyzer/xvgPlotHelpers.ts` (**378 lines**, guard `<= 380`):
    - Added `slope: number` to `ZoomedSeriesStat` and optional `normMode` to `computeZoomedSeriesStats` (default `"raw"`).
    - Added optional `maWindow` and `normMode` to `BuildXvgChartOptionParams`; delegated series building to `buildNormalizedPlotSeries` and `yAxis.name` to `resolveNormalizedYAxisLabel`.
  - Updated `src/panels/xvgAnalyzer/XvgStatsAndControls.tsx` (**275 lines**, guard `<= 380`):
    - Added `k={formatSlopeBadge(st.slope)}` linear drift badge to `XvgStatsStrip`.
    - Added **滑动平均叠加 (MA 窗口)** and **Y 轴归一化 / 相对漂移** selectors to `XvgControlsDrawer`.
  - Updated `src/panels/XvgAnalyzerPanel.tsx` (**376 lines**, guard `<= 380`):
    - Added `maWindow` and `normMode` state and wired them to `computeZoomedSeriesStats`, `buildXvgChartOption`, `useEffect`, and `XvgControlsDrawer`.
  - Created `src/panels/xvgAnalyzer/__tests__/xvgSignalMath.test.ts` (**157 lines**, **8 new Vitest tests**) covering centered MA with edge clamping & NaN skipping, `minmax`/`zscore`/`delta_t0` normalization, constant-series zero-variance guard, OLS drift slope, slope badge formatting, Y-axis label resolution, dual-trace MA overlay in `buildXvgChartOption`, and normalized zoomed stats with slope.
  - Updated `tests/test_architecture_modularity.py` (`test_xvg_analyzer_panel_modularized`) to guard `xvgSignalMath.ts` (`<= 380` lines) and `__tests__/xvgSignalMath.test.ts`.
- **Independent Multi-Tier Promotion Gate**:
  - `npm test` (Vitest): **177/177 passed** (15 test files, **+8 new tests**)
  - `npm run build` (`tsc && vite build`): **Passed** (0 errors, 2,330 modules, 9.84s)
  - `python -m unittest discover -s tests -p "test_*.py" -v`: **25/25 passed** (`test_xvg_analyzer_panel_modularized`, `test_manifest_versions_aligned`, `test_gmx_core_production_zero_unwrap` verified)
  - `cargo fmt --all -- --check`: **Passed**
  - `cargo test --workspace`: **151/151 passed**
  - `cargo clippy --workspace --all-targets -- -D warnings`: **Passed** (0 warnings)
- **Next Milestone Queue (v0.7.0 Feature Expansion Track)**:
  - **Campaign E2**: Interactive 3D Viewport Geometry Measurement (atom-pair distance/angle/dihedral + PBC unit-cell wireframe toggle + high-res snapshot export) in `src/panels/MoleculeViewport3D.tsx` / `src/panels/viewport3d/`.
  - **Campaign E3**: Umbrella Sampling / Pull-Code PMF workflow builder & `gmx wham` automation in `AdvancedSamplingTab` (coupled with modularizing `AdvancedSamplingTab.tsx`, 434 lines).
  - **Campaign E4**: Multi-Job Live Cockpit upgrades (ETA ns/day estimation, walltime alerts, log diff/diagnosis) in `TerminalJobsPanel.tsx` (448 lines).

---

## Run #20 — Campaign E2 (v0.7.0 Feature Expansion #2): Interactive 3D Molecular Geometry Measurement Suite (Distance / Angle / Dihedral + Live Trajectory Tracking + TSV Export)
- **Date**: 2027-01-01
- **Baseline HEAD**: `ff9c832` (`v0.6.0` + local ahead 1)
- **Execution Mode**: Direct orchestrator implementation (local `codex` in usage quota cooldown until 11:13 AM; serial execution with zero background write conflicts)
- **Diagnosis**:
  - `MoleculeViewport3D` supported 3Dmol rendering, PBC unit-cell wireframe, SA Z-cut plane, XTC/DMTJ streaming, and single-atom coordinate inspection, but lacked interactive molecular geometry measurement tools (atom-pair distance in Å/nm, 3-atom bond angle in degrees, 4-atom signed IUPAC dihedral/torsion angle, live coordinate tracking during trajectory scrubbing, and TSV export).
- **Implementation Summary**:
  - Created `src/panels/viewport3d/geometryMeasure.ts` (**354 lines**, guard `<= 380`):
    - Pure vector geometry engine: `computeDistanceAngstrom`, `computeAngleDeg` (clamped dot product `[0°, 180°]`), and `computeDihedralDeg` (Praxeolitic `atan2` signed IUPAC torsion `(-180°, 180°]`, immune to `acos` sign ambiguity and collinear/zero-length `NaN`s).
    - Pure atom-picking state machine (`pushPickedAtomForMeasure`) rejecting duplicate consecutive atom serials and auto-completing 2/3/4-atom measurements.
    - Live trajectory coordinate synchronizer (`syncMeasurementsWithLiveAtoms`) recomputing distances/angles/dihedrals dynamically as `stream.frameIdx` scrubs or plays.
    - 3Dmol overlay renderer (`drawMeasurementsOnViewer`: color-coded dashed segments, pending/measured atom highlight spheres, midpoint/vertex labels) plus `drawSoluteAtomLabels` and `formatMeasurementsTsv`.
  - Updated `src/panels/viewport3d/types.ts` (**44 lines**, guard `<= 380`): exported `MeasureMode` (`"off" | "distance" | "angle" | "dihedral"`).
  - Updated `src/panels/viewport3d/ViewportToolbar.tsx` (**337 lines**, guard `<= 380`): added `Ruler` icon & 3D geometry measurement mode selector (`测量: 关` / `测距 (2 原子)` / `测键角 (3 原子)` / `测二面角 (4 原子)`).
  - Updated `src/panels/viewport3d/ViewportOverlayHud.tsx` (**238 lines**, guard `<= 380`): added interactive top-right 3D geometry measurement panel with live atom-pick progress, individual deletion, one-click TSV clipboard copy, and clear-all controls.
  - Updated `src/panels/MoleculeViewport3D.tsx` (**445 lines**, guard `<= 450`): wired click-to-measure state via refs (no GLModel rebuild on mode switch), synchronized live trajectory frame updates, and delegated solute label rendering to `drawSoluteAtomLabels`.
  - Created `src/panels/viewport3d/__tests__/geometryMeasure.test.ts` (**163 lines**, **9 new Vitest tests**) covering 3D distance, bond angles, signed IUPAC dihedral chirality (`0° / 180° / +90° / -90°`), collinear/zero-vector guards, atom extraction, duplicate-serial rejection, live trajectory sync, TSV export, and 3Dmol viewer drawing calls.
  - Updated `tests/test_architecture_modularity.py` (`test_molecule_viewport_3d_modularized`) to guard `geometryMeasure.ts` (`<= 380` lines) and `__tests__/geometryMeasure.test.ts`.
- **Independent Multi-Tier Promotion Gate**:
  - `npm test` (Vitest): **186/186 passed** (16 test files, **+9 new tests**)
  - `npm run build` (`tsc && vite build`): **Passed** (0 errors, 2,331 modules, 9.59s)
  - `python -m unittest discover -s tests -p "test_*.py" -v`: **25/25 passed** (`test_molecule_viewport_3d_modularized`, `test_manifest_versions_aligned`, `test_gmx_core_production_zero_unwrap` verified)
  - `cargo fmt --all -- --check`: **Passed**
  - `cargo test --workspace`: **151/151 passed**
  - `cargo clippy --workspace --all-targets -- -D warnings`: **Passed** (0 warnings)
- **Next Milestone Queue (v0.7.0 Feature Expansion Track)**:
  - **Campaign E3**: Umbrella Sampling / Pull-Code PMF workflow builder & `gmx wham` automation in `AdvancedSamplingTab` (coupled with modularizing `AdvancedSamplingTab.tsx`, 434 lines).
  - **Campaign E4**: Multi-Job Live Cockpit upgrades (ETA ns/day estimation, walltime alerts, log diff/diagnosis) coupled with modularizing `TerminalJobsPanel.tsx` (448 lines).

---

## Run #21 — Campaign E3 (v0.7.0 Feature Expansion #3): Native GROMACS Umbrella Sampling / Steered MD PMF Workflow Builder, `gmx wham` Automation & `AdvancedSamplingTab` Modularization
- **Date**: 2027-01-01
- **Baseline HEAD**: `393a077` (`v0.6.0` + local ahead 2)
- **Execution Mode**: Direct orchestrator implementation (serial execution with zero background write conflicts)
- **Diagnosis**:
  - `src/tabs/AdvancedSamplingTab.tsx` (**435 lines**) was one of the last two un-modularized frontend tabs over 400 lines, and only supported standard MDP + PLUMED (MetaD/ABF) workflows — lacking native GROMACS Umbrella Sampling / Steered MD (SMD) Pull-Code PMF workflow generation and `gmx wham` automation that work out-of-the-box without compiling a PLUMED patch.
- **Implementation Summary**:
  - Slimmed `src/tabs/AdvancedSamplingTab.tsx` from **435 lines** to **222 lines** (`-49.0%` LOC, guard `<= 230`) while preserving full MDP / Annealing / PLUMED MetaD & DRR-ABF capabilities and integrating the new native Pull-Code PMF pipeline.
  - Extracted 3 focused production modules under `src/tabs/advancedSampling/` (all `<= 250` lines, guard `<= 260`):
    - `umbrellaHelpers.ts` (**249 lines**): `PullGeometry`, `PullDimSpec`, `WhamUnit`, `UmbrellaConfig`, `DEFAULT_UMBRELLA_CONFIG`, `joinSamplingPath`, `targetFilenameForKind`, `computeUmbrellaWindowCenters` (reversed-bound & 200-window DoS clamping), `buildSmdPullMdp` (`pull_smd.mdp` with `pull-coord1-dim` / `pull-coord1-vec` & newline sanitization), `buildUmbrellaWindowMdp` (`umbrella_window.mdp` with `pull-coord1-rate = 0.0` & aligned multi-group thermostat), `buildWhamManifestFiles` (`tpr-files.dat` + `pullf-files.dat`), and `buildWhamCommandSpec` (`gmx wham` with optional `-nBootstrap`).
    - `PlumedSamplingSection.tsx` (**219 lines**): Extracted MDP, annealing, PLUMED CV/MetaD/ABF controls, hardware PLUMED patch status badge, and `mdrun -plumed` launcher.
    - `UmbrellaPmfSection.tsx` (**156 lines**): New Umbrella Sampling / SMD Pull-Code PMF & WHAM section with live window-count badge, pull geometry/dimension/vector/force-constant/rate controls, WHAM unit/bins/bootstrap controls, and one-click SMD MDP / Umbrella MDP / WHAM manifest writer / `gmx wham` runner.
  - Added 8 Vitest unit tests in `src/tabs/advancedSampling/__tests__/umbrellaHelpers.test.ts` (**122 lines**) covering path joining, filename routing, window center calculation & clamping, SMD/Umbrella MDP generation, newline sanitization, WHAM manifests, and `gmx wham` CommandSpec with/without bootstrap.
  - Added `test_advanced_sampling_tab_modularized` in `tests/test_architecture_modularity.py` enforcing `AdvancedSamplingTab.tsx <= 230` lines and every production submodule under `src/tabs/advancedSampling/` `<= 260` lines.
- **Independent Multi-Tier Promotion Gate**:
  - `npm test` (Vitest): **194/194 passed** (17 test files, **+8 new tests**)
  - `npm run build` (`tsc && vite build`): **Passed** (0 errors, 2,334 modules, 10.20s)
  - `python -m unittest discover -s tests -p "test_*.py" -v`: **26/26 passed** (**+1 new guard `test_advanced_sampling_tab_modularized`**)
  - `cargo fmt --all -- --check`: **Passed**
  - `cargo test --workspace`: **151/151 passed**
  - `cargo clippy --workspace --all-targets -- -D warnings`: **Passed** (0 warnings)
- **Next Milestone Queue (v0.7.0 Feature Expansion Track)**:
  - **Campaign E4**: Multi-Job Live Cockpit upgrades (ETA ns/day estimation, walltime alerts, log search/filter & diff diagnosis) coupled with modularizing `src/panels/TerminalJobsPanel.tsx` (448 lines — the last remaining frontend panel over 400 lines).
  - **Campaign E5**: Automated Protein-Ligand complex prep & `index.ndx` group builder wizard (ACPYPE/GAFF2/CGenFF `.itp` + `[ atomtypes ]` hoisting + interactive residue/group selection).

---

## Run #22 — Campaign E4 (v0.7.0 Feature Expansion #4): Multi-Job Live Cockpit Upgrades, Duplicate `LiveMonitorPanel` Mount Fix & `TerminalJobsPanel` Modularization
- **Date**: 2027-01-01
- **Baseline HEAD**: `4ffa8a3` (`v0.6.0` + local ahead 3)
- **Execution Mode**: Direct orchestrator implementation (serial execution with zero background write conflicts)
- **Diagnosis**:
  - `src/panels/TerminalJobsPanel.tsx` (**449 lines**) was the last remaining frontend panel over 400 lines.
  - Code audit uncovered a real production bug at lines 304–324: `subView === "monitor"` rendered `<LiveMonitorPanel />` **twice back-to-back**, causing duplicate telemetry polling and duplicate ECharts instances.
  - The live terminal lacked real-time keyword search, an errors-only quick filter, live GROMACS `ns/day` / `hour/ns` / ETA telemetry extraction, formatted `hh:mm:ss` elapsed time, and automatic GROMACS failure diagnostics (LINCS/SETTLE blow-up, NaN/Inf/domain decomposition, Fatal error, GPU/RAM OOM, `-maxwarn` warnings).
- **Implementation Summary**:
  - Fixed the duplicate `<LiveMonitorPanel />` mount bug in `src/panels/TerminalJobsPanel.tsx` and slimmed the orchestrator from **449 lines** to **234 lines** (`-47.9%` LOC, guard `<= 245`, `<LiveMonitorPanel` mount count strictly `== 1`).
  - Extracted 3 focused production modules under `src/panels/terminalJobs/` (all `<= 236` lines, guard `<= 250`):
    - `terminalJobsHelpers.ts` (**236 lines**): `formatElapsedDuration` (`s` / `mm:ss` / `hh:mm:ss`), `isErrorLikeLog`, `filterTerminalLogs` (stream + keyword + errors-only), `extractLiveThroughput` (`Performance:` table & inline `ns/day`, `hour/ns`, `step`, walltime ETA), `summarizeLogDiagnostics` (deduplicated LINCS/NaN/Fatal/OOM/Warning detection with actionable remediation hints), `formatLogsForExport`, and `classifyJobStatusStyle`.
    - `TerminalToolbar.tsx` (**224 lines**): Sub-view tabs with live diagnostic count badge, running stage/elapsed/step/`ns/day` pill, remote scheduler vs. local stop button, live keyword search input with clear button, `异常 (N)` quick filter, auto-scroll toggle, stream selector, and export/clear controls.
    - `JobsAndManifestViews.tsx` (**205 lines**): Persistent job history list, upgraded `系统诊断` panel (compute channel, workdir, active job, live throughput/ETA card, and auto-detected GROMACS diagnostic finding cards), and `simulation_manifest.json` audit view.
  - Added inline diagnostic alert banner at the top of the live terminal when fatal/error signatures appear, with one-click jump to `系统诊断`.
  - Added 8 Vitest unit tests in `src/panels/terminalJobs/__tests__/terminalJobsHelpers.test.ts` (**141 lines**) covering duration formatting, error-like log detection, multi-criteria filtering, `Performance:` & inline `ns/day`/ETA extraction, diagnostic deduplication, clean-log baseline, export formatting, and status badge styling.
  - Added `test_terminal_jobs_panel_modularized` in `tests/test_architecture_modularity.py` enforcing `TerminalJobsPanel.tsx <= 245` lines, exact single `<LiveMonitorPanel` mount, required submodules, and every production submodule `<= 250` lines.
- **Independent Multi-Tier Promotion Gate**:
  - `npm test` (Vitest): **202/202 passed** (18 test files, **+8 new tests**)
  - `npm run build` (`tsc && vite build`): **Passed** (0 errors, 2,337 modules, 9.73s)
  - `python -m unittest discover -s tests -p "test_*.py" -v`: **27/27 passed** (**+1 new guard `test_terminal_jobs_panel_modularized`**)
  - `cargo fmt --all -- --check`: **Passed**
  - `cargo test --workspace`: **151/151 passed**
  - `cargo clippy --workspace --all-targets -- -D warnings`: **Passed** (0 warnings)
- **Next Milestone Queue (v0.7.0 Feature Expansion Track)**:
  - **Campaign E5**: Automated Protein-Ligand complex prep & `index.ndx` group builder wizard (ACPYPE/GAFF2/CGenFF `.itp` + `[ atomtypes ]` hoisting + interactive residue/group selection).
  - **Campaign E6**: Multi-trajectory / multi-system comparative batch analysis in `XvgAnalyzerPanel` & publication-ready multi-panel figure export (SVG/PNG composite layout with unified journal typography).

---

## Run #23 — Campaign E5 (v0.7.0 Feature Expansion #5): Automated Protein-Ligand & Membrane Complex Prep + `index.ndx` / `posre_lig.itp` Group Builder Wizard
- **Date**: 2027-01-01
- **Baseline HEAD**: `c9acfbf` (`v0.6.0` + local ahead 4)
- **Execution Mode**: Direct orchestrator implementation (serial execution with zero background write conflicts)
- **Diagnosis**:
  - `StructureTab` already supported directive-safe `.itp` merging (`ItpMergerSection`) and preflight topology auditing (`TopologyAuditSection`), but lacked a guided workflow for the two most error-prone steps in biomolecular protein-ligand & membrane MD setup:
    1. Building `index.ndx` coupling groups (`Protein_LIG` / `Protein_POPC` / custom residue selections) with matching `tc-grps` guidance to prevent thermostat instability on small ligands.
    2. Generating heavy-atom ligand position restraints (`posre_lig.itp` via `make_ndx` `0 & ! a H*` + `genrestr -fc K K K`) and the exact `#ifdef POSRES_LIG` / `#include` footer snippet.
- **Implementation Summary**:
  - Added `src/tabs/structure/complexPrepHelpers.ts` (**153 lines**): `ComplexPrepPreset`, `ComplexPrepConfig`, `DEFAULT_COMPLEX_PREP_CONFIG`, `sanitizeGmxToken`, `sanitizeNdxExpression`, `clampForceConstant` (`[10, 50000]`), `buildMakeNdxStdin` (protein-ligand, membrane-protein, and custom selection presets), `buildComplexIndexCommand`, `buildLigandRestraintCommands` (2-step heavy-atom `! a H*` vs. 1-step all-atom `genrestr`), `buildPosreIncludeSnippet`, and `buildCouplingGroupsSummary`.
  - Added `src/tabs/structure/ComplexPrepSection.tsx` (**184 lines**): Interactive preset switcher (`蛋白-配体复合物`, `膜蛋白体系`, `自定义残基/选区`), structure/ligand `.gro` pickers, residue name & force-constant controls, heavy-atoms-only toggle, live `tc-grps` & `make_ndx` stdin preview, one-click `index.ndx` and `posre_lig.itp` runners, and one-click `#ifdef POSRES_LIG` clipboard copy.
  - Wired `ComplexPrepSection` into `src/tabs/StructureTab.tsx` (**234 lines**, well within `<= 240` guard).
  - Added 8 Vitest unit tests in `src/tabs/structure/__tests__/complexPrepHelpers.test.ts` (**102 lines**) covering token/expression sanitization, force-constant clamping, all 3 preset `make_ndx` scripts, heavy-atom vs. all-atom `genrestr` pipelines, `#ifdef POSRES_LIG` snippet generation, and `tc-grps` recommendations.
  - Extended `test_structure_tab_modularized` in `tests/test_architecture_modularity.py` to enforce the presence and `<= 220`-line bound of `complexPrepHelpers.ts`, `ComplexPrepSection.tsx`, and `complexPrepHelpers.test.ts`.
- **Independent Multi-Tier Promotion Gate**:
  - `npm test` (Vitest): **210/210 passed** (19 test files, **+8 new tests**)
  - `npm run build` (`tsc && vite build`): **Passed** (0 errors, 2,339 modules, 9.97s)
  - `python -m unittest discover -s tests -p "test_*.py" -v`: **27/27 passed** (`test_structure_tab_modularized` extended & verified)
  - `cargo fmt --all -- --check`: **Passed**
  - `cargo test --workspace`: **151/151 passed**
  - `cargo clippy --workspace --all-targets -- -D warnings`: **Passed** (0 warnings)
- **Next Milestone Queue (v0.7.0 Feature Expansion Track)**:
  - **Campaign E6**: Multi-trajectory / multi-system comparative batch analysis in `XvgAnalyzerPanel` (multi-file overlay alignment, delta-curve / replicate mean ± SD envelope, and publication-ready SVG/PNG export).
  - **Campaign E7**: End-to-end GROMACS Free-Energy Perturbation (FEP / Alchemical `lambda`-window) MDP & `gmx bar` workflow builder in `AdvancedSamplingTab`.

---

## Run #24 — Campaign E6 (v0.7.0 Feature Expansion #6): Replicate Ensemble Mean ± 1σ Envelope, Linear X-Grid Alignment & Ensemble CSV Export in `XvgAnalyzerPanel`
- **Date**: 2027-01-01
- **Baseline HEAD**: `3f6d163` (`v0.6.0` + local ahead 5)
- **Execution Mode**: Direct orchestrator implementation (serial execution with zero background write conflicts)
- **Diagnosis**:
  - `XvgAnalyzerPanel` supported multi-file curve overlay, centered moving-average smoothing, 4 Y-axis normalization modes, and single-curve OLS drift (`xvgSignalMath.ts`), but lacked replicate-level statistical aggregation when comparing `N >= 2` parallel MD trajectories (`rep1/rmsd.xvg`, `rep2/rmsd.xvg`, `rep3/rmsd.xvg`) that may have differing output cadences or slightly staggered X grids.
- **Implementation Summary**:
  - Created `src/panels/xvgAnalyzer/xvgEnsembleMath.ts` (**226 lines**):
    - `interpolateLinearOnGrid` & `computeEnsembleEnvelope`: aligns `N >= 2` replicate series onto their exact overlapping X domain (`[max(x_start), min(x_end)]`), linearly interpolates each replicate, computes sample mean & unbiased sample SD (`N - 1` Bessel correction) at every grid point, and summarizes global mean, mean SD, max SD, and aligned point count.
    - `buildEnsembleEnvelopeSeries`: emits 3 publication-ready ECharts overlay series (`Ensemble Mean (N=...)` solid bold line + `+1σ` / `-1σ` dashed envelope bounds) that compose cleanly with the active `normMode` and `maWindow`.
    - `buildEnsembleCsv`: exports aligned `X, Mean, SD, Mean+1SD, Mean-1SD` tabular CSV for downstream publication plotting (Origin / Prism / matplotlib).
  - Wired ensemble controls and summary telemetry across `src/panels/xvgAnalyzer/xvgPlotHelpers.ts` (**356 lines**), `src/panels/xvgAnalyzer/XvgStatsAndControls.tsx` (**326 lines**), and `src/panels/XvgAnalyzerPanel.tsx` (**368 lines**, within `<= 380` guard):
    - Added `平行重复 Mean ± 1σ` toggle & `导出 Ensemble CSV` action in `XvgControlsDrawer` (auto-enabled when `>= 2` curves are loaded).
    - Added live `Ensemble (N=...)` badge in `XvgStatsStrip` displaying global mean ± mean SD and aligned point count.
  - Added 6 Vitest unit tests in `src/panels/xvgAnalyzer/__tests__/xvgEnsembleMath.test.ts` (**118 lines**) covering staggered X-grid interpolation, non-overlapping domains, exact Bessel SD math, 3-series ECharts envelope emission, and CSV formatting.
  - Extended `test_xvg_analyzer_panel_modularized` in `tests/test_architecture_modularity.py` to enforce the presence and `<= 380`-line bound of `xvgEnsembleMath.ts` and `xvgEnsembleMath.test.ts`.
- **Independent Multi-Tier Promotion Gate**:
  - `npm test` (Vitest): **216/216 passed** (20 test files, **+6 new tests**)
  - `npm run build` (`tsc && vite build`): **Passed** (0 errors, 2,340 modules, 10.13s)
  - `python -m unittest discover -s tests -p "test_*.py" -v`: **27/27 passed** (`test_xvg_analyzer_panel_modularized` extended & verified)
  - `cargo fmt --all -- --check`: **Passed**
  - `cargo test --workspace`: **151/151 passed** (`0 .unwrap()` in `crates/gmx-core/src`)
  - `cargo clippy --workspace --all-targets -- -D warnings`: **Passed** (0 warnings)
- **Next Milestone Queue (v0.7.0 Feature Expansion Track)**:
  - **Campaign E7**: End-to-end GROMACS Free-Energy Perturbation (FEP / Alchemical `lambda`-window) MDP & `gmx bar` workflow builder in `AdvancedSamplingTab`.
  - **Campaign E8**: Multi-trajectory 3D RMSD/RMSF per-residue B-factor coloring & trajectory comparison overlay in `MoleculeViewport3D`.

---

## Run #25 — Campaign E7 (v0.7.0 Feature Expansion #7): End-to-End GROMACS Alchemical FEP (`lambda`-Window) MDP, Batch Runner & `gmx bar` Workflow Builder
- **Date**: 2027-01-01
- **Baseline HEAD**: `15ff86f` (`v0.6.0` + local ahead 6)
- **Execution Mode**: Direct orchestrator implementation (serial execution with zero background write conflicts)
- **Diagnosis**:
  - `AdvancedSamplingTab` supported PLUMED metadynamics and native GROMACS Umbrella Sampling / SMD Pull-Code PMF (`gmx wham`), but lacked an alchemical Free-Energy Perturbation (FEP) workflow for computing absolute solvation/binding free energies (`couple-moltype`) or relative ligand mutations (`A -> B`) with staged `coul-lambdas` / `vdw-lambdas`, soft-core Lennard-Jones parameters, Langevin (`sd`) integration, and `gmx bar` aggregation.
- **Implementation Summary**:
  - Created `src/tabs/advancedSampling/fepHelpers.ts` (**257 lines**, within `<= 260` guard):
    - `getFepLambdaSchedule`: provides 3 scientifically staged Coulomb-then-VdW lambda schedules (`standard_11`, `staged_21`, `dense_31`) to prevent naked-charge overlaps, plus monotonic `bonded-lambdas` in `relative_fep` mode.
    - `buildFepWindowMdp`: emits production-ready GROMACS FEP `.mdp` using stochastic dynamics (`integrator = sd`, `tau-t = 2.0`), soft-core parameters (`sc-alpha`, `sc-power`, `sc-sigma`, `sc-coul = no`), `calc-lambda-neighbors` (`-1` MBAR / `1` BAR), `dhdl-derivatives = yes`, `separate-dhdl-file = yes`, and conditional `couple-moltype` / `couple-intramol` decoupling directives.
    - `buildFepBatchRunScript`: generates a portable POSIX shell script (`run_fep_windows.sh`) iterating all `lambda_00..lambda_NN` windows (`grompp` + `mdrun -dhdl`) and finishing with `gmx bar`.
    - `buildGmxBarCommandSpec`: constructs a cross-platform `CommandSpec` with explicit per-window `lambda_XX/dhdl.xvg` arguments (avoiding shell glob failures on Windows) and `-b <barBeginPs>`.
  - Created `src/tabs/advancedSampling/FepAlchemicalSection.tsx` (**192 lines**, within `<= 260` guard) and wired it into `src/tabs/AdvancedSamplingTab.tsx` (**214 lines**, well within `<= 230` guard) and `umbrellaHelpers.ts` (`fep_window` → `fep_lambda.mdp`, **250 lines**).
  - Added 8 Vitest unit tests in `src/tabs/advancedSampling/__tests__/fepHelpers.test.ts` (**106 lines**) covering all 3 lambda schedules, `relative_fep` `bonded-lambdas`, index clamping, `sd` + soft-core MDP contracts, multi-group thermostat alignment, POSIX batch runner script generation, explicit `gmx bar` command args, and newline/semicolon sanitization.
  - Extended `test_advanced_sampling_tab_modularized` in `tests/test_architecture_modularity.py` to enforce the presence and `<= 260`-line bound of `fepHelpers.ts`, `FepAlchemicalSection.tsx`, and `__tests__/fepHelpers.test.ts`.
- **Independent Multi-Tier Promotion Gate**:
  - `npm test` (Vitest): **224/224 passed** (21 test files, **+8 new tests**)
  - `npm run build` (`tsc && vite build`): **Passed** (0 errors, 2,342 modules, 12.19s)
  - `python -m unittest discover -s tests -p "test_*.py" -v`: **27/27 passed** (`test_advanced_sampling_tab_modularized` extended & verified)
  - `cargo fmt --all -- --check`: **Passed**
  - `cargo test --workspace`: **151/151 passed** (`0 .unwrap()` in `crates/gmx-core/src`)
  - `cargo clippy --workspace --all-targets -- -D warnings`: **Passed** (0 warnings)
- **Next Milestone Queue (v0.7.0 Feature Expansion Track)**:
  - **Campaign E8**: Multi-trajectory 3D RMSD/RMSF per-residue B-factor coloring & trajectory comparison overlay in `MoleculeViewport3D`.
  - **Campaign E9**: Interactive GROMACS `gmx_MMPBSA` per-residue energy decomposition heatmap & top hotspot residue table in `MmpbsaTab`.

---

## Run #26 — Campaign E9 (v0.7.0 Feature Expansion #8): Interactive `gmx_MMPBSA` Per-Residue Energy Decomposition Parser, Top Hotspot Ranking & CSV Export in `MmpbsaTab`
- **Date**: 2027-01-01
- **Baseline HEAD**: `08081e1` (`v0.6.0` + local ahead 7)
- **Execution Mode**: Direct orchestrator implementation (serial execution with zero background write conflicts)
- **Diagnosis**:
  - `MmpbsaTab` already generated `mmpbsa.in`, launched `gmx_MMPBSA`, and parsed global binding free-energy tables (`FINAL_RESULTS_MMPBSA.dat`), but lacked per-residue decomposition (`FINAL_DECOMP_MMPBSA.dat`) parsing, receptor/ligand hotspot identification (`|ΔG| >= 1.0 kcal/mol`), energy-component visual magnitude bars, and tabular export for publication figures.
- **Implementation Summary**:
  - Created `src/tabs/mmpbsa/mmpbsaDecompHelpers.ts` (**212 lines**, within `<= 260` guard):
    - `parseMmpbsaDecompText`: locates the `DELTAS:` / `Total Energy Decomposition:` section (skipping Complex/Receptor/Ligand raw sections and Sidechain/Backbone sub-blocks) for standard 19-column `gmx_MMPBSA` CSV tables as well as compact 6/7-column CSV tables, classifying `R:` (`Receptor`) and `L:` (`Ligand`) roles cleanly.
    - `summarizeDecompRows`, `filterAndSortDecompRows`: computes favorable/unfavorable/hotspot (`|ΔG| >= 1.0 kcal/mol`) counts and `ΣΔG`, supports role filtering, substring residue search, 3 sort modes (`most_favorable`, `most_unfavorable`, `abs_magnitude`), and `Top N` slicing.
    - `buildDecompCsv` & `buildDecompInSnippet`: exports escaped CSV (`Residue,Role,VDW,Elec,Polar,NonPolar,Total,SD,SEM`) and generates a clean `&decomp` namelist snippet (`idecomp=2, dec_verbose=3, print_res="within 4"`).
  - Created `src/tabs/mmpbsa/MmpbsaDecompPanel.tsx` (**213 lines**, within `<= 260` guard) with summary badges, role/sort/search/`Top N` filters, one-click `&decomp` clipboard copy, CSV export, and a three-line hotspot table with inline favorable/unfavorable magnitude bars, and wired it into `src/tabs/MmpbsaTab.tsx` (**217 lines**, well within `<= 240` guard).
  - Added 7 Vitest unit tests in `src/tabs/mmpbsa/__tests__/mmpbsaDecompHelpers.test.ts` (**107 lines**) covering `DELTAS:` section isolation, compact CSV parsing, hotspot summary math, filtering/sorting/`Top N`, CSV escaping, `&decomp` sanitization, and malformed-input resilience.
  - Extended `test_mmpbsa_tab_modularized` in `tests/test_architecture_modularity.py` to enforce the presence and `<= 260`-line bound of `mmpbsaDecompHelpers.ts`, `MmpbsaDecompPanel.tsx`, and `__tests__/mmpbsaDecompHelpers.test.ts`.
- **Independent Multi-Tier Promotion Gate**:
  - `npm test` (Vitest): **231/231 passed** (22 test files, **+7 new tests**)
  - `npm run build` (`tsc && vite build`): **Passed** (0 errors, 2,344 modules, 10.63s)
  - `python -m unittest discover -s tests -p "test_*.py" -v`: **27/27 passed** (`test_mmpbsa_tab_modularized` extended & verified)
  - `cargo fmt --all -- --check`: **Passed**
  - `cargo test --workspace`: **151/151 passed** (`0 .unwrap()` in `crates/gmx-core/src`)
  - `cargo clippy --workspace --all-targets -- -D warnings`: **Passed** (0 warnings)
- **Next Milestone Queue (v0.7.0 Feature Expansion Track)**:
  - **Campaign E8**: Multi-trajectory 3D RMSD/RMSF per-residue B-factor coloring & trajectory comparison overlay in `MoleculeViewport3D`.
  - **Campaign E10**: End-to-end Hydrogen-Bond & Salt-Bridge Occupancy Analyzer (`gmx hbond` / `hbnum.xvg` / contact lifetime summary) in `MdPipelineTab` & `XvgAnalyzerPanel`.

---

## Run #27 — Campaign E8: 3D Per-Residue B-Factor / RMSF Thermal Coloring, `rmsf.xvg` Debye-Waller Mapper & Flexibility Legend in `MoleculeViewport3D`
- **Date**: 2027-01-01
- **Baseline HEAD**: `25db86a` (v0.6.0, local `main` ahead 8)
- **Execution Mode**: Direct orchestrator implementation (serial execution; zero background write conflicts)
- **Diagnosis**:
  - `MoleculeViewport3D` supported CPK (`default`), `chain`, `residue`, and N→C `spectrum` coloring, but lacked a **per-residue thermal flexibility (`B-factor` / `RMSF`) coloring mode**—a core publication figure requirement for highlighting flexible loops, active-site dynamics, and OPV side-chain disorder directly on 3D structures.
  - Users running `gmx rmsf -o rmsf.xvg` had no way to map residue RMSF fluctuations directly onto their 3D model's `b` field, view a calibrated blue→white→red thermal scale bar with top flexible hotspot residues, or export per-residue flexibility summaries to CSV.
- **Implementation Summary**:
  - Extended `ColorScheme` in `src/panels/viewport3d/types.ts` with `"bfactor"` and updated `buildColorSpec` in `src/panels/viewport3d/viewportMath.ts` to delegate `"bfactor"` to `buildBfactorColorSpec(range, "rwb")`.
  - Created `src/panels/viewport3d/bfactorColoring.ts` (zero React/3Dmol imports):
    - `rmsfNmToBfactorA2` & `bfactorA2ToRmsfNm`: exact crystallographic Debye-Waller conversion ($B = \frac{8\pi^2}{3}(10 \cdot \text{RMSF}_{\text{nm}})^2$ in $\text{\AA}^2$) with non-finite/negative clamps.
    - `parseRmsfXvg` & `applyRmsfToAtoms`: parses GROMACS `gmx rmsf` `.xvg` tables (`#`/`@` comments skipped, sorted by residue index) and maps residue fluctuations onto live 3Dmol atoms by `resi` while reporting residue match coverage.
    - `computeBfactorStats` & `aggregateResidueFlexibility`: computes min/max/mean/p95 statistics iteratively (zero `Math.min(...` / `Math.max(...` spread risk) and extracts the top-5 most flexible residues.
    - `buildBfactorColorSpec` & `buildBfactorCsv`: guards degenerate constant-B structures (`max - min < 1e-4` → `[min, min + 1]`) and exports per-residue flexibility CSV (`chain,resi,resn,mean_b_A2,est_rmsf_nm,atom_count`).
  - Created `src/panels/viewport3d/useBfactorOverlay.ts` to encapsulate original PDB B-factor snapshotting, live `rmsf.xvg` overlay import, PDB B-factor restoration, and CSV download without inflating `MoleculeViewport3D.tsx` (kept strictly `<= 450` lines).
  - Updated `src/panels/viewport3d/ViewportToolbar.tsx` (`B-Factor / RMSF 热图` option + conditional `导入 RMSF` `.xvg` file picker), `src/panels/viewport3d/ViewportOverlayHud.tsx` (calibrated blue→white→red gradient legend, min/mean/max $\text{\AA}^2$, top-3 flexible residue chips, CSV export & PDB restore buttons), and `src/panels/MoleculeViewport3D.tsx`.
  - Added 7 Vitest unit tests in `src/panels/viewport3d/__tests__/bfactorColoring.test.ts` and extended `test_molecule_viewport_3d_modularized` in `tests/test_architecture_modularity.py`.
- **Independent Multi-Tier Promotion Gate**:
  - `npm test` (Vitest): **238/238 passed** (23 test files, **+7 new tests**)
  - `npm run build` (`tsc && vite build`): **Passed** (0 errors, 2,346 modules, 10.17s)
  - `python -m unittest discover -s tests -p "test_*.py" -v`: **27/27 passed** (`test_molecule_viewport_3d_modularized` extended & verified)
  - `cargo fmt --all -- --check`: **Passed**
  - `cargo test --workspace`: **151/151 passed** (`0 .unwrap()` in `crates/gmx-core/src`)
  - `cargo clippy --workspace --all-targets -- -D warnings`: **Passed** (0 warnings)
- **Next Milestone Queue (v0.7.0 Feature Expansion Track)**:
  - **Campaign E10**: End-to-end Hydrogen-Bond & Salt-Bridge Occupancy Analyzer (`gmx hbond` / `hbnum.xvg` / contact lifetime summary) in `MdPipelineTab` & `XvgAnalyzerPanel`.
  - **Campaign E11**: Secondary Structure Timeline (`DSSP` / `gmx dssp` / `scount.xvg`) & Ramachandran $(\phi, \psi)$ Density Plotter in `XvgAnalyzerPanel`.

---

## Run #28 — Campaign E10: End-to-End Hydrogen-Bond & Salt-Bridge Contact Occupancy / Lifetime Analyzer in `XvgAnalyzerPanel`
- **Date**: 2027-01-02
- **Baseline HEAD**: `b405ae6` (v0.6.0, local `main` ahead 9)
- **Execution Mode**: Direct orchestrator implementation (serial execution; zero background write conflicts)
- **Diagnosis**:
  - `XvgAnalyzerPanel` rendered `hbnum.xvg` / `mindist.xvg` curves and basic mean ± SD stats, but lacked quantitative **contact occupancy (%)**, **continuous contact burst lifetime (mean & max)**, **formation/breakage transition counts**, **stability classification**, and one-click `gmx hbond` command / occupancy CSV export needed for biomolecular and host-guest binding papers.
- **Implementation Summary**:
  - Created `src/panels/xvgAnalyzer/xvgContactMath.ts` (pure, zero React/ECharts imports, iterative bounds with zero `Math.min(...` / `Math.max(...`):
    - `inferContactPreset`: auto-detects H-bond count mode (`Y >= 1` for `hbnum`/`hbond`/`hydrogen`) vs salt-bridge / minimum-distance cutoff mode (`Y <= 0.40 nm` for `salt`, `Y <= 0.35 nm` for `mindist`/`dist`).
    - `analyzeSeriesContact` & `computeZoomedContactReports`: computes exact occupancy %, active/total frames, mean active value, median-`dx`-calibrated mean & max continuous contact burst lifetimes, transition counts, and stability tiers (`persistent >= 75%`, `moderate 30–75%`, `transient < 30%`) strictly synchronized with the active ECharts `zoomRange`.
    - `buildContactOccupancyCsv` & `buildGmxHbondCommand`: exports RFC-4180 occupancy & lifetime CSV and builds sanitized `gmx hbond -f md.xtc -s md.tpr -n index.ndx -num hbnum.xvg -dist hbdist.xvg -hbm hbmap.xpm` command strings.
  - Created `src/panels/xvgAnalyzer/XvgContactOccupancyBar.tsx` with mode selector, threshold input, `0.35 nm (氢键)` / `0.40 nm (盐桥)` quick cutoffs, per-series occupancy/lifetime chips, `复制 gmx hbond`, and `导出占有率 CSV`, and wired it into `XvgStatsAndControls.tsx` and `XvgAnalyzerPanel.tsx` (kept strictly `<= 380` lines).
  - Added 7 Vitest unit tests in `src/panels/xvgAnalyzer/__tests__/xvgContactMath.test.ts` and extended `test_xvg_analyzer_panel_modularized` in `tests/test_architecture_modularity.py`.
- **Independent Multi-Tier Promotion Gate**:
  - `npm test` (Vitest): **245/245 passed** (24 test files, **+7 new tests**)
  - `npm run build` (`tsc && vite build`): **Passed** (0 errors, 2,348 modules, 10.20s)
  - `python -m unittest discover -s tests -p "test_*.py" -v`: **27/27 passed** (`test_xvg_analyzer_panel_modularized` extended & verified)
  - `cargo fmt --all -- --check`: **Passed**
  - `cargo test --workspace`: **151/151 passed** (`0 .unwrap()` in `crates/gmx-core/src`)
  - `cargo clippy --workspace --all-targets -- -D warnings`: **Passed** (0 warnings)
- **Next Milestone Queue (v0.7.0 Feature Expansion Track)**:
  - **Campaign E11**: Secondary Structure Timeline (`DSSP` / `gmx dssp` / `scount.xvg`) & Ramachandran $(\phi, \psi)$ Density Plotter in `XvgAnalyzerPanel`.
  - **Campaign E12**: Automated Equilibration Convergence Diagnostic Report (Block-Averaged Drift, Drift-Slope Pass/Fail Matrix & One-Click Markdown/HTML QC Summary Export) across `LiveMonitorPanel` & `XvgAnalyzerPanel`.

---

## Run #29 — Campaign E12: Automated Equilibration Convergence Diagnostic & Block-Averaged QC Report in `LiveMonitorPanel`
- **Date**: 2027-01-02
- **Baseline HEAD**: `318d3da` (v0.6.0, local `main` ahead 10)
- **Execution Mode**: Direct orchestrator implementation (serial execution; zero background write conflicts)
- **Diagnosis**:
  - `LiveMonitorPanel` displayed instantaneous KPIs, threshold alerts, and a single-metric ECharts trend curve, but lacked a statistical **equilibration convergence audit** across all 5 thermodynamic observables (`temperature`, `potential`, `pressure`, `density`, `volume`) with block-averaged standard error (SEM), linear drift slope (/ns), early-vs-late half-block shift, and publication/SI-ready Markdown QC report export.
- **Implementation Summary**:
  - Created `src/panels/liveMonitor/equilibrationQc.ts` (316 lines, pure TypeScript, zero React/ECharts imports, iterative bounds with zero `Math.min(...` / `Math.max(...`):
    - `computeBlockSem`: 4-block Flyvbjerg-style block-averaged standard error of the mean.
    - `computeDriftPerNs`: ordinary least-squares (OLS) drift slope scaled to per-nanosecond units.
    - `evaluateEquilibrationQc`: evaluates all 5 thermodynamic observables over `windowPoints: TelemetryPoint[]`, computing early/late half-block means, half-block shift, 4-block SEM, drift/ns, per-metric `pass`/`warn`/`fail`/`insufficient` verdicts (including thermostat target-temperature offset checks), and an overall trajectory verdict (`converged` / `equilibrating` / `unconverged` / `insufficient`).
    - `buildEquilibrationMarkdownReport`: generates a structured lab-notebook / Supporting Information Markdown QC table with metadata and per-observable diagnostics.
  - Created `src/panels/liveMonitor/EquilibrationQcCard.tsx` (118 lines, theme-CSS-variable compliant, zero `bg-slate-*` / `uppercase`) displaying the overall convergence verdict badge, 5-row block-averaged diagnostic table, and one-click `复制 MD` / `导出 QC (.md)` actions.
  - Wired `平衡收敛诊断` toggle button into `src/panels/liveMonitor/LiveMonitorToolbar.tsx` and integrated `<EquilibrationQcCard />` into `src/panels/LiveMonitorPanel.tsx` (strictly keeping `LiveMonitorPanel.tsx <= 280` lines).
  - Added 7 Vitest unit tests in `src/panels/liveMonitor/__tests__/equilibrationQc.test.ts` and extended `test_live_monitor_panel_modularized` in `tests/test_architecture_modularity.py`.
- **Independent Multi-Tier Promotion Gate**:
  - `npm test` (Vitest): **252/252 passed** (25 test files, **+7 new tests**)
  - `npm run build` (`tsc && vite build`): **Passed** (0 errors, 2,350 modules, 9.78s)
  - `python -m unittest discover -s tests -p "test_*.py" -v`: **27/27 passed** (`test_live_monitor_panel_modularized` extended & verified)
  - `cargo fmt --all -- --check`: **Passed**
  - `cargo test --workspace`: **151/151 passed** (`0 .unwrap()` in `crates/gmx-core/src`)
  - `cargo clippy --workspace --all-targets -- -D warnings`: **Passed** (0 warnings)
- **Next Milestone Queue (v0.7.0 Feature Expansion Track)**:
  - **Campaign E11**: Secondary Structure Timeline (`DSSP` / `gmx dssp` / `scount.xvg`) & Ramachandran $(\phi, \psi)$ Density Plotter in `XvgAnalyzerPanel`.
  - **Campaign E13**: Free Energy Landscape (2D FEL / PCA-RMSD-Rg Boltzman Projection & Minima Finder) in `XvgAnalyzerPanel`.

---

## Run #30 — Campaign E13: Interactive 2D Free Energy Landscape (FEL / Boltzmann $\Delta G = -RT \ln(P/P_{\max})$) Heatmap, Energy Minima Basin Finder & CSV/`gmx sham` Export in `XvgAnalyzerPanel`
- **Date**: 2027-01-02
- **Baseline HEAD**: `e0c99b7` (v0.6.0, local `main` ahead 11)
- **Execution Mode**: Direct orchestrator implementation (serial execution; zero background write conflicts)
- **Diagnosis**:
  - Constructing publication-grade 2D Free Energy Landscapes (FEL) from collective variables such as `rmsd.xvg` + `gyrate.xvg` or `PC1` + `PC2` (`gmx anaeig`) typically requires external `gmx sham` + `xpm2txt.py` scripts and manual frame lookup for global energy minima. `XvgAnalyzerPanel` lacked native 2D Boltzmann FEL projection, local minima basin ranking, nearest-frame lookup, and FEL matrix export.
- **Implementation Summary**:
  - Created `src/panels/xvgAnalyzer/xvgFelMath.ts` (pure TypeScript, zero React/ECharts imports, iterative bounds with zero `Math.min(...` / `Math.max(...`):
    - `listFelSeriesOptions`: flattens all loaded XVG/EDR/CSV curves into selectable collective variables.
    - `alignCollectiveVariables`: pairs two 1D CV trajectories directly on matching grids or via binary-search linear interpolation on staggered grids.
    - `computeFreeEnergyLandscape`: computes 2D histograms (`6..48` bins), exact Boltzmann $\Delta G = -RT \ln(P / P_{\max})$ in `kJ/mol` ($R = 8.314462618\times 10^{-3}$) or `kcal/mol` ($R = 1.987204259\times 10^{-3}$), 8-neighbor local energy minima basin ranking, population %, and nearest trajectory frame timestamp `nearestTime` per basin.
    - `buildFelMatrixCsv` & `buildGmxShamCommand`: exports populated grid cells as RFC-4180 CSV and generates sanitized `gmx sham -f ... -ls gibbs.xpm -notime -temp ... -ngrid ...` commands.
  - Created `src/panels/xvgAnalyzer/XvgFelModalCard.tsx` with CV1/CV2 selectors, temperature `T(K)`, `16×16`/`24×24`/`32×32` grid resolution, `kJ/mol`/`kcal/mol` unit toggle, live ECharts 2D heatmap with scientific color scale, Top-3 energy minima basin list (displaying exact `CV1`, `CV2`, `ΔG`, `population%`, and nearest frame `t`), and one-click `复制 gmx sham` / `导出 FEL CSV`.
  - Wired `2D 自由能面 (FEL)` toggle into `src/panels/xvgAnalyzer/XvgStatsAndControls.tsx` and mounted `<XvgFelModalCard />` inside `src/panels/XvgAnalyzerPanel.tsx` (372 lines, strictly `<= 380`).
  - Added 7 Vitest unit tests in `src/panels/xvgAnalyzer/__tests__/xvgFelMath.test.ts` and extended `test_xvg_analyzer_panel_modularized` in `tests/test_architecture_modularity.py`.
- **Independent Multi-Tier Promotion Gate**:
  - `npm test` (Vitest): **259/259 passed** (26 test files, **+7 new tests**)
  - `npm run build` (`tsc && vite build`): **Passed** (0 errors, 2,352 modules, 7.30s)
  - `python -m unittest discover -s tests -p "test_*.py" -v`: **27/27 passed** (`test_xvg_analyzer_panel_modularized` extended & verified)
  - `cargo fmt --all -- --check`: **Passed**
  - `cargo test --workspace`: **151/151 passed** (`0 .unwrap()` in `crates/gmx-core/src`)
  - `cargo clippy --workspace --all-targets -- -D warnings`: **Passed** (0 warnings)
- **Next Milestone Queue (v0.7.0 Feature Expansion Track)**:
  - **Campaign E11**: Secondary Structure Timeline (`DSSP` / `gmx dssp` / `scount.xvg`) & Ramachandran $(\phi, \psi)$ Density Plotter in `XvgAnalyzerPanel`.
  - **Campaign E14**: Interactive Trajectory Frame Bookmarks & Snapshot Gallery Export in `MoleculeViewport3D`.








