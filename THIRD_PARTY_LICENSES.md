# Third-Party Licenses & Attribution

**DynaMol-Studio**'s own source code is licensed under the [MIT License](LICENSE).

## External Engines (Not Bundled)

DynaMol-Studio orchestrates and inspects outputs from external molecular dynamics engines installed separately by the user. It does **not** bundle or statically link their binaries:

- **GROMACS** — GNU Lesser General Public License v2.1 or later (LGPL-2.1-or-later). Invoked strictly as a user-installed external CLI binary (`gmx` / `gmx_mpi`).
- **DynaMol** — External dual-engine companion binary (`dynamol`), invoked strictly via CLI when selected.
- **PLUMED / gmx_MMPBSA / Packmol** — Optional external scientific utilities invoked via user-configured CLI paths.

## Core Open-Source Dependencies

### Rust Workspace (`Cargo.toml`)
- **Tauri v2** (`tauri`, `tauri-build`) — Apache-2.0 / MIT
- **Tokio** (`tokio`) — MIT
- **Serde & serde_json** — Apache-2.0 / MIT
- **rmcp** (Official Rust MCP SDK) — MIT
- **molly** (XTC binary trajectory reader/writer) — Apache-2.0
- **regex / sha2 / chrono / thiserror / anyhow / tracing / schemars / rfd** — Apache-2.0 / MIT

### Frontend (`package.json`)
- **React 19** (`react`, `react-dom`) — MIT
- **Dockview** (`dockview`, `dockview-react`) — Apache-2.0
- **Apache ECharts 6** (`echarts`) — Apache-2.0
- **3Dmol.js** (`3dmol`) — BSD-3-Clause
- **Lucide React** (`lucide-react`) — ISC
- **Tailwind CSS v4 / Vite / TypeScript / Vitest** — MIT / Apache-2.0
