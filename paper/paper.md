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
date: 27 December 2026
bibliography: paper.bib
---

# Summary

**DynaMol-Studio** (formerly published as `GROMACS-Studio`) is a cross-platform desktop workbench, lightweight headless HTTP daemon (`gmx-studio-daemon`), transactional solvent-evaporation CLI (`gmx-studio-sa-delete`), and Model Context Protocol (MCP) server (`gmx-mcp`, 22 typed tools) for orchestrating reproducible molecular dynamics (MD) simulations across both **GROMACS** (`gmx`) [@Abraham2015] and **DynaMol** (`dynamol`). Built on a shared pure-Rust domain core (`gmx-core`), Tauri 2, React 19, Dockview, ECharts 6, and `3Dmol.js` WebGL [@Rego2015], DynaMol-Studio unifies pre-flight topology auditing, zero-OOM binary trajectory and energy inspection, thermodynamic convergence monitoring, publication-grade 2D plotting, and provenance-checked cross-repository handoff into a single portable application without replacing upstream MD integrators.

# Statement of Need

Reproducible biomolecular, soft-matter, and organic photovoltaic (OPV) MD workflows routinely require coordinating numerous error-prone steps: force-field `#include` and macro preprocessing, net-charge neutralization, energy minimization and equilibration checks, large binary trajectory (`.xtc`, `.dmtj`) and energy (`.edr`) inspection, thin-film solvent evaporation staging, remote HPC submission, and publication-quality plotting. In practice, researchers often glue these steps together with brittle shell scripts containing machine-specific absolute paths, unlogged `-maxwarn` overrides, and manual copy-paste between graphical viewers and command-line pipelines.

`DynaMol-Studio` fills this gap by acting strictly as a **safe orchestration, inspection, and MCP interoperability layer** over established MD engines. It enforces `-maxwarn 0` defaults with explicit `simulation_manifest.json` override auditing, provides pure-Rust binary readers that operate even on machines without a local `gmx` installation, and preserves full backward compatibility with legacy CLI names (`gmx-mcp`, `gmx-studio-daemon`) and npm distribution (`@yangdw2024/gromacs-studio`).

# State of the Field

Existing MD software largely divides into three categories, leaving an unaddressed gap for an auditable, AI-ready, dual-engine workbench:

- **Mature visualization and preparation suites**: VMD [@Humphrey1996] (with QwikMD), PyMOL, and Mol* [@Sehnal2021] excel at high-scale 3D visualization and interactive molecular graphics, while web portals such as CHARMM-GUI [@Jo2008] automate initial system construction for biomolecular membranes and complexes. However, these tools are either visualization-centric without integrated GROMACS/HPC job ledgers and `-maxwarn 0` audit guardrails, or web-hosted services that do not execute local/SSH dual-engine pipelines or native MCP toolchains.
- **Lightweight GROMACS MCP wrappers**: Recent open-source MCP servers for GROMACS typically wrap `gmx` CLI commands in thin Python or Docker scripts. While convenient for basic agent invocation, they generally lack a synchronized desktop/web workbench, native binary `.edr`/`.xtc`/`.dmtj` parsers, topology `#ifdef`/charge pre-flight linters, and hardened HTTP daemon security controls.
- **DynaMol-Studio's scope and boundary**: DynaMol-Studio complements rather than replaces these tools. Its embedded `3Dmol.js` WebGL viewport targets fast interactive inspection and trajectory scrubbing (recommended up to ~100k atoms), while exporting `molnova.scene.v1` bundles for million-atom or publication ray-traced rendering in dedicated engines such as `MolNova` or VMD. A built-in workspace profile toggle separates standard GROMACS workflows from specialized OPV/DynaMol dual-engine features so general MD users are not burdened by domain-specific panels.

![DynaMol-Studio dockable workbench showing the 12-step MD pipeline, 3D WebGL viewport, and publication-grade XVG analysis.](../docs/images/01_workbench_light.png)

# Architecture and Key Features

The repository is organized into a pure-Rust workspace (`gmx-core`, `gmx-mcp`, `src-tauri`) paired with a modular React 19 + TypeScript frontend:

- **Pure-Rust Scientific Core (`gmx-core`)**: Implements `-maxwarn 0` command builders, MDP/PLUMED/MMPBSA generators, a pure-Rust topology preprocessor (`#include`, `#define`, `#undef`, `#ifdef`/`#ifndef`/`#else`/`#endif`, backslash line continuations, bounded macro expansion, and `$GMXLIB`/`-I` resolution) with exact net-charge and counter-ion auditing, and bounded binary readers for `.edr` (ENX v1–v5 single/double precision with EOF-checked subblock skipping), `.xtc` (sparse XDR header indexing + 72-byte `GMXF` binary streaming frames), and variable-atom `.dmtj` evaporation trajectories.
- **Unified RPC, MCP Server, and Hardened Headless Daemon**: A centralized `gmx_core::rpc` dispatcher and persistent job ledger serve the Tauri desktop app, the 22-tool stdio MCP server (`gmx-mcp`), and the loopback-by-default HTTP daemon (`gmx-studio-daemon`). The daemon enforces Bearer token authentication, `Host` header DNS-rebinding guards, percent-decoded path-traversal and null-byte blocking, canonical `dist` containment checks, and 15-second read timeouts.
- **Cross-Repository Provenance Contracts**: Validates portable `dynamol.run_bundle.v1`, `opv.molecule.v1`, `opv.qc_couplings.v1`, `molnova.scene.v1`, `ecofig.style.v1`, and 4-stage SHA-256 `molforge.provenance.v1` manifests for reproducible multi-tool workflows.
- **Decoupled Publication Plotting & Dual-Mode Workbench**: Combines Dockview layouts, 9 themes, ECharts 6 plotting decoupled from UI dark mode (600 DPI PNG, vector SVG, and CSV/LaTeX/Word three-line table exports), and switchable `Standard GROMACS` / `OPV Ecosystem` workspace profiles.

# Quality Assurance and Reproducibility

Software quality is continuously verified via cross-platform GitHub Actions CI (`windows-latest`, `ubuntu-22.04`, `macos-15`), strict Rust Clippy (`-D warnings`), `rustfmt`, Rust workspace unit tests, frontend Vitest unit tests, manifest/theme contract checks, an append-only red-team regression ledger (`FAILURE_LEDGER.md`), and a live end-to-end physics and daemon security suite (`tests/ci_real_gmx_and_daemon_e2e.py`) executed against a real GROMACS installation.

# Acknowledgements

`DynaMol-Studio` builds upon the open-source GROMACS, Rust, Tauri, React, ECharts, `molly`, and `3Dmol.js` ecosystems.

# References
