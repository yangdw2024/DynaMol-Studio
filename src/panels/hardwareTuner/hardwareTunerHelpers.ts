import type { HostHardwareAudit, MdpAuditReport } from "../../types/gromacs";

export const SAMPLE_LEGACY_MDP = `; Legacy NPT template with hidden GPU sync bottlenecks
integrator              = md
dt                      = 0.001
nsteps                  = 1000000
cutoff-scheme           = Verlet
nstlist                 = 20
nstcomm                 = 10
tcoupl                  = Berendsen
tc-grps                 = System
tau_t                   = 0.1
ref_t                   = 300
pcoupl                  = Parrinello-Rahman
pcoupltype              = isotropic
tau_p                   = 0.5
ref_p                   = 1.0
compressibility         = 4.5e-5
nstxout                 = 2000
nstvout                 = 2000
nstenergy               = 1000
`;

export interface HardwareRuntimeDefaults {
  cpuThreads: number;
  hasGpu: boolean;
  totalVramMib: number;
  gpuTempC: number;
  recommendedNtomp: number;
}

export interface Sm120StatusDisplay {
  label: string;
  isError: boolean;
}

export function joinWorkspacePath(workDir: string, rel: string): string {
  const sep = workDir.includes("\\") ? "\\" : "/";
  const trimmedRoot = workDir.replace(/[/\\]+$/, "");
  const trimmedRel = rel.replace(/^[/\\]+/, "");
  return trimmedRoot ? `${trimmedRoot}${sep}${trimmedRel}` : trimmedRel;
}

export function resolveHardwareDefaults(hw: HostHardwareAudit | null): HardwareRuntimeDefaults {
  const gpu0 = hw?.gpus?.[0];
  return {
    cpuThreads: hw?.cpu_logical_threads ?? 16,
    hasGpu: (hw?.gpus?.length ?? 1) > 0,
    totalVramMib: gpu0?.vram_total_mib ?? 8192,
    gpuTempC: gpu0?.temperature_c ?? 55.0,
    recommendedNtomp: hw?.recommended_single_job_ntomp ?? 8,
  };
}

export function describeSm120Status(hw: HostHardwareAudit | null): Sm120StatusDisplay {
  if (hw?.sm120_ptx_compatible === false) {
    return { label: "✕ 缺少 sm_120 (必崩 #218)", isError: true };
  }
  if (hw?.sm120_ptx_compatible === true) {
    return { label: "✓ 原生包含 sm_120", isError: false };
  }
  return {
    label: hw?.gmx_cuda_targets ?? "待探测 gmx --version",
    isError: false,
  };
}

export function formatRecommendedMdrunCommand(audit: MdpAuditReport, cudaGraphEnv = "GMX_CUDA_GRAPH=1 "): string {
  const prefix = audit.recommend_cuda_graph ? cudaGraphEnv : "";
  return `${prefix}gmx mdrun ${audit.recommended_mdrun_args.join(" ")}`.trim();
}

export function buildScratchFilename(deffnm: string): string {
  const stem = deffnm.trim() || "md";
  return `run_nvme_scratch_${stem}.ps1`;
}

export function normalizePositiveNumber(raw: number, fallback: number): number {
  return Number.isFinite(raw) && raw > 0 ? raw : fallback;
}
