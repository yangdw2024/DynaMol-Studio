import type { CommandSpec } from "../../types/gromacs";

export type PullGeometry = "distance" | "direction" | "direction-periodic";
export type PullDimSpec = "Y Y Y" | "N N Y" | "Y N N" | "N Y N";
export type WhamUnit = "kCal" | "kJ" | "kT";

export interface UmbrellaConfig {
  group1: string;
  group2: string;
  pullGeometry: PullGeometry;
  pullDim: PullDimSpec;
  pullVec: string;
  pullRateNmPerPs: number;
  pullK: number;
  windowStartNm: number;
  windowEndNm: number;
  windowSpacingNm: number;
  windowNsteps: number;
  tempK: number;
  dt: number;
  tauT: number;
  tcGrps: string;
  whamUnit: WhamUnit;
  whamBins: number;
  whamBootstrap: number;
}

export const DEFAULT_UMBRELLA_CONFIG: UmbrellaConfig = {
  group1: "Protein",
  group2: "LIG",
  pullGeometry: "distance",
  pullDim: "N N Y",
  pullVec: "0 0 1",
  pullRateNmPerPs: 0.005,
  pullK: 1000,
  windowStartNm: 0.5,
  windowEndNm: 3.5,
  windowSpacingNm: 0.15,
  windowNsteps: 5000000,
  tempK: 300,
  dt: 0.002,
  tauT: 0.1,
  tcGrps: "System",
  whamUnit: "kCal",
  whamBins: 200,
  whamBootstrap: 200,
};

export const MAX_UMBRELLA_WINDOWS = 200;

export function joinSamplingPath(dir: string, file: string): string {
  if (!file) return dir;
  if (/^[a-zA-Z]:[\\/]/.test(file) || file.startsWith("/") || file.startsWith("\\\\")) {
    return file;
  }
  return `${dir.replace(/[/\\]+$/, "")}/${file}`;
}

export function targetFilenameForKind(kind: string): string {
  if (kind.startsWith("plumed_")) return "plumed.dat";
  if (kind === "smd_pull") return "pull_smd.mdp";
  if (kind === "umbrella_window") return "umbrella_window.mdp";
  if (kind === "fep_window") return "fep_lambda.mdp";
  return `${kind}.mdp`;
}

/**
 * Compute sorted umbrella-window centers (nm) from [startNm, endNm] with step spacingNm.
 * Clamps safely to [1, MAX_UMBRELLA_WINDOWS] and guards against reversed bounds or invalid spacing.
 */
export function computeUmbrellaWindowCenters(
  startNm: number,
  endNm: number,
  spacingNm: number
): number[] {
  const s = Number.isFinite(startNm) ? startNm : 0.5;
  const e = Number.isFinite(endNm) ? endNm : 3.5;
  const lo = Math.min(s, e);
  const hi = Math.max(s, e);
  const step = Number.isFinite(spacingNm) && spacingNm > 1e-6 ? spacingNm : 0.15;
  if (hi - lo < 1e-9) return [Number(lo.toFixed(4))];

  const centers: number[] = [];
  for (let i = 0; i < MAX_UMBRELLA_WINDOWS; i += 1) {
    const val = lo + i * step;
    if (val > hi + 1e-9) break;
    centers.push(Number(Math.min(val, hi).toFixed(4)));
  }
  if (centers.length === 0) centers.push(Number(lo.toFixed(4)));
  return centers;
}

function sanitizeGroupName(name: string, fallback: string): string {
  const clean = name.replace(/[\r\n;]+/g, " ").trim();
  return clean || fallback;
}

