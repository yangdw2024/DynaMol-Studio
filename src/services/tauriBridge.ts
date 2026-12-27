import { invoke } from "@tauri-apps/api/core";
import type {
  AiCliBridgeInfo,
  BenchmarkSuitePlan,
  BinaryIntegrityReport,
  CommandSpec,
  DualConcurrencyPlan,
  DualEngineRunRequest,
  DynamolRunBundle,
  EquilibrationGateVerdict,
  ExecutionTarget,
  GroPreview,
  HostHardwareAudit,
  MdEngineKind,
  MdPipelineConfig,
  MdpAuditReport,
  MdTelemetrySnapshot,
  MmpbsaConfig,
  MolnovaSceneRequest,
  MolnovaSceneV1,
  OpvWorkflowTemplate,
  RunBundleExportRequest,
  RunBundleSummary,
  SchedulerKind,
  SlurmJobConfig,
  SmartResumePlan,
  SolventDeleteResult,
  SolventDeleteStrategy,
  SshProfile,
  Structure3DData,
  ValidationResult,
  WorkspaceOverview,
  XvgData,
} from "../types/gromacs";

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

let cachedDaemonAvailable: boolean | null = null;

async function isHeadlessDaemonAvailable(): Promise<boolean> {
  if (isTauriRuntime() || typeof window === "undefined") return false;
  if (cachedDaemonAvailable !== null) return cachedDaemonAvailable;
  try {
    const res = await fetch("/api/health", { method: "GET" });
    if (!res.ok) {
      cachedDaemonAvailable = false;
      return false;
    }
    const json = (await res.json()) as { ok?: boolean; mode?: string };
    cachedDaemonAvailable = Boolean(json.ok && json.mode === "headless_daemon");
    return cachedDaemonAvailable;
  } catch {
    cachedDaemonAvailable = false;
    return false;
  }
}

async function invokeDaemonRpc<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  const token = typeof localStorage !== "undefined" ? localStorage.getItem("gmx_studio_daemon_token") : null;
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }
  const res = await fetch("/api/invoke", {
    method: "POST",
    headers,
    body: JSON.stringify({ cmd, args }),
  });
  const payload = (await res.json()) as { ok?: boolean; data?: T; error?: string };
  if (!res.ok || !payload.ok) {
    throw new Error(payload.error || `Headless daemon RPC failed (${res.status})`);
  }
  return payload.data as T;
}

export async function inspectWorkspace(workspaceDir: string): Promise<WorkspaceOverview> {
  if (!isTauriRuntime()) {
    if (await isHeadlessDaemonAvailable()) {
      return invokeDaemonRpc<WorkspaceOverview>("inspect_workspace", { workspaceDir });
    }
    return {
      workspace_dir: workspaceDir,
      exists: true,
      pdb_files: ["protein.pdb"],
      gro_files: ["processed.gro", "newbox.gro", "solv.gro", "ions.gro", "em.gro", "nvt.gro", "npt.gro", "md.gro"],
      top_files: ["topol.top", "system.top"],
      itp_files: ["posre.itp", "pm6_resp.itp", "btp_resp.itp"],
      mdp_files: ["ions.mdp", "em.mdp", "nvt.mdp", "npt.mdp", "md.mdp"],
      tpr_files: ["em.tpr", "nvt.tpr", "npt.tpr", "md.tpr"],
      xtc_files: ["md.xtc", "md_center.xtc"],
      dmtj_files: ["outputs/evap_film.dmtj"],
      edr_files: ["em.edr", "nvt.edr", "npt.edr", "md.edr"],
      ndx_files: ["index.ndx"],
      xvg_files: ["potential.xvg", "temperature.xvg", "rmsd.xvg", "gyrate.xvg"],
      csv_files: ["analysis_csv/rho_z.csv", "analysis_csv/rdf_pipi.csv", "transport_csv/kpm_tlt_mobility.csv"],
      jsonl_files: ["outputs/telemetry.jsonl"],
      log_files: ["em.log", "md.log"],
      has_run_bundle: true,
      has_molnova_scene: true,
      next_sa_loop: 1,
      last_completed_sa_loop: null,
    };
  }
  return invoke("inspect_workspace", { workspaceDir });
}

const DEMO_DIPEPTIDE_PDB = `TITLE     ALA-ALA Dipeptide Solvated Box (Preview)
CRYST1   25.600   25.600   25.600  90.00  90.00  90.00 P 1           1
ATOM      1  N   ALA A   1      10.200  11.400  12.100  1.00  0.00           N
ATOM      2  CA  ALA A   1      11.658  11.400  12.100  1.00  0.00           C
ATOM      3  C   ALA A   1      12.209  12.820  12.100  1.00  0.00           C
ATOM      4  O   ALA A   1      11.440  13.781  12.100  1.00  0.00           O
ATOM      5  CB  ALA A   1      12.136  10.640  13.308  1.00  0.00           C
ATOM      6  N   ALA A   2      13.520  12.950  12.100  1.00  0.00           N
ATOM      7  CA  ALA A   2      14.180  14.250  12.100  1.00  0.00           C
ATOM      8  C   ALA A   2      15.690  14.150  12.100  1.00  0.00           C
ATOM      9  O   ALA A   2      16.250  13.050  12.100  1.00  0.00           O
ATOM     10  CB  ALA A   2      13.750  15.080  13.300  1.00  0.00           C
HETATM   11  OW  SOL W   3       6.500   8.200   6.000  1.00  0.00           O
HETATM   12  HW1 SOL W   3       7.250   8.700   6.300  1.00  0.00           H
HETATM   13  HW2 SOL W   3       5.800   8.800   5.800  1.00  0.00           H
HETATM   14  OW  SOL W   4      18.500  17.200  19.000  1.00  0.00           O
HETATM   15  HW1 SOL W   4      19.200  17.700  19.300  1.00  0.00           H
HETATM   16  HW2 SOL W   4      17.900  17.800  18.600  1.00  0.00           H
HETATM   17  NA  NA  W   5      19.200   7.500  15.400  1.00  0.00          Na
HETATM   18  CL  CL  W   6       7.100  18.400  10.200  1.00  0.00          Cl
END
`;

