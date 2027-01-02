import type { CommandSpec } from "../../types/gromacs";

export type FepMode = "solvation_decouple" | "relative_fep";
export type FepLambdaPreset = "staged_21" | "standard_11" | "dense_31";
export type FepNeighborMode = -1 | 1;

export interface FepConfig {
  mode: FepMode;
  preset: FepLambdaPreset;
  coupleMoltype: string;
  coupleIntramol: boolean;
  initLambdaState: number;
  scAlpha: number;
  scPower: 1 | 2;
  scSigma: number;
  nstdhdl: number;
  calcLambdaNeighbors: FepNeighborMode;
  nsteps: number;
  dt: number;
  tempK: number;
  tauT: number;
  tcGrps: string;
  barBeginPs: number;
}

export interface FepLambdaSchedule {
  count: number;
  coulLambdas: number[];
  vdwLambdas: number[];
  bondedLambdas?: number[];
}

export const DEFAULT_FEP_CONFIG: FepConfig = {
  mode: "solvation_decouple",
  preset: "staged_21",
  coupleMoltype: "LIG",
  coupleIntramol: false,
  initLambdaState: 0,
  scAlpha: 0.5,
  scPower: 1,
  scSigma: 0.3,
  nstdhdl: 100,
  calcLambdaNeighbors: -1,
  nsteps: 2500000,
  dt: 0.002,
  tempK: 300,
  tauT: 2.0,
  tcGrps: "System",
  barBeginPs: 100,
};

function linspace(start: number, end: number, count: number): number[] {
  if (count <= 1) return [Number(start.toFixed(2))];
  const out: number[] = [];
  for (let i = 0; i < count; i += 1) {
    out.push(Number((start + ((end - start) * i) / (count - 1)).toFixed(2)));
  }
  return out;
}

/**
 * Staged alchemical lambda schedules: decouple electrostatics first while keeping
 * Lennard-Jones intact to prevent naked-charge overlaps, then soften VdW interactions.
 */
export function getFepLambdaSchedule(
  preset: FepLambdaPreset,
  mode: FepMode
): FepLambdaSchedule {
  let coul: number[];
  let vdw: number[];
  if (preset === "standard_11") {
    coul = [0.0, 0.25, 0.5, 0.75, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0];
    vdw = [0.0, 0.0, 0.0, 0.0, 0.0, 0.15, 0.3, 0.5, 0.7, 0.85, 1.0];
  } else if (preset === "dense_31") {
    const coulRamp = linspace(0, 1, 11);
    const vdwRamp = linspace(0.05, 1, 20);
    coul = [...coulRamp, ...Array(20).fill(1.0)];
    vdw = [...Array(11).fill(0.0), ...vdwRamp];
  } else {
    coul = [
      0.0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.0,
      1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0,
    ];
    vdw = [
      0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0,
      0.05, 0.1, 0.2, 0.3, 0.4, 0.5, 0.65, 0.75, 0.85, 1.0,
    ];
  }

  const count = coul.length;
  if (mode === "relative_fep") {
    return {
      count,
      coulLambdas: coul,
      vdwLambdas: vdw,
      bondedLambdas: linspace(0, 1, count),
    };
  }
  return { count, coulLambdas: coul, vdwLambdas: vdw };
}

export function clampLambdaState(state: number, count: number): number {
  const maxIdx = Math.max(0, count - 1);
  if (!Number.isFinite(state)) return 0;
  return Math.min(maxIdx, Math.max(0, Math.round(state)));
}

function sanitizeToken(value: string, fallback: string): string {
  const clean = value.replace(/[\r\n;]+/g, " ").trim();
  return clean || fallback;
}

function formatLambdaVector(values: number[]): string {
  return values.map((v) => v.toFixed(2)).join(" ");
}

/**
 * Generates a GROMACS alchemical FEP production MDP using the Langevin (sd)
 * integrator recommended for decoupling windows, soft-core Lennard-Jones
 * potentials, and full MBAR/BAR dH/dlambda derivative output.
 */
