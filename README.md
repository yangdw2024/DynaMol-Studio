<div align="center">

<br />

<img src="src-tauri/icons/128x128@2x.png" width="84" height="84" alt="DynaMol-Studio" />

# DynaMol-Studio

**3.56 MB native GROMACS + DynaMol workbench, zero-download HPC trajectory streamer & 22-tool Rust MCP server.**

[![CI](https://github.com/yangdw2024/DynaMol-Studio/actions/workflows/ci.yml/badge.svg)](https://github.com/yangdw2024/DynaMol-Studio/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/yangdw2024/DynaMol-Studio)](https://github.com/yangdw2024/DynaMol-Studio/releases)
[![npm](https://img.shields.io/npm/v/@yangdw2024/gromacs-studio)](https://www.npmjs.com/package/@yangdw2024/gromacs-studio)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

**[Website](https://yangdw2024.github.io/DynaMol-Studio/)** &nbsp;·&nbsp; **[Live Browser Sandbox →](https://yangdw2024.github.io/DynaMol-Studio/sandbox/)** &nbsp;·&nbsp; **[User Manual (中文)](docs/USER_MANUAL.md)** &nbsp;·&nbsp; **[Validation & Boundaries](docs/VALIDATION.md)** &nbsp;·&nbsp; **[JOSS Draft](paper/paper.md)** &nbsp;·&nbsp; **[Agent SKILL.md](SKILL.md)**

<sub>
<b>English</b> ·
<a href="README_ZH.md">简体中文</a>
</sub>

<br /><br />

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/hero-light.svg" />
  <img src="docs/assets/hero-dark.svg" width="900" alt="DynaMol-Studio unified pure-Rust architecture: 3.56 MB Tauri 2 desktop workbench, zero-download SSH-tunneled HPC daemon, and 22-tool Rust MCP server" />
</picture>

</div>

<br />

> You shouldn't have to download 20 GB `.xtc` files from an HPC cluster just to inspect equilibration, chase unrecorded `-maxwarn` overrides across fragile shell scripts, or give an AI agent unrestricted shell access to your simulation workspace.
>
> **DynaMol-Studio** puts a single pure-Rust scientific core (`gmx-core`, `0 .unwrap()` in production) behind a **3.56 MB** Tauri 2 desktop workbench, a full-parity headless SSH web daemon (`dynamol-daemon`), a standalone transactional solvent-evaporation CLI (`gmx-studio-sa-delete`), and an official **22-tool Rust MCP server** (`dynamol-mcp` / `gmx-mcp`)—supporting both standard GROMACS workflows and the OPV/OSC dual-engine ecosystem (`dynamol.run_bundle.v1`, `opv.qc_couplings.v1`, `telemetry.jsonl`, `ecofig.style.v1`, `molnova.scene.v1`).

> **Scientific honesty**: Exit code `0` confirms process completion—never force-field, ensemble, or convergence correctness. Always inspect `.gro`, `md.log`, and equilibrium criteria.

<div align="center">

![DynaMol-Studio Animated Walkthrough](docs/images/demo_walkthrough.gif)

<sub>**Name note**: Formerly published as `GROMACS-Studio` (npm `@yangdw2024/gromacs-studio`). Legacy CLI binaries (`gmx-mcp`, `gmx-studio-daemon`) and GitHub redirects remain 100% compatible.</sub>

</div>

<br />

## Quick Start

Ask your AI agent (Claude Code, Codex, Cursor, Gemini CLI) to set up MCP automatically:

```text
Read https://yangdw2024.github.io/DynaMol-Studio/SKILL.md and configure DynaMol-Studio MCP on this machine
```

Or install directly from [GitHub Releases](https://github.com/yangdw2024/DynaMol-Studio/releases/latest) (all binaries verified via [`SHA256SUMS.txt`](https://github.com/yangdw2024/DynaMol-Studio/releases/download/v0.5.0/SHA256SUMS.txt)):

| Platform | Desktop Workbench (Tauri 2) | Standalone MCP + Headless Daemon |
| :--- | :--- | :--- |
| **Windows** · 10 / 11 (x64) | [Setup `.exe` (3.56 MB)](https://github.com/yangdw2024/DynaMol-Studio/releases/download/v0.5.0/DynaMol-Studio_0.5.0_x64-setup.exe) · [`.msi` (5.00 MB)](https://github.com/yangdw2024/DynaMol-Studio/releases/download/v0.5.0/DynaMol-Studio_0.5.0_x64_en-US.msi) | [windows-x64 `.zip` (5.04 MB)](https://github.com/yangdw2024/DynaMol-Studio/releases/download/v0.5.0/dynamol-studio-mcp-v0.5.0-x86_64-pc-windows-msvc.zip) |
| **macOS** · Apple Silicon & Intel | [arm64 `.dmg` (6.67 MB)](https://github.com/yangdw2024/DynaMol-Studio/releases/download/v0.5.0/DynaMol-Studio_0.5.0_aarch64.dmg) · [x64 `.dmg` (6.81 MB)](https://github.com/yangdw2024/DynaMol-Studio/releases/download/v0.5.0/DynaMol-Studio_0.5.0_x64.dmg) | [arm64 `.tar.gz` (5.21 MB)](https://github.com/yangdw2024/DynaMol-Studio/releases/download/v0.5.0/dynamol-studio-mcp-v0.5.0-aarch64-apple-darwin.tar.gz) · [x64 `.tar.gz` (5.39 MB)](https://github.com/yangdw2024/DynaMol-Studio/releases/download/v0.5.0/dynamol-studio-mcp-v0.5.0-x86_64-apple-darwin.tar.gz) |
| **Linux** · Ubuntu / Debian / Fedora | [`.deb` (6.52 MB)](https://github.com/yangdw2024/DynaMol-Studio/releases/download/v0.5.0/DynaMol-Studio_0.5.0_amd64.deb) · [`.rpm` (6.53 MB)](https://github.com/yangdw2024/DynaMol-Studio/releases/download/v0.5.0/DynaMol-Studio-0.5.0-1.x86_64.rpm) · [`.AppImage`](https://github.com/yangdw2024/DynaMol-Studio/releases/download/v0.5.0/DynaMol-Studio_0.5.0_amd64.AppImage) | [linux-x64 `.tar.gz` (5.81 MB)](https://github.com/yangdw2024/DynaMol-Studio/releases/download/v0.5.0/dynamol-studio-mcp-v0.5.0-x86_64-unknown-linux-gnu.tar.gz) |
| **npm / npx** (SHA-256 verified launcher) | — | `npx -y @yangdw2024/gromacs-studio` |

<br />

## Pure-Rust Core Benchmarks

Inspect `.edr` energies, `.xtc`/`.dmtj` trajectories, and `#ifdef` topologies **even on laptops without a local `gmx` binary**:

<div align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/bench-core-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/bench-core-light.svg" />
  <img src="docs/assets/bench-core-dark.svg" width="900" alt="Pure-Rust core benchmark latencies under 4 ms" />
</picture>
</div>

<details>
<summary>View exact reproducible benchmark table (<code>cargo run --release -p gmx-core --example bench_core</code>)</summary>

| Kernel (`gmx-core`, `--release`) | Deterministic Fixture | Mean Latency |
| :--- | :--- | ---: |
| HITL MDP Performance Doctor + LCS Diff | Unoptimized NPT `.mdp` audit & Unified Diff | **0.007 ms** |
| `.dmtj` v2 `GMXF` packet + PBC unwrap | Mean per frame (1,000 → 505 atoms, 100 frames) | **0.057 ms** |
| `.edr` ENX v5 decode + series extraction | 500 frames × 5 terms (45.1 KiB) | **0.388 ms** |
| Topology `#include`/`#ifdef` + net-charge audit | 1,000 atoms (`#ifdef POSRES` enabled) | **1.170 ms** |
| `.dmtj` v2 sparse frame-header indexing | 100 frames, 1,000 → 505 atoms (450.7 KiB) | **1.278 ms** |
| Incremental `md.log` telemetry parser | 1,000 energy blocks (~10k lines, 289.1 KiB) | **3.134 ms** |

</details>

<br />

## How It Compares

| Capability | **DynaMol-Studio** | CLI + VMD / PyMOL | CHARMM-GUI | Thin Python GROMACS MCPs |
| :--- | :---: | :---: | :---: | :---: |
| **Native desktop installer** | **3.56–6.81 MB** (Tauri 2) | 100–500+ MB | Web only | None (CLI only) |
| **Zero-`gmx` `.edr`/`.xtc` reading** | **Yes** (pure Rust) | Requires `gmx` / plugins | No | Requires local `gmx` |
| **Zero-download HPC streaming** | **Yes** (`ssh -N -L` daemon) | Manual `scp` / X11 | No | Local / container only |
| **`-maxwarn 0` audit manifest** | **Yes** (enforced) | Manual | Partial | No |
| **22-tool sandboxed MCP + HITL diff** | **Yes** (`RT-01`..`RT-22`) | No | No | Thin shell wrappers |
| **Publication 600 DPI XVG / LaTeX** | **Yes** (ACS / Nature) | External scripts | No | No |
| **Force-field / membrane assembly** | No (use CHARMM-GUI / ACPYPE) | Plugins | **Best-in-class** | No |
| **Million-atom ray-traced 3D** | Exports to `MolNova` / VMD | **Best-in-class** | No | No |

<br />

## Key Features

- **Dockable Zero-Dead-Panel Workbench**: Free resizing, split presets (`Simulation` / `3D Viewer` / `Analysis` / `Split`), maximize, and pop-out floating groups powered by Dockview.
- **9 Scientific Themes + 8 Font Presets + ClearType Fidelity**: 3 light (`light`, `ivory`, `cyan`) and 6 neutral-charcoal dark (`graphite`, `nord`, `midnight`, `emerald`, `amber`, `obsidian`) themes, `12–26px` root font scaling, Arial + Microsoft YaHei pairing, and native Windows ClearType (`-webkit-font-smoothing: auto`).
- **Publication-Grade 2D XVG Plotting (`FloatingPlotCard`)**: Decoupled from UI dark mode (`ACS Bold` white default, `Nature Minimal`, `Transparent Ink`, `Dark Talk`), 7 palettes (incl. Okabe-Ito colorblind-safe), paired `reverseX` / `reverseY`, right-click draggable/resizable control card, 600 DPI PNG, true vector SVG, and CSV / LaTeX (`booktabs`) / Word three-line table exports.
- **Zero-OOM 3D Molecular Viewport & Dual `.xtc` / Variable-Atom `.dmtj` Streaming Player**: `Ball & Stick`, **`Licorice (0.16 Å)`**, `Stick`, `Cartoon`, `Sphere`, `Line`; pure-Rust sparse XDR/`DMTJ` header indexing + 72-byte `GMXF` binary frame streaming + in-place `Float32Array` WebGL hot-patching, direct pure-Rust GROMACS `.edr` (`enx` v1–v5 single/double precision) 600 DPI plotting, `#include`/`#ifdef` topology & net-charge pre-flight auditor, and 1-click built-in OPV PM6:CF demo workspace.
- **Safe MD Pipeline, Chained PBC & Transactional SA Evaporation**: Defaults strictly to `-maxwarn 0` with `simulation_manifest.json` override audit logging; 1-click 3-step chained PBC pipeline (`whole -> nojump -> center + compact`); directive-safe small-molecule `.itp` topology merger; standalone cross-platform `gmx-studio-sa-delete` binary.
- **Hardened Rust Core, Unified 73-Command RPC, Multi-Job Concurrency & Zero-Download SSH Tunnel**: Thin 91-line Tauri shell + full-parity `dynamol-daemon` (`127.0.0.1:18430`, mandatory 256-bit CSPRNG Bearer token & `--workspace-root` sandbox) sharing `gmx_core::rpc` and up to 4 concurrent cross-process jobs (`MAX_CONCURRENT_JOBS = 4`); fail-closed `ssh -N -L` tunnel generator; HITL Unified Diff `.mdp` patcher with automatic `.bak` backup; `Standard GROMACS` / `OPV Ecosystem` 1-click profile switcher.

## Feature Gallery

| MD 12-Step Pipeline (`light`) | 3D Molecular Viewport |
| :---: | :---: |
| ![Workbench Light](docs/images/01_workbench_light.png) | ![3D Viewport](docs/images/02_viewer3d_licorice.png) |
| **Publication 2D XVG + `FloatingPlotCard`** | **Dark Theme (`emerald`) + White ACS Canvas** |
| ![XVG Floating Card](docs/images/03_xvg_acs_floatcard.png) | ![Emerald Theme](docs/images/04_theme_emerald.png) |
| **Omni Command Library (90+)** | **AI Agent · MCP Studio** |
| ![Omni Commands](docs/images/05_omni_commands.png) | ![MCP Studio](docs/images/09_mcp_studio.png) |

## Ecosystem Boundaries

| Repository | Responsibility |
| :--- | :--- |
| **`DynaMol-Studio`** (this repo) | Next-gen Tauri 2 + React + Rust desktop workbench, headless HPC daemon & 22-tool `gmx-mcp` server |
| `GROMACS-GUI` | Mature PyQt5 desktop suite (OPV workflows, legacy portable Windows ZIP) |
| `WaveCraft` | Multiwfn / quantum-chemistry wavefunction workbench (design standard origin) |
| `MolNova` | High-scale molecular & trajectory 3D visualization |

<details>
<summary><b>Build from source &amp; run full verification suite</b></summary>

```bash
# Install & run browser UI preview (clearly labeled synthetic demo data)
npm ci && npm test && npm run build
npm run preview

# Run full Rust tests, strict Clippy & reproducible benchmarks
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings
cargo run --release -p gmx-core --example bench_core

# Run desktop app (requires Rust 1.80+, Node 20+, Tauri 2 prerequisites)
npm run tauri dev

# Run frontend & security contract checks
python -m unittest discover -s tests -p "test_*.py" -v
```

</details>

## Known Limitations

See [docs/VALIDATION.md](docs/VALIDATION.md) and [FAILURE_LEDGER.md](FAILURE_LEDGER.md) for full red-team QA evidence and honest disclosures:
- Cancelling WSL2/SSH jobs terminates the local wrapper process; detached SLURM/nohup descendants require cluster-side `scancel`.
- Non-Windows non-BOM GBK logs fall back to lossy UTF-8 (Windows uses native `kernel32!MultiByteToWideChar(936)`).
- Streaming 3D playback natively decodes compressed `.xtc` and `.dmtj` trajectories; uncompressed `.trr` files should be converted to `.xtc` via the Trajectory PBC panel before timeline streaming. The built-in `3Dmol.js` viewport is recommended up to ~100k atoms; export million-atom or ray-traced scenes via `molnova.scene.v1` to `MolNova` or VMD.

<div align="center">

<sub>
Licensed under <a href="LICENSE">MIT</a> · <a href="SECURITY.md">Security</a> · <a href="THIRD_PARTY_LICENSES.md">Third-Party Licenses</a> · <a href="FAILURE_LEDGER.md">Red-Team Ledger</a> · <a href="CHANGELOG.md">Changelog</a> · <a href="CONTRIBUTING.md">Contributing</a> · <a href="CITATION.cff">Cite</a> · Not affiliated with the GROMACS development team.<br />
Copyright (c) 2024–2026 <a href="https://github.com/yangdw2024">yangdw2024</a>
</sub>

</div>
