---
title: 'DynaMol-Studio: A Dual-Engine Molecular Dynamics Workbench, Headless Web Daemon, and MCP Server for Reproducible Organic Semiconductor Workflows'
tags:
  - molecular dynamics
  - GROMACS
  - DynaMol
  - organic photovoltaics
  - Tauri
  - Rust
  - Model Context Protocol
  - WebGPU
authors:
  - name: Dewu Yang
    affiliation: 1
affiliations:
  - name: Independent Researcher / Open-Source Scientific Computing Ecosystem
    index: 1
date: 27 December 2026
bibliography: paper.bib
---

# Summary

**DynaMol-Studio** (formerly published as `GROMACS-Studio`) is a cross-platform desktop workbench, lightweight headless HTTP daemon (`gmx-studio-daemon`), and Model Context Protocol (MCP) server (`gmx-mcp`, 22 structured tools) for orchestrating reproducible molecular dynamics (MD) simulations with both **GROMACS** (`gmx`) and **DynaMol** (`dynamol`). Built with Rust (`gmx-core`, `gmx-mcp`), Tauri 2, React 19, and 3Dmol/ECharts visualization, it unifies pre-flight topology verification, trajectory streaming, thermodynamic monitoring, and provenance-checked cross-repository handoff into a single zero-hardcoded-path application without replacing upstream MD integrators.

# Statement of Need

Reproducible organic photovoltaic (OPV) and soft-matter MD workflows routinely require coordinating multiple specialized tools: molecule preparation and parameterization, force-field `#include` and macro preprocessing, energy minimization and equilibration checks, large binary trajectory inspection (`.xtc`, `.dmtj`, `.edr`), solvent-evaporation staging, and publication plotting. Researchers frequently glue these steps together with brittle local shell scripts containing machine-specific absolute paths, weak validation of parameter changes, and manual copy-paste between graphical viewers and command-line HPC pipelines.

`DynaMol-Studio` addresses this gap by acting strictly as a **safe orchestration, inspection, and MCP interoperability layer** over established MD engines—GROMACS [@Abraham2015] and DynaMol—while preserving full backward compatibility with legacy CLI names (`gmx-mcp`, `gmx-studio-daemon`) and npm distribution (`@yangdw2024/gromacs-studio`).

# Architecture and Key Features

The workspace is separated into modular crates and a React frontend:

- **Pure-Rust Scientific Core (`gmx-core`)**: Provides command builders with `-maxwarn 0` defaults, MDP/PLUMED/MMPBSA generators, a pure-Rust topology preprocessor supporting `#include`, `#define`, `#undef`, `#ifdef`/`#ifndef`/`#else`/`#endif`, backslash continuations, bounded macro token substitution, and `$GMXLIB`/`-I` include resolution, exact net-charge and counter-ion pre-flight auditing, and bounded binary readers for `.edr` (ENX v5, single/double precision, EOF-checked subblock skipping), `.xtc`, and variable-atom `.dmtj` trajectories.
- **Cross-Repository Interoperability Contracts**: Reads and validates portable `dynamol.run_bundle.v1`, `opv.molecule.v1`, `opv.qc_couplings.v1`, `molnova.scene.v1`, and 4-stage SHA-256 `molforge.provenance.v1` manifests (`verify_molforge_provenance`), enabling tamper-evident data exchange with upstream preparation tools and downstream visualization pipelines.
- **MCP Server and Headless Daemon (`gmx-mcp`, `gmx-studio-daemon`)**: Exposes 22 typed MCP tools over stdio for AI-assisted workflow inspection and job orchestration, paired with a loopback-by-default HTTP daemon enforcing Bearer token authentication, `Host` header DNS-rebinding guards, percent-decoded path-traversal and backslash/null-byte blocking, canonical `dist` containment checks, and 15-second request read timeouts.
- **Desktop & Browser Workbench**: Combines Dockview multi-panel layouts, live `.xvg`/CSV publication plotting via ECharts, 3D molecular and streaming trajectory visualization powered by 3Dmol.js [@Rego2015], SSH/Slurm/PBS remote execution helpers, and an optional local CLI bridge [@DynaMolStudio2026].

# Quality Assurance and Reproducibility

Engineering quality is enforced continuously through cross-platform GitHub Actions CI (`windows-latest`, `ubuntu-22.04`, and macOS), Clippy (`-D warnings`), formatting checks, automated red-line repository auditing (`FAILURE_LEDGER.md`), and a live end-to-end physics and daemon security test suite (`tests/ci_real_gmx_and_daemon_e2e.py`) executed against a real GROMACS installation.

# Acknowledgements

`DynaMol-Studio` builds upon the open-source GROMACS, Rust, Tauri, React, ECharts, and 3Dmol.js ecosystems.

# References
