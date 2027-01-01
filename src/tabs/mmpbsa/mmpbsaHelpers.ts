import type { MmpbsaConfig, MmpbsaFfPreset, WorkspaceOverview } from "../../types/gromacs";

export const DEFAULT_MMPBSA_CONFIG: MmpbsaConfig = {
  startframe: 1,
  endframe: 24,
  interval: 1,
  enable_gb: true,
  igb: 5,
  saltcon: 0.15,
  enable_pb: false,
  istrng: 0.15,
  enable_decomp: false,
  enable_ie: false,
  ff_preset: "gromacs_tpr_native",
  temperature: 298.15,
};

export const MMPBSA_FF_PRESETS: ReadonlyArray<{ value: MmpbsaFfPreset; label: string }> = [
  { value: "gromacs_tpr_native", label: "原生 GROMACS (-cp topol.top 通用推荐)" },
  { value: "amber_ff14sb_gaff2", label: "AMBER ff14SB + GAFF2" },
  { value: "charmm36", label: "CHARMM36" },
  { value: "legacy_ff99sb", label: "Legacy ff99SB + GAFF" },
];

export const MMPBSA_IGB_OPTIONS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 2, label: "2 (OBC1)" },
  { value: 5, label: "5 (OBC2)" },
  { value: 8, label: "8 (GB-Neck2)" },
];

export function joinMmpbsaPath(dir: string, file: string): string {
  const cleanFile = file.trim();
  if (!cleanFile) return dir.replace(/[/\\]+$/, "") || dir;
  if (
    /^[a-zA-Z]:[\\/]/.test(cleanFile) ||
    cleanFile.startsWith("/") ||
    cleanFile.startsWith("\\\\")
  ) {
    return cleanFile;
  }
  return `${dir.replace(/[/\\]+$/, "")}/${cleanFile}`;
}

export interface MmpbsaFileSelection {
  tprFile: string;
  xtcFile: string;
  ndxFile: string;
  topFile: string;
}

export function resolveWorkspaceDefaults(
  overview: WorkspaceOverview | null | undefined,
  current: MmpbsaFileSelection
): MmpbsaFileSelection {
  if (!overview) return current;
  return {
    tprFile:
      overview.tpr_files.length > 0 && !overview.tpr_files.includes(current.tprFile)
        ? overview.tpr_files[0]
        : current.tprFile,
    xtcFile:
      overview.xtc_files.length > 0 && !overview.xtc_files.includes(current.xtcFile)
        ? overview.xtc_files[0]
        : current.xtcFile,
    ndxFile:
      overview.ndx_files.length > 0 && !overview.ndx_files.includes(current.ndxFile)
        ? overview.ndx_files[0]
        : current.ndxFile,
    topFile:
      overview.top_files.length > 0 &&
      (!current.topFile.trim() || !overview.top_files.includes(current.topFile))
        ? overview.top_files[0]
        : current.topFile,
  };
}

export function validateMmpbsaRunInputs(
  preset: MmpbsaFfPreset,
  topFile: string
): string | null {
  if (preset === "gromacs_tpr_native" && !topFile.trim()) {
    return "原生 GROMACS TPR 模式下必须填写非空 -cp 拓扑文件（如 topol.top）；若无 .top 文件请先切换力场拓扑转换模式。";
  }
  return null;
}

export function isTotalEnergyComponent(component: string): boolean {
  return component.toLowerCase().includes("total");
}

export function formatDeltaTotalBadge(
  deltaTotal: number | null,
  deltaTotalSem: number | null
): string | null {
  if (deltaTotal === null || !Number.isFinite(deltaTotal)) return null;
  const sem = deltaTotalSem !== null && Number.isFinite(deltaTotalSem) ? deltaTotalSem : 0;
  return `ΔG_total = ${deltaTotal.toFixed(2)} ± ${sem.toFixed(2)} kcal/mol`;
}
