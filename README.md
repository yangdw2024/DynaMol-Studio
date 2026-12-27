# GROMACS Studio

[![CI](https://github.com/yangdw2024/GROMACS-Studio/actions/workflows/ci.yml/badge.svg)](https://github.com/yangdw2024/GROMACS-Studio/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/yangdw2024/GROMACS-Studio)](https://github.com/yangdw2024/GROMACS-Studio/releases)
[![npm](https://img.shields.io/npm/v/@yangdw2024/gromacs-studio)](https://www.npmjs.com/package/@yangdw2024/gromacs-studio)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

[English](README.md) | [中文说明](README_ZH.md) | [Full User Manual (中文说明书)](docs/USER_MANUAL.md) | [Validation & Boundaries](docs/VALIDATION.md)

**GROMACS Studio** is a next-generation dual-engine (`GROMACS + DynaMol`) molecular dynamics workbench, hardware-aware GPU AutoTuner, headless web daemon (`gmx-studio-daemon`), and official 18-tool Rust MCP server (`Tauri 2 + React 19 + Dockview + 3Dmol WebGL + ECharts 6 + Rust`), engineered for the 8-repository OPV/OSC computational ecosystem (`dynamol.run_bundle.v1`, `telemetry.jsonl`, `ecofig.style.v1`, and `molnova.scene.v1`).

> **Scientific honesty**: Exit code `0` confirms process completion—never force-field, ensemble, or convergence correctness. Always inspect `.gro`, `md.log`, and equilibrium criteria.

![GROMACS Studio Animated Walkthrough](docs/images/demo_walkthrough.gif)

---

## Key Features

- **Dockable Zero-Dead-Panel Workbench**: Free resizing, split presets (`Simulation` / `3D Viewer` / `Analysis` / `Split`), maximize, and pop-out floating groups powered by Dockview.
- **9 Scientific Themes + 8 Font Presets + ClearType Fidelity**: 3 light (`light`, `ivory`, `cyan`) and 6 neutral-charcoal dark (`graphite`, `nord`, `midnight`, `emerald`, `amber`, `obsidian`) themes, `12–26px` root font scaling, Arial + Microsoft YaHei pairing, and native Windows ClearType (`-webkit-font-smoothing: auto`).
- **Publication-Grade 2D XVG Plotting (`FloatingPlotCard`)**: Decoupled from UI dark mode (`ACS Bold` white default, `Nature Minimal`, `Transparent Ink`, `Dark Talk`), 7 palettes (incl. Okabe-Ito colorblind-safe), paired `reverseX` / `reverseY`, right-click draggable/resizable control card, 600 DPI PNG, true vector SVG, and CSV / LaTeX (`booktabs`) / Word three-line table exports.
- **Interactive 3D Molecular Viewport**: `Ball & Stick`, **`Licorice (0.16 Å)`**, `Stick`, `Cartoon`, `Sphere`, `Line`; `Front / Side / Top / Reset` views; independent atom labels (off by default, auto contrast ink); solvent toggle, crystal box, and SA Z-cut plane.
- **Safe MD Pipeline & SA Evaporation**: Defaults strictly to `-maxwarn 0` with `simulation_manifest.json` override audit logging; distinguishes spatial `z_top`/`z_bottom` from GRO record order; automatic `.bak` backup rollback vs. artifact reuse.
- **Hardened Rust Core, Headless Web Daemon & Official 18-Tool Dual-Engine MCP Server (`gmx-mcp`)**: Native `MdEngineAdapter` (`GROMACS | DynaMol`), `MDP Performance Doctor & GPU AutoTuner` (`sm_120` PTX pre-flight, `tau_p`/`nstcomm` sync tuning, 20 ps micro-benchmarks, `-pinoffset` dual concurrency, `.xtc` CRLF integrity check), Physical Equilibration Gatekeeper, `ecofig.style.v1` 1:1 print-scale 2D plotting (`.xvg` + DynaMol `.csv`), one-click `molnova.scene.v1` 600 DPI 3D handoff, and `gmx-studio-daemon` (`127.0.0.1:18430`) for headless Linux servers.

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
| **`GROMACS-Studio`** (this repo) | Next-gen Tauri 2 + React + Rust desktop workbench & `gmx-mcp` server |
| `GROMACS-GUI` | Mature PyQt5 desktop suite (OPV workflows, legacy portable Windows ZIP) |
| `WaveCraft` | Multiwfn / quantum-chemistry wavefunction workbench (design standard origin) |
| `MolNova` | High-scale molecular & trajectory 3D visualization |

## Known Limitations

See [docs/VALIDATION.md](docs/VALIDATION.md) for full red-team QA evidence and honest disclosures:
- Cancelling WSL2/SSH jobs terminates the local wrapper process; detached SLURM/nohup descendants require cluster-side `scancel`.
- Non-Windows non-BOM GBK logs fall back to lossy UTF-8 (Windows uses native `kernel32!MultiByteToWideChar(936)`).
- CI currently runs on `windows-latest`; Linux/macOS WebKitGTK runners are not yet tested.

## Documentation & Governance

- [User Manual (中文说明书)](docs/USER_MANUAL.md)
- [Validation & Red-Team Evidence](docs/VALIDATION.md)
- [Job Execution & MCP Setup](docs/development/2026-11-18/JOBS.md)
- [CHANGELOG](CHANGELOG.md) · [SECURITY](SECURITY.md) · [CONTRIBUTING](CONTRIBUTING.md) · [CODE_OF_CONDUCT](CODE_OF_CONDUCT.md) · [CITATION.cff](CITATION.cff)

## License

MIT License. Copyright (c) 2024–2026 `yangdw2024`.
