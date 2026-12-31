import type { MdEngineKind, WorkspaceOverview } from "../../types/gromacs";

export type SectionKey = "adapter" | "workflow_gate" | "molnova";

export interface DualEngineFormState {
  engine: MdEngineKind;
  gmxBin: string;
  dynamolBin: string;
  molnovaBin: string;
  bundleTitle: string;
  groFile: string;
  topFile: string;
  mdpFile: string;
  deffnm: string;
  device: "cuda" | "cpu";
  ntomp: number;
  enableEvap: boolean;
  evapZ: number;
  evapEvery: number;
  evapTemplatesText: string;
  emitJsonl: boolean;
  cloudGpuTier: string;
  gateStage: string;
  gateLogFile: string;
  gateTargetTemp: number;
  gateMaxFmax: number;
  analysisTraj: string;
  kmcCouplingJson: string;
  donorRes: string;
  acceptorRes: string;
  guestRes: string;
  molnovaBg: "transparent" | "#FFFFFF";
  molnovaDpi: number;
}

export const DEFAULT_DUAL_ENGINE_FORM: DualEngineFormState = {
  engine: "dynamol",
  gmxBin: "gmx",
  dynamolBin: "dynamol",
  molnovaBin: "molnova",
  bundleTitle: "PM6:BTP-eC9 OPV Active Layer",
  groFile: "npt.gro",
  topFile: "topol.top",
  mdpFile: "md.mdp",
  deffnm: "opv_prod",
  device: "cuda",
  ntomp: 8,
  enableEvap: true,
  evapZ: 9.0,
  evapEvery: 500,
  evapTemplatesText: "CF,CN",
  emitJsonl: true,
  cloudGpuTier: "NVIDIA-H100-80GB",
  gateStage: "npt",
  gateLogFile: "md.log",
  gateTargetTemp: 300.0,
  gateMaxFmax: 1000.0,
  analysisTraj: "outputs/traj.dmtj",
  kmcCouplingJson: "",
  donorRes: "PM6",
  acceptorRes: "BTP",
  guestRes: "",
  molnovaBg: "transparent",
  molnovaDpi: 600,
};

export function parseEvapTemplates(raw: string): string[] {
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function joinWorkspaceLogPath(workDir: string, relFile: string): string {
  const sep = workDir.includes("\\") ? "\\" : "/";
  const trimmedDir = workDir.replace(/[/\\]+$/, "");
  const trimmedRel = relFile.replace(/^[/\\]+/, "");
  return `${trimmedDir}${sep}${trimmedRel}`;
}

export function resolveOpvOutDir(
  task: "opv_analyze" | "opv_transport"
): "analysis_csv" | "transport_csv" {
  return task === "opv_transport" ? "transport_csv" : "analysis_csv";
}

export function buildDualEngineMdRequest(form: DualEngineFormState) {
  const exe = form.engine === "dynamol" ? form.dynamolBin : form.gmxBin;
  const useEvap = form.engine === "dynamol" && form.enableEvap;
  return {
    engine: form.engine,
    executable: exe,
    gro: form.groFile,
    top: form.topFile,
    mdp: form.mdpFile,
    deffnm: form.deffnm,
    is_em: false,
    maxwarn: 0,
    device: form.device,
    ntomp: form.ntomp,
    use_gpu_resident: form.device === "cuda",
    enable_cuda_graph: form.device === "cuda",
    evap_z: useEvap ? form.evapZ : null,
    evap_every: useEvap ? form.evapEvery : null,
    evap_templates: useEvap ? parseEvapTemplates(form.evapTemplatesText) : [],
    use_workflow_json: null,
    emit_telemetry_jsonl: form.emitJsonl,
  };
}

export function buildRunBundleRequest(form: DualEngineFormState) {
  return {
    engine: form.engine,
    title: form.bundleTitle,
    structure_gro: form.groFile,
    topology_top: form.topFile,
    mdp_file: form.mdpFile,
    device: form.device,
    temp_k: form.gateTargetTemp,
    pressure_bar: 1.0,
    nsteps: 500000,
    dt_ps: 0.002,
    evap_z: form.enableEvap ? form.evapZ : null,
    evap_every: form.enableEvap ? form.evapEvery : null,
    evap_templates: parseEvapTemplates(form.evapTemplatesText),
    include_workflow: true,
  };
}

export function buildMolnovaSceneRequest(form: DualEngineFormState) {
  return {
    title: form.bundleTitle,
    structure_file: form.groFile,
    trajectory_file: form.analysisTraj.trim() || null,
    topology_file: form.topFile.trim() || null,
    donor_resname: form.donorRes.trim() || null,
    acceptor_resname: form.acceptorRes.trim() || null,
    guest_resname: form.guestRes.trim() || null,
    background: form.molnovaBg,
    dpi: form.molnovaDpi,
  };
}

export function resolveDefaultWorkspaceFiles(
  overview: WorkspaceOverview | null,
  current: { groFile: string; topFile: string; gateLogFile: string }
): { groFile: string; topFile: string; gateLogFile: string } {
  let { groFile, topFile, gateLogFile } = current;
  if (overview?.gro_files && overview.gro_files.length > 0 && !overview.gro_files.includes(groFile)) {
    groFile = overview.gro_files[0];
  }
  if (overview?.top_files && overview.top_files.length > 0 && !overview.top_files.includes(topFile)) {
    topFile = overview.top_files[0];
  }
  const logsAndJsonl = [...(overview?.jsonl_files ?? []), ...(overview?.log_files ?? [])];
  if (logsAndJsonl.length > 0 && !logsAndJsonl.includes(gateLogFile)) {
    gateLogFile = logsAndJsonl[0];
  }
  return { groFile, topFile, gateLogFile };
}
