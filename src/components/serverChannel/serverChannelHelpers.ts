import type {
  CommandSpec,
  ExecutionTarget,
  Language,
  PbsJobConfig,
  SchedulerKind,
  SlurmJobConfig,
  SshProfile,
} from "../../types/gromacs";

export const ALLOWED_PULL_EXTS = [
  ".xvg",
  ".gro",
  ".pdb",
  ".log",
  ".edr",
  ".top",
  ".itp",
  ".mdp",
  ".json",
] as const;

export interface ServerChannelFormState {
  mode: ExecutionTarget["type"];
  distro: string;
  gromacsRoot: string;
  wslEnv: string;
  selectedProfileId: string;
  label: string;
  host: string;
  port: number;
  username: string;
  identityFile: string;
  remoteEnv: string;
  remoteWorkdir: string;
  scheduler: SchedulerKind;
}

export interface BatchScriptFormState {
  jobName: string;
  partitionOrQueue: string;
  nodes: number;
  cpus: number;
  gpus: number;
  walltime: string;
}

export const DEFAULT_BATCH_SCRIPT_FORM: BatchScriptFormState = {
  jobName: "dynamol_md",
  partitionOrQueue: "gpu",
  nodes: 1,
  cpus: 8,
  gpus: 1,
  walltime: "24:00:00",
};

export const DEFAULT_BATCH_COMMANDS: CommandSpec[] = [
  {
    program: "gmx",
    args: ["mdrun", "-v", "-deffnm", "md", "-cpi", "md.cpt", "-append"],
    stdin: null,
    description: "GROMACS production mdrun",
  },
];

export function isAllowedPullArtifact(filename: string): boolean {
  const trimmed = filename.trim();
  if (!trimmed || trimmed.includes("..") || trimmed.includes("/") || trimmed.includes("\\")) {
    return false;
  }
  const lower = trimmed.toLowerCase();
  return ALLOWED_PULL_EXTS.some((ext) => lower.endsWith(ext));
}

export function upsertSshProfile(profiles: SshProfile[], entry: SshProfile): SshProfile[] {
  return profiles.some((x) => x.id === entry.id)
    ? profiles.map((x) => (x.id === entry.id ? entry : x))
    : [...profiles, entry];
}

export function removeSshProfile(profiles: SshProfile[], id: string): SshProfile[] {
  return profiles.filter((x) => x.id !== id);
}

export function buildExecutionTargetFromForm(
  form: ServerChannelFormState,
  lang: Language
): { target: ExecutionTarget } | { error: string } {
  if (form.mode === "Local") {
    return { target: { type: "Local" } };
  }
  if (form.mode === "Wsl2") {
    if (!form.distro.trim()) {
      return {
        error:
          lang === "zh"
            ? "请填写或从探测结果中选择一个 WSL2 发行版名称。"
            : "Specify or pick a detected WSL2 distro.",
      };
    }
    return {
      target: {
        type: "Wsl2",
        distro: form.distro.trim(),
        gromacs_root: form.gromacsRoot.trim(),
        env_script: form.wslEnv.trim() || null,
      },
    };
  }
  if (!form.host.trim() || !form.username.trim()) {
    return {
      error:
        lang === "zh"
          ? "SSH 主机与用户名不能为空（拒绝假默认值静默连接）。"
          : "SSH host and username are required.",
    };
  }
  const h = form.host.trim();
  const u = form.username.trim();
  return {
    target: {
      type: "LinuxSsh",
      id: form.selectedProfileId || `${u}@${h}`,
      label: form.label.trim() || `${u}@${h}`,
      host: h,
      port: Number(form.port) || 22,
      username: u,
      identity_file: form.identityFile.trim() || null,
      remote_env_script: form.remoteEnv.trim() || null,
      remote_workdir: form.remoteWorkdir.trim(),
      scheduler: form.scheduler,
    },
  };
}

export function buildDefaultSlurmJobConfig(
  form: BatchScriptFormState,
  remoteWorkdir: string,
  remoteEnv: string
): SlurmJobConfig {
  const nodes = Math.max(1, Math.floor(Number(form.nodes) || 1));
  const cpus = Math.max(1, Math.floor(Number(form.cpus) || 1));
  const gpus = Math.max(0, Math.floor(Number(form.gpus) || 0));
  return {
    job_name: form.jobName.trim() || "dynamol_md",
    partition: form.partitionOrQueue.trim() || "gpu",
    nodes,
    ntasks_per_node: 1,
    cpus_per_task: cpus,
    gpus,
    walltime: form.walltime.trim() || "24:00:00",
    remote_env_script: remoteEnv.trim() || null,
    remote_workdir: remoteWorkdir.trim() || "~/gromacs_runs",
    commands: DEFAULT_BATCH_COMMANDS,
  };
}

export function buildDefaultPbsJobConfig(
  form: BatchScriptFormState,
  remoteWorkdir: string,
  remoteEnv: string
): PbsJobConfig {
  const nodes = Math.max(1, Math.floor(Number(form.nodes) || 1));
  const cpus = Math.max(1, Math.floor(Number(form.cpus) || 1));
  const gpus = Math.max(0, Math.floor(Number(form.gpus) || 0));
  return {
    job_name: form.jobName.trim() || "dynamol_md",
    queue: form.partitionOrQueue.trim() || "gpu",
    select_nodes: nodes,
    ncpus: cpus,
    mpiprocs: 1,
    gpus,
    walltime: form.walltime.trim() || "24:00:00",
    remote_workdir: remoteWorkdir.trim() || "~/gromacs_runs",
    env_script: remoteEnv.trim() || null,
    commands: DEFAULT_BATCH_COMMANDS,
  };
}
