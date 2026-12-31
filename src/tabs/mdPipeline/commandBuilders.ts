import type { CommandSpec } from "../../types/gromacs";
import { parseCommandLineToSpec } from "../../utils/commandParser";
import type {
  AnnealPoint,
  BuiltStepCommand,
  MdPipelineState,
  MdpKind,
} from "./types";

/**
 * Pure, framework-free command assembly for the 12-step MD pipeline. Zero React
 * imports — everything here is deterministic and unit-testable in isolation.
 */

/** Join a workspace dir and a file name, honoring absolute/Win-drive/POSIX paths. */
export function joinPath(dir: string, file: string): string {
  if (!file) return dir;
  if (/^[a-zA-Z]:[\\/]/.test(file) || file.startsWith("/")) return file;
  return `${dir.replace(/[\\/]+$/, "")}/${file}`;
}

/** Render a single CommandSpec back into a human-readable shell preview line. */
export function formatCmdPreview(spec: CommandSpec): string {
  const cmd = `${spec.program} ${spec.args.join(" ")}`;
  return spec.stdin ? `echo "${spec.stdin.trim()}" | ${cmd}` : cmd;
}

export interface HardwareArgsOptions {
  ntmpi: number;
  ntomp: number;
  isEm: boolean;
  useGpu: boolean;
  gpuUpdate: boolean;
}

/** Build the shared mdrun thread/GPU/update hardware arguments. */
export function mdrunHardwareArgs(opts: HardwareArgsOptions): string[] {
  const args = ["-ntmpi", String(opts.ntmpi), "-ntomp", String(opts.ntomp)];
  if (!opts.isEm && opts.useGpu) {
    args.push("-nb", "gpu", "-pme", "gpu");
    if (opts.gpuUpdate) args.push("-update", "gpu");
  }
  return args;
}

export function buildStep1Spec(state: MdPipelineState): CommandSpec {
  return {
    program: state.gmxBin,
    args: [
      "pdb2gmx", "-f", state.s1InPdb, "-o", state.s1OutGro, "-p", state.s1OutTop, "-i", state.s1OutPosre,
      "-ff", state.forceField, "-water", state.waterModel, ...(state.s1IgnH ? ["-ignh"] : []),
    ],
    stdin: null,
    description: "Step 1: pdb2gmx 生成拓扑与氢原子",
  };
}

export function buildStep2Spec(state: MdPipelineState): CommandSpec {
  return {
    program: state.gmxBin,
    args: [
      "editconf", "-f", state.s2InGro, "-o", state.s2OutGro, "-bt", state.s2BoxType,
      ...(state.s2BoxMode === "margin"
        ? ["-d", String(state.s2Margin)]
        : ["-box", String(state.s2BoxX), String(state.s2BoxY), String(state.s2BoxZ)]),
      ...(state.s2Center ? ["-c"] : []),
      ...(state.s2Princ ? ["-princ"] : []),
    ],
    stdin: null,
    description: "Step 2: editconf 构建模拟盒子",
  };
}

export function buildStep3Spec(state: MdPipelineState): CommandSpec {
  return {
    program: state.gmxBin,
    args: ["solvate", "-cp", state.s3InGro, "-cs", state.s3SolventCs, "-o", state.s3OutGro, "-p", state.s3Top],
    stdin: null,
    description: "Step 3: solvate 填充溶剂分子",
  };
}

export function buildStep4Specs(state: MdPipelineState): CommandSpec[] {
  return [
    {
      program: state.gmxBin,
      args: ["grompp", "-f", state.s4Mdp, "-c", state.s4InGro, "-p", state.s4Top, "-o", state.s4TmpTpr, "-maxwarn", String(state.maxwarn)],
      stdin: null,
      description: "Step 4a: grompp 准备加离子 tpr",
    },
    {
      program: state.gmxBin,
      args: [
        "genion", "-s", state.s4TmpTpr, "-o", state.s4OutGro, "-p", state.s4Top,
        "-pname", state.s4Pname, "-nname", state.s4Nname,
        ...(state.s4Conc > 0 ? ["-conc", String(state.s4Conc)] : []),
        ...(state.s4Neutral ? ["-neutral"] : []),
      ],
      stdin: `${state.s4ReplaceGroup}\n`,
      description: "Step 4b: genion 添加抗衡离子",
    },
  ];
}