export function buildFepWindowMdp(cfg: FepConfig): string {
  const schedule = getFepLambdaSchedule(cfg.preset, cfg.mode);
  const stateIdx = clampLambdaState(cfg.initLambdaState, schedule.count);
  const dt = Number.isFinite(cfg.dt) && cfg.dt > 0 ? cfg.dt : 0.002;
  const nsteps = Number.isFinite(cfg.nsteps) && cfg.nsteps >= 1000 ? Math.round(cfg.nsteps) : 2500000;
  const tempK = Number.isFinite(cfg.tempK) && cfg.tempK > 0 ? cfg.tempK : 300;
  const tauT = Number.isFinite(cfg.tauT) && cfg.tauT > 0 ? cfg.tauT : 2.0;
  const tcGrps = sanitizeToken(cfg.tcGrps, "System").split(/\s+/).filter(Boolean);
  const scAlpha = Number.isFinite(cfg.scAlpha) && cfg.scAlpha >= 0 ? cfg.scAlpha : 0.5;
  const scSigma = Number.isFinite(cfg.scSigma) && cfg.scSigma > 0 ? cfg.scSigma : 0.3;
  const nstdhdl = Number.isFinite(cfg.nstdhdl) && cfg.nstdhdl >= 10 ? Math.round(cfg.nstdhdl) : 100;
  const moltype = sanitizeToken(cfg.coupleMoltype, "LIG");

  const lines: string[] = [
    "; ============================================================================",
    `; DynaMol-Studio Alchemical FEP Window MDP (${cfg.mode}, ${schedule.count} lambda states)`,
    `; Active Window: init-lambda-state = ${stateIdx} (coul=${schedule.coulLambdas[stateIdx].toFixed(2)}, vdw=${schedule.vdwLambdas[stateIdx].toFixed(2)})`,
    "; ============================================================================",
    "integrator              = sd",
    `dt                      = ${dt}`,
    `nsteps                  = ${nsteps} ; ${((nsteps * dt) / 1000).toFixed(2)} ns`,
    "nstxout                 = 0",
    "nstvout                 = 0",
    "nstfout                 = 0",
    "nstenergy               = 5000",
    "nstlog                  = 5000",
    "nstxout-compressed      = 5000",
    "cutoff-scheme           = Verlet",
    "coulombtype             = PME",
    "rcoulomb                = 1.2",
    "vdwtype                 = Cutoff",
    "vdw-modifier            = Potential-switch",
    "rvdw-switch             = 1.0",
    "rvdw                    = 1.2",
    "DispCorr                = EnerPres",
    "constraints             = h-bonds",
    "constraint-algorithm    = lincs",
    "lincs-order             = 6",
    "tcoupl                  = no ; Langevin (sd) handles temperature coupling",
    `tc-grps                 = ${tcGrps.join(" ")}`,
    `tau-t                   = ${tcGrps.map(() => tauT.toFixed(2)).join(" ")}`,
    `ref-t                   = ${tcGrps.map(() => tempK.toFixed(1)).join(" ")}`,
    "pcoupl                  = C-rescale",
    "pcoupltype              = isotropic",
    "tau-p                   = 2.0",
    "ref-p                   = 1.0",
    "compressibility         = 4.5e-5",
    "pbc                     = xyz",
    "",
    "; --- Alchemical Free-Energy Perturbation Controls ---",
    "free-energy             = yes",
    `init-lambda-state       = ${stateIdx}`,
    "delta-lambda            = 0",
    `coul-lambdas            = ${formatLambdaVector(schedule.coulLambdas)}`,
    `vdw-lambdas             = ${formatLambdaVector(schedule.vdwLambdas)}`,
  ];

  if (schedule.bondedLambdas) {
    lines.push(`bonded-lambdas          = ${formatLambdaVector(schedule.bondedLambdas)}`);
  }

  lines.push(
    `calc-lambda-neighbors   = ${cfg.calcLambdaNeighbors}`,
    "sc-coul                 = no",
    `sc-alpha                = ${scAlpha.toFixed(2)}`,
    `sc-power                = ${cfg.scPower}`,
    `sc-sigma                = ${scSigma.toFixed(2)}`,
    `nstdhdl                 = ${nstdhdl}`,
    "dhdl-derivatives        = yes",
    "separate-dhdl-file      = yes"
  );

  if (cfg.mode === "solvation_decouple") {
    lines.push(
      `couple-moltype          = ${moltype}`,
      "couple-lambda0          = vdw-q",
      "couple-lambda1          = none",
      `couple-intramol         = ${cfg.coupleIntramol ? "yes" : "no"}`
    );
  }

  return `${lines.join("\n")}\n`;
}

export function buildFepBatchRunScript(cfg: FepConfig, gmxBin: string): string {
  const schedule = getFepLambdaSchedule(cfg.preset, cfg.mode);
  const bin = sanitizeToken(gmxBin, "gmx");
  const lastIdx = schedule.count - 1;
  return [
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    `# DynaMol-Studio Alchemical FEP Batch Runner (${schedule.count} windows: lambda_00..lambda_${String(lastIdx).padStart(2, "0")})`,
    `GMX="${bin}"`,
    'BASE_MDP="fep_lambda.mdp"',
    'STRUCT="npt.gro"',
    'TOP="topol.top"',
    "",
    `for idx in $(seq 0 ${lastIdx}); do`,
    '  tag=$(printf "lambda_%02d" "$idx")',
    '  mkdir -p "$tag"',
    '  sed "s/^init-lambda-state.*/init-lambda-state       = ${idx}/" "$BASE_MDP" > "$tag/fep.mdp"',
    '  "$GMX" grompp -f "$tag/fep.mdp" -c "$STRUCT" -p "$TOP" -o "$tag/fep.tpr" -maxwarn 1',
    '  "$GMX" mdrun -deffnm "$tag/fep" -dhdl "$tag/dhdl.xvg" -v',
    "done",
    "",
    `"$GMX" bar -f lambda_*/dhdl.xvg -o bar.xvg -oi barint.xvg -oh histogram.xvg -b ${Math.max(0, Math.round(cfg.barBeginPs))}`,
    "",
  ].join("\n");
}

export function buildGmxBarCommandSpec(gmxBin: string, cfg: FepConfig): CommandSpec {
  const schedule = getFepLambdaSchedule(cfg.preset, cfg.mode);
  const beginPs = Number.isFinite(cfg.barBeginPs) && cfg.barBeginPs >= 0 ? Math.round(cfg.barBeginPs) : 100;
  const dhdlFiles = Array.from(
    { length: schedule.count },
    (_, i) => `lambda_${String(i).padStart(2, "0")}/dhdl.xvg`
  );
  return {
    program: sanitizeToken(gmxBin, "gmx"),
    args: [
      "bar",
      "-f",
      ...dhdlFiles,
      "-o",
      "bar.xvg",
      "-oi",
      "barint.xvg",
      "-oh",
      "histogram.xvg",
      "-b",
      String(beginPs),
    ],
    stdin: null,
    description: `GROMACS BAR 自由能聚合 (${schedule.count} 个 λ 窗口, b=${beginPs} ps)`,
  };
}