export async function loadStructure3D(
  path: string,
  maxSolventAtoms = 4500
): Promise<Structure3DData> {
  if (!isTauriRuntime()) {
    return {
      file_name: path.split(/[/\\]/).pop() || "md.gro",
      format: "gro",
      title: "ALA-ALA Dipeptide (Browser Preview)",
      total_atoms: 18,
      shown_atoms: 18,
      solute_atoms: 10,
      solvent_atoms: 8,
      box_dims: [2.56, 2.56, 2.56],
      z_min: 0.58,
      z_max: 1.93,
      residue_counts: [
        ["ALA", 10],
        ["SOL", 6],
        ["NA", 1],
        ["CL", 1],
      ],
      pdb_data: DEMO_DIPEPTIDE_PDB,
    };
  }
  return invoke("load_structure_3d_cmd", { path, maxSolventAtoms });
}

export async function parseGroPreview(groPath: string, maxAtoms = 6000): Promise<GroPreview> {
  if (!isTauriRuntime()) {
    // Demo synthetic membrane + solvent box for browser preview
    const atoms = [];
    for (let i = 0; i < 600; i++) {
      const isSolvent = i >= 220;
      const layer = isSolvent ? (i % 2 === 0 ? 6.2 + (i % 35) * 0.1 : 0.4 + (i % 20) * 0.08) : 2.8 + Math.sin(i * 0.25) * 1.1;
      atoms.push({
        res_name: isSolvent ? "SOL" : i % 3 === 0 ? "LIG" : "PRO",
        atom_name: isSolvent ? "OW" : "CA",
        x: 0.6 + ((i * 37) % 48) * 0.1,
        y: 0.6 + ((i * 53) % 48) * 0.1,
        z: layer,
      });
    }
    return {
      title: "Demo Film + Solvent Box (Browser Preview)",
      total_atoms: 600,
      box_dims: [6.0, 6.0, 10.0],
      atoms,
      z_min: 0.4,
      z_max: 9.7,
    };
  }
  return invoke("parse_gro_preview_cmd", { groPath, maxAtoms });
}

export async function parseXvg(xvgPath: string, maxPoints = 2000): Promise<XvgData> {
  if (!isTauriRuntime()) {
    const pts1: [number, number][] = Array.from({ length: 60 }, (_, i) => [
      i * 100,
      0.12 + 0.15 * (1 - Math.exp(-i / 12)) + Math.sin(i * 0.4) * 0.018,
    ]);
    return {
      title: "Backbone RMSD (Browser Preview)",
      x_label: "Time (ps)",
      y_label: "RMSD (nm)",
      series: [{ label: "Protein Backbone", points: pts1 }],
    };
  }
  return invoke("parse_xvg_cmd", { xvgPath, maxPoints });
}

export async function validateGro(groPath: string): Promise<ValidationResult> {
  if (!isTauriRuntime()) {
    return {
      status: "PASS",
      issues: [],
      summary: "GRO 结构与盒子矢量校验通过（示例预览模式）",
    };
  }
  return invoke("validate_gro_cmd", { groPath });
}

export async function validateLog(logPath: string): Promise<ValidationResult> {
  if (!isTauriRuntime()) {
    return {
      status: "PASS",
      issues: [],
      summary: "md.log 物理收敛与 LINCS 检查通过（示例预览模式）",
    };
  }
  return invoke("validate_log_cmd", { logPath });
}

export async function buildMdPipeline(cfg: MdPipelineConfig): Promise<CommandSpec[]> {
  if (!isTauriRuntime()) {
    const mw = cfg.maxwarn ?? 0;
    return [
      {
        program: cfg.gmx,
        args: ["pdb2gmx", "-f", cfg.pdb, "-o", "processed.gro", "-p", "topol.top", "-ff", cfg.ff, "-water", cfg.water],
        stdin: null,
        description: "pdb2gmx 拓扑生成",
      },
      {
        program: cfg.gmx,
        args: ["grompp", "-f", "em.mdp", "-c", "ions.gro", "-p", "topol.top", "-o", "em.tpr", "-maxwarn", String(mw)],
        stdin: null,
        description: "grompp (em.tpr)",
      },
      {
        program: cfg.gmx,
        args: ["mdrun", "-v", "-deffnm", "em", ...cfg.extra_em],
        stdin: null,
        description: "mdrun (em)",
      },
    ];
  }
  return invoke("build_md_pipeline_cmd", { cfg });
}

export async function buildMdpFile(params: {
  kind: string;
  tempK: number;
  nsteps: number;
  dt: number;
  tauT: number;
  annealTemps?: string;
  annealTimes?: string;
}): Promise<string> {
  if (!isTauriRuntime()) {
    return `; Generated by GROMACS Studio (${params.kind})\nintegrator = md\ndt = ${params.dt}\nnsteps = ${params.nsteps}\nref_t = ${params.tempK}\ntau_t = ${params.tauT}\n`;
  }
  return invoke("build_mdp_file_cmd", params);
}

export async function buildMmpbsaIn(cfg: MmpbsaConfig): Promise<string> {
  if (!isTauriRuntime()) {
    return `&general\nstartframe=${cfg.startframe},\nendframe=${cfg.endframe},\ninterval=${cfg.interval},\n/\n`;
  }
  return invoke("build_mmpbsa_in_cmd", { cfg });
}

export async function buildAnalysisCommand(params: {
  key: string;
  gmx: string;
  tpr: string;
  xtc: string;
  edr: string;
  ndx: string;
  workDir: string;
  bPs: number;
  ePs: number;
  dtPs: number;
  sel: string;
  refGrp: string;
  out: string;
}): Promise<CommandSpec | null> {
  if (!isTauriRuntime()) {
    return {
      program: params.gmx,
      args: [params.key, "-s", params.tpr, "-f", params.xtc, "-o", params.out],
      stdin: params.sel || null,
      description: `gmx ${params.key}`,
    };
  }
  return invoke("build_analysis_cmd", params);
}

export async function convertMmpbsaFrames(
  startPs: number,
  endPs: number,
  dtPs: number
): Promise<[number, number]> {
  if (!isTauriRuntime()) {
    const s = Math.max(0, Math.floor(startPs / Math.max(dtPs, 0.001))) + 1;
    const e = Math.max(s, Math.floor(endPs / Math.max(dtPs, 0.001)) + 1);
    return [s, e];
  }
  return invoke("convert_mmpbsa_frames_cmd", { startPs, endPs, dtPs });
}

export async function deleteSolventSa(params: {
  inGro: string;
  outGro: string;
  inTop: string;
  outTop: string;
  solventResname: string;
  deleteCount: number;
  strategy: SolventDeleteStrategy;
}): Promise<SolventDeleteResult> {
  return invoke("delete_solvent_sa_cmd", params);
}

