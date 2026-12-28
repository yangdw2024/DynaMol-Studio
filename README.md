# DynaMol-Studio

[![CI](https://github.com/yangdw2024/DynaMol-Studio/actions/workflows/ci.yml/badge.svg)](https://github.com/yangdw2024/DynaMol-Studio/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/yangdw2024/DynaMol-Studio)](https://github.com/yangdw2024/DynaMol-Studio/releases)
[![Live Sandbox](https://img.shields.io/badge/Live_Sandbox-GitHub_Pages-009E73.svg)](https://yangdw2024.github.io/DynaMol-Studio/)
[![npm](https://img.shields.io/npm/v/@yangdw2024/gromacs-studio)](https://www.npmjs.com/package/@yangdw2024/gromacs-studio)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

[English](README.md) | [中文说明](README_ZH.md) | [Live Browser Sandbox](https://yangdw2024.github.io/DynaMol-Studio/) | [Full User Manual (中文说明书)](docs/USER_MANUAL.md) | [Validation & Boundaries](docs/VALIDATION.md) | [JOSS Paper Draft](paper/paper.md)

**DynaMol-Studio** is a next-generation dual-engine (`GROMACS + DynaMol`) molecular dynamics workbench, hardware-aware GPU AutoTuner, full-parity headless web daemon (`gmx-studio-daemon`), standalone transactional solvent evaporation CLI (`gmx-studio-sa-delete`), and official 22-tool Rust MCP server (`Tauri 2 + React 19 + Dockview + 3Dmol WebGL + ECharts 6 + Rust`), supporting both standard GROMACS workflows and the 8-repository OPV/OSC computational ecosystem (`dynamol.run_bundle.v1`, `opv.qc_couplings.v1`, `telemetry.jsonl`, `ecofig.style.v1`, and `molnova.scene.v1`).

> **Scientific honesty**: Exit code `0` confirms process completion—never force-field, ensemble, or convergence correctness. Always inspect `.gro`, `md.log`, and equilibrium criteria.

![GROMACS Studio Animated Walkthrough](docs/images/demo_walkthrough.gif)

---

> **Name note**: Formerly published as `GROMACS-Studio` (npm `@yangdw2024/gromacs-studio`). Legacy CLI binaries (`gmx-mcp`, `gmx-studio-daemon`) and GitHub redirects remain 100% compatible.

## Key Features

- **Dockable Zero-Dead-Panel Workbench**: Free resizing, split presets (`Simulation` / `3D Viewer` / `Analysis` / `Split`), maximize, and pop-out floating groups powered by Dockview.
- **9 Scientific Themes + 8 Font Presets + ClearType Fidelity**: 3 light (`light`, `ivory`, `cyan`) and 6 neutral-charcoal dark (`graphite`, `nord`, `midnight`, `emerald`, `amber`, `obsidian`) themes, `12–26px` root font scaling, Arial + Microsoft YaHei pairing, and native Windows ClearType (`-webkit-font-smoothing: auto`).
- **Publication-Grade 2D XVG Plotting (`FloatingPlotCard`)**: Decoupled from UI dark mode (`ACS Bold` white default, `Nature Minimal`, `Transparent Ink`, `Dark Talk`), 7 palettes (incl. Okabe-Ito colorblind-safe), paired `reverseX` / `reverseY`, right-click draggable/resizable control card, 600 DPI PNG, true vector SVG, and CSV / LaTeX (`booktabs`) / Word three-line table exports.
- **Zero-OOM 3D Molecular Viewport & Dual `.xtc` / Variable-Atom `.dmtj` Streaming Player**: `Ball & Stick`, **`Licorice (0.16 Å)`**, `Stick`, `Cartoon`, `Sphere`, `Line`; pure-Rust sparse XDR/`DMTJ` header indexing + 72-byte `GMXF` binary frame streaming (including live active-atom shrinking during DynaMol `--evap-z` thin-film solvent evaporation) + in-place `Float32Array` WebGL coordinate hot-patching, direct pure-Rust GROMACS `.edr` (`enx` v1–v5 single/double precision) 600 DPI plotting, pure-Rust `#include`/`#ifdef` topology & net-charge pre-flight auditor, and 1-click built-in OPV PM6:CF demo workspace.
- **Safe MD Pipeline, Chained PBC & Transactional SA Evaporation**: Defaults strictly to `-maxwarn 0` with `simulation_manifest.json` override audit logging; 1-click 3-step chained PBC pipeline (`whole -> nojump -> center + compact`); directive-safe small-molecule `.itp` topology merger; standalone cross-platform `gmx-studio-sa-delete` binary.
- **Hardened Rust Core, Unified 73-Command RPC, Multi-Job Concurrency, Zero-Download SSH Tunnel & 22-Tool MCP Server (`dynamol-mcp` / `gmx-mcp`)**: Thin 78-line Tauri shell + full-parity `dynamol-daemon` (`127.0.0.1:18430`) sharing `gmx_core::rpc` and up to 4 concurrent cross-process jobs (`MAX_CONCURRENT_JOBS = 4`); fail-closed `ssh -N -L` HPC daemon tunnel generator for zero-download remote trajectory streaming; HITL AI Unified Diff `.mdp` patcher with automatic `.bak` backup; `MdEngineAdapter` (`GROMACS | DynaMol`), MolForge `opv.qc_couplings.v1` pipeline builder, `MDP Performance Doctor & GPU AutoTuner`, `ecofig.style.v1` 2D plotting, and `molnova.scene.v1` 600 DPI 3D handoff.

## Feature Gallery

| MD 12-Step Pipeline (`light`) | 3D Molecular Viewport |
| :---: | :---: |
| ![Workbench Light](docs/images/01_workbench_light.png) | ![3D Viewport](docs/images/02_viewer3d_licorice.png) |
| **Publication 2D XVG + `FloatingPlotCard`** | **Dark Theme (`emerald`) + White ACS Canvas** |
| ![XVG Floating Card](docs/images/03_xvg_acs_floatcard.png) | ![Emerald Theme](docs/images/04_theme_emerald.png) |
| **Omni Command Library (90+)** | **AI Agent · MCP Studio** |
| ![Omni Commands](docs/images/05_omni_commands.png) | ![MCP Studio](docs/images/09_mcp_studio.png) |

## Quick Start

```bash
# Install & run browser UI preview (clearly labeled synthetic demo data)
npm ci
npm run build
npm run preview

# Run full Rust tests & Clippy
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings

# Run desktop app (requires Rust 1.80+, Node 20+, Tauri 2 prerequisites)
npm run tauri dev

# Run frontend & security contract checks
python -m unittest discover -s tests -p "test_*.py" -v
```

## Ecosystem Boundaries

| Repository | Responsibility |
| :--- | :--- |
| **`DynaMol-Studio`** (this repo) | Next-gen Tauri 2 + React + Rust desktop workbench & `gmx-mcp` server |
| `GROMACS-GUI` | Mature PyQt5 desktop suite (OPV workflows, legacy portable Windows ZIP) |
| `WaveCraft` | Multiwfn / quantum-chemistry wavefunction workbench (design standard origin) |
| `MolNova` | High-scale molecular & trajectory 3D visualization |

## Known Limitations

See [docs/VALIDATION.md](docs/VALIDATION.md) for full red-team QA evidence and honest disclosures:
- Cancelling WSL2/SSH jobs terminates the local wrapper process; detached SLURM/nohup descendants require cluster-side `scancel`.
- Non-Windows non-BOM GBK logs fall back to lossy UTF-8 (Windows uses native `kernel32!MultiByteToWideChar(936)`).
- Streaming 3D playback natively decodes compressed `.xtc` trajectories via pure-Rust sparse XDR indexing; uncompressed `.trr` velocity/force trajectories should be converted to `.xtc` via the Trajectory PBC panel before timeline streaming. The built-in 3D viewport uses `3Dmol.js` (WebGL) for fast interactive inspection (recommended up to ~100k atoms); for million-atom or publication ray-traced scenes, export directly via `molnova.scene.v1` to `MolNova` or VMD.
- Cross-platform GitHub Actions CI & Release workflows verify and package Windows (`.msi`/`.exe`), Ubuntu Linux (`.deb`/`.AppImage`), and macOS (`aarch64` & `x86_64` `.dmg`) desktop installers plus standalone `gmx-mcp`, `gmx-studio-daemon`, and `gmx-studio-sa-delete` binaries.

## Documentation & Governance

- [User Manual (中文说明书)](docs/USER_MANUAL.md)
- [Validation & Red-Team Evidence](docs/VALIDATION.md)
- [Job Execution & MCP Setup](docs/development/2026-11-18/JOBS.md)
- [CHANGELOG](CHANGELOG.md) · [SECURITY](SECURITY.md) · [CONTRIBUTING](CONTRIBUTING.md) · [CODE_OF_CONDUCT](CODE_OF_CONDUCT.md) · [CITATION.cff](CITATION.cff)

## License

MIT License. Copyright (c) 2024–2026 `yangdw2024`.
