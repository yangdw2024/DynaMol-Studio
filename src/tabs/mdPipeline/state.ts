import type { WorkspaceOverview } from "../../types/gromacs";
import type {
  AnnealPoint,
  MdPipelineAction,
  MdPipelinePreset,
  MdPipelineState,
} from "./types";

/**
 * Every default value from the original `MdPipelineTab.tsx` monolith, preserved
 * verbatim. This is the single source of truth for initial form state.
 */
export const DEFAULT_MD_PIPELINE_STATE: MdPipelineState = {
  userEditedCmds: {},
  gmxBin: "gmx",
  maxwarn: 0,
  forceField: "amber99sb-ildn",
  waterModel: "tip3p",
  tempK: 300.0,
  pressBar: 1.0,
  dtPs: 0.002,
  nsteps: 500000,
  ntmpi: 1,
  ntomp: 4,
  useGpu: false,
  gpuUpdate: false,
  useExistingTop: false,
  existingGro: "processed.gro",
  existingTop: "topol.top",
  skipEditconf: false,
  skipSolvate: false,
  skipGenion: false,
  s1InPdb: "protein.pdb",
  s1OutGro: "processed.gro",
  s1OutTop: "topol.top",
  s1OutPosre: "posre.itp",
  s1IgnH: true,
  s2InGro: "processed.gro",
  s2OutGro: "newbox.gro",
  s2BoxType: "cubic",
  s2BoxMode: "margin",
  s2Margin: 1.0,
  s2BoxX: 8.0,
  s2BoxY: 8.0,
  s2BoxZ: 8.0,
  s2Center: true,
  s2Princ: false,
  s3InGro: "newbox.gro",
  s3SolventCs: "spc216.gro",
  s3Top: "topol.top",
  s3OutGro: "solv.gro",
  s4Mdp: "ions.mdp",
  s4InGro: "solv.gro",
  s4Top: "topol.top",
  s4TmpTpr: "ions.tpr",
  s4OutGro: "ions.gro",
  s4Pname: "NA",
  s4Nname: "CL",
  s4Conc: 0.15,
  s4Neutral: true,
  s4ReplaceGroup: "SOL",
  emMdp: "em.mdp",
  emInGro: "ions.gro",
  emTop: "topol.top",
  emTpr: "em.tpr",
  emPrefix: "em",
  emRestartCpt: false,
  nvtMdp: "nvt.mdp",
  nvtInGro: "em.gro",
  nvtRefGro: "em.gro",
  nvtTop: "topol.top",
  nvtTpr: "nvt.tpr",
  nvtPrefix: "nvt",
  nvtRestartCpt: false,
  nptMdp: "npt.mdp",
  nptInGro: "nvt.gro",
  nptRefGro: "nvt.gro",
  nptInCpt: "nvt.cpt",
  nptTop: "topol.top",
  nptTpr: "npt.tpr",
  nptPrefix: "npt",
  nptRestartCpt: false,
  mdMdp: "md.mdp",
  mdInGro: "npt.gro",
  mdInCpt: "npt.cpt",
  mdTop: "topol.top",
  mdTpr: "md.tpr",
  mdPrefix: "md",
  mdRestartCpt: false,
  saResname: "SOL",
  saDeleteCount: 50,
  saStrategy: "z_top",
  saInGro: "npt.gro",
  saInTop: "topol.top",
  saMdp: "npt.mdp",
  saTotalLoops: 20,
  saCurrentLoop: 1,
  annealInGro: "npt.gro",
  annealTop: "topol.top",
  annealMdpFile: "anneal.mdp",
  annealTpr: "anneal.tpr",
  annealPrefix: "anneal",
  annealPoints: [
    { timePs: 0, tempK: 300 },
    { timePs: 500, tempK: 450 },
    { timePs: 1000, tempK: 300 },
  ],
};

/** Build the initial state, seeding the SA loop counter from workspace telemetry. */
export function createInitialMdPipelineState(
  overview?: WorkspaceOverview | null
): MdPipelineState {
  return {
    ...DEFAULT_MD_PIPELINE_STATE,
    saCurrentLoop: overview?.next_sa_loop ?? DEFAULT_MD_PIPELINE_STATE.saCurrentLoop,
    userEditedCmds: {},
  };
}