function buildThermostatLines(cfg: UmbrellaConfig): string[] {
  const tcGrps = sanitizeGroupName(cfg.tcGrps, "System");
  const groups = tcGrps.split(/\s+/).filter(Boolean);
  const t = Number.isFinite(cfg.tempK) && cfg.tempK > 0 ? cfg.tempK : 300;
  const tau = Number.isFinite(cfg.tauT) && cfg.tauT > 0 ? cfg.tauT : 0.1;
  return [
    "tcoupl                  = V-rescale",
    `tc-grps                 = ${groups.join(" ")}`,
    `tau-t                   = ${groups.map(() => tau.toFixed(2)).join(" ")}`,
    `ref-t                   = ${groups.map(() => t.toFixed(1)).join(" ")}`,
  ];
}

function buildPullBlock(cfg: UmbrellaConfig, rateNmPerPs: number, initHint: string): string[] {
  const g1 = sanitizeGroupName(cfg.group1, "Protein");
  const g2 = sanitizeGroupName(cfg.group2, "LIG");
  const k = Number.isFinite(cfg.pullK) && cfg.pullK >= 0 ? cfg.pullK : 1000;
  const vec = sanitizeGroupName(cfg.pullVec, "0 0 1");
  const lines = [
    "; --- GROMACS Native Pull Code (Umbrella / Steered MD) ---",
    "pull                    = yes",
    "pull-ncoords            = 1",
    "pull-ngroups            = 2",
    `pull-group1-name        = ${g1}`,
    `pull-group2-name        = ${g2}`,
    "pull-coord1-type        = umbrella",
    `pull-coord1-geometry    = ${cfg.pullGeometry}`,
    "pull-coord1-groups      = 1 2",
  ];
  if (cfg.pullGeometry === "distance") {
    lines.push(`pull-coord1-dim         = ${cfg.pullDim}`);
  } else {
    lines.push(`pull-coord1-vec         = ${vec}`);
  }
  lines.push(
    "pull-coord1-start       = yes",
    `pull-coord1-init        = ${initHint}`,
    `pull-coord1-rate        = ${rateNmPerPs.toFixed(5)}`,
    `pull-coord1-k           = ${k.toFixed(1)}`,
    "pull-nstxout            = 500",
    "pull-nstfout            = 500"
  );
  return lines;
}

/** Generate a production Steered MD (SMD) pulling MDP (`pull_smd.mdp`) to seed umbrella windows. */
export function buildSmdPullMdp(cfg: UmbrellaConfig): string {
  const dt = Number.isFinite(cfg.dt) && cfg.dt > 0 ? cfg.dt : 0.002;
  const rate = Number.isFinite(cfg.pullRateNmPerPs) && cfg.pullRateNmPerPs > 0 ? cfg.pullRateNmPerPs : 0.005;
  const spanNm = Math.max(0.1, Math.abs(cfg.windowEndNm - cfg.windowStartNm));
  const estSteps = Math.max(50000, Math.round(spanNm / (rate * dt)));
  return [
    "; Generated by DynaMol-Studio — Steered MD (SMD) Pulling for Umbrella Sampling",
    `; Pull span: ${cfg.windowStartNm.toFixed(2)} -> ${cfg.windowEndNm.toFixed(2)} nm @ ${rate} nm/ps (~${((estSteps * dt) / 1000).toFixed(2)} ns)`,
    "integrator              = md",
    `dt                      = ${dt}`,
    `nsteps                  = ${estSteps}`,
    "nstxout-compressed      = 5000",
    "nstenergy               = 2000",
    "nstlog                  = 2000",
    "continuation            = yes",
    "constraints             = h-bonds",
    "constraint-algorithm    = lincs",
    "cutoff-scheme           = Verlet",
    "coulombtype             = PME",
    "rcoulomb                = 1.2",
    "rvdw                    = 1.2",
    "DispCorr                = EnerPres",
    ...buildThermostatLines(cfg),
    "pcoupl                  = C-rescale",
    "pcoupltype              = isotropic",
    "tau-p                   = 2.0",
    "ref-p                   = 1.0",
    "compressibility         = 4.5e-5",
    "pbc                     = xyz",
    "",
    ...buildPullBlock(cfg, rate, "0.0"),
    "",
  ].join("\n");
}

