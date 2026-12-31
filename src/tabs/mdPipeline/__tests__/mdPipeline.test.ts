import { describe, expect, it } from "vitest";
import {
  annealTempsString,
  annealTimesString,
  assembleFullPipeline,
  buildAllStepCommands,
  buildAnnealSpecs,
  buildEmSpecs,
  buildMdSpecs,
  buildNptSpecs,
  buildNvtSpecs,
  buildSaEquilSpecs,
  buildStep1Spec,
  buildStep2Spec,
  buildStep3Spec,
  buildStep4Specs,
  computeAnnealNsteps,
  computeMdpNsteps,
  formatCmdPreview,
  joinPath,
  mdrunHardwareArgs,
  resolveActiveSpecs,
} from "../commandBuilders";
import {
  DEFAULT_MD_PIPELINE_STATE,
  applyWorkspacePreset,
  createInitialMdPipelineState,
  mdPipelineReducer,
  syncChainFilenames,
} from "../state";
import type { MdPipelineState } from "../types";

describe("mdPipelineReducer state updates", () => {
  it("updates a single field via a patch", () => {
    const next = mdPipelineReducer(DEFAULT_MD_PIPELINE_STATE, {
      type: "update",
      patch: { gmxBin: "gmx_mpi" },
    });
    expect(next.gmxBin).toBe("gmx_mpi");
    expect(next.forceField).toBe(DEFAULT_MD_PIPELINE_STATE.forceField);
  });

  it("applies a batch patch across unrelated fields at once", () => {
    const next = mdPipelineReducer(DEFAULT_MD_PIPELINE_STATE, {
      type: "update",
      patch: { tempK: 310, nsteps: 250000, useGpu: true },
    });
    expect(next.tempK).toBe(310);
    expect(next.nsteps).toBe(250000);
    expect(next.useGpu).toBe(true);
  });

  it("reset returns pristine defaults", () => {
    const dirty = mdPipelineReducer(DEFAULT_MD_PIPELINE_STATE, {
      type: "update",
      patch: { maxwarn: 3, waterModel: "spce" },
    });
    expect(mdPipelineReducer(dirty, { type: "reset" })).toEqual({
      ...DEFAULT_MD_PIPELINE_STATE,
    });
  });
});

describe("mdPipelineReducer user command override/reset", () => {
  it("records a manual command edit", () => {
    const next = mdPipelineReducer(DEFAULT_MD_PIPELINE_STATE, {
      type: "setEditedCmd",
      stageKey: "nvt",
      text: "gmx mdrun -v -deffnm nvt -nb gpu",
    });
    expect(next.userEditedCmds["nvt"]).toBe("gmx mdrun -v -deffnm nvt -nb gpu");
  });

  it("clears a single manual command edit without touching others", () => {
    const withEdits = mdPipelineReducer(DEFAULT_MD_PIPELINE_STATE, {
      type: "setEditedCmd",
      stageKey: "em",
      text: "custom em",
    });
    const two = mdPipelineReducer(withEdits, {
      type: "setEditedCmd",
      stageKey: "md",
      text: "custom md",
    });
    const cleared = mdPipelineReducer(two, { type: "clearEditedCmd", stageKey: "em" });
    expect(cleared.userEditedCmds["em"]).toBeUndefined();
    expect(cleared.userEditedCmds["md"]).toBe("custom md");
  });
});

describe("mdPipelineReducer annealing point CRUD", () => {
  it("adds an annealing point extending the last time and temperature", () => {
    const next = mdPipelineReducer(DEFAULT_MD_PIPELINE_STATE, { type: "addAnnealPoint" });
    expect(next.annealPoints).toHaveLength(4);
    expect(next.annealPoints[3]).toEqual({ timePs: 1500, tempK: 300 });
  });

  it("updates a single annealing point in place", () => {
    const next = mdPipelineReducer(DEFAULT_MD_PIPELINE_STATE, {
      type: "updateAnnealPoint",
      index: 1,
      patch: { tempK: 470 },
    });
    expect(next.annealPoints[1]).toEqual({ timePs: 500, tempK: 470 });
    expect(next.annealPoints[0].tempK).toBe(300);
  });

  it("removes an annealing point by index", () => {
    const next = mdPipelineReducer(DEFAULT_MD_PIPELINE_STATE, {
      type: "removeAnnealPoint",
      index: 1,
    });
    expect(next.annealPoints).toEqual([
      { timePs: 0, tempK: 300 },
      { timePs: 1000, tempK: 300 },
    ]);
  });
});

