import { describe, expect, it } from "vitest";
import {
  buildFepBatchRunScript,
  buildFepWindowMdp,
  buildGmxBarCommandSpec,
  clampLambdaState,
  DEFAULT_FEP_CONFIG,
  getFepLambdaSchedule,
} from "../fepHelpers";

describe("fepHelpers", () => {
  it("provides staged Coulomb-then-VdW lambda schedules for all three presets", () => {
    const s11 = getFepLambdaSchedule("standard_11", "solvation_decouple");
    const s21 = getFepLambdaSchedule("staged_21", "solvation_decouple");
    const s31 = getFepLambdaSchedule("dense_31", "solvation_decouple");

    expect(s11.count).toBe(11);
    expect(s21.count).toBe(21);
    expect(s31.count).toBe(31);
    expect(s21.coulLambdas[0]).toBe(0);
    expect(s21.coulLambdas[10]).toBe(1);
    expect(s21.vdwLambdas[10]).toBe(0);
    expect(s21.vdwLambdas[20]).toBe(1);
    expect(s21.bondedLambdas).toBeUndefined();
  });

  it("adds monotonic bonded-lambdas in relative_fep mode", () => {
    const rel = getFepLambdaSchedule("standard_11", "relative_fep");
    expect(rel.bondedLambdas).toHaveLength(11);
    expect(rel.bondedLambdas?.[0]).toBe(0);
    expect(rel.bondedLambdas?.[10]).toBe(1);
  });

  it("clamps out-of-range and non-finite lambda state indices safely", () => {
    expect(clampLambdaState(-3, 21)).toBe(0);
    expect(clampLambdaState(99, 21)).toBe(20);
    expect(clampLambdaState(Number.NaN, 21)).toBe(0);
    expect(clampLambdaState(4.6, 21)).toBe(5);
  });

  it("builds a Langevin (sd) solvation-decoupling MDP with soft-core and couple-moltype", () => {
    const mdp = buildFepWindowMdp({
      ...DEFAULT_FEP_CONFIG,
      initLambdaState: 12,
      coupleMoltype: "DRG",
      coupleIntramol: true,
    });
    expect(mdp).toContain("integrator              = sd");
    expect(mdp).toContain("free-energy             = yes");
    expect(mdp).toContain("init-lambda-state       = 12");
    expect(mdp).toContain("sc-alpha                = 0.50");
    expect(mdp).toContain("couple-moltype          = DRG");
    expect(mdp).toContain("couple-intramol         = yes");
    expect(mdp).not.toContain("bonded-lambdas");
  });

  it("builds a relative_fep MDP with bonded-lambdas and without couple-moltype", () => {
    const mdp = buildFepWindowMdp({
      ...DEFAULT_FEP_CONFIG,
      mode: "relative_fep",
      preset: "standard_11",
      tcGrps: "Protein_LIG Water_and_ions",
      tauT: 2.0,
      tempK: 310,
    });
    expect(mdp).toContain("bonded-lambdas          =");
    expect(mdp).not.toContain("couple-moltype");
    expect(mdp).toContain("tc-grps                 = Protein_LIG Water_and_ions");
    expect(mdp).toContain("tau-t                   = 2.00 2.00");
    expect(mdp).toContain("ref-t                   = 310.0 310.0");
  });

  it("generates a POSIX batch runner script spanning all lambda windows", () => {
    const script = buildFepBatchRunScript(
      { ...DEFAULT_FEP_CONFIG, preset: "standard_11", barBeginPs: 250 },
      "gmx_mpi"
    );
    expect(script).toContain("#!/usr/bin/env bash");
    expect(script).toContain('GMX="gmx_mpi"');
    expect(script).toContain("for idx in $(seq 0 10); do");
    expect(script).toContain("-b 250");
  });

  it("builds an explicit multi-window gmx bar CommandSpec without shell wildcards", () => {
    const spec = buildGmxBarCommandSpec("gmx", {
      ...DEFAULT_FEP_CONFIG,
      preset: "standard_11",
      barBeginPs: 150,
    });
    expect(spec.program).toBe("gmx");
    expect(spec.args[0]).toBe("bar");
    expect(spec.args).toContain("lambda_00/dhdl.xvg");
    expect(spec.args).toContain("lambda_10/dhdl.xvg");
    expect(spec.args).not.toContain("lambda_*/dhdl.xvg");
    expect(spec.args.slice(-2)).toEqual(["-b", "150"]);
  });

  it("sanitizes newlines and semicolons in couple-moltype and gmx binary", () => {
    const mdp = buildFepWindowMdp({
      ...DEFAULT_FEP_CONFIG,
      coupleMoltype: "LIG;rm -rf\nBAD",
    });
    expect(mdp).toContain("couple-moltype          = LIG rm -rf BAD");
    expect(mdp).not.toContain("LIG;");
  });
});