/** Generate a static Umbrella Sampling window MDP (`umbrella_window.mdp`) ready for `gmx wham`. */
export function buildUmbrellaWindowMdp(cfg: UmbrellaConfig): string {
  const dt = Number.isFinite(cfg.dt) && cfg.dt > 0 ? cfg.dt : 0.002;
  const nsteps = Number.isFinite(cfg.windowNsteps) && cfg.windowNsteps > 0 ? Math.round(cfg.windowNsteps) : 5000000;
  const centers = computeUmbrellaWindowCenters(cfg.windowStartNm, cfg.windowEndNm, cfg.windowSpacingNm);
  return [
    "; Generated by DynaMol-Studio — Umbrella Sampling Window Production MDP",
    `; Planned windows: ${centers.length} (${centers[0]} .. ${centers[centers.length - 1]} nm, step ${cfg.windowSpacingNm} nm)`,
    "integrator              = md",
    `dt                      = ${dt}`,
    `nsteps                  = ${nsteps}`,
    "nstxout-compressed      = 5000",
    "nstenergy               = 2500",
    "nstlog                  = 2500",
    "continuation            = yes",
    "constraints             = h-bonds",
    "constraint-algorithm    = lincs",
    "cutoff-scheme           = Verlet",
    "coulombtype             = PME",
    "rcoulomb                = 1.2",
    "rvdw                    = 1.2",
    "DispCorr                = EnerPres",
    ...buildThermostatLines(cfg),
    "pcoupl                  = C-rescale",
    "pcoupltype              = isotropic",
    "tau-p                   = 2.0",
    "ref-p                   = 1.0",
    "compressibility         = 4.5e-5",
    "pbc                     = xyz",
    "",
    ...buildPullBlock(cfg, 0.0, "0.0"),
    "",
  ].join("\n");
}

/** Generate `tpr-files.dat` and `pullf-files.dat` manifest contents for `gmx wham`. */
export function buildWhamManifestFiles(windowCount: number): {
  tprManifest: string;
  pullfManifest: string;
} {
  const count = Math.max(1, Math.min(MAX_UMBRELLA_WINDOWS, Math.round(windowCount)));
  const tprLines: string[] = [];
  const pullfLines: string[] = [];
  for (let i = 0; i < count; i += 1) {
    tprLines.push(`umbrella${i}.tpr`);
    pullfLines.push(`umbrella${i}_pullf.xvg`);
  }
  return {
    tprManifest: `${tprLines.join("\n")}\n`,
    pullfManifest: `${pullfLines.join("\n")}\n`,
  };
}

/** Build a ready-to-execute `gmx wham` PMF + bootstrap error analysis CommandSpec. */
export function buildWhamCommandSpec(gmxBin: string, cfg: UmbrellaConfig): CommandSpec {
  const bins = Number.isFinite(cfg.whamBins) && cfg.whamBins >= 20 ? Math.round(cfg.whamBins) : 200;
  const temp = Number.isFinite(cfg.tempK) && cfg.tempK > 0 ? cfg.tempK : 300;
  const args = [
    "wham", "-it", "tpr-files.dat", "-if", "pullf-files.dat",
    "-o", "pmf_profile.xvg", "-hist", "histo.xvg",
    "-unit", cfg.whamUnit, "-bins", String(bins), "-temp", temp.toFixed(1),
  ];
  if (Number.isFinite(cfg.whamBootstrap) && cfg.whamBootstrap > 0) {
    args.push("-bsres", "bsResult.xvg", "-nBootstrap", String(Math.round(cfg.whamBootstrap)));
  }
  return {
    program: gmxBin.trim() || "gmx",
    args,
    stdin: null,
    description: `WHAM 伞形采样 PMF 自由能重构 (unit=${cfg.whamUnit}, bins=${bins})`,
  };
}