/**
 * Pure derivation of the upstream/downstream filename chain based on the current
 * skip strategy. Mirrors the original `syncChainFilenames` state mutations.
 */
export function syncChainFilenames(state: MdPipelineState): MdPipelineState {
  const top = state.useExistingTop ? state.existingTop : state.s1OutTop;
  let curGro = state.useExistingTop ? state.existingGro : state.s1OutGro;

  const next: MdPipelineState = { ...state };
  if (!state.skipEditconf) {
    next.s2InGro = curGro;
    curGro = state.s2OutGro;
  }
  if (!state.skipSolvate) {
    next.s3InGro = curGro;
    next.s3Top = top;
    curGro = state.s3OutGro;
  }
  if (!state.skipGenion) {
    next.s4InGro = curGro;
    next.s4Top = top;
    curGro = state.s4OutGro;
  }
  next.emInGro = curGro;
  next.emTop = top;
  next.nvtInGro = `${state.emPrefix}.gro`;
  next.nvtRefGro = `${state.emPrefix}.gro`;
  next.nvtTop = top;
  next.nptInGro = `${state.nvtPrefix}.gro`;
  next.nptRefGro = `${state.nvtPrefix}.gro`;
  next.nptInCpt = `${state.nvtPrefix}.cpt`;
  next.nptTop = top;
  next.mdInGro = `${state.nptPrefix}.gro`;
  next.mdInCpt = `${state.nptPrefix}.cpt`;
  next.mdTop = top;
  return next;
}

/** OPV thin-film workspace defaults (small-molecule/NFA active layer film). */
const OPV_THIN_FILM_PRESET: Partial<MdPipelineState> = {
  useExistingTop: true,
  skipSolvate: true,
  waterModel: "none",
  s2BoxType: "triclinic",
  saResname: "DIO",
  saStrategy: "z_top",
  saTotalLoops: 50,
  saDeleteCount: 50,
};

/** Reset to a workspace preset while preserving any manual command edits. */
export function applyWorkspacePreset(
  state: MdPipelineState,
  preset: MdPipelinePreset
): MdPipelineState {
  const base: MdPipelineState = {
    ...DEFAULT_MD_PIPELINE_STATE,
    userEditedCmds: state.userEditedCmds,
  };
  if (preset === "standard") return base;
  return { ...base, ...OPV_THIN_FILM_PRESET };
}

export function mdPipelineReducer(
  state: MdPipelineState,
  action: MdPipelineAction
): MdPipelineState {
  switch (action.type) {
    case "update":
      return { ...state, ...action.patch };
    case "reset":
      return { ...DEFAULT_MD_PIPELINE_STATE };
    case "syncChainFilenames":
      return syncChainFilenames(state);
    case "setEditedCmd":
      return {
        ...state,
        userEditedCmds: { ...state.userEditedCmds, [action.stageKey]: action.text },
      };
    case "clearEditedCmd": {
      const copy = { ...state.userEditedCmds };
      delete copy[action.stageKey];
      return { ...state, userEditedCmds: copy };
    }
    case "addAnnealPoint": {
      const last = state.annealPoints[state.annealPoints.length - 1];
      const point: AnnealPoint = {
        timePs: (last?.timePs ?? 1000) + 500,
        tempK: last?.tempK ?? 300,
      };
      return { ...state, annealPoints: [...state.annealPoints, point] };
    }
    case "updateAnnealPoint":
      return {
        ...state,
        annealPoints: state.annealPoints.map((p, i) =>
          i === action.index ? { ...p, ...action.patch } : p
        ),
      };
    case "removeAnnealPoint":
      return {
        ...state,
        annealPoints: state.annealPoints.filter((_, i) => i !== action.index),
      };
    case "advanceSaLoop":
      return {
        ...state,
        saCurrentLoop: action.nextLoop + 1,
        saInGro: action.inGro,
        saInTop: action.inTop,
      };
    case "applyPreset":
      return applyWorkspacePreset(state, action.preset);
    default:
      return state;
  }
}