export async function recordMaxwarnOverride(params: {
  workDir: string;
  stepName: string;
  maxwarn: number;
  reason: string;
  gromppOutput: string;
  command: string;
}): Promise<string> {
  if (!isTauriRuntime()) {
    return `${params.workDir}/simulation_manifest.json`;
  }
  return invoke("record_maxwarn_override_cmd", params);
}

export async function buildSlurmScript(cfg: SlurmJobConfig): Promise<string> {
  if (!isTauriRuntime()) {
    return `#!/bin/bash\n#SBATCH --job-name=${cfg.job_name}\n#SBATCH --partition=${cfg.partition}\n#SBATCH --nodes=${cfg.nodes}\n#SBATCH --gres=gpu:${cfg.gpus}\nset -euo pipefail\ncd '${cfg.remote_workdir}'\n`;
  }
  return invoke("build_slurm_script_cmd", { cfg });
}

export async function testSshConnection(params: {
  host: string;
  port: number;
  username: string;
  identityFile: string | null;
  remoteEnvScript: string | null;
  remoteWorkdir: string;
}): Promise<string> {
  if (!isTauriRuntime()) {
    throw new Error("请在桌面端测试 SSH");
  }
  return invoke("test_ssh_connection_cmd", params);
}

export interface JobSnapshot {
  id: string;
  status: "running" | "cancelling" | "succeeded" | "failed" | "cancelled" | "connection_lost";
  target: "local" | "wsl" | "ssh";
  work_dir: string;
  stage: number;
  steps: string[];
  latest_step: number | null;
  exit_code: number | null;
  error: string | null;
  started_at: string;
  finished_at: string | null;
  log_tail: Array<{ sequence: number; stream: "stdout" | "stderr" | "system"; text: string }>;
}

export async function submitJob(target: ExecutionTarget, workDir: string, specs: CommandSpec[]): Promise<string> {
  if (!isTauriRuntime()) throw new Error("请在 GROMACS Studio 桌面端执行作业");
  const wireTarget = target.type === "Local"
    ? { kind: "local", gmx_path: "gmx" }
    : target.type === "Wsl2"
      ? { kind: "wsl2", distro: target.distro, gromacs_root: target.gromacs_root, env_script: target.env_script }
      : {
          kind: "linux_ssh", id: target.host, label: target.host, host: target.host,
          port: target.port, username: target.username, identity_file: target.identity_file,
          remote_env_script: target.remote_env_script, remote_workdir: target.remote_workdir,
          remote_gmx_path: "gmx", scheduler: target.scheduler ?? "direct",
        };
  return invoke("submit_job", { target: wireTarget, workDir, specs });
}

export function getJobStatus(id: string): Promise<JobSnapshot> {
  return invoke("job_status", { id });
}

export async function listJobs(): Promise<JobSnapshot[]> {
  if (!isTauriRuntime()) return [];
  return invoke("list_jobs");
}

export async function getJobLogsSince(
  id: string,
  afterSequence = 0
): Promise<Array<{ sequence: number; stream: "stdout" | "stderr" | "system"; text: string }>> {
  if (!isTauriRuntime()) return [];
  return invoke("job_logs_since", { id, afterSequence });
}

export interface EnvironmentProbe {
  os: string;
  arch: string;
  cpu_threads: number;
  detected_gmx: string | null;
  detected_dynamol?: string | null;
  detected_molnova?: string | null;
  wsl_distros: string[];
  ssh_hosts: string[];
}

export async function probeEnvironment(): Promise<EnvironmentProbe> {
  if (!isTauriRuntime()) {
    if (await isHeadlessDaemonAvailable()) {
      return invokeDaemonRpc<EnvironmentProbe>("probe_environment_cmd");
    }
    return {
      os: "browser",
      arch: "web",
      cpu_threads: typeof navigator !== "undefined" ? navigator.hardwareConcurrency || 1 : 1,
      detected_gmx: null,
      detected_dynamol: null,
      detected_molnova: null,
      wsl_distros: [],
      ssh_hosts: [],
    };
  }
  return invoke("probe_environment_cmd");
}

export async function rollbackBackup(path: string): Promise<boolean> {
  if (!isTauriRuntime()) return false;
  return invoke("rollback_backup_cmd", { path });
}

export async function readManifest(workDir: string): Promise<string | null> {
  if (!isTauriRuntime()) return null;
  return invoke("read_manifest_cmd", { workDir });
}

export function cancelJob(id: string): Promise<void> {
  return invoke("cancel_job", { id });
}

export async function pickFolder(initialPath?: string): Promise<string | null> {
  if (!isTauriRuntime()) {
    return window.prompt("请输入或选择工作目录路径:", initialPath || "./demo_run");
  }
  return invoke("pick_folder", { initialPath: initialPath ?? null });
}

export async function pickFile(params: {
  initialPath?: string;
  filterName?: string;
  extensions?: string[];
}): Promise<string | null> {
  if (!isTauriRuntime()) {
    return window.prompt("请输入文件路径:", params.initialPath || "");
  }
  return invoke("pick_file", {
    initialPath: params.initialPath ?? null,
    filterName: params.filterName ?? null,
    extensions: params.extensions ?? null,
  });
}

export async function writeFile(path: string, content: string): Promise<void> {
  if (isTauriRuntime()) {
    await invoke("write_file_cmd", { path, content });
  }
}

export async function readFile(path: string): Promise<string> {
  if (isTauriRuntime()) {
    return invoke("read_file_cmd", { path });
  }
  return "";
}

export async function getMcpClientConfig(binaryPath?: string): Promise<string> {
  if (!isTauriRuntime()) {
    return JSON.stringify(
      {
        mcpServers: {
          "gromacs-studio": {
            command: binaryPath || "gmx-mcp.exe",
            args: [],
          },
        },
      },
      null,
      2
    );
  }
  return invoke("get_mcp_client_config_cmd", { binaryPath: binaryPath ?? null });
}

