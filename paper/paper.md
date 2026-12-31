---
title: 'DynaMol-Studio: A Dual-Engine Molecular Dynamics Workbench, Headless Web Daemon, and MCP Server for Reproducible Simulation Workflows'
tags:
  - molecular dynamics
  - GROMACS
  - DynaMol
  - organic photovoltaics
  - Tauri
  - Rust
  - Model Context Protocol
  - WebGL
  - 3Dmol.js
authors:
  - name: Dewu Yang
    affiliation: 1
affiliations:
  - name: Independent Researcher, Open-Source Scientific Computing Ecosystem
    index: 1
date: 28 December 2026
bibliography: paper.bib
---

# Summary

**DynaMol-Studio** (formerly published as `GROMACS-Studio`) is a cross-platform desktop workbench, lightweight headless HTTP daemon (`dynamol-daemon` / `gmx-studio-daemon`), standalone transactional solvent-evaporation utility (`gmx-studio-sa-delete`), and official Model Context Protocol (MCP) server (`dynamol-mcp` / `gmx-mcp`, exposing 22 typed tools over stdio) for orchestrating reproducible molecular dynamics (MD) simulations across both **GROMACS** (`gmx`) [@Abraham2015] and **DynaMol** (`dynamol`). Built around a single pure-Rust domain core (`gmx-core`), Tauri v2, React 19, Dockview, ECharts 6, and `3Dmol.js` WebGL [@Rego2015], DynaMol-Studio unifies pre-flight topology auditing, zero-OOM binary trajectory and energy inspection, multi-job concurrency management, zero-download remote HPC tunneling, Human-in-the-Loop (HITL) AI diagnostics, and publication-grade 2D plotting into one portable application without modifying or replacing upstream MD integrators.

# Statement of Need

Reproducible biomolecular, soft-matter, and organic photovoltaic (OPV) MD campaigns require coordinating numerous interdependent and error-prone operations: force-field `#include` and conditional `#ifdef` preprocessing, net-charge neutralization, `-maxwarn` governance, energy minimization and equilibration gatekeeping, large binary trajectory (`.xtc`, `.dmtj`) and energy (`.edr`) inspection, thin-film solvent evaporation staging, remote HPC scheduler submission (Slurm/SGE/PBS), and publication-quality plotting. In everyday research practice, these steps are often stitched together with fragile shell scripts containing machine-specific absolute paths, unrecorded `-maxwarn` overrides, ad-hoc file transfers of multi-gigabyte trajectories, and manual transcription between graphical viewers, plotting packages, and AI chat windows.

`DynaMol-Studio` addresses this operational gap by providing a **fail-closed orchestration, inspection, and MCP interoperability layer** over established MD engines. It enforces `-maxwarn 0` defaults with explicit `simulation_manifest.json` override auditing, provides pure-Rust binary readers that inspect `.edr`, `.xtc`, and variable-atom `.dmtj` outputs even on laptops without a local `gmx` binary, and ensures identical command semantics across desktop, browser-over-SSH, and autonomous AI agent workflows while retaining full backward compatibility with legacy `gmx-*` CLI aliases and npm distribution (`@yangdw2024/gromacs-studio`).

# State of the Field

Existing MD tooling spans three largely separate categories, leaving a clear gap for an auditable, AI-ready, dual-engine workbench:

