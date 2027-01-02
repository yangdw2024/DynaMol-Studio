<div align="center">

<br />

<img src="docs/assets/icon-256.png" width="88" height="88" alt="DynaMol-Studio" />

# DynaMol-Studio

**3.60 MB native GROMACS + DynaMol workbench, zero-download HPC trajectory streamer &amp; 22-tool Rust MCP server.**

[![CI](https://github.com/yangdw2024/DynaMol-Studio/actions/workflows/ci.yml/badge.svg)](https://github.com/yangdw2024/DynaMol-Studio/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/yangdw2024/DynaMol-Studio?color=0ea5e9)](https://github.com/yangdw2024/DynaMol-Studio/releases)
[![crates.io gmx-core](https://img.shields.io/crates/v/gmx-core?label=gmx-core&color=10b981)](https://crates.io/crates/gmx-core)
[![crates.io gmx-mcp](https://img.shields.io/crates/v/gmx-mcp?label=gmx-mcp&color=10b981)](https://crates.io/crates/gmx-mcp)
[![npm](https://img.shields.io/npm/v/@yangdw2024/gromacs-studio?color=f59e0b)](https://www.npmjs.com/package/@yangdw2024/gromacs-studio)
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
  <img src="docs/assets/hero-dark.svg" width="900" alt="DynaMol-Studio v0.7.0 unified pure-Rust architecture: 3.60 MB Tauri 2 desktop workbench, zero-download SSH-tunneled HPC daemon, and 22-tool Rust MCP server" />
</picture>

</div>

<br />

> You shouldn't have to download 20 GB `.xtc` files from an HPC cluster just to inspect equilibration, chase unrecorded `-maxwarn` overrides across fragile shell scripts, or give an AI agent unrestricted shell access to your simulation workspace.
>
> **DynaMol-Studio** puts a single pure-Rust scientific core (`gmx-core`, `0 .unwrap()` in production) behind a **3.60 MB** Tauri 2 desktop workbench, a full-parity headless SSH web daemon (`dynamol-daemon`), a standalone transactional solvent-evaporation CLI (`gmx-studio-sa-delete`), and an official **22-tool Rust MCP server** (`dynamol-mcp` / `gmx-mcp`)—supporting both standard GROMACS workflows and the OPV/OSC dual-engine ecosystem (`dynamol.run_bundle.v1`, `opv.qc_couplings.v1`, `telemetry.jsonl`, `ecofig.style.v1`, `molnova.scene.v1`).

> **Scientific honesty**: Exit code `0` confirms process completion—never force-field, ensemble, or convergence correctness. Always inspect `.gro`, `md.log`, and equilibrium criteria.

<div align="center">

![DynaMol-Studio Animated Walkthrough](docs/images/demo_walkthrough.gif)

<sub>**Name note**: Formerly published as `GROMACS-Studio` (npm `@yangdw2024/gromacs-studio`). Legacy CLI binaries (`gmx-mcp`, `gmx-studio-daemon`) and GitHub redirects remain 100% compatible. All walkthrough frames above are freshly recorded from the live `v0.7.0` build (clearly labeled browser preview demo data).</sub>

</div>

<br />

## Out-of-the-Box Ecosystem (Zero Friction from Trial to HPC)

Start in 10 seconds with **zero local GROMACS required**, then scale seamlessly to desktop, remote HPC clusters, AI agents, and sibling chemistry tools:

| Stage | How to Start | What Works Immediately |
| :--- | :--- | :--- |
| **1 · Instant Browser Try** | [Open Live Sandbox →](https://yangdw2024.github.io/DynaMol-Studio/sandbox/) | Full Dockview UI, 9 themes, 3Dmol preview, ACS/Nature plotting, and HITL diff (clearly labeled preview data) |
| **2 · Native Desktop (`3.60 MB`)** | Download `.exe` / `.dmg` / `.deb` below | Pure-Rust `.edr`/`.xtc`/`.dmtj` reading, `#ifdef` topology auditor, built-in OPV demo workspace, and 1-click `Standard GROMACS` / `OPV` profiles |
| **3 · Remote HPC + AI MCP** | `npx -y @yangdw2024/gromacs-studio` or `cargo install gmx-mcp` | Zero-download `ssh -N -L` trajectory streaming, Slurm/PBS/SGE submission, and 22-tool sandboxed MCP with HITL `.mdp` diff |
| **4 · Connected Research Stack** | Native JSON sidecar contracts | `MolForge` (`opv.qc_couplings.v1`) ↔ `CalChem` ↔ `WaveCraft` (`ecofig.style.v1`) ↔ `DynaMol-Studio` (`dynamol.run_bundle.v1`) ↔ `MolNova` (`molnova.scene.v1`) |

<br />

## Quick Start

Ask your AI agent (Claude Code, Codex, Cursor, Gemini CLI) to set up MCP automatically:

```text
Read https://yangdw2024.github.io/DynaMol-Studio/SKILL.md and configure DynaMol-Studio MCP on this machine
```

Or install directly from [GitHub Releases](https://github.com/yangdw2024/DynaMol-Studio/releases/latest) (all `v0.7.0` binaries verified via [`SHA256SUMS.txt`](https://github.com/yangdw2024/DynaMol-Studio/releases/download/v0.7.0/SHA256SUMS.txt)):

| Platform | Desktop Workbench (Tauri 2) | Standalone MCP + Headless Daemon |
| :--- | :--- | :--- |
| **Windows** · 10 / 11 (x64) | [Setup `.exe` (3.60 MB)](https://github.com/yangdw2024/DynaMol-Studio/releases/download/v0.7.0/DynaMol-Studio_0.7.0_x64-setup.exe) · [`.msi` (5.04 MB)](https://github.com/yangdw2024/DynaMol-Studio/releases/download/v0.7.0/DynaMol-Studio_0.7.0_x64_en-US.msi) | [windows-x64 `.zip` (5.11 MB)](https://github.com/yangdw2024/DynaMol-Studio/releases/download/v0.7.0/dynamol-studio-mcp-v0.7.0-x86_64-pc-windows-msvc.zip) |
| **macOS** · Apple Silicon & Intel | [arm64 `.dmg` (6.71 MB)](https://github.com/yangdw2024/DynaMol-Studio/releases/download/v0.7.0/DynaMol-Studio_0.7.0_aarch64.dmg) · [x64 `.dmg` (6.87 MB)](https://github.com/yangdw2024/DynaMol-Studio/releases/download/v0.7.0/DynaMol-Studio_0.7.0_x64.dmg) | [arm64 `.tar.gz` (5.26 MB)](https://github.com/yangdw2024/DynaMol-Studio/releases/download/v0.7.0/dynamol-studio-mcp-v0.7.0-aarch64-apple-darwin.tar.gz) · [x64 `.tar.gz` (5.45 MB)](https://github.com/yangdw2024/DynaMol-Studio/releases/download/v0.7.0/dynamol-studio-mcp-v0.7.0-x86_64-apple-darwin.tar.gz) |
| **Linux** · Ubuntu / Debian / Fedora | [`.deb` (6.57 MB)](https://github.com/yangdw2024/DynaMol-Studio/releases/download/v0.7.0/DynaMol-Studio_0.7.0_amd64.deb) · [`.rpm` (6.58 MB)](https://github.com/yangdw2024/DynaMol-Studio/releases/download/v0.7.0/DynaMol-Studio-0.7.0-1.x86_64.rpm) · [`.AppImage` (80.98 MB)](https://github.com/yangdw2024/DynaMol-Studio/releases/download/v0.7.0/DynaMol-Studio_0.7.0_amd64.AppImage) | [linux-x64 `.tar.gz` (5.86 MB)](https://github.com/yangdw2024/DynaMol-Studio/releases/download/v0.7.0/dynamol-studio-mcp-v0.7.0-x86_64-unknown-linux-gnu.tar.gz) |
| **npm / npx** (SHA-256 verified) | — | `npx -y @yangdw2024/gromacs-studio` |
| **Cargo / crates.io** | — | `cargo install gmx-mcp` |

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

## Scientific Capability Map (`v0.7.0`)

Four end-to-end pillars verified by **259 Vitest**, **151 Rust**, and **27 Python contract tests**:

<div align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/capabilities-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/capabilities-light.svg" />
  <img src="docs/assets/capabilities-dark.svg" width="900" alt="DynaMol-Studio v0.7.0 Scientific Capability Map across Prep, Run & Enhanced MD, Analysis & 600 DPI, and 3D & AI MCP" />
</picture>
</div>

<br />

## How It Compares

| Capability | **DynaMol-Studio** | CLI + VMD / PyMOL | CHARMM-GUI | Thin Python GROMACS MCPs |
| :--- | :---: | :---: | :---: | :---: |
| **Native desktop installer** | **3.60–6.87 MB** (Tauri 2) | 100–500+ MB | Web only | None (CLI only) |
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
- **Publication-Grade 2D XVG, FEL & Ensemble Plotting (`FloatingPlotCard`)**: Decoupled from UI dark mode (`ACS Bold` white default, `Nature Minimal`, `Transparent Ink`, `Dark Talk`), 7+ palettes (incl. Okabe-Ito colorblind-safe), **2D Boltzmann Free Energy Landscape (FEL)**, **H-bond / salt-bridge & MM-PBSA per-residue decomposition**, **block-average QC report**, **multi-replica `Mean ± 1σ` overlay**, 600 DPI PNG, true vector SVG, and CSV / LaTeX (`booktabs`) / Word three-line table exports.
- **Zero-OOM 3D Molecular Viewport & Dual `.xtc` / `.dmtj` Streaming Player**: `Ball & Stick`, **`Licorice (0.16 Å)`**, `Stick`, `Cartoon`, `Sphere`, `Line`; **live B-factor / RMSF coloring & interactive distance/angle/dihedral geometry measurement**; pure-Rust sparse XDR/`DMTJ` header indexing + 72-byte `GMXF` binary frame streaming, direct pure-Rust GROMACS `.edr` (`enx` v1–v5 single/double precision) decoding, `#include`/`#ifdef` topology & net-charge pre-flight auditor, and 1-click built-in OPV PM6:CF demo workspace.
- **Enhanced Sampling, Complex Prep & Transactional SA Evaporation**: Defaults strictly to `-maxwarn 0` with `simulation_manifest.json` override audit logging; **protein–ligand complex prep wizard**, **5 biomolecular & membrane presets**, **FEP λ-window + `gmx bar`**, **Umbrella/SMD + `gmx wham`**, **PLUMED MetaD/ABF**, 1-click 3-step chained PBC pipeline (`whole -> nojump -> center + compact`), and standalone cross-platform `gmx-studio-sa-delete` binary.
- **Hardened Rust Core, Unified 73-Command RPC, Live Log Search & Zero-Download SSH Tunnel**: Thin Tauri shell + full-parity `dynamol-daemon` (`127.0.0.1:18430`, mandatory 256-bit CSPRNG Bearer token & `--workspace-root` sandbox) sharing `gmx_core::rpc` and up to 4 concurrent cross-process jobs (`MAX_CONCURRENT_JOBS = 4`); fail-closed `ssh -N -L` tunnel generator; HITL Unified Diff `.mdp` patcher with automatic `.bak` backup; `Standard GROMACS` / `OPV Ecosystem` 1-click profile switcher.

## Feature Gallery (`v0.7.0` Live Captures)

| Safe 12-Step MD Pipeline (`-maxwarn 0`) | Zero-OOM 3D Viewport (`Licorice 0.16 Å`) | 600 DPI ACS Plot + `FloatingPlotCard` |
| :---: | :---: | :---: |
| ![Workbench Light](docs/images/01_workbench_light.png) | ![3D Viewport](docs/images/02_viewer3d_licorice.png) | ![XVG Floating Card](docs/images/03_xvg_acs_floatcard.png) |
| **Dark Emerald + White ACS Canvas** | **90+ Command Library + Live Monitor** | **Enhanced Sampling (PLUMED / FEP / WHAM)** |
| ![Emerald Theme](docs/images/04_theme_emerald.png) | ![Omni Commands](docs/images/05_omni_commands.png) | ![Enhanced Sampling](docs/images/06_sampling_plumed.png) |
| **MM-PBSA Energy & Residue Decomp** | **Dual-Engine & OPV Ecosystem Hub** | **AI Agent · 22-Tool MCP + HITL Diff** |
| ![MM-PBSA Energy](docs/images/07_mmpbsa_energy.png) | ![Dual-Engine Ecosystem](docs/images/10_dual_engine_ecosystem.png) | ![MCP Studio](docs/images/09_mcp_studio.png) |

## Ecosystem Boundaries

| Repository | Responsibility |
| :--- | :--- |
| **`DynaMol-Studio`** (this repo) | Next-gen Tauri 2 + React + Rust desktop workbench, headless HPC daemon & 22-tool `gmx-mcp` server |
| `GROMACS-GUI` | Mature PyQt5 desktop suite (OPV workflows, legacy portable Windows ZIP) |
| `CalChem` | Pure-Rust + Dynamic-CUDA unified quantum chemistry engine (design standard sibling) |
| `WaveCraft` | Multiwfn / quantum-chemistry wavefunction workbench (`ecofig.style.v1` origin) |
| `MolNova` | High-scale molecular & trajectory 3D visualization (`molnova.scene.v1`) |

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
Copyright (c) 2024–2027 <a href="https://github.com/yangdw2024">yangdw2024</a>
</sub>

</div>