describe("mdPipelineReducer workspace presets", () => {
  it("standard preset resets to protein-in-water defaults", () => {
    const edited = mdPipelineReducer(DEFAULT_MD_PIPELINE_STATE, {
      type: "setEditedCmd",
      stageKey: "md",
      text: "keep me",
    });
    const next = mdPipelineReducer(
      { ...edited, waterModel: "spce", useExistingTop: true },
      { type: "applyPreset", preset: "standard" }
    );
    expect(next.waterModel).toBe("tip3p");
    expect(next.useExistingTop).toBe(false);
    expect(next.userEditedCmds["md"]).toBe("keep me");
  });

  it("opv preset switches to thin-film small-molecule defaults", () => {
    const next = applyWorkspacePreset(DEFAULT_MD_PIPELINE_STATE, "opv");
    expect(next.useExistingTop).toBe(true);
    expect(next.skipSolvate).toBe(true);
    expect(next.waterModel).toBe("none");
    expect(next.saResname).toBe("DIO");
  });
});

describe("mdPipelineReducer derived transitions", () => {
  it("syncChainFilenames links the upstream/downstream chain", () => {
    const next = syncChainFilenames(DEFAULT_MD_PIPELINE_STATE);
    expect(next.s2InGro).toBe("processed.gro");
    expect(next.s3InGro).toBe("newbox.gro");
    expect(next.s4InGro).toBe("solv.gro");
    expect(next.emInGro).toBe("ions.gro");
    expect(next.nvtInGro).toBe("em.gro");
    expect(next.nptInCpt).toBe("nvt.cpt");
    expect(next.mdInGro).toBe("npt.gro");
  });

  it("syncChainFilenames honors useExistingTop and skip flags", () => {
    const base: MdPipelineState = {
      ...DEFAULT_MD_PIPELINE_STATE,
      useExistingTop: true,
      existingGro: "seed.gro",
      existingTop: "seed.top",
      skipEditconf: true,
      skipSolvate: true,
      skipGenion: true,
    };
    const next = syncChainFilenames(base);
    expect(next.emInGro).toBe("seed.gro");
    expect(next.emTop).toBe("seed.top");
    expect(next.nvtInGro).toBe("em.gro");
  });

  it("advanceSaLoop bumps the counter and rewires inputs", () => {
    const next = mdPipelineReducer(DEFAULT_MD_PIPELINE_STATE, {
      type: "advanceSaLoop",
      nextLoop: 3,
      inGro: "sa_loop_3.gro",
      inTop: "sa_loop_3.top",
    });
    expect(next.saCurrentLoop).toBe(4);
    expect(next.saInGro).toBe("sa_loop_3.gro");
    expect(next.saInTop).toBe("sa_loop_3.top");
  });
});

describe("createInitialMdPipelineState", () => {
  it("seeds the SA loop counter from workspace telemetry", () => {
    const seeded = createInitialMdPipelineState({ next_sa_loop: 7 } as never);
    expect(seeded.saCurrentLoop).toBe(7);
    expect(createInitialMdPipelineState(null).saCurrentLoop).toBe(1);
  });
});

describe("joinPath", () => {
  it("keeps Windows drive paths verbatim", () => {
    expect(joinPath("D:\\work", "C:\\Users\\a\\top.top")).toBe("C:\\Users\\a\\top.top");
    expect(joinPath("D:/work", "C:/x/y.gro")).toBe("C:/x/y.gro");
  });

  it("keeps POSIX absolute paths verbatim", () => {
    expect(joinPath("/home/user", "/etc/gmx/topol.top")).toBe("/etc/gmx/topol.top");
  });

  it("strips trailing slashes from the dir", () => {
    expect(joinPath("/home/user/", "em.mdp")).toBe("/home/user/em.mdp");
    expect(joinPath("D:\\work\\", "em.mdp")).toBe("D:\\work/em.mdp");
  });

  it("joins a relative file name", () => {
    expect(joinPath("/home/user", "em.mdp")).toBe("/home/user/em.mdp");
  });

  it("returns the dir itself when the file is empty", () => {
    expect(joinPath("/home/user", "")).toBe("/home/user");
  });
});