- **Visualization, preparation, and trajectory libraries**: VMD [@Humphrey1996] (with QwikMD), PyMOL, and Mol* [@Sehnal2021] provide mature 3D molecular graphics, CHARMM-GUI [@Jo2008] automates web-based membrane and biomolecular system assembly, MDAnalysis [@MichaudAgrawal2011] enables programmatic Python trajectory analysis, and PLUMED [@Tribello2014] provides enhanced-sampling collective variables. However, none of these tools combines a synchronized desktop/headless-SSH job ledger, `-maxwarn 0` safety enforcement, hardware-aware GROMACS `.mdp` performance linting, and a typed MCP server under one binary core.
- **Thin GROMACS MCP wrappers**: Emerging MCP servers for molecular dynamics typically wrap shell calls to `gmx` in lightweight Python scripts. While useful for quick prototyping, they generally lack a visual workbench, native binary `.edr`/`.xtc`/`.dmtj` readers, `#ifdef`/charge topology pre-flight validation, HITL patch confirmation, and hardened HTTP daemon defenses.
- **DynaMol-Studio's scope and explicit boundary**: DynaMol-Studio complements rather than replaces upstream engines and high-scale renderers. Its embedded `3Dmol.js` WebGL viewport targets fast interactive inspection and frame scrubbing (recommended up to ~100k atoms), while exporting portable `molnova.scene.v1` manifests for million-atom or ray-traced publication scenes in dedicated engines such as `MolNova` or VMD. A 1-click workspace profile switcher cleanly separates `Standard GROMACS` workflows from specialized `OPV Ecosystem` dual-engine panels so general biomolecular users experience an uncluttered interface.

![DynaMol-Studio unified architecture showing the single pure-Rust core serving Desktop, Headless HPC Web Daemon, and 22-Tool MCP clients.](figures/architecture.svg)

# Architecture and Key Features

The repository is structured as a three-crate Rust workspace (`gmx-core`, `gmx-mcp`, `src-tauri`) paired with a modular React 19 + TypeScript frontend (`src/services/bridge/*`, `src/layout/*`, `src/tabs/mdPipeline/*`, and `src/panels/viewport3d/*`):

- **Thin Tauri Shell & Unified 73-Command RPC Dispatcher (`gmx_core::rpc`)**: `src-tauri/src/lib.rs` is kept to a minimal shell (~80 lines) delegating all domain commands to `gmx_core::rpc::dispatch_studio_rpc`, eliminating command drift between the Tauri desktop app and the headless `dynamol-daemon` HTTP server (which enforces constant-time bearer auth, loopback-only host checks, HTTP/1.1 framing/smuggling guards with `413`/`431`/`501` responses, and `nosniff`/`no-referrer` headers). Automated Python modularity gates (`tests/test_architecture_modularity.py`) continuously enforce `0 .unwrap()` in `gmx-core` production code, file-size bounds, and 100% frontend-to-Rust RPC parity.
- **Pure-Rust Scientific Parsers, Biomolecular Presets & Pre-Flight Auditors**:
  - **Topology Linter & Biomolecular MDP Presets (`topology_lint.rs`, `mdp.rs`)**: Evaluates `#include`, `#define`, `#undef`, `#ifdef`/`#ifndef`/`#else`/`#endif`, backslash continuations, and `$GMXLIB` resolution to verify exact atom-count parity against `.gro`/`.pdb` coordinates and flag non-zero net charges with counter-ion suggestions prior to invoking `gmx grompp`, alongside MDP-Doctor-verified biomolecular protein-ligand (`-DPOSRES -DPOSRES_LIG`, `C-rescale` NPT, `Parrinello-Rahman` production) and semi-isotropic membrane-protein `.mdp` presets.
  - **Zero-`gmx` Binary Readers (`edr.rs`, `xtc.rs`, `dmtj.rs`)**: Decodes single- and double-precision GROMACS ENX v1–v5 `.edr` files with EOF-checked subblock skipping, performs sparse XDR header indexing of `.xtc` trajectories, and streams variable-atom DynaMol `.dmtj` v2 solvent-evaporation frames as 72-byte `GMXF` binary packets (`64 MiB` LRU frame cache in Rust, bounded ring cache in JS).
  - **Hardware AutoTuner & Equilibration Gatekeeper (`autotuner.rs`, `telemetry.rs`)**: Detects GPU compute capability (`sm_120` PTX pre-flight), diagnoses GPU-stalling `.mdp` parameters (`tau_p < 2.0 ps` forcing `nstpcouple=2`, `nstcomm=10`, uncompressed `.trr` I/O floods), plans `-pinoffset` dual-GPU concurrency, and parses incremental `md.log` and `telemetry.jsonl` streams without re-reading multi-gigabyte logs.
