import { describe, expect, it } from "vitest";
import type { CommandSpec, ExecutionTarget } from "../../types/gromacs";
import {
  computeFloatingBounds,
  formatDryRunCommandLine,
  formatJobCancelMessage,
  formatTargetBadge,
  getNextThemeId,
  isTerminalJobStatus,
} from "../studioContext";
import { PANEL_CATALOG } from "../dockPresets";
import { THEME_OPTIONS } from "../../utils/appearance";

const makeWsl2 = (distro: string): ExecutionTarget => ({
  type: "Wsl2",
  distro,
  gromacs_root: "/usr/local/gromacs",
  env_script: null,
});

const makeSsh = (
  host: string,
  username: string,
  scheduler: "direct" | "slurm" | "pbs"
): ExecutionTarget => ({
  type: "LinuxSsh",
  host,
  username,
  port: 22,
  identity_file: null,
  remote_env_script: null,
  remote_workdir: "/scratch/md",
  scheduler,
});

const makeCmd = (
  program: string,
  args: string[],
  stdin: string | null = null
): CommandSpec => ({
  program,
  args,
  stdin,
  description: `run ${program}`,
});

describe("studioContext pure helpers", () => {
  it("formats target badges across Local, WSL2, and LinuxSsh schedulers", () => {
    expect(formatTargetBadge({ type: "Local" })).toBe("Local Windows");
    expect(formatTargetBadge(makeWsl2("Ubuntu-22.04"))).toBe(
      "WSL2 · Ubuntu-22.04"
    );
    expect(
      formatTargetBadge(makeSsh("hpc.lab.edu", "researcher", "direct"))
    ).toBe("SSH · researcher@hpc.lab.edu");
    expect(
      formatTargetBadge(makeSsh("hpc.lab.edu", "researcher", "slurm"))
    ).toBe("SSH · researcher@hpc.lab.edu (slurm)");
    expect(
      formatTargetBadge(makeSsh("cluster.org", "md", "pbs"))
    ).toBe("SSH · md@cluster.org (pbs)");
  });

  it("formats dry-run command lines with and without stdin", () => {
    expect(
      formatDryRunCommandLine(
        makeCmd("gmx", ["grompp", "-f", "em.mdp", "-maxwarn", "0"]),
        0
      )
    ).toBe("[1] gmx grompp -f em.mdp -maxwarn 0");

    expect(
      formatDryRunCommandLine(
        makeCmd("gmx", ["energy", "-f", "ener.edr"], "  10 0\n"),
        2
      )
    ).toBe('[3] echo "10 0" | gmx energy -f ener.edr');

    expect(formatDryRunCommandLine(makeCmd("gmx", []), 4)).toBe("[5] gmx");
  });

  it("classifies terminal vs active job statuses accurately", () => {
    expect(isTerminalJobStatus("succeeded")).toBe(true);
    expect(isTerminalJobStatus("failed")).toBe(true);
    expect(isTerminalJobStatus("cancelled")).toBe(true);
    expect(isTerminalJobStatus("connection_lost")).toBe(true);

    expect(isTerminalJobStatus("queued")).toBe(false);
    expect(isTerminalJobStatus("running")).toBe(false);
    expect(isTerminalJobStatus("pending")).toBe(false);
  });

  it("formats job cancellation notices with target-aware remote warnings", () => {
    const id = "abcdef1234567890";
    expect(formatJobCancelMessage(id, { type: "Local" })).toContain("abcdef12");
    expect(formatJobCancelMessage(id, { type: "Local" })).toContain("终止信号");

    expect(formatJobCancelMessage(id, makeWsl2("Ubuntu"))).toContain("WSL");

    expect(
      formatJobCancelMessage(id, makeSsh("hpc", "u", "direct"))
    ).toContain("SSH 代理");

    expect(
      formatJobCancelMessage(id, makeSsh("hpc", "u", "slurm"))
    ).toContain("终止信号");
  });

  it("computes clamped floating panel bounds for desktop and small viewports", () => {
    const wide = computeFloatingBounds(1920, 1080);
    expect(wide).toEqual({ width: 940, height: 680, x: 288, y: 130 });

    const compact = computeFloatingBounds(1000, 700, {
      maxWidth: 920,
      maxHeight: 640,
      widthRatio: 0.65,
      heightRatio: 0.7,
      xRatio: 0.17,
      yRatio: 0.12,
    });
    expect(compact).toEqual({ width: 650, height: 490, x: 170, y: 84 });

    const tiny = computeFloatingBounds(100, 100);
    expect(tiny.width).toBeGreaterThanOrEqual(224);
    expect(tiny.height).toBeGreaterThanOrEqual(180);
  });

  it("cycles through all 9 themes and wraps around cleanly", () => {
    let current = THEME_OPTIONS[0].id;
    const visited = new Set<string>([current]);
    for (let i = 0; i < THEME_OPTIONS.length - 1; i++) {
      current = getNextThemeId(current);
      visited.add(current);
    }
    expect(visited.size).toBe(THEME_OPTIONS.length);
    expect(getNextThemeId(current)).toBe(THEME_OPTIONS[0].id);
  });

  it("registers all 16 dockable panels in PANEL_CATALOG", () => {
    const keys = Object.keys(PANEL_CATALOG);
    expect(keys.length).toBeGreaterThanOrEqual(16);
    expect(keys).toContain("script");
    expect(keys).toContain("viewer3d");
    expect(keys).toContain("terminal");
  });
});