// ── Phase A: Live MD Telemetry & Resume Command ──────────────────────────
export async function readMdTelemetry(
  logPath: string,
  byteOffset: number,
  targetTempK: number | null
): Promise<MdTelemetrySnapshot> {
  if (!isTauriRuntime()) {
    // Clearly labeled synthetic browser-preview sample data (never presented as real MD)
    const series = Array.from({ length: 24 }, (_, idx) => {
      const step = idx * 500;
      const t = 297 + Math.sin(idx * 0.55) * 3.8;
      return {
        step,
        time_ps: idx * 1.0,
        potential: -124500 - idx * 180 + Math.cos(idx * 0.4) * 320,
        kinetic: 24800 + Math.sin(idx * 0.5) * 260,
        total_energy: -99700 - idx * 180,
        temperature: Number(t.toFixed(2)),
        pressure: Number((1.0 + Math.sin(idx * 0.8) * 145).toFixed(1)),
        volume: Number((125.4 - idx * 0.04 + Math.cos(idx * 0.6) * 0.35).toFixed(2)),
        density: Number((997.2 + idx * 0.15 + Math.sin(idx * 0.6) * 2.1).toFixed(2)),
      };
    });
    const last = series[series.length - 1];
    return {
      file_path: `${logPath} (浏览器预览示例)`,
      file_size: 48210,
      read_from_offset: 0,
      next_offset: 48210,
      truncated: false,
      reset_detected: false,
      mode: "md",
      latest_step: last.step,
      latest_time_ps: last.time_ps,
      potential: last.potential,
      kinetic: last.kinetic,
      total_energy: last.total_energy,
      temperature: last.temperature,
      pressure: last.pressure,
      volume: last.volume,
      density: last.density,
      fmax: null,
      performance_ns_per_day: 148.6,
      performance_hours_per_ns: 0.162,
      eta_text: "示例估算 42m 10s",
      lincs_warning_count: 0,
      has_non_finite: false,
      has_fatal_error: false,
      finished: false,
      converged: null,
      series,
      alerts: [
        {
          code: "BROWSER_PREVIEW",
          severity: "INFO",
          message: "当前展示为浏览器预览示例遥测数据，非真实动力学计算结果。",
          recommendation: "请在 Tauri 桌面端加载真实 md.log 或连接远程 SSH 节点。",
        },
      ],
    };
  }
  return invoke("read_md_telemetry_cmd", { logPath, byteOffset, targetTempK });
}

export async function buildResumeMdrun(deffnm: string, gmxPath = "gmx"): Promise<CommandSpec> {
  if (!isTauriRuntime()) {
    const clean = deffnm.trim() || "md";
    return {
      program: gmxPath || "gmx",
      args: ["mdrun", "-deffnm", clean, "-cpi", `${clean}.cpt`, "-append"],
      stdin: null,
      description: `断点续跑 mdrun (${clean} -cpi -append)`,
    };
  }
  return invoke("build_resume_mdrun_cmd", { deffnm, gmxPath });
}

// ── Phase B: Remote SSH / HPC Multi-Node & Scheduler ─────────────────────
const BROWSER_PROFILES_KEY = "gmx_studio_ssh_profiles_v1";

export async function loadSshProfiles(): Promise<SshProfile[]> {
  if (!isTauriRuntime()) {
    try {
      const raw = localStorage.getItem(BROWSER_PROFILES_KEY);
      return raw ? (JSON.parse(raw) as SshProfile[]) : [];
    } catch {
      return [];
    }
  }
  return invoke("load_ssh_profiles_cmd");
}

export async function saveSshProfiles(profiles: SshProfile[]): Promise<void> {
  if (!isTauriRuntime()) {
    localStorage.setItem(BROWSER_PROFILES_KEY, JSON.stringify(profiles));
    return;
  }
  return invoke("save_ssh_profiles_cmd", { profiles });
}

export async function probeRemoteCluster(params: {
  host: string;
  port: number;
  username: string;
  identityFile: string | null;
  remoteEnvScript: string | null;
}): Promise<string> {
  if (!isTauriRuntime()) {
    throw new Error("请在 Tauri 桌面端探测远端 HPC 集群。");
  }
  return invoke("probe_remote_cluster_cmd", params);
}

export async function listRemoteDir(params: {
  host: string;
  port: number;
  username: string;
  identityFile: string | null;
  remoteDir: string;
}): Promise<string[]> {
  if (!isTauriRuntime()) {
    throw new Error("请在 Tauri 桌面端读取远端目录。");
  }
  return invoke("list_remote_dir_cmd", params);
}

export async function tailRemoteLog(params: {
  host: string;
  port: number;
  username: string;
  identityFile: string | null;
  remoteLogPath: string;
  maxBytes?: number;
  targetTempK?: number | null;
}): Promise<MdTelemetrySnapshot> {
  if (!isTauriRuntime()) {
    throw new Error("请在 Tauri 桌面端拉取远端 md.log 遥测。");
  }
  return invoke("tail_remote_log_cmd", {
    host: params.host,
    port: params.port,
    username: params.username,
    identityFile: params.identityFile,
    remoteLogPath: params.remoteLogPath,
    maxBytes: params.maxBytes ?? 262144,
    targetTempK: params.targetTempK ?? null,
  });
}

export async function pullRemoteArtifact(params: {
  host: string;
  port: number;
  username: string;
  identityFile: string | null;
  remoteFile: string;
  localWorkDir: string;
  localFilename: string;
}): Promise<string> {
  if (!isTauriRuntime()) {
    throw new Error("请在 Tauri 桌面端通过 scp 安全拉取远端产物。");
  }
  return invoke("pull_remote_artifact_cmd", params);
}

export async function schedulerSubmit(params: {
  host: string;
  port: number;
  username: string;
  identityFile: string | null;
  scheduler: SchedulerKind;
  remoteWorkdir: string;
  scriptFilename: string;
}): Promise<string> {
  if (!isTauriRuntime()) {
    throw new Error("请在 Tauri 桌面端提交 HPC 队列作业。");
  }
  return invoke("scheduler_submit_cmd", params);
}

export async function schedulerStatus(params: {
  host: string;
  port: number;
  username: string;
  identityFile: string | null;
  scheduler: SchedulerKind;
  jobId: string;
}): Promise<string> {
  if (!isTauriRuntime()) {
    throw new Error("请在 Tauri 桌面端查询 HPC 队列状态。");
  }
  return invoke("scheduler_status_cmd", params);
}

export async function schedulerCancel(params: {
  host: string;
  port: number;
  username: string;
  identityFile: string | null;
  scheduler: SchedulerKind;
  jobId: string;
}): Promise<string> {
  if (!isTauriRuntime()) {
    throw new Error("请在 Tauri 桌面端调用 scancel / qdel。");
  }
  return invoke("scheduler_cancel_cmd", params);
}