describe("formatCmdPreview", () => {
  it("renders piped stdin commands", () => {
    const preview = formatCmdPreview({
      program: "gmx",
      args: ["genion", "-s", "ions.tpr", "-neutral"],
      stdin: "SOL\n",
      description: "genion",
    });
    expect(preview).toBe('echo "SOL" | gmx genion -s ions.tpr -neutral');
  });

  it("renders plain commands without stdin", () => {
    expect(formatCmdPreview({ program: "gmx", args: ["pdb2gmx"], stdin: null, description: "x" })).toBe(
      "gmx pdb2gmx"
    );
  });
});

describe("mdrunHardwareArgs", () => {
  it("never adds GPU flags for EM", () => {
    const args = mdrunHardwareArgs({ ntmpi: 1, ntomp: 4, isEm: true, useGpu: true, gpuUpdate: true });
    expect(args).toEqual(["-ntmpi", "1", "-ntomp", "4"]);
  });

  it("adds GPU and update flags for non-EM runs", () => {
    const args = mdrunHardwareArgs({ ntmpi: 2, ntomp: 8, isEm: false, useGpu: true, gpuUpdate: true });
    expect(args).toContain("-nb");
    expect(args).toContain("gpu");
    expect(args).toContain("-pme");
    expect(args).toContain("-update");
  });
});

describe("assembleFullPipeline", () => {
  it("assembles all 13 default commands with -maxwarn 0", () => {
    const cmds = assembleFullPipeline(DEFAULT_MD_PIPELINE_STATE);
    expect(cmds).toHaveLength(13);
    for (const spec of cmds) {
      if (spec.args.includes("-maxwarn")) {
        const idx = spec.args.indexOf("-maxwarn");
        expect(spec.args[idx + 1]).toBe("0");
      }
    }
  });

  it("skips step 1 when reusing an existing topology", () => {
    const cmds = assembleFullPipeline({
      ...DEFAULT_MD_PIPELINE_STATE,
      useExistingTop: true,
    });
    expect(cmds).toHaveLength(12);
    expect(cmds[0].args[0]).toBe("editconf");
  });

  it("honors skipEditconf / skipSolvate / skipGenion independently", () => {
    expect(
      assembleFullPipeline({ ...DEFAULT_MD_PIPELINE_STATE, skipEditconf: true })
    ).toHaveLength(12);
    expect(
      assembleFullPipeline({ ...DEFAULT_MD_PIPELINE_STATE, skipSolvate: true })
    ).toHaveLength(12);
    expect(
      assembleFullPipeline({ ...DEFAULT_MD_PIPELINE_STATE, skipGenion: true })
    ).toHaveLength(11);
  });

  it("builds the full 12-step command list with distinct stage keys", () => {
    const steps = buildAllStepCommands(DEFAULT_MD_PIPELINE_STATE);
    expect(steps.map((s) => s.stageKey)).toEqual([
      "pdb2gmx",
      "editconf",
      "solvate",
      "genion",
      "em",
      "nvt",
      "npt",
      "md",
    ]);
    const total = steps.reduce((acc, s) => acc + s.specs.length, 0);
    expect(total).toBe(13);
  });
});

describe("grompp / mdrun command flags", () => {
  it("adds GPU flags to non-EM mdrun steps", () => {
    const state: MdPipelineState = { ...DEFAULT_MD_PIPELINE_STATE, useGpu: true, gpuUpdate: true };
    const nvtMdrun = buildNvtSpecs(state)[1];
    expect(nvtMdrun.args).toEqual(expect.arrayContaining(["-nb", "gpu", "-pme", "gpu", "-update", "gpu"]));
  });

  it("appends checkpoint restart flags when enabled", () => {
    const state: MdPipelineState = { ...DEFAULT_MD_PIPELINE_STATE, nvtRestartCpt: true };
    const nvtMdrun = buildNvtSpecs(state)[1];
    expect(nvtMdrun.args).toEqual(expect.arrayContaining(["-cpi", "nvt.cpt"]));
  });

  it("builds the annealing grompp + mdrun pair", () => {
    const [grompp, mdrun] = buildAnnealSpecs(DEFAULT_MD_PIPELINE_STATE);
    expect(grompp.args).toEqual(expect.arrayContaining(["-maxwarn", "0"]));
    expect(mdrun.args).toEqual(expect.arrayContaining(["-deffnm", "anneal"]));
  });

  it("builds the SA post-loop equilibration pair", () => {
    const specs = buildSaEquilSpecs(DEFAULT_MD_PIPELINE_STATE, 3, "sa_loop_3.gro", "sa_loop_3.top");
    expect(specs).toHaveLength(2);
    expect(specs[0].args).toEqual(expect.arrayContaining(["-o", "sa_loop_3.tpr"]));
    expect(specs[1].args).toEqual(expect.arrayContaining(["-deffnm", "sa_loop_3_eq"]));
  });

  it("builds NPT and Production MD with inherited checkpoint inputs", () => {
    const nptGrompp = buildNptSpecs(DEFAULT_MD_PIPELINE_STATE)[0];
    expect(nptGrompp.args).toEqual(expect.arrayContaining(["-t", "nvt.cpt"]));
    const mdGrompp = buildMdSpecs(DEFAULT_MD_PIPELINE_STATE)[0];
    expect(mdGrompp.args).toEqual(expect.arrayContaining(["-t", "npt.cpt"]));
  });
});