- **Multi-Job Concurrency & Zero-Download Remote HPC Tunneling (`jobs.rs`, `targets.rs`)**: Supports up to 4 concurrent jobs across distinct `(target, work_dir)` workspaces with cross-process disk reconciliation, Windows PID-reuse guards, POSIX single-quoted SSH/WSL execution (`BatchMode=yes`, `StrictHostKeyChecking=yes`), directive-sanitized Slurm (`#SBATCH`) and PBS Pro (`#PBS`) batch script generation alongside Slurm/SGE/PBS status and cancellation commands, allowlisted `scp` artifact pull with automatic `.bak` backups, and an `ssh -N -L` tunnel cockpit for streaming multi-gigabyte remote trajectories without downloading them locally.
- **HITL AI Diagnostics & Portable Ecosystem Contracts (`ai_bridge.rs`, `ecosystem/*`)**: Offers zero-key redacted `Prompt Handoff`, read-only local CLI bridge detection (`codex`/`claude`/`gemini`), SSRF-hardened optional HTTPS endpoints (DNS pinning, `--max-redirs 0`, stdin-only keys), and a read-only Unified Diff `.mdp` patcher requiring explicit human approval before writing with `.bak` backups. Cross-repository contracts (`dynamol.run_bundle.v1`, 4-stage SHA-256 `molforge.provenance.v1`, `opv.qc_couplings.v1`, `ecofig.style.v1`, `molnova.scene.v1`) enforce zero hardcoded absolute paths.

![DynaMol-Studio dockable workbench showing the 12-step MD pipeline, 3D WebGL viewport, and publication-grade XVG analysis.](../docs/images/01_workbench_light.png)

# Reproducible Core Benchmarks

To quantify the overhead of the pure-Rust scientific kernels independent of external MD engines, the repository ships a deterministic release benchmark (`cargo run --release -p gmx-core --example bench_core`). On a 16-logical-thread x86-64 workstation (Windows 11, Rust stable `--release`), synthetic fixtures yield sub-millisecond to low-millisecond latencies well below interactive UI budgets:

| Kernel (`gmx-core`, release build) | Deterministic Fixture | Mean Latency |
| :--- | :--- | ---: |
| `.edr` ENX v5 decode + series extraction | 500 frames × 5 terms (45.1 KiB) | 0.388 ms |
| `.dmtj` v2 sparse frame-header indexing | 100 frames, 1,000 → 505 atoms (450.7 KiB) | 1.278 ms |
| `.dmtj` v2 `GMXF` packet + PBC unwrap | Mean per frame (910.2 KB total across 100 frames) | 0.057 ms |
| Topology `#include`/`#ifdef` + net-charge audit | 1,000 atoms (`#ifdef POSRES` enabled) | 1.170 ms |
| Incremental `md.log` telemetry parser | 1,000 energy blocks (~10k lines, 289.1 KiB) | 3.134 ms |
| HITL MDP Performance Doctor + LCS Diff | Unoptimized NPT `.mdp` audit & Unified Diff | 0.007 ms |

These benchmarks verify orchestration and parsing responsiveness only; physical integration speed remains governed by the underlying GROMACS or DynaMol compute engine.

# Quality Assurance and Reproducibility

DynaMol-Studio enforces strict scientific honesty: process exit code `0` confirms execution completion and never substitutes for force-field, ensemble, or equilibration verification. Continuous quality assurance runs on GitHub Actions across `windows-latest`, `ubuntu-22.04`, and `macos-15`, combining `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings`, Rust unit and hardening matrices, Vitest frontend unit tests, Python architecture/theme contract suites, an append-only red-team regression ledger (`FAILURE_LEDGER.md`), live Ubuntu GROMACS physics E2E verification (`tests/ci_real_gmx_and_daemon_e2e.py`), and dual-engine RunBundle/Provenance/SSH-tunnel/HITL-diff E2E verification (`tests/ci_dual_engine_bundle_e2e.py`).

# Acknowledgements

`DynaMol-Studio` builds upon the open-source GROMACS, Rust, Tauri, React, ECharts, `molly`, and `3Dmol.js` ecosystems.

# References