// ── Phase C: AI Agent & Diagnostic Bridge ────────────────────────────────
export async function detectAiCliBridges(): Promise<AiCliBridgeInfo[]> {
  if (!isTauriRuntime()) {
    return [
      {
        id: "codex",
        name: "OpenAI Codex CLI",
        available: false,
        bin_path: null,
        setup_commands: ["npm install -g @openai/codex", "codex login"],
        notes: ["浏览器预览模式无法探测本机 PATH，请在桌面端使用。"],
        warning: null,
      },
      {
        id: "claude",
        name: "Anthropic Claude Code CLI",
        available: false,
        bin_path: null,
        setup_commands: ["npm install -g @anthropic-ai/claude-code", "claude"],
        notes: ["浏览器预览模式无法探测本机 PATH，请在桌面端使用。"],
        warning: null,
      },
      {
        id: "gemini",
        name: "Google Gemini CLI",
        available: false,
        bin_path: null,
        setup_commands: ["npm install -g @google/gemini-cli", "gemini"],
        notes: ["浏览器预览模式无法探测本机 PATH，请在桌面端使用。"],
        warning: "部分个人 Google 账号的免 Key OAuth 通道可能受官方策略限制。",
      },
    ];
  }
  return invoke("detect_ai_cli_bridges_cmd");
}

export async function runAiCliBridge(
  provider: "codex" | "claude" | "gemini",
  prompt: string,
  timeoutSecs = 120
): Promise<string> {
  if (!isTauriRuntime()) {
    throw new Error("请在 Tauri 桌面端调用本机 AI CLI 桥接（浏览器预览模式请使用 Prompt 接力）。");
  }
  return invoke("run_ai_cli_bridge_cmd", { provider, prompt, timeoutSecs });
}

export async function buildDiagnosticPrompt(params: {
  taskKind: "diagnose" | "lincs_nan" | "optimize";
  envSummary: string;
  manifestJson: string | null;
  telemetrySummary: string;
  xvgStats: string | null;
  userQuestion: string | null;
}): Promise<string> {
  if (!isTauriRuntime()) {
    const header =
      params.taskKind === "lincs_nan"
        ? "请重点排查 LINCS / NaN / Inf 数值崩溃原因并给出可审查修复建议。"
        : params.taskKind === "optimize"
        ? "请基于遥测给出下一阶段参数优化与 -cpi -append 续跑建议。"
        : "请诊断当前模拟执行状态与异常告警，区分退出码 0 与物理收敛。";
    return [
      "# GROMACS-Studio 模拟诊断请求（浏览器预览打包）",
      "",
      `## 诊断目标\n${header}`,
      "",
      `## 运行环境摘要\n\`\`\`text\n${params.envSummary}\n\`\`\``,
      "",
      `## 遥测与日志摘要\n\`\`\`text\n${params.telemetrySummary}\n\`\`\``,
      params.xvgStats ? `\n## 当前 XVG 统计\n\`\`\`text\n${params.xvgStats}\n\`\`\`` : "",
      params.manifestJson
        ? `\n## simulation_manifest.json\n\`\`\`json\n${params.manifestJson}\n\`\`\``
        : "",
      params.userQuestion ? `\n## 用户补充问题\n${params.userQuestion}` : "",
      "",
      "## 安全要求\n仅输出分析与预览建议，任何写文件/执行操作须经用户显式确认。",
    ]
      .filter(Boolean)
      .join("\n");
  }
  return invoke("build_diagnostic_prompt_cmd", params);
}

export async function validateAiEndpoint(endpointUrl: string): Promise<string> {
  if (!isTauriRuntime()) {
    if (!endpointUrl.trim().startsWith("https://")) {
      throw new Error("安全拦截：OpenAI 兼容端点必须使用 https:// 协议。");
    }
    return "浏览器预览模式仅做协议格式检查；真实 DNS/SSRF 阻断校验将在桌面端执行。";
  }
  return invoke("validate_ai_endpoint_cmd", { endpointUrl });
}

export async function runOpenAiCompatibleChat(params: {
  endpointUrl: string;
  apiKey: string;
  model: string;
  prompt: string;
  timeoutSecs?: number;
}): Promise<string> {
  if (!isTauriRuntime()) {
    throw new Error("请在 Tauri 桌面端调用可选 HTTPS API 端点（密钥不落盘、不下发浏览器）。");
  }
  return invoke("run_openai_compatible_chat_cmd", {
    endpointUrl: params.endpointUrl,
    apiKey: params.apiKey,
    model: params.model,
    prompt: params.prompt,
    timeoutSecs: params.timeoutSecs ?? 90,
  });
}

// ── Phase D: Dual-Engine Ecosystem & GPU Hardware AutoTuner Bridge ─────────

export async function probeHostHardware(gmxBin?: string): Promise<HostHardwareAudit> {
  if (!isTauriRuntime()) {
    if (await isHeadlessDaemonAvailable()) {
      return invokeDaemonRpc<HostHardwareAudit>("probe_host_hardware_cmd", { gmxBin: gmxBin ?? null });
    }
    const threads = typeof navigator !== "undefined" ? navigator.hardwareConcurrency || 16 : 16;
    return {
      cpu_logical_threads: threads,
      recommended_single_job_ntomp: Math.min(8, Math.max(4, Math.floor(threads / 2))),
      gpus: [
        {
          index: 0,
          name: "NVIDIA GeForce RTX 5060 Ti (浏览器预览示例)",
          compute_cap: "12.0",
          vram_total_mib: 8192,
          vram_used_mib: 1420,
          temperature_c: 54.0,
          power_draw_w: 62.5,
          is_blackwell_sm120: true,
        },
      ],
      gmx_version_line: "GROMACS version: 2026.3-AVX512-CUDA-sm120 (Preview)",
      gmx_cuda_targets: "CUDA targets: 89;90;120",
      gmx_has_plumed: true,
      sm120_ptx_compatible: true,
      alerts: [],
    };
  }
  return invoke("probe_host_hardware_cmd", { gmxBin: gmxBin ?? null });
}

