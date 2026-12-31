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
