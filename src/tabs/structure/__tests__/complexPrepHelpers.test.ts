import { describe, expect, it } from "vitest";
import {
  DEFAULT_COMPLEX_PREP_CONFIG,
  buildComplexIndexCommand,
  buildCouplingGroupsSummary,
  buildLigandRestraintCommands,
  buildMakeNdxStdin,
  buildPosreIncludeSnippet,
  clampForceConstant,
  sanitizeGmxToken,
} from "../complexPrepHelpers";

describe("complexPrepHelpers", () => {
  it("sanitizes shell metacharacters and newlines from GROMACS tokens", () => {
    expect(sanitizeGmxToken("LIG; rm -rf /\n", "LIG")).toBe("LIG_rm_-rf_/");
    expect(sanitizeGmxToken("   ", "FALLBACK")).toBe("FALLBACK");
  });

  it("clamps position-restraint force constants safely", () => {
    expect(clampForceConstant(Number.NaN)).toBe(1000);
    expect(clampForceConstant(0)).toBe(10);
    expect(clampForceConstant(999999)).toBe(50000);
    expect(clampForceConstant(1500.4)).toBe(1500);
  });

  it("builds protein-ligand make_ndx stdin with heavy-atom and merged coupling groups", () => {
    const stdin = buildMakeNdxStdin({
      ...DEFAULT_COMPLEX_PREP_CONFIG,
      preset: "protein_ligand",
      ligandResname: "ATP",
    });
    expect(stdin).toBe("r ATP & ! a H*\n1 | r ATP\nq\n");
  });

  it("builds membrane-protein and custom-group make_ndx stdin scripts", () => {
    const memStdin = buildMakeNdxStdin({
      ...DEFAULT_COMPLEX_PREP_CONFIG,
      preset: "membrane_protein",
      lipidResname: "POPE",
    });
    expect(memStdin).toBe("1 | r POPE\nq\n");

    const customStdin = buildMakeNdxStdin({
      ...DEFAULT_COMPLEX_PREP_CONFIG,
      preset: "custom_group",
      customSelection: "r LIG | r ZN; bad",
    });
    expect(customStdin).toBe("r LIG | r ZN bad\nq\n");
  });

  it("builds make_ndx CommandSpec with sanitized args and stdin", () => {
    const cmd = buildComplexIndexCommand({
      ...DEFAULT_COMPLEX_PREP_CONFIG,
      gmxBin: "gmx_mpi",
      structureFile: "complex_ions.gro",
      indexOutFile: "complex.ndx",
    });
    expect(cmd.program).toBe("gmx_mpi");
    expect(cmd.args).toEqual(["make_ndx", "-f", "complex_ions.gro", "-o", "complex.ndx"]);
    expect(cmd.stdin).toContain("1 | r LIG");
  });

  it("builds 2-step heavy-atom ligand restraint pipeline when heavyAtomsOnly is true", () => {
    const cmds = buildLigandRestraintCommands({
      ...DEFAULT_COMPLEX_PREP_CONFIG,
      ligandGroFile: "drug.gro",
      posreOutFile: "posre_drug.itp",
      forceConstant: 2000,
      heavyAtomsOnly: true,
    });
    expect(cmds).toHaveLength(2);
    expect(cmds[0].args).toEqual(["make_ndx", "-f", "drug.gro", "-o", "index_lig_heavy.ndx"]);
    expect(cmds[0].stdin).toBe("0 & ! a H*\nq\n");
    expect(cmds[1].args).toContain("-n");
    expect(cmds[1].args).toContain("index_lig_heavy.ndx");
    expect(cmds[1].args.slice(-3)).toEqual(["2000", "2000", "2000"]);
    expect(cmds[1].stdin).toBe("3\n");
  });

  it("builds single-step all-atom restraint command when heavyAtomsOnly is false", () => {
    const cmds = buildLigandRestraintCommands({
      ...DEFAULT_COMPLEX_PREP_CONFIG,
      heavyAtomsOnly: false,
      forceConstant: 500,
    });
    expect(cmds).toHaveLength(1);
    expect(cmds[0].args).toContain("genrestr");
    expect(cmds[0].stdin).toBe("0\n");
  });

  it("builds #ifdef POSRES_LIG snippet and recommended tc-grps summary", () => {
    expect(buildPosreIncludeSnippet("posre_lig.itp")).toBe(
      '#ifdef POSRES_LIG\n#include "posre_lig.itp"\n#endif\n'
    );
    const summary = buildCouplingGroupsSummary({
      ...DEFAULT_COMPLEX_PREP_CONFIG,
      preset: "protein_ligand",
      ligandResname: "UNL",
    });
    expect(summary.tcGrps).toBe("Protein_UNL Water_and_ions");
  });
});