export async function lintAndTuneMdp(
  mdpText: string,
  cpuThreads = 16,
  hasGpu = true
): Promise<MdpAuditReport> {
  if (!isTauriRuntime()) {
    if (await isHeadlessDaemonAvailable()) {
      return invokeDaemonRpc<MdpAuditReport>("lint_and_tune_mdp_cmd", { mdpText, cpuThreads, hasGpu });
    }
    const hasSmallTauP = /tau[-_]p\s*=\s*0\.[0-9]+/i.test(mdpText);
    const findings: MdpAuditReport["findings"] = hasSmallTauP
      ? [
          {
            code: "HIGH_FREQ_PCOUPLE_CPU_GPU_SYNC",
            severity: "CRITICAL",
            key: "tau_p",
            current_value: "0.5",
            recommended_value: "2.0",
            rationale:
              "tau_p < 2.0 ps 会导致 nstpcouple=2 高频 CPU-GPU 维里同步，调至 2.0 ps 热力学等价且提速 1.5x–2.2x。",
          },
        ]
      : [];
    const patched = mdpText.replace(/tau([-_])p\s*=\s*0\.[0-9]+/gi, "tau$1p = 2.0 ; [AutoTuner]");
    return {
      stage_detected: "npt",
      estimated_speedup_range: findings.length > 0 ? "1.55x – 2.25x" : "1.0x (已处于最优区间)",
      findings,
      patched_mdp: patched,
      recommended_mdrun_args: [
        "-ntmpi",
        "1",
        "-ntomp",
        "8",
        "-pin",
        "on",
        "-gpu_id",
        "0",
        "-nb",
        "gpu",
        "-pme",
        "gpu",
        "-bonded",
        "gpu",
        "-update",
        "gpu",
      ],
      recommend_cuda_graph: hasGpu,
    };
  }
  return invoke("lint_and_tune_mdp_cmd", { mdpText, cpuThreads, hasGpu });
}

export async function build20psBenchmark(params: {
  gmxBin: string;
  mdpText: string;
  groFile: string;
  topFile: string;
  dtPs: number;
  cpuThreads: number;
  workDir?: string;
}): Promise<BenchmarkSuitePlan> {
  if (!isTauriRuntime()) {
    if (await isHeadlessDaemonAvailable()) {
      return invokeDaemonRpc<BenchmarkSuitePlan>("build_20ps_benchmark_cmd", params);
    }
    const steps = Math.round(20.0 / Math.max(params.dtPs, 0.001));
    return {
      steps_20ps: steps,
      tuned_mdp_filename: "bench_20ps_tuned.mdp",
      tuned_mdp_content: params.mdpText,
      commands: [
        {
          program: params.gmxBin,
          args: ["grompp", "-f", "bench_20ps_tuned.mdp", "-c", params.groFile, "-p", params.topFile, "-o", "bench_tuned.tpr", "-maxwarn", "0"],
          stdin: null,
          description: "20ps 基准编译 (Sync-Tuned MDP)",
        },
        {
          program: params.gmxBin,
          args: ["mdrun", "-s", "bench_tuned.tpr", "-deffnm", "bench_C_cudagraph", "-nsteps", String(steps), "-ntmpi", "1", "-ntomp", "8", "-pin", "on", "-nb", "gpu", "-pme", "gpu", "-bonded", "gpu", "-update", "gpu"],
          stdin: null,
          description: "Case C: 20ps Sync-Tuned + GMX_CUDA_GRAPH=1 基准",
          env: [["GMX_CUDA_GRAPH", "1"]],
        },
      ],
    };
  }
  return invoke("build_20ps_benchmark_cmd", {
    ...params,
    workDir: params.workDir ?? null,
  });
}

export async function planDualGpuConcurrency(params: {
  gmxBin: string;
  deffnmA: string;
  deffnmB: string;
  cpuThreads: number;
  totalVramMib: number;
  singleJobVramMib: number;
  gpuTempC: number;
  workDir?: string;
}): Promise<DualConcurrencyPlan> {
  if (!isTauriRuntime()) {
    if (await isHeadlessDaemonAvailable()) {
      return invokeDaemonRpc<DualConcurrencyPlan>("plan_dual_gpu_concurrency_cmd", params);
    }
    const budget = Math.floor(params.totalVramMib * 0.8);
    const dual = params.singleJobVramMib * 2;
    const half = Math.max(1, Math.floor(params.cpuThreads / 2));
    const safe = dual <= budget && params.gpuTempC < 78.0 && params.cpuThreads >= 4;
    return {
      safe_to_run_dual: safe,
      vram_budget_mib: budget,
      projected_dual_vram_mib: dual,
      threads_per_job: half,
      pinoffset_job_a: 0,
      pinoffset_job_b: half,
      guard_reason: safe
        ? `通过显存与温控护栏 (${dual}/${budget} MiB)，物理核隔离 [0..${half - 1}] 与 [${half}..${half * 2 - 1}]。`
        : `超出安全护栏 (${dual}/${budget} MiB 或温度 >= 78°C)，建议单作业独占运行。`,
      job_a_command: {
        program: params.gmxBin,
        args: ["mdrun", "-deffnm", params.deffnmA, "-ntmpi", "1", "-ntomp", String(half), "-pin", "on", "-pinoffset", "0", "-gpu_id", "0", "-nb", "gpu", "-pme", "gpu", "-bonded", "gpu", "-update", "gpu"],
        stdin: null,
        description: "单卡双并发 Job A (pinoffset=0)",
        env: [["GMX_CUDA_GRAPH", "1"]],
      },
      job_b_command: {
        program: params.gmxBin,
        args: ["mdrun", "-deffnm", params.deffnmB, "-ntmpi", "1", "-ntomp", String(half), "-pin", "on", "-pinoffset", String(half), "-gpu_id", "0", "-nb", "gpu", "-pme", "gpu", "-bonded", "gpu", "-update", "gpu"],
        stdin: null,
        description: `单卡双并发 Job B (pinoffset=${half})`,
        env: [["GMX_CUDA_GRAPH", "1"]],
      },
    };
  }
  return invoke("plan_dual_gpu_concurrency_cmd", {
    ...params,
    workDir: params.workDir ?? null,
  });
}

export async function checkBinaryIntegrity(filePath: string): Promise<BinaryIntegrityReport> {
  if (!isTauriRuntime()) {
    if (await isHeadlessDaemonAvailable()) {
      return invokeDaemonRpc<BinaryIntegrityReport>("check_binary_integrity_cmd", { filePath });
    }
    return {
      file_path: filePath,
      bytes_scanned: 1048576,
      crlf_pairs: 2,
      bare_lf_count: 4110,
      corrupted_ascii_transfer: false,
      summary: "二进制字节完整性检查通过（浏览器预览示例）。",
    };
  }
  return invoke("check_binary_integrity_cmd", { filePath });
}

