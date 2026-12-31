import { describe, expect, it } from "vitest";
import type { WorkspaceOverview } from "../../../types/gromacs";
import {
  buildDualEngineMdRequest,
  buildMolnovaSceneRequest,
  buildRunBundleRequest,
  DEFAULT_DUAL_ENGINE_FORM,
  joinWorkspaceLogPath,
  parseEvapTemplates,
  resolveDefaultWorkspaceFiles,
  resolveOpvOutDir,
} from "../dualEngineHelpers";

describe("dualEngineHelpers", () => {
  it("parses comma-separated evaporation templates cleanly", () => {
    expect(parseEvapTemplates(" CF , CB, , CN ")).toEqual(["CF", "CB", "CN"]);
    expect(parseEvapTemplates("   ,  ")).toEqual([]);
  });

  it("joins workspace log paths across Windows and POSIX separators", () => {
    expect(joinWorkspaceLogPath("D:\\runs\\opv\\", "outputs\\telemetry.jsonl")).toBe(
      "D:\\runs\\opv\\outputs\\telemetry.jsonl"
    );
    expect(joinWorkspaceLogPath("/home/user/opv///", "/md.log")).toBe("/home/user/opv/md.log");
  });

  it("assembles DynaMol CUDA+evaporation request and strips evaporation for GROMACS CPU", () => {
    const dynamolReq = buildDualEngineMdRequest({
      ...DEFAULT_DUAL_ENGINE_FORM,
      engine: "dynamol",
      dynamolBin: "/opt/dynamol",
      device: "cuda",
      ntomp: 12,
      enableEvap: true,
      evapZ: 9.2,
      evapEvery: 500,
      evapTemplatesText: "CF, CN",
      emitJsonl: true,
    });
    expect(dynamolReq.executable).toBe("/opt/dynamol");
    expect(dynamolReq.use_gpu_resident).toBe(true);
    expect(dynamolReq.enable_cuda_graph).toBe(true);
    expect(dynamolReq.evap_z).toBe(9.2);
    expect(dynamolReq.evap_every).toBe(500);
    expect(dynamolReq.evap_templates).toEqual(["CF", "CN"]);

    const gmxReq = buildDualEngineMdRequest({
      ...DEFAULT_DUAL_ENGINE_FORM,
      engine: "gromacs",
      gmxBin: "gmx_mpi",
      device: "cpu",
      ntomp: 8,
      enableEvap: true,
      evapZ: 9.2,
      evapEvery: 500,
      evapTemplatesText: "CF, CN",
      emitJsonl: false,
    });
    expect(gmxReq.executable).toBe("gmx_mpi");
    expect(gmxReq.use_gpu_resident).toBe(false);
    expect(gmxReq.enable_cuda_graph).toBe(false);
    expect(gmxReq.evap_z).toBeNull();
    expect(gmxReq.evap_every).toBeNull();
    expect(gmxReq.evap_templates).toEqual([]);
  });

  it("builds RunBundle payload with optional evaporation parameters", () => {
    const enabled = buildRunBundleRequest({
      ...DEFAULT_DUAL_ENGINE_FORM,
      engine: "dynamol",
      bundleTitle: "PM6:Y6",
      groFile: "init.gro",
      device: "cuda",
      gateTargetTemp: 300,
      enableEvap: true,
      evapZ: 8.5,
      evapEvery: 250,
      evapTemplatesText: "CF, CB",
    });
    expect(enabled.evap_z).toBe(8.5);
    expect(enabled.evap_every).toBe(250);
    expect(enabled.evap_templates).toEqual(["CF", "CB"]);
    expect(enabled.include_workflow).toBe(true);

    const disabled = buildRunBundleRequest({
      ...DEFAULT_DUAL_ENGINE_FORM,
      engine: "gromacs",
      bundleTitle: "PM6:Y6",
      device: "cpu",
      gateTargetTemp: 310,
      enableEvap: false,
    });
    expect(disabled.evap_z).toBeNull();
    expect(disabled.evap_every).toBeNull();
  });

  it("normalizes blank MolNova optional fields to null", () => {
    const req = buildMolnovaSceneRequest({
      ...DEFAULT_DUAL_ENGINE_FORM,
      bundleTitle: "OPV Film",
      groFile: "final.gro",
      analysisTraj: "   ",
      topFile: " topol.top ",
      donorRes: "PM6",
      acceptorRes: " ",
      guestRes: "",
      molnovaBg: "transparent",
      molnovaDpi: 600,
    });
    expect(req.trajectory_file).toBeNull();
    expect(req.topology_file).toBe("topol.top");
    expect(req.donor_resname).toBe("PM6");
    expect(req.acceptor_resname).toBeNull();
    expect(req.guest_resname).toBeNull();
    expect(req.dpi).toBe(600);
  });

  it("maps OPV post-processing tasks to their CSV output directories", () => {
    expect(resolveOpvOutDir("opv_analyze")).toBe("analysis_csv");
    expect(resolveOpvOutDir("opv_transport")).toBe("transport_csv");
  });

  it("resolves workspace default files and prefers jsonl telemetry logs", () => {
    const overview: WorkspaceOverview = {
      workspace_dir: "/tmp/opv",
      exists: true,
      gro_files: ["eq.gro", "npt.gro"],
      pdb_files: [],
      top_files: ["system.top"],
      itp_files: [],
      mdp_files: ["md.mdp"],
      tpr_files: [],
      xvg_files: [],
      edr_files: [],
      ndx_files: [],
      xtc_files: [],
      dmtj_files: [],
      csv_files: [],
      jsonl_files: ["outputs/telemetry.jsonl"],
      log_files: ["md.log"],
      has_run_bundle: false,
      next_sa_loop: 1,
      last_completed_sa_loop: null,
    };

    expect(
      resolveDefaultWorkspaceFiles(overview, {
        groFile: "missing.gro",
        topFile: "topol.top",
        gateLogFile: "other.log",
      })
    ).toEqual({
      groFile: "eq.gro",
      topFile: "system.top",
      gateLogFile: "outputs/telemetry.jsonl",
    });

    expect(
      resolveDefaultWorkspaceFiles(overview, {
        groFile: "npt.gro",
        topFile: "system.top",
        gateLogFile: "md.log",
      })
    ).toEqual({
      groFile: "npt.gro",
      topFile: "system.top",
      gateLogFile: "md.log",
    });
  });
});