export function buildEmSpecs(state: MdPipelineState): [CommandSpec, CommandSpec] {
  return [
    {
      program: state.gmxBin,
      args: ["grompp", "-f", state.emMdp, "-c", state.emInGro, "-p", state.emTop, "-o", state.emTpr, "-maxwarn", String(state.maxwarn)],
      stdin: null,
      description: "Step 5: grompp (EM)",
    },
    {
      program: state.gmxBin,
      args: ["mdrun", "-v", "-s", state.emTpr, "-deffnm", state.emPrefix, ...mdrunHardwareArgs({ ntmpi: state.ntmpi, ntomp: state.ntomp, isEm: true, useGpu: state.useGpu, gpuUpdate: state.gpuUpdate }), ...(state.emRestartCpt ? ["-cpi", `${state.emPrefix}.cpt`] : [])],
      stdin: null,
      description: "Step 6: mdrun (EM)",
    },
  ];
}

export function buildNvtSpecs(state: MdPipelineState): [CommandSpec, CommandSpec] {
  return [
    {
      program: state.gmxBin,
      args: [
        "grompp", "-f", state.nvtMdp, "-c", state.nvtInGro,
        ...(state.nvtRefGro.trim() ? ["-r", state.nvtRefGro] : []),
        "-p", state.nvtTop, "-o", state.nvtTpr, "-maxwarn", String(state.maxwarn),
      ],
      stdin: null,
      description: "Step 7: grompp (NVT)",
    },
    {
      program: state.gmxBin,
      args: ["mdrun", "-v", "-s", state.nvtTpr, "-deffnm", state.nvtPrefix, ...mdrunHardwareArgs({ ntmpi: state.ntmpi, ntomp: state.ntomp, isEm: false, useGpu: state.useGpu, gpuUpdate: state.gpuUpdate }), ...(state.nvtRestartCpt ? ["-cpi", `${state.nvtPrefix}.cpt`] : [])],
      stdin: null,
      description: "Step 8: mdrun (NVT)",
    },
  ];
}

export function buildNptSpecs(state: MdPipelineState): [CommandSpec, CommandSpec] {
  return [
    {
      program: state.gmxBin,
      args: [
        "grompp", "-f", state.nptMdp, "-c", state.nptInGro,
        ...(state.nptRefGro.trim() ? ["-r", state.nptRefGro] : []),
        ...(state.nptInCpt.trim() ? ["-t", state.nptInCpt] : []),
        "-p", state.nptTop, "-o", state.nptTpr, "-maxwarn", String(state.maxwarn),
      ],
      stdin: null,
      description: "Step 9: grompp (NPT)",
    },
    {
      program: state.gmxBin,
      args: ["mdrun", "-v", "-s", state.nptTpr, "-deffnm", state.nptPrefix, ...mdrunHardwareArgs({ ntmpi: state.ntmpi, ntomp: state.ntomp, isEm: false, useGpu: state.useGpu, gpuUpdate: state.gpuUpdate }), ...(state.nptRestartCpt ? ["-cpi", `${state.nptPrefix}.cpt`] : [])],
      stdin: null,
      description: "Step 10: mdrun (NPT)",
    },
  ];
}

export function buildMdSpecs(state: MdPipelineState): [CommandSpec, CommandSpec] {
  return [
    {
      program: state.gmxBin,
      args: [
        "grompp", "-f", state.mdMdp, "-c", state.mdInGro,
        ...(state.mdInCpt.trim() ? ["-t", state.mdInCpt] : []),
        "-p", state.mdTop, "-o", state.mdTpr, "-maxwarn", String(state.maxwarn),
      ],
      stdin: null,
      description: "Step 11: grompp (Production MD)",
    },
    {
      program: state.gmxBin,
      args: ["mdrun", "-v", "-s", state.mdTpr, "-deffnm", state.mdPrefix, ...mdrunHardwareArgs({ ntmpi: state.ntmpi, ntomp: state.ntomp, isEm: false, useGpu: state.useGpu, gpuUpdate: state.gpuUpdate }), ...(state.mdRestartCpt ? ["-cpi", `${state.mdPrefix}.cpt`] : [])],
      stdin: null,
      description: "Step 12: mdrun (Production MD)",
    },
  ];
}

/** Annealing (piecewise temperature) grompp + mdrun command pair. */
export function buildAnnealSpecs(state: MdPipelineState): [CommandSpec, CommandSpec] {
  return [
    {
      program: state.gmxBin,
      args: ["grompp", "-f", state.annealMdpFile, "-c", state.annealInGro, "-p", state.annealTop, "-o", state.annealTpr, "-maxwarn", String(state.maxwarn)],
      stdin: null,
      description: "grompp (anneal)",
    },
    {
      program: state.gmxBin,
      args: ["mdrun", "-v", "-s", state.annealTpr, "-deffnm", state.annealPrefix, ...mdrunHardwareArgs({ ntmpi: state.ntmpi, ntomp: state.ntomp, isEm: false, useGpu: state.useGpu, gpuUpdate: state.gpuUpdate })],
      stdin: null,
      description: "mdrun (anneal)",
    },
  ];
}

