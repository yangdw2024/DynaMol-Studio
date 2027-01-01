import { describe, expect, it } from "vitest";
import type { WorkspaceOverview } from "../../../types/gromacs";
import {
  DEFAULT_MMPBSA_CONFIG,
  MMPBSA_FF_PRESETS,
  MMPBSA_IGB_OPTIONS,
  formatDeltaTotalBadge,
  isTotalEnergyComponent,
  joinMmpbsaPath,
  resolveWorkspaceDefaults,
  validateMmpbsaRunInputs,
} from "../mmpbsaHelpers";

describe("mmpbsaHelpers", () => {
  it("exposes native GROMACS TPR defaults, 4 FF presets, and 3 GB models", () => {
    expect(DEFAULT_MMPBSA_CONFIG.ff_preset).toBe("gromacs_tpr_native");
    expect(DEFAULT_MMPBSA_CONFIG.igb).toBe(5);
    expect(MMPBSA_FF_PRESETS.map((p) => p.value)).toEqual([
      "gromacs_tpr_native",
      "amber_ff14sb_gaff2",
      "charmm36",
      "legacy_ff99sb",
    ]);
    expect(MMPBSA_IGB_OPTIONS.map((o) => o.value)).toEqual([2, 5, 8]);
  });

  it("joins paths cleanly across Windows, POSIX, UNC, and empty filenames", () => {
    expect(joinMmpbsaPath("D:\\work\\sim\\", "mmpbsa.in")).toBe("D:\\work\\sim/mmpbsa.in");
    expect(joinMmpbsaPath("/tmp/sim/", "  ")).toBe("/tmp/sim");
    expect(joinMmpbsaPath("D:\\work", "C:\\abs\\out.dat")).toBe("C:\\abs\\out.dat");
    expect(joinMmpbsaPath("D:\\work", "/opt/out.dat")).toBe("/opt/out.dat");
    expect(joinMmpbsaPath("D:\\work", "\\\\nas\\share\\out.dat")).toBe("\\\\nas\\share\\out.dat");
  });

  it("resolves workspace file defaults while keeping valid user selections", () => {
    const overview = {
      tpr_files: ["prod.tpr", "md.tpr"],
      xtc_files: ["prod_noPBC.xtc"],
      ndx_files: ["groups.ndx"],
      top_files: ["system.top"],
    } as WorkspaceOverview;

    const updated = resolveWorkspaceDefaults(overview, {
      tprFile: "md.tpr",
      xtcFile: "stale.xtc",
      ndxFile: "index.ndx",
      topFile: "",
    });
    expect(updated).toEqual({
      tprFile: "md.tpr",
      xtcFile: "prod_noPBC.xtc",
      ndxFile: "groups.ndx",
      topFile: "system.top",
    });

    expect(resolveWorkspaceDefaults(null, updated)).toEqual(updated);
  });

  it("validates required -cp topology file only in gromacs_tpr_native mode", () => {
    expect(validateMmpbsaRunInputs("gromacs_tpr_native", "  ")).toContain("-cp");
    expect(validateMmpbsaRunInputs("gromacs_tpr_native", "topol.top")).toBeNull();
    expect(validateMmpbsaRunInputs("amber_ff14sb_gaff2", "")).toBeNull();
    expect(validateMmpbsaRunInputs("charmm36", "")).toBeNull();
  });

  it("detects total energy rows case-insensitively without false positives", () => {
    expect(isTotalEnergyComponent("ΔTOTAL")).toBe(true);
    expect(isTotalEnergyComponent("Total Binding")).toBe(true);
    expect(isTotalEnergyComponent("ΔVDWAALS")).toBe(false);
    expect(isTotalEnergyComponent("ΔGGAS")).toBe(false);
  });

  it("formats delta total badges with finite precision and null safety", () => {
    expect(formatDeltaTotalBadge(-33.694, 0.642)).toBe("ΔG_total = -33.69 ± 0.64 kcal/mol");
    expect(formatDeltaTotalBadge(-12.5, null)).toBe("ΔG_total = -12.50 ± 0.00 kcal/mol");
    expect(formatDeltaTotalBadge(null, 0.5)).toBeNull();
    expect(formatDeltaTotalBadge(Number.NaN, 0.5)).toBeNull();
  });
});
