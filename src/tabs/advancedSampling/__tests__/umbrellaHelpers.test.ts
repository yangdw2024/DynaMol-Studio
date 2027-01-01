import { describe, expect, it } from "vitest";
import {
  buildSmdPullMdp,
  buildUmbrellaWindowMdp,
  buildWhamCommandSpec,
  buildWhamManifestFiles,
  computeUmbrellaWindowCenters,
  DEFAULT_UMBRELLA_CONFIG,
  joinSamplingPath,
  MAX_UMBRELLA_WINDOWS,
  targetFilenameForKind,
} from "../umbrellaHelpers";

describe("umbrellaHelpers", () => {
  it("joins relative, Windows, POSIX, and UNC sampling paths safely", () => {
    expect(joinSamplingPath("D:/work/", "pull_smd.mdp")).toBe("D:/work/pull_smd.mdp");
    expect(joinSamplingPath("D:/work", "C:\\abs\\test.mdp")).toBe("C:\\abs\\test.mdp");
    expect(joinSamplingPath("/home/user", "/tmp/plumed.dat")).toBe("/tmp/plumed.dat");
    expect(joinSamplingPath("D:/work", "\\\\server\\share\\a.mdp")).toBe("\\\\server\\share\\a.mdp");
  });

  it("maps sampling kinds to canonical workspace filenames", () => {
    expect(targetFilenameForKind("plumed_metad")).toBe("plumed.dat");
    expect(targetFilenameForKind("plumed_abf")).toBe("plumed.dat");
    expect(targetFilenameForKind("smd_pull")).toBe("pull_smd.mdp");
    expect(targetFilenameForKind("umbrella_window")).toBe("umbrella_window.mdp");
    expect(targetFilenameForKind("npt")).toBe("npt.mdp");
  });

  it("computes sorted umbrella window centers and guards reversed bounds & DoS caps", () => {
    const centers = computeUmbrellaWindowCenters(0.5, 1.1, 0.2);
    expect(centers).toEqual([0.5, 0.7, 0.9, 1.1]);

    // Reversed start/end still yields ascending windows
    expect(computeUmbrellaWindowCenters(1.0, 0.6, 0.2)).toEqual([0.6, 0.8, 1.0]);

    // Equal bounds return a single window
    expect(computeUmbrellaWindowCenters(1.2, 1.2, 0.1)).toEqual([1.2]);

    // Tiny spacing is clamped to MAX_UMBRELLA_WINDOWS
    const capped = computeUmbrellaWindowCenters(0, 100, 0.001);
    expect(capped).toHaveLength(MAX_UMBRELLA_WINDOWS);
  });

  it("builds production Steered MD pulling MDP with distance geometry and pull-dim", () => {
    const mdp = buildSmdPullMdp(DEFAULT_UMBRELLA_CONFIG);
    expect(mdp).toContain("pull                    = yes");
    expect(mdp).toContain("pull-group1-name        = Protein");
    expect(mdp).toContain("pull-group2-name        = LIG");
    expect(mdp).toContain("pull-coord1-geometry    = distance");
    expect(mdp).toContain("pull-coord1-dim         = N N Y");
    expect(mdp).toContain("pull-coord1-rate        = 0.00500");
    expect(mdp).toContain("pull-coord1-k           = 1000.0");
    expect(mdp).toContain("pull-nstfout            = 500");
  });

  it("switches to pull-coord1-vec for direction / direction-periodic geometries and sanitizes newlines", () => {
    const mdp = buildSmdPullMdp({
      ...DEFAULT_UMBRELLA_CONFIG,
      group1: "Receptor\n;injected",
      group2: "Ligand",
      pullGeometry: "direction-periodic",
      pullVec: "0 0 1",
    });
    expect(mdp).toContain("pull-coord1-geometry    = direction-periodic");
    expect(mdp).toContain("pull-coord1-vec         = 0 0 1");
    expect(mdp).not.toContain("pull-coord1-dim");
    expect(mdp).not.toContain(";injected");
  });

  it("builds static umbrella window MDP with zero pull rate and aligned multi-group thermostat", () => {
    const mdp = buildUmbrellaWindowMdp({
      ...DEFAULT_UMBRELLA_CONFIG,
      tcGrps: "Protein Non-Protein",
      tempK: 310,
      tauT: 0.2,
      windowNsteps: 2500000,
    });
    expect(mdp).toContain("nsteps                  = 2500000");
    expect(mdp).toContain("pull-coord1-rate        = 0.00000");
    expect(mdp).toContain("tc-grps                 = Protein Non-Protein");
    expect(mdp).toContain("tau-t                   = 0.20 0.20");
    expect(mdp).toContain("ref-t                   = 310.0 310.0");
  });

  it("generates matching tpr-files.dat and pullf-files.dat manifests for gmx wham", () => {
    const { tprManifest, pullfManifest } = buildWhamManifestFiles(3);
    expect(tprManifest).toBe("umbrella0.tpr\numbrella1.tpr\numbrella2.tpr\n");
    expect(pullfManifest).toBe("umbrella0_pullf.xvg\numbrella1_pullf.xvg\numbrella2_pullf.xvg\n");
  });

  it("builds gmx wham CommandSpec with bootstrap error bars when enabled and omits when 0", () => {
    const withBs = buildWhamCommandSpec("gmx_mpi", DEFAULT_UMBRELLA_CONFIG);
    expect(withBs.program).toBe("gmx_mpi");
    expect(withBs.args).toEqual([
      "wham",
      "-it",
      "tpr-files.dat",
      "-if",
      "pullf-files.dat",
      "-o",
      "pmf_profile.xvg",
      "-hist",
      "histo.xvg",
      "-unit",
      "kCal",
      "-bins",
      "200",
      "-temp",
      "300.0",
      "-bsres",
      "bsResult.xvg",
      "-nBootstrap",
      "200",
    ]);

    const noBs = buildWhamCommandSpec(" ", { ...DEFAULT_UMBRELLA_CONFIG, whamBootstrap: 0, whamUnit: "kJ" });
    expect(noBs.program).toBe("gmx");
    expect(noBs.args).not.toContain("-nBootstrap");
    expect(noBs.args).toContain("kJ");
  });
});
