import type {
  CommandSpec,
  Language,
  SolventDeleteStrategy,
  WorkspaceOverview,
} from "../../types/gromacs";

/**
 * Public props contract for the MD pipeline tab. Kept 100% identical to the
 * original monolithic `MdPipelineTab` interface so `src/App.tsx` requires zero
 * breaking changes.
 */
export interface MdPipelineTabProps {
  lang: Language;
  workDir: string;
  overview: WorkspaceOverview | null;
  onDryRunResult: (cmds: CommandSpec[]) => void;
  onExecuteCommands: (cmds: CommandSpec[]) => void;
  onRequestMaxwarnAudit: (maxwarn: number, onApproved: () => void) => void;
  onLog: (stream: "stdout" | "stderr" | "system", text: string) => void;
  onRefreshPreview: () => void;
  onOpenEditorFile?: (fileName: string) => void;
}

export type NavKey =
  | "global"
  | "pdb2gmx"
  | "editconf"
  | "solvate"
  | "genion"
  | "em"
  | "nvt"
  | "npt"
  | "md"
  | "evap"
  | "anneal";

export interface AnnealPoint {
  timePs: number;
  tempK: number;
}

/** MDP file kinds that can be generated from the annealing/equilibration flow. */
export type MdpKind = "ions" | "em" | "nvt" | "npt" | "md" | "anneal";

/** Descriptor for one assembled pipeline step (used by the command builders). */
export interface BuiltStepCommand {
  stageKey: string;
  title: string;
  specs: CommandSpec[];
}

export interface MdPipelineState {
  userEditedCmds: Record<string, string>;
  gmxBin: string;
  maxwarn: number;
  forceField: string;
  waterModel: string;
  tempK: number;
  pressBar: number;
  dtPs: number;
  nsteps: number;
  ntmpi: number;
  ntomp: number;
  useGpu: boolean;
  gpuUpdate: boolean;
  useExistingTop: boolean;
  existingGro: string;
  existingTop: string;
  skipEditconf: boolean;
  skipSolvate: boolean;
  skipGenion: boolean;
  s1InPdb: string;
  s1OutGro: string;
  s1OutTop: string;
  s1OutPosre: string;
  s1IgnH: boolean;
  s2InGro: string;
  s2OutGro: string;
  s2BoxType: string;
  s2BoxMode: "margin" | "explicit";
  s2Margin: number;
  s2BoxX: number;
  s2BoxY: number;
  s2BoxZ: number;
  s2Center: boolean;
  s2Princ: boolean;
  s3InGro: string;
  s3SolventCs: string;
  s3Top: string;
  s3OutGro: string;
  s4Mdp: string;
  s4InGro: string;
  s4Top: string;
  s4TmpTpr: string;
  s4OutGro: string;
  s4Pname: string;
  s4Nname: string;
  s4Conc: number;
  s4Neutral: boolean;
  s4ReplaceGroup: string;
  emMdp: string;
  emInGro: string;
  emTop: string;
  emTpr: string;
  emPrefix: string;
  emRestartCpt: boolean;
  nvtMdp: string;
  nvtInGro: string;
  nvtRefGro: string;
  nvtTop: string;
  nvtTpr: string;
  nvtPrefix: string;
  nvtRestartCpt: boolean;
  nptMdp: string;
  nptInGro: string;
  nptRefGro: string;
  nptInCpt: string;
  nptTop: string;
  nptTpr: string;
  nptPrefix: string;
  nptRestartCpt: boolean;
  mdMdp: string;
  mdInGro: string;
  mdInCpt: string;
  mdTop: string;
  mdTpr: string;
  mdPrefix: string;
  mdRestartCpt: boolean;
  saResname: string;
  saDeleteCount: number;
  saStrategy: SolventDeleteStrategy;
  saInGro: string;
  saInTop: string;
  saMdp: string;
  saTotalLoops: number;
  saCurrentLoop: number;
  annealInGro: string;
  annealTop: string;
  annealMdpFile: string;
  annealTpr: string;
  annealPrefix: string;
  annealPoints: AnnealPoint[];
}

/** Workspace presets: standard protein-in-water vs OPV thin-film defaults. */
export type MdPipelinePreset = "standard" | "opv";

export type MdPipelineAction =
  | { type: "update"; patch: Partial<MdPipelineState> }
  | { type: "reset" }
  | { type: "syncChainFilenames" }
  | { type: "setEditedCmd"; stageKey: string; text: string }
  | { type: "clearEditedCmd"; stageKey: string }
  | { type: "addAnnealPoint" }
  | { type: "updateAnnealPoint"; index: number; patch: Partial<AnnealPoint> }
  | { type: "removeAnnealPoint"; index: number }
  | { type: "advanceSaLoop"; nextLoop: number; inGro: string; inTop: string }
  | { type: "applyPreset"; preset: MdPipelinePreset };

export type MdPipelineDispatch = (action: MdPipelineAction) => void;

export interface NavItem {
  key: NavKey;
  badge: string;
  label: string;
  checkFile?: string;
  skipped?: boolean;
  group: string;
}

/** Shared props bundle passed from the orchestrator into every focused section. */
export interface MdPipelineSectionProps {
  state: MdPipelineState;
  dispatch: MdPipelineDispatch;
  workDir: string;
  overview: WorkspaceOverview | null;
  executeWithAudit: (label: string, specs: CommandSpec[]) => void;
  generateMdp: (kind: MdpKind, targetFilename: string) => Promise<void>;
  openEditorFile: (fileName: string) => void;
  runSaEvaporate: (andRunMd: boolean) => Promise<void>;
  onLog: (stream: "stdout" | "stderr" | "system", text: string) => void;
}