export async function buildSmartResume(params: {
  workDir: string;
  deffnm: string;
  engine: MdEngineKind;
  exePath: string;
  groFile?: string;
  topFile?: string;
}): Promise<SmartResumePlan> {
  if (!isTauriRuntime()) {
    if (await isHeadlessDaemonAvailable()) {
      return invokeDaemonRpc<SmartResumePlan>("build_smart_resume_cmd", params);
    }
    return {
      checkpoint_found: true,
      checkpoint_file: `${params.deffnm}.cpt`,
      note: "已确认检查点存在，动态挂载续跑参数（预览示例）。",
      command: {
        program: params.exePath,
        args:
          params.engine === "dynamol"
            ? ["resume", "--gro", params.groFile || "frame.gro", "--top", params.topFile || "system.top", "--checkpoint-in", `${params.deffnm}.cpt`, "--device", "cuda", "--fast"]
            : ["mdrun", "-deffnm", params.deffnm, "-cpi", `${params.deffnm}.cpt`, "-append"],
        stdin: null,
        description: `${params.engine} 智能安全续跑 (${params.deffnm})`,
      },
    };
  }
  return invoke("build_smart_resume_cmd", {
    ...params,
    groFile: params.groFile ?? null,
    topFile: params.topFile ?? null,
  });
}

export async function buildScratchStagingScript(params: {
  jobName: string;
  deffnm: string;
  gmxBin: string;
}): Promise<string> {
  if (!isTauriRuntime()) {
    if (await isHeadlessDaemonAvailable()) {
      return invokeDaemonRpc<string>("build_scratch_staging_script_cmd", params);
    }
    return `# NVMe Scratch Staging Preview (${params.jobName})\n& '${params.gmxBin}' mdrun -deffnm '${params.deffnm}' -pin on\n`;
  }
  return invoke("build_scratch_staging_script_cmd", params);
}

export async function evaluateEquilibrationGate(params: {
  stage: string;
  logPath: string;
  targetTempK: number;
  maxFmax: number;
}): Promise<EquilibrationGateVerdict> {
  if (!isTauriRuntime()) {
    if (await isHeadlessDaemonAvailable()) {
      return invokeDaemonRpc<EquilibrationGateVerdict>("evaluate_equilibration_gate_cmd", params);
    }
    return {
      stage: params.stage,
      passed: true,
      checks: [
        "数值有限性检查通过 (0 NaN/Inf)",
        "键约束稳定性通过 (0 LINCS warnings)",
        `热力学平衡判据满足 (目标 ${params.targetTempK} K ± 5%，浏览器预览示例)`,
      ],
      blockers: [],
      summary: `阶段 [${params.stage}] 物理平衡门禁通过（示例预览模式）。`,
    };
  }
  return invoke("evaluate_equilibration_gate_cmd", params);
}

export async function listOpvWorkflowTemplates(): Promise<OpvWorkflowTemplate[]> {
  if (!isTauriRuntime()) {
    if (await isHeadlessDaemonAvailable()) {
      return invokeDaemonRpc<OpvWorkflowTemplate[]>("list_opv_workflow_templates_cmd");
    }
    return [
      {
        id: "opv_spincoat_evap",
        title: "OPV 二元/三元共混旋涂溶剂挥发与热退火成膜",
        scenario: "给体:受体:第三组分在 CF/CB/CN 溶剂中的气液界面挥发浓缩与热退火结晶",
        engines_supported: ["dynamol (--evap-z 单次驻留事务蒸发)", "gromacs (多轮 Z 轴空间删溶剂 SA)"],
        stages: ["1. EM 消碰", "2. NVT 300 K 预热", "3. 半各向同性 NPT 平衡", "4. 动态溶剂挥发", "5. 热退火成膜"],
        gate_criteria: ["Fmax <= 1000 kJ/(mol·nm)", "温度偏差 <= ±5% 且 0 LINCS warnings"],
        downstream_deliverables: ["ecofig.style.v1: ρ(z) / g(r) / Herman P₂", "molnova.scene.v1: 600 DPI 3D 形貌图"],
      },
      {
        id: "opv_dimer_pmf",
        title: "给受体 π-π 二聚体解离自由能曲线 (Umbrella + WHAM)",
        scenario: "定量表征 D-A / A-A / D-Guest 结合自由能 ΔG",
        engines_supported: ["gromacs (pull + wham)", "dynamol (--umbrella + wham/mbar)"],
        stages: ["1. 复合物平衡", "2. 牵引生成窗口", "3. 多窗口伞形采样", "4. WHAM / MBAR 重建 PMF"],
        gate_criteria: ["相邻窗口重叠度 >= 15%", "Bootstrap 误差 <= 1.0 kJ/mol"],
        downstream_deliverables: ["ecofig.style.v1: PMF ΔG(r) 矢量图 + LaTeX 三线表"],
      },
      {
        id: "opv_multiscale_transport",
        title: "薄膜形貌 → CalChem Vij → DynaMol KPM-TLT 电荷输运闭环",
        scenario: "打通 MolForge → CalChem → DynaMol → MolNova 跨尺度迁移率预测",
        engines_supported: ["dynamol (analyze + transport)"],
        stages: ["1. 干膜抽帧提取 π-π 对", "2. CalChem opv-params 计算 Vij/λ", "3. DynaMol transport (KPM-TLT / ToF)", "4. MolNova 3D 渗流通道渲染"],
        gate_criteria: ["相纯度无单调漂移", "opv.qc_couplings.v1 覆盖率 >= 95%"],
        downstream_deliverables: ["ecofig.style.v1: μ(E) 与 ToF 光电流图", "molnova.scene.v1: 渗流网络 600 DPI 大图"],
      },
    ];
  }
  return invoke("list_opv_workflow_templates_cmd");
}

export async function exportRunBundle(
  workDir: string,
  req: RunBundleExportRequest
): Promise<RunBundleSummary> {
  if (!isTauriRuntime()) {
    if (await isHeadlessDaemonAvailable()) {
      return invokeDaemonRpc<RunBundleSummary>("export_run_bundle_cmd", { workDir, req });
    }
    const bundle: DynamolRunBundle = {
      schema: "dynamol.run_bundle.v1",
      engine: req.engine,
      title: req.title,
      structure_gro: req.structure_gro,
      topology_top: req.topology_top,
      itp_dir: "itp",
      mdp_file: req.mdp_file,
      workflow_file: req.include_workflow ? "workflow.json" : null,
      telemetry_jsonl: "outputs/telemetry.jsonl",
      trajectory_out: req.evap_z !== null ? "outputs/traj.dmtj" : "outputs/traj.xtc",
      molnova_scene: "outputs/molnova_scene.json",
      created_at_utc: new Date().toISOString(),
    };
    return {
      bundle_dir: workDir,
      bundle_json_path: `${workDir}/bundle.json`,
      workflow_json_path: req.include_workflow ? `${workDir}/workflow.json` : null,
      included_itps: ["itp/pm6_resp.itp", "itp/btp_resp.itp"],
      bundle,
    };
  }
  return invoke("export_run_bundle_cmd", { workDir, req });
}

