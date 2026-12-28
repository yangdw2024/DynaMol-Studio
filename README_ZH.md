# DynaMol-Studio

[![CI](https://github.com/yangdw2024/DynaMol-Studio/actions/workflows/ci.yml/badge.svg)](https://github.com/yangdw2024/DynaMol-Studio/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/yangdw2024/DynaMol-Studio)](https://github.com/yangdw2024/DynaMol-Studio/releases)
[![npm](https://img.shields.io/npm/v/@yangdw2024/gromacs-studio)](https://www.npmjs.com/package/@yangdw2024/gromacs-studio)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

[English](README.md) | [中文说明](README_ZH.md) | [完整使用说明书](docs/USER_MANUAL.md) | [验证与科学边界](docs/VALIDATION.md)

**DynaMol-Studio** 是下一代 `GROMACS + DynaMol` 双引擎分子动力学科研工作台、GPU 硬件自动调优中心、100% 桌面同构无头服务器守护进程（`gmx-studio-daemon`）、独立事务级溶剂蒸发工具（`gmx-studio-sa-delete`）与官方 22 工具 Rust MCP 服务器（`Tauri 2 + React 19 + Dockview + 3Dmol WebGL + ECharts 6 + Rust`），同时支持标准通用 GROMACS 工作流与 8 仓库有机光电（OPV/OSC）计算生态契约（`dynamol.run_bundle.v1`、`opv.qc_couplings.v1`、`telemetry.jsonl`、`ecofig.style.v1` 与 `molnova.scene.v1`）。

> **科学诚实声明**：进程退出码 `0` 仅表示外部命令运行结束，不代表力场、系综或平衡判据已通过科学验证；请务必核查 `.gro`、`md.log` 与收敛指标。

![GROMACS Studio 功能演示动画](docs/images/demo_walkthrough.gif)

---

> **仓库更名说明**：本项目原名 `GROMACS-Studio`（npm 包名仍保持 `@yangdw2024/gromacs-studio` 兼容），旧 GitHub URL 会自动重定向，CLI（`gmx-mcp`、`gmx-studio-daemon`）100% 向后兼容。

## 核心特性

- **自由停靠无死面板**：基于 Dockview 实现任意分屏拖拽、一键布局预设（`模拟工作流` / `3D 结构检视` / `数据分析出图` / `自由双屏`）、最大化与独立浮窗。
- **9 套主题 + 8 套字体 + Windows ClearType 保真**：3 套浅色（`科研纯白` / `暖纸护眼` / `清朗青白`）+ 6 套中性炭底暗色（`暗岩灰` / `北欧冰川` / `深空蓝` / `翡翠极光` / `日暮琥珀` / `曜石黑`），支持 `12–26px` 全站字号缩放与 Arial + 微软雅黑默认搭配。
- **出版级 2D XVG 绘图与调参浮窗**：出图主题与暗色 UI 解耦（默认 `ACS 粗体` 纯白），支持 7 套文献配色（含 Okabe-Ito 色盲友好）、成对 `X/Y 轴反转`、右键呼出可拖拽缩放 `FloatingPlotCard`、`600 DPI PNG`、真矢量 `SVG` 与 `CSV / LaTeX / Word 三线表` 导出。
- **零内存膨胀 3D 分子视口与 `.xtc` / 变原子 `.dmtj` 双格式二进制流式播放器**：支持 `球棍` / **`甘草棒 (Licorice 0.16Å)`** / `棍状` / `飘带` / `范德华球` / `线框`，纯 Rust 稀疏 XDR/`DMTJ` 帧头索引 + 72 字节 `GMXF` 二进制帧传输（原生支持 DynaMol `--evap-z` 旋涂薄膜蒸发变原子数轨迹与在盒原子实时消隐）、纯 Rust 零 `gmx` 直读单/双精度 `.edr` 二进制热力学曲线与 `#include`/`#ifdef` 拓扑净电荷配平预检。
- **安全 MD 流程、链式 PBC 修复与事务级 SA 蒸发**：默认严格 `-maxwarn 0` 并留痕于 `simulation_manifest.json`；内置一键 3 步链式 PBC 修复（`whole -> nojump -> center + compact`）与外部小分子 `.itp` 安全并入 `.top`（防 `Invalid order for directive atomtypes`）；提供跨平台原生 `gmx-studio-sa-delete` 二进制 CLI。
- **统一 RPC 内核、共享作业账本与 22 工具 MCP 服务**：桌面端、`gmx-studio-daemon` 与 `gmx-mcp` 共享 `gmx_core::rpc` 分发引擎与持久化 `jobs_state` 跨进程作业账本；支持 MolForge `opv.qc_couplings.v1` 自动识别与一键全链路流水线、`UTF-16LE/BE BOM → UTF-8 BOM → UTF-8 → GBK (CP936)` 解码、`ActiveRunGuard` RAII 守护、全套 14 × 3 跨平台脚本模板、MM-PBSA 自由能与 PLUMED 增强采样全闭环。

## 全功能截图展示

| MD 12 步安全流程（科研纯白） | 3D 分子视口 |
| :---: | :---: |
| ![Workbench Light](docs/images/01_workbench_light.png) | ![3D Viewport](docs/images/02_viewer3d_licorice.png) |
| **出版级 2D XVG + 调参浮窗** | **翡翠极光暗色主题 + 纯白 ACS 画布** |
| ![XVG Floating Card](docs/images/03_xvg_acs_floatcard.png) | ![Emerald Theme](docs/images/04_theme_emerald.png) |
| **GROMACS 全命令库 (90+)** | **AI Agent · MCP 工作室** |
| ![Omni Commands](docs/images/05_omni_commands.png) | ![MCP Studio](docs/images/09_mcp_studio.png) |
| **增强采样 / PLUMED** | **MMPBSA 自由能 / 脚本与 SLURM** |
| ![PLUMED](docs/images/06_sampling_plumed.png) | ![Script SLURM](docs/images/08_script_slurm.png) |

## 快速开始

```bash
npm ci
npm run build
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings
python -m unittest discover -s tests -p "test_*.py" -v
npm run tauri dev
```

更多说明请查阅：[完整使用说明书 (docs/USER_MANUAL.md)](docs/USER_MANUAL.md) · [验证与边界 (docs/VALIDATION.md)](docs/VALIDATION.md) · [更新日志 (CHANGELOG.md)](CHANGELOG.md)。

## 开源许可

MIT License · Copyright (c) 2024–2026 `yangdw2024`。