/** SA (solvent evaporation) post-loop equilibration command pair. */
export function buildSaEquilSpecs(
  state: MdPipelineState,
  nextLoop: number,
  outGroName: string,
  outTopName: string
): CommandSpec[] {
  const tprName = `sa_loop_${nextLoop}.tpr`;
  const prefix = `sa_loop_${nextLoop}_eq`;
  return [
    {
      program: state.gmxBin,
      args: ["grompp", "-f", state.saMdp, "-c", outGroName, "-p", outTopName, "-o", tprName, "-maxwarn", String(state.maxwarn)],
      stdin: null,
      description: `SA Loop #${nextLoop} grompp`,
    },
    {
      program: state.gmxBin,
      args: ["mdrun", "-v", "-s", tprName, "-deffnm", prefix, ...mdrunHardwareArgs({ ntmpi: state.ntmpi, ntomp: state.ntomp, isEm: false, useGpu: state.useGpu, gpuUpdate: state.gpuUpdate })],
      stdin: null,
      description: `SA Loop #${nextLoop} mdrun`,
    },
  ];
}

/** Assemble the full non-skipped 12-step pipeline command list. */
export function assembleFullPipeline(state: MdPipelineState): CommandSpec[] {
  const list: CommandSpec[] = [];
  if (!state.useExistingTop) list.push(buildStep1Spec(state));
  if (!state.skipEditconf) list.push(buildStep2Spec(state));
  if (!state.skipSolvate) list.push(buildStep3Spec(state));
  if (!state.skipGenion) list.push(...buildStep4Specs(state));
  list.push(...buildEmSpecs(state), ...buildNvtSpecs(state), ...buildNptSpecs(state), ...buildMdSpecs(state));
  return list;
}

/** Return one descriptor per pipeline stage (EM/NVT/NPT/MD each carry two specs). */
export function buildAllStepCommands(state: MdPipelineState): BuiltStepCommand[] {
  return [
    { stageKey: "pdb2gmx", title: "Step 1: pdb2gmx", specs: [buildStep1Spec(state)] },
    { stageKey: "editconf", title: "Step 2: editconf", specs: [buildStep2Spec(state)] },
    { stageKey: "solvate", title: "Step 3: solvate", specs: [buildStep3Spec(state)] },
    { stageKey: "genion", title: "Step 4: genion", specs: buildStep4Specs(state) },
    { stageKey: "em", title: "Step 5-6: EM", specs: buildEmSpecs(state) },
    { stageKey: "nvt", title: "Step 7-8: NVT", specs: buildNvtSpecs(state) },
    { stageKey: "npt", title: "Step 9-10: NPT", specs: buildNptSpecs(state) },
    { stageKey: "md", title: "Step 11-12: MD", specs: buildMdSpecs(state) },
  ];
}

/** Serialize annealing schedule times/temps as the MDP space-separated strings. */
export function annealTimesString(points: AnnealPoint[]): string {
  return points.map((p) => p.timePs).join(" ");
}

export function annealTempsString(points: AnnealPoint[]): string {
  return points.map((p) => p.tempK).join(" ");
}

export function computeAnnealNsteps(points: AnnealPoint[], dtPs: number): number {
  return Math.round((points[points.length - 1]?.timePs ?? 1000) / dtPs);
}

/** Derive the nsteps count used when generating a given MDP file. */
export function computeMdpNsteps(kind: MdpKind, state: MdPipelineState): number {
  if (kind === "em" || kind === "ions") return 50000;
  if (kind === "nvt" || kind === "npt") return 50000;
  if (kind === "anneal") return computeAnnealNsteps(state.annealPoints, state.dtPs);
  return state.nsteps;
}

/**
 * Resolve the commands that actually run for a stage: manual edits win, blank or
 * comment-only edits fall back to the auto-generated defaults.
 */
export function resolveActiveSpecs(
  stageKey: string,
  defaultSpecs: CommandSpec[],
  customText: string | undefined,
  gmxBin: string
): CommandSpec[] {
  if (customText === undefined || customText.trim() === "") return defaultSpecs;
  const lines = customText
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("#"));
  if (lines.length === 0) return defaultSpecs;
  return lines.map((line, idx) =>
    parseCommandLineToSpec(line, `${stageKey} (自定义指令 #${idx + 1})`, gmxBin)
  );
}