export async function inspectRunBundle(workDir: string): Promise<DynamolRunBundle | null> {
  if (!isTauriRuntime()) {
    if (await isHeadlessDaemonAvailable()) {
      return invokeDaemonRpc<DynamolRunBundle | null>("inspect_run_bundle_cmd", { workDir });
    }
    return null;
  }
  return invoke("inspect_run_bundle_cmd", { workDir });
}

export async function buildDualEngineMdCommands(
  req: DualEngineRunRequest,
  workDir?: string
): Promise<CommandSpec[]> {
  if (!isTauriRuntime()) {
    if (await isHeadlessDaemonAvailable()) {
      return invokeDaemonRpc<CommandSpec[]>("build_dual_engine_md_cmd", { req, workDir: workDir ?? null });
    }
    if (req.engine === "dynamol") {
      const args = ["run", "--gro", req.gro, "--top", req.top, "--mdp", req.mdp, "--device", req.device, "--fast"];
      if (req.evap_z !== null) {
        args.push("--3dc", "--z-walls", "--evap-z", String(req.evap_z));
      }
      if (req.emit_telemetry_jsonl) {
        args.push("--telemetry-jsonl", "outputs/telemetry.jsonl");
      }
      return [{ program: req.executable, args, stdin: null, description: `DynaMol 模拟 (${req.deffnm})` }];
    }
    return [
      {
        program: req.executable,
        args: ["grompp", "-f", req.mdp, "-c", req.gro, "-p", req.top, "-o", `${req.deffnm}.tpr`, "-maxwarn", String(req.maxwarn ?? 0)],
        stdin: null,
        description: `GROMACS grompp (${req.deffnm}.tpr)`,
      },
      {
        program: req.executable,
        args: ["mdrun", "-deffnm", req.deffnm, "-ntmpi", "1", "-ntomp", String(req.ntomp), "-pin", "on"],
        stdin: null,
        description: `GROMACS mdrun (${req.deffnm})`,
      },
    ];
  }
  return invoke("build_dual_engine_md_cmd", { req, workDir: workDir ?? null });
}

export async function buildDynamolAnalysis(params: {
  exe: string;
  task: "opv_analyze" | "opv_transport";
  trajFile: string;
  topFile: string;
  csvOutDir: string;
  kmcMode?: string;
  couplingJson?: string;
  workDir: string;
}): Promise<CommandSpec> {
  if (!isTauriRuntime()) {
    if (await isHeadlessDaemonAvailable()) {
      return invokeDaemonRpc<CommandSpec>("build_dynamol_analysis_cmd", params);
    }
    return {
      program: params.exe,
      args:
        params.task === "opv_transport"
          ? ["transport", params.trajFile, "--top", params.topFile, "--kmc-mode", params.kmcMode || "all", "--csv-dir", params.csvOutDir]
          : ["analyze", params.trajFile, "--top", params.topFile, "--eq-skip", "0.2", "--csv-dir", params.csvOutDir],
      stdin: null,
      description: `DynaMol ${params.task} → ${params.csvOutDir}`,
    };
  }
  return invoke("build_dynamol_analysis_cmd", {
    ...params,
    kmcMode: params.kmcMode ?? null,
    couplingJson: params.couplingJson ?? null,
  });
}

export async function buildCloudMuseScript(params: {
  jobName: string;
  gpuTier: string;
  commands: CommandSpec[];
}): Promise<string> {
  if (!isTauriRuntime()) {
    if (await isHeadlessDaemonAvailable()) {
      return invokeDaemonRpc<string>("build_cloud_muse_script_cmd", params);
    }
    return `#!/usr/bin/env bash\n# Cloud-Ops-Muse (${params.gpuTier})\nset -euo pipefail\n` + params.commands.map((c) => `${c.program} ${c.args.join(" ")}`).join("\n") + "\n";
  }
  return invoke("build_cloud_muse_script_cmd", params);
}

export async function exportMolnovaScene(
  workDir: string,
  req: MolnovaSceneRequest
): Promise<{ scene_path: string; scene: MolnovaSceneV1 }> {
  if (!isTauriRuntime()) {
    if (await isHeadlessDaemonAvailable()) {
      return invokeDaemonRpc<{ scene_path: string; scene: MolnovaSceneV1 }>("export_molnova_scene_cmd", { workDir, req });
    }
    return {
      scene_path: `${workDir}/outputs/molnova_scene.json`,
      scene: {
        schema: "molnova.scene.v1",
        title: req.title,
        preset: "journal-glossy-cpk",
        background: req.background,
        projection: "orthographic",
        resolution: [3840, 2160],
        dpi: req.dpi,
        lighting: {
          style: "ao-glossy-tachyon",
          ao_samples: 32,
          ao_ambient: 0.8,
          ao_direct: 0.42,
          shadows: "soft",
        },
        inputs: {
          structure: req.structure_file,
          trajectory: req.trajectory_file,
          topology: req.topology_file,
        },
        layers: [
          {
            selection: `resname ${req.donor_resname || "PM6"}`,
            style: "licorice",
            color_mode: "uniform",
            color: "#0072B2",
            material: "ao_chalky",
            opacity: 0.88,
          },
          {
            selection: `resname ${req.acceptor_resname || "BTP"}`,
            style: "cpk_ball_stick",
            color_mode: "uniform",
            color: "#D55E00",
            material: "ao_chalky",
            opacity: 1.0,
          },
        ],
      },
    };
  }
  return invoke("export_molnova_scene_cmd", { workDir, req });
}

export async function buildMolnovaRenderCommand(params: {
  molnovaBin: string;
  sceneRelPath: string;
  headlessOutPng: string | null;
  workDir?: string;
  dpi: number;
}): Promise<CommandSpec> {
  if (!isTauriRuntime()) {
    if (await isHeadlessDaemonAvailable()) {
      return invokeDaemonRpc<CommandSpec>("build_molnova_render_cmd", params);
    }
    return {
      program: params.molnovaBin,
      args: params.headlessOutPng
        ? ["render", params.sceneRelPath, "--out", params.headlessOutPng, "--dpi", String(params.dpi)]
        : [params.sceneRelPath],
      stdin: null,
      description: "MolNova 600 DPI 顶刊 3D 渲染",
    };
  }
  return invoke("build_molnova_render_cmd", {
    ...params,
    workDir: params.workDir ?? null,
  });
}
