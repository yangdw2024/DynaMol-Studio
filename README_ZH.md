<div align="center">

<br />

<img src="docs/assets/icon-256.png" width="88" height="88" alt="DynaMol-Studio" />

# DynaMol-Studio

**3.60 MB 原生 GROMACS + DynaMol 科研工作台、远端 HPC 零下载流式守护进程与 22 工具 Rust MCP 服务器。**

[![CI](https://github.com/yangdw2024/DynaMol-Studio/actions/workflows/ci.yml/badge.svg)](https://github.com/yangdw2024/DynaMol-Studio/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/yangdw2024/DynaMol-Studio?color=0ea5e9)](https://github.com/yangdw2024/DynaMol-Studio/releases)
[![crates.io gmx-core](https://img.shields.io/crates/v/gmx-core?label=gmx-core&color=10b981)](https://crates.io/crates/gmx-core)
[![crates.io gmx-mcp](https://img.shields.io/crates/v/gmx-mcp?label=gmx-mcp&color=10b981)](https://crates.io/crates/gmx-mcp)
[![npm](https://img.shields.io/npm/v/@yangdw2024/gromacs-studio?color=f59e0b)](https://www.npmjs.com/package/@yangdw2024/gromacs-studio)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

**[项目官网](https://yangdw2024.github.io/DynaMol-Studio/)** &nbsp;·&nbsp; **[在线交互沙盒 →](https://yangdw2024.github.io/DynaMol-Studio/sandbox/)** &nbsp;·&nbsp; **[完整使用说明书](docs/USER_MANUAL.md)** &nbsp;·&nbsp; **[验证与科学边界](docs/VALIDATION.md)** &nbsp;·&nbsp; **[JOSS 论文稿](paper/paper.md)** &nbsp;·&nbsp; **[Agent SKILL.md](SKILL.md)**

<sub>
<a href="README.md">English</a> ·
<b>简体中文</b>
</sub>

<br /><br />

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/hero-light.svg" />
  <img src="docs/assets/hero-dark.svg" width="900" alt="DynaMol-Studio v0.7.0 统一纯 Rust 内核架构：3.60 MB 桌面端、零下载 SSH 守护进程与 22 工具 MCP 服务器" />
</picture>

</div>

<br />

> 你不该为了看一眼超算上的 NPT 是否平衡，就把 20 GB 的 `.xtc` 轨迹拖回轻薄本；也不该在零散的 Shell 脚本里追查无记录的 `-maxwarn` 覆盖，或把不受控的终端权限直接交给 AI Agent。
>
> **DynaMol-Studio** 用同一套纯 Rust 科学内核（`gmx-core`，生产代码 `0 .unwrap()`）同时驱动 **3.60 MB** Tauri 2 桌面工作台、100% 同构无头 SSH 网页守护进程（`dynamol-daemon`）、独立事务级溶剂蒸发 CLI（`gmx-studio-sa-delete`）以及官方 **22 工具 Rust MCP 服务器**（`dynamol-mcp` / `gmx-mcp`），兼顾标准通用 GROMACS 流程与有机光电（OPV/OSC）双引擎生态。

> **科学诚实声明**：进程退出码 `0` 仅表示外部命令运行结束，不代表力场、系综或平衡判据已通过科学验证；请务必核查 `.gro`、`md.log` 与收敛指标。

<div align="center">

![DynaMol-Studio 功能演示动画](docs/images/demo_walkthrough.gif)

<sub>**更名说明**：原名 `GROMACS-Studio`（npm 包名保持 `@yangdw2024/gromacs-studio`），旧版 `gmx-mcp`、`gmx-studio-daemon` CLI 与 GitHub 链接 100% 向后兼容。上方动画为基于 `v0.7.0` 正式构建实机录制的 8 场景演示（浏览器预览采用明确标注的示例数据）。</sub>

</div>

<br />

## 开箱即用生态（零门槛体验 → 超算与多仓联动）

**无需预先安装 GROMACS**，10 秒即可从浏览器体验无缝演进到桌面工作台、超算集群、AI Agent 与全链路科研工具链：

| 阶段 | 一键启动方式 | 开箱即用能力 |
| :--- | :--- | :--- |
| **1 · 浏览器零安装体验** | [打开在线沙盒 →](https://yangdw2024.github.io/DynaMol-Studio/sandbox/) | 完整 Dockview 自由停靠界面、9 套主题、3Dmol 预览、ACS/Nature 绘图与 HITL Diff（明确标注示例数据） |
| **2 · 原生桌面端（`3.60 MB`）** | 下载下方 `.exe` / `.dmg` / `.deb` | 纯 Rust 直读 `.edr`/`.xtc`/`.dmtj`、`#ifdef` 拓扑预检、内置示例工作区，一键切换 `标准 GROMACS` / `OPV 生态` |
| **3 · 远端超算 + AI MCP** | `npx -y @yangdw2024/gromacs-studio` 或 `cargo install gmx-mcp` | 零下载 `ssh -N -L` 流式直看、Slurm/PBS/SGE 调度与 22 工具安全沙箱 MCP + HITL `.mdp` 补丁审批 |
| **4 · 多仓科研生态闭环** | 零盘符跨仓 JSON 契约 | `MolForge`（`opv.qc_couplings.v1`）↔ `CalChem` ↔ `WaveCraft`（`ecofig.style.v1`）↔ `DynaMol-Studio`（`dynamol.run_bundle.v1`）↔ `MolNova`（`molnova.scene.v1`） |

<br />

## 快速开始

让你的 AI Agent（Claude Code / Codex / Cursor / Gemini CLI）一句话自动安装配置 MCP：

```text
Read https://yangdw2024.github.io/DynaMol-Studio/SKILL.md and configure DynaMol-Studio MCP on this machine
```

或直接从 [GitHub Releases](https://github.com/yangdw2024/DynaMol-Studio/releases/latest) 下载 `v0.7.0` 原生安装包（全部二进制均提供 [`SHA256SUMS.txt`](https://github.com/yangdw2024/DynaMol-Studio/releases/download/v0.7.0/SHA256SUMS.txt) 校验）：

| 平台 | 桌面端工作台（Tauri 2） | 独立 MCP + 无头守护进程包 |
| :--- | :--- | :--- |
| **Windows** · 10 / 11 (x64) | [安装版 `.exe` (3.60 MB)](https://github.com/yangdw2024/DynaMol-Studio/releases/download/v0.7.0/DynaMol-Studio_0.7.0_x64-setup.exe) · [`.msi` (5.04 MB)](https://github.com/yangdw2024/DynaMol-Studio/releases/download/v0.7.0/DynaMol-Studio_0.7.0_x64_en-US.msi) | [windows-x64 `.zip` (5.11 MB)](https://github.com/yangdw2024/DynaMol-Studio/releases/download/v0.7.0/dynamol-studio-mcp-v0.7.0-x86_64-pc-windows-msvc.zip) |
| **macOS** · Apple Silicon / Intel | [arm64 `.dmg` (6.71 MB)](https://github.com/yangdw2024/DynaMol-Studio/releases/download/v0.7.0/DynaMol-Studio_0.7.0_aarch64.dmg) · [x64 `.dmg` (6.87 MB)](https://github.com/yangdw2024/DynaMol-Studio/releases/download/v0.7.0/DynaMol-Studio_0.7.0_x64.dmg) | [arm64 `.tar.gz` (5.26 MB)](https://github.com/yangdw2024/DynaMol-Studio/releases/download/v0.7.0/dynamol-studio-mcp-v0.7.0-aarch64-apple-darwin.tar.gz) · [x64 `.tar.gz` (5.45 MB)](https://github.com/yangdw2024/DynaMol-Studio/releases/download/v0.7.0/dynamol-studio-mcp-v0.7.0-x86_64-apple-darwin.tar.gz) |
| **Linux** · Ubuntu / Debian / Fedora | [`.deb` (6.57 MB)](https://github.com/yangdw2024/DynaMol-Studio/releases/download/v0.7.0/DynaMol-Studio_0.7.0_amd64.deb) · [`.rpm` (6.58 MB)](https://github.com/yangdw2024/DynaMol-Studio/releases/download/v0.7.0/DynaMol-Studio-0.7.0-1.x86_64.rpm) · [`.AppImage` (80.98 MB)](https://github.com/yangdw2024/DynaMol-Studio/releases/download/v0.7.0/DynaMol-Studio_0.7.0_amd64.AppImage) | [linux-x64 `.tar.gz` (5.86 MB)](https://github.com/yangdw2024/DynaMol-Studio/releases/download/v0.7.0/dynamol-studio-mcp-v0.7.0-x86_64-unknown-linux-gnu.tar.gz) |
| **npm / npx**（自动校验 SHA-256） | — | `npx -y @yangdw2024/gromacs-studio` |
| **Cargo / crates.io** | — | `cargo install gmx-mcp` |

<br />

## 纯 Rust 内核性能基准

即使本机**未安装 `gmx`**，也能以亚毫秒级延迟直读 `.edr`、索引 `.xtc`/`.dmtj` 并完成 `#ifdef` 拓扑净电荷体检：

<div align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/bench-core-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/bench-core-light.svg" />
  <img src="docs/assets/bench-core-dark.svg" width="900" alt="纯 Rust 科学内核可复现延迟基准" />
</picture>
</div>

<details>
<summary>查看完整基准数据（可运行 <code>cargo run --release -p gmx-core --example bench_core</code> 复现）</summary>

| 纯 Rust 内核（`gmx-core`, `--release`） | 确定性测试样本 | 平均耗时 |
| :--- | :--- | ---: |
| HITL MDP 性能医生 + LCS Unified Diff | 未优化 NPT `.mdp` 体检与补丁生成 | **0.007 ms** |
| `.dmtj` v2 `GMXF` 打包 + PBC 解包 | 单帧均值（1,000 → 505 原子，100 帧） | **0.057 ms** |
| `.edr` ENX v5 解码 + 热力学序列提取 | 500 帧 × 5 项（45.1 KiB） | **0.388 ms** |
| 拓扑 `#include`/`#ifdef` + 净电荷配平审计 | 1,000 原子（启用 `#ifdef POSRES`） | **1.170 ms** |
| `.dmtj` v2 稀疏帧头索引 | 100 帧，1,000 → 505 原子（450.7 KiB） | **1.278 ms** |
| 增量 `md.log` 遥测解析器 | 1,000 能量块（约 1 万行，289.1 KiB） | **3.134 ms** |

</details>

<br />

## `v0.7.0` 全链路科学能力地图

四大核心能力支柱，经 **259 项 Vitest**、**151 项 Rust** 与 **27 项 Python 契约测试**全绿验证：

<div align="center">
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/capabilities-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/capabilities-light.svg" />
  <img src="docs/assets/capabilities-dark.svg" width="900" alt="DynaMol-Studio v0.7.0 全链路科学能力地图" />
</picture>
</div>

<br />

## 能力对比

| 核心能力 | **DynaMol-Studio** | 传统 CLI + VMD / PyMOL | CHARMM-GUI | 薄壳 Python GROMACS MCP |
| :--- | :---: | :---: | :---: | :---: |
| **原生桌面安装包体积** | **3.60–6.87 MB** (Tauri 2) | 100–500+ MB | 仅网页 | 无界面 |
| **零本地 `gmx` 直读 `.edr`/`.xtc`** | **支持**（纯 Rust） | 依赖 `gmx` / 插件 | 不支持 | 依赖本地 `gmx` |
| **远端 HPC 零下载流式查看** | **支持**（`ssh -N -L` 守护进程） | 手动 `scp` / X11 | 不支持 | 仅本地 / 容器 |
| **`-maxwarn 0` 强制留痕审计** | **支持** | 手动 | 部分 | 不支持 |
| **22 工具安全沙箱 MCP + HITL Diff** | **支持**（`RT-01`..`RT-22`） | 不支持 | 不支持 | 轻量命令封装 |
| **出版级 600 DPI 出图 / LaTeX 表** | **支持**（ACS / Nature） | 需外部脚本 | 不支持 | 不支持 |
| **力场参数化 / 膜体系搭建** | 不做（配合 CHARMM-GUI / ACPYPE） | 插件 | **行业标杆** | 不支持 |
| **百万原子级光追 3D 渲染** | 导出至 `MolNova` / VMD | **行业标杆** | 不支持 | 不支持 |

<br />

## 核心特性

- **自由停靠无死面板**：基于 Dockview 实现任意分屏拖拽、一键布局预设（`模拟工作流` / `3D 结构检视` / `数据分析出图` / `自由双屏`）、最大化与独立浮窗。
- **9 套主题 + 8 套字体 + Windows ClearType 保真**：3 套浅色 + 6 套中性炭底暗色主题，支持 `12–26px` 全站字号缩放与 Arial + 微软雅黑默认搭配。
- **出版级 2D XVG、FEL 自由能面与系综对比出图**：出图主题与暗色 UI 解耦（默认 `ACS 粗体` 纯白），支持 Okabe-Ito 配色、**2D Boltzmann 自由能形貌（FEL）**、**氢键 / 盐桥与 MM-PBSA 残基分解**、**分块收敛质检报告**、**多副本 `Mean ± 1σ` 叠加**、`600 DPI PNG`、真矢量 `SVG` 与 `CSV / LaTeX / Word 三线表` 导出。
- **零内存膨胀 3D 分子视口与 `.xtc` / `.dmtj` 双格式流式播放器**：支持 **B-factor / RMSF 实时着色与交互式距离/键角/二面角测量**；纯 Rust 稀疏 XDR/`DMTJ` 帧头索引 + 72 字节 `GMXF` 二进制帧传输、零 `gmx` 直读单/双精度 `.edr` 热力学曲线与 `#include`/`#ifdef` 拓扑净电荷配平预检。
- **增强采样、复合物向导与事务级 SA 蒸发**：默认严格 `-maxwarn 0` 并留痕于 `simulation_manifest.json`；内置 **蛋白–配体复合物搭建向导**、**5 类生物分子与膜体系预设**、**FEP λ 窗口与 `gmx bar`**、**Umbrella/SMD 与 `gmx wham`**、**PLUMED MetaD/ABF** 及跨平台 `gmx-studio-sa-delete` CLI。
- **薄壳 Tauri + 统一 73 命令 RPC + 终端实时搜索 + 零下载 SSH 隧道**：桌面端与 `dynamol-daemon` 100% 共享 `gmx_core::rpc`，支持最多 4 路并发作业、强制 256-bit CSPRNG Token 与 `--workspace-root` 沙箱，一键切换 `Standard GROMACS` 与 `OPV Ecosystem` 视图。

## 全功能截图展示（`v0.7.0` 实机直截）

| 12 步安全 MD 流程（`-maxwarn 0`） | 零内存膨胀 3D 视口（Licorice 0.16 Å） | 600 DPI ACS 绘图 + 展开态调参浮窗 |
| :---: | :---: | :---: |
| ![Workbench Light](docs/images/01_workbench_light.png) | ![3D Viewport](docs/images/02_viewer3d_licorice.png) | ![XVG Floating Card](docs/images/03_xvg_acs_floatcard.png) |
| **翡翠极光暗色 + 独立纯白 ACS 画布** | **90+ 全命令库 + 实时监控 KPI** | **增强采样（PLUMED / FEP / WHAM）** |
| ![Emerald Theme](docs/images/04_theme_emerald.png) | ![Omni Commands](docs/images/05_omni_commands.png) | ![Enhanced Sampling](docs/images/06_sampling_plumed.png) |
| **MM-PBSA 自由能与逐残基分解** | **双引擎与 OPV 生态联动中枢** | **AI Agent · 22 工具 MCP + HITL Diff** |
| ![MM-PBSA Energy](docs/images/07_mmpbsa_energy.png) | ![Dual-Engine Ecosystem](docs/images/10_dual_engine_ecosystem.png) | ![MCP Studio](docs/images/09_mcp_studio.png) |

## 生态边界

| 仓库 | 核心职责 |
| :--- | :--- |
| **`DynaMol-Studio`**（本仓库） | 新一代 Tauri 2 + React + Rust 桌面工作台、无头 HPC 守护进程与 22 工具 `gmx-mcp` 服务 |
| `GROMACS-GUI` | 成熟 PyQt5 桌面套件（OPV 溶剂蒸发工作流与便携包） |
| `CalChem` | 纯 Rust + 动态 CUDA 统一量子化学计算引擎（同门设计标准仓库） |
| `WaveCraft` | Multiwfn / 量化波函数工作台（`ecofig.style.v1` 标准来源） |
| `MolNova` | 大尺度分子与轨迹 3D 可视化引擎（`molnova.scene.v1`） |

<details>
<summary><b>从源码构建与运行完整验证套件</b></summary>

```bash
npm ci && npm test && npm run build
cargo test --workspace
cargo clippy --workspace --all-targets -- -D warnings
python -m unittest discover -s tests -p "test_*.py" -v
npm run tauri dev
```

</details>

<div align="center">

<sub>
<a href="LICENSE">MIT License</a> · <a href="SECURITY.md">安全策略</a> · <a href="THIRD_PARTY_LICENSES.md">第三方许可</a> · <a href="FAILURE_LEDGER.md">红队回归台账</a> · <a href="CHANGELOG.md">更新日志</a> · <a href="CITATION.cff">引用信息</a><br />
Copyright (c) 2024–2027 <a href="https://github.com/yangdw2024">yangdw2024</a>
</sub>

</div>
