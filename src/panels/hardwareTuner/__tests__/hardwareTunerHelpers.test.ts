import { describe, expect, it } from "vitest";
import type { HostHardwareAudit, MdpAuditReport } from "../../../types/gromacs";
import {
  buildScratchFilename,
  describeSm120Status,
  formatRecommendedMdrunCommand,
  joinWorkspacePath,
  normalizePositiveNumber,
  resolveHardwareDefaults,
  SAMPLE_LEGACY_MDP,
} from "../hardwareTunerHelpers";

function makeHardwareAudit(overrides: Partial<HostHardwareAudit> = {}): HostHardwareAudit {
  return {
    cpu_logical_threads: 24,
    recommended_single_job_ntomp: 12,
    gpus: [
      {
        index: 0,
        name: "NVIDIA GeForce RTX 5070 Laptop GPU",
        compute_cap: "12.0",
        vram_total_mib: 8192,
        vram_used_mib: 640,
        temperature_c: 52,
        power_draw_w: 38,
        is_blackwell_sm120: true,
      },
    ],
    gmx_version_line: "GROMACS version: 2025.1",
    gmx_cuda_targets: "sm_80;sm_89;sm_120",
    gmx_has_plumed: false,
    sm120_ptx_compatible: true,
    alerts: [],
    ...overrides,
  };
}

function makeMdpAudit(overrides: Partial<MdpAuditReport> = {}): MdpAuditReport {
  return {
    stage_detected: "NPT",
    estimated_speedup_range: "1.4x - 2.1x",
    findings: [],
    patched_mdp: "integrator = md\n",
    recommended_mdrun_args: ["-nb", "gpu", "-pme", "gpu", "-update", "gpu"],
    recommend_cuda_graph: true,
    ...overrides,
  };
}

describe("hardwareTunerHelpers", () => {
  it("joins Windows and POSIX workspace paths without duplicate separators", () => {
    expect(joinWorkspacePath("D:\\MD\\run1\\", "npt.mdp")).toBe("D:\\MD\\run1\\npt.mdp");
    expect(joinWorkspacePath("/home/user/sim/", "/md.xtc")).toBe("/home/user/sim/md.xtc");
    expect(joinWorkspacePath("", "topol.top")).toBe("topol.top");
  });

  it("resolves safe hardware defaults when audit is null or populated", () => {
    expect(resolveHardwareDefaults(null)).toEqual({
      cpuThreads: 16,
      hasGpu: true,
      totalVramMib: 8192,
      gpuTempC: 55.0,
      recommendedNtomp: 8,
    });

    const hw = makeHardwareAudit({
      cpu_logical_threads: 32,
      recommended_single_job_ntomp: 16,
      gpus: [],
    });
    expect(resolveHardwareDefaults(hw)).toEqual({
      cpuThreads: 32,
      hasGpu: false,
      totalVramMib: 8192,
      gpuTempC: 55.0,
      recommendedNtomp: 16,
    });
  });

  it("classifies Blackwell sm_120 PTX compatibility states accurately", () => {
    expect(describeSm120Status(makeHardwareAudit({ sm120_ptx_compatible: false }))).toEqual({
      label: "✕ 缺少 sm_120 (必崩 #218)",
      isError: true,
    });
    expect(describeSm120Status(makeHardwareAudit({ sm120_ptx_compatible: true }))).toEqual({
      label: "✓ 原生包含 sm_120",
      isError: false,
    });
    expect(
      describeSm120Status(
        makeHardwareAudit({ sm120_ptx_compatible: null, gmx_cuda_targets: "sm_86;sm_89" })
      )
    ).toEqual({
      label: "sm_86;sm_89",
      isError: false,
    });
    expect(describeSm120Status(null)).toEqual({
      label: "待探测 gmx --version",
      isError: false,
    });
  });

  it("formats recommended mdrun commands with optional GMX_CUDA_GRAPH prefix", () => {
    expect(formatRecommendedMdrunCommand(makeMdpAudit({ recommend_cuda_graph: true }))).toBe(
      "GMX_CUDA_GRAPH=1 gmx mdrun -nb gpu -pme gpu -update gpu"
    );
    expect(formatRecommendedMdrunCommand(makeMdpAudit({ recommend_cuda_graph: false }))).toBe(
      "gmx mdrun -nb gpu -pme gpu -update gpu"
    );
  });

  it("builds NVMe scratch script filenames with safe default fallback", () => {
    expect(buildScratchFilename("opv_prod")).toBe("run_nvme_scratch_opv_prod.ps1");
    expect(buildScratchFilename("   ")).toBe("run_nvme_scratch_md.ps1");
  });

  it("normalizes positive numeric inputs and rejects zero, negative, or NaN", () => {
    expect(normalizePositiveNumber(0.004, 0.002)).toBe(0.004);
    expect(normalizePositiveNumber(0, 0.002)).toBe(0.002);
    expect(normalizePositiveNumber(-100, 1500)).toBe(1500);
    expect(normalizePositiveNumber(Number.NaN, 1500)).toBe(1500);
    expect(normalizePositiveNumber(Number.POSITIVE_INFINITY, 1500)).toBe(1500);
  });

  it("ships SAMPLE_LEGACY_MDP with known GPU sync bottleneck directives", () => {
    expect(SAMPLE_LEGACY_MDP).toContain("Berendsen");
    expect(SAMPLE_LEGACY_MDP).toContain("Parrinello-Rahman");
    expect(SAMPLE_LEGACY_MDP).toContain("nstcomm");
    expect(SAMPLE_LEGACY_MDP).toContain("nstxout");
  });
});