describe("step builders", () => {
  it("builds step 1 with the forcefield and water model", () => {
    const spec = buildStep1Spec(DEFAULT_MD_PIPELINE_STATE);
    expect(spec.program).toBe("gmx");
    expect(spec.args).toEqual(expect.arrayContaining(["-ff", "amber99sb-ildn", "-water", "tip3p", "-ignh"]));
  });

  it("builds step 2 with margin box mode by default", () => {
    const spec = buildStep2Spec(DEFAULT_MD_PIPELINE_STATE);
    expect(spec.args).toEqual(expect.arrayContaining(["-bt", "cubic", "-d", "1"]));
  });

  it("builds step 3 solvate command", () => {
    const spec = buildStep3Spec(DEFAULT_MD_PIPELINE_STATE);
    expect(spec.args[0]).toBe("solvate");
    expect(spec.args).toEqual(expect.arrayContaining(["-cs", "spc216.gro"]));
  });

  it("builds step 4 genion with stdin replacement group", () => {
    const specs = buildStep4Specs(DEFAULT_MD_PIPELINE_STATE);
    expect(specs[1].stdin).toBe("SOL\n");
    expect(specs[1].args).toEqual(expect.arrayContaining(["-pname", "NA", "-nname", "CL", "-neutral"]));
  });
});

describe("resolveActiveSpecs user-edited parsing", () => {
  it("parses a manual command line with piped stdin", () => {
    const specs = resolveActiveSpecs(
      "genion",
      buildStep4Specs(DEFAULT_MD_PIPELINE_STATE),
      'echo "SOL" | gmx genion -s ions.tpr -o solv_ions.gro -neutral',
      "gmx"
    );
    expect(specs[0].program).toBe("gmx");
    expect(specs[0].stdin).toBe("SOL\n");
    expect(specs[0].args).toEqual(expect.arrayContaining(["-neutral"]));
  });

  it("falls back to defaults for blank or comment-only edits", () => {
    const defaults = buildEmSpecs(DEFAULT_MD_PIPELINE_STATE);
    expect(resolveActiveSpecs("em", defaults, undefined, "gmx")).toBe(defaults);
    expect(resolveActiveSpecs("em", defaults, "   ", "gmx")).toBe(defaults);
    expect(resolveActiveSpecs("em", defaults, "# just a comment", "gmx")).toBe(defaults);
  });
});

describe("annealing schedule helpers", () => {
  it("serializes times and temperatures", () => {
    expect(annealTimesString(DEFAULT_MD_PIPELINE_STATE.annealPoints)).toBe("0 500 1000");
    expect(annealTempsString(DEFAULT_MD_PIPELINE_STATE.annealPoints)).toBe("300 450 300");
  });

  it("computes annealing nsteps from the final time and dt", () => {
    expect(computeAnnealNsteps(DEFAULT_MD_PIPELINE_STATE.annealPoints, 0.002)).toBe(500000);
  });

  it("selects nsteps by MDP kind", () => {
    expect(computeMdpNsteps("em", DEFAULT_MD_PIPELINE_STATE)).toBe(50000);
    expect(computeMdpNsteps("ions", DEFAULT_MD_PIPELINE_STATE)).toBe(50000);
    expect(computeMdpNsteps("nvt", DEFAULT_MD_PIPELINE_STATE)).toBe(50000);
    expect(computeMdpNsteps("md", DEFAULT_MD_PIPELINE_STATE)).toBe(500000);
    expect(computeMdpNsteps("anneal", DEFAULT_MD_PIPELINE_STATE)).toBe(500000);
  });
});
