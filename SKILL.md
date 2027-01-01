# DynaMol-Studio Agent Skill (`SKILL.md`)

Use this skill when a user asks to install, configure, or verify **DynaMol-Studio** (`dynamol-mcp` / `gmx-mcp`, `dynamol-daemon` / `gmx-studio-daemon`, or the native Tauri 2 desktop workbench) on Windows, macOS, or Linux.

## 1. Choose Installation Mode

### Option A · Fast MCP Setup via `npx` (recommended for Claude Code, Codex, Cursor, Gemini CLI)
The `@yangdw2024/gromacs-studio` launcher automatically downloads the matching platform binary from GitHub Releases and verifies it fail-closed against `SHA256SUMS.txt`.

Add to your MCP client configuration (`.mcp.json`, `claude_desktop_config.json`, or Codex/Cursor MCP settings):

```json
{
  "mcpServers": {
    "dynamol-studio": {
      "command": "npx",
      "args": ["-y", "@yangdw2024/gromacs-studio"]
    }
  }
}
```

### Option B · Standalone Native Binary (No Node.js Required)
Download the latest archive from `https://github.com/yangdw2024/DynaMol-Studio/releases/latest` and verify against `SHA256SUMS.txt`:
- **Windows (x64)**: `dynamol-studio-mcp-v0.6.0-x86_64-pc-windows-msvc.zip` (~5.04 MB)
- **macOS (Apple Silicon)**: `dynamol-studio-mcp-v0.6.0-aarch64-apple-darwin.tar.gz` (~5.21 MB)
- **macOS (Intel)**: `dynamol-studio-mcp-v0.6.0-x86_64-apple-darwin.tar.gz` (~5.39 MB)
- **Linux (x64)**: `dynamol-studio-mcp-v0.6.0-x86_64-unknown-linux-gnu.tar.gz` (~5.81 MB)

Each archive contains:
- `gmx-mcp` (22-tool stdio MCP server)
- `gmx-studio-daemon` (headless web/RPC daemon for remote HPC SSH tunneling)
- `gmx-studio-sa-delete` (transactional solvent-evaporation CLI)

## 2. Verify Installation (Zero Local GROMACS Required)

Once connected to the `dynamol-studio` MCP server, run a non-destructive smoke test using pure-Rust tools:
1. Call `seed_demo_workspace` with a temporary directory (e.g. `./dynamol_demo`).
2. Call `audit_topology_and_qc_couplings` on `./dynamol_demo/demo_box/topol.top` to verify `#include`/`#ifdef` and net-charge preflight.
3. Call `inspect_edr_energy` on `./dynamol_demo/demo_box/demo_md.edr` to verify pure-Rust ENX v5 thermodynamic decoding.
4. Call `inspect_xtc_trajectory` on `./dynamol_demo/demo_box/demo_md.xtc` to verify sparse XDR frame indexing.

## 3. Headless HPC Zero-Download Inspection

On a remote Linux HPC node:
```bash
# Start headless daemon on loopback with mandatory CSPRNG Bearer token (printed to stderr)
./gmx-studio-daemon --bind 127.0.0.1:18430 --workspace-root /path/to/simulations
```

On your local laptop:
```bash
ssh -N -L 18430:127.0.0.1:18430 user@hpc-login-node
# Then open http://127.0.0.1:18430 and paste the Bearer token
```

## 4. Safety & Scientific Honesty Rules
- Default `grompp` policy is strictly `-maxwarn 0`; any override requires explicit justification logged to `simulation_manifest.json`.
- Process exit code `0` confirms execution completion only—always verify `.gro`, `md.log`, and equilibrium criteria before reporting physical results.
