import type {
  AiCliBridgeInfo,
  MdpDiffProposal,
  MdTelemetrySnapshot,
  PbsJobConfig,
  SchedulerKind,
  SlurmJobConfig,
  SshProfile,
  SshTunnelPlan,
} from "../../types/gromacs";
import { invokeOrPreview, invokeStudioRpc } from "./transport";

const BROWSER_PROFILES_KEY = "gmx_studio_ssh_profiles_v1";

export async function buildSlurmScript(cfg: SlurmJobConfig): Promise<string> {
  return invokeOrPreview<string>(
    "build_slurm_script_cmd",
    { cfg },
    () =>
      `#!/bin/bash\n#SBATCH --job-name=${cfg.job_name}\n#SBATCH --partition=${cfg.partition}\n#SBATCH --nodes=${cfg.nodes}\n#SBATCH --gres=gpu:${cfg.gpus}\nset -euo pipefail\ncd '${cfg.remote_workdir}'\n`
  );
}

export async function buildPbsScript(cfg: PbsJobConfig): Promise<string> {
  return invokeOrPreview<string>("build_pbs_script_cmd", { cfg }, () => {
    const clean = (value: string) => value.replace(/[\r\n\0]/g, "_");
    const select = `select=${Math.max(1, cfg.select_nodes)}:ncpus=${Math.max(1, cfg.ncpus)}:mpiprocs=${Math.max(1, cfg.mpiprocs)}${cfg.gpus > 0 ? `:ngpus=${cfg.gpus}` : ""}`;
    const quote = (value: string) => `'${value.replace(/'/g, "'\\''")}'`;
    const lines = [
      "#!/bin/bash",
      `#PBS -N ${clean(cfg.job_name)}`,
      `#PBS -q ${clean(cfg.queue)}`,
      `#PBS -l ${select}`,
      `#PBS -l walltime=${clean(cfg.walltime)}`,
      "#PBS -j oe",
      "set -euo pipefail",
    ];
    if (cfg.env_script?.trim()) lines.push(`source ${quote(cfg.env_script.trim())}`);
    if (cfg.remote_workdir.trim()) lines.push(`cd -- ${quote(cfg.remote_workdir.trim())}`);
    for (const command of cfg.commands) {
      lines.push([quote(command.program), ...command.args.map(quote)].join(" "));
    }
    return `${lines.join("\n")}\n`;
  });
}

export async function testSshConnection(params: {
  host: string;
  port: number;
  username: string;
  identityFile: string | null;
  remoteEnvScript: string | null;
  remoteWorkdir: string;
}): Promise<string> {
  return invokeStudioRpc<string>("test_ssh_connection_cmd", params);
}

export async function loadSshProfiles(): Promise<SshProfile[]> {
  return invokeOrPreview<SshProfile[]>("load_ssh_profiles_cmd", {}, () => {
    try {
      const raw = localStorage.getItem(BROWSER_PROFILES_KEY);
      return raw ? (JSON.parse(raw) as SshProfile[]) : [];
    } catch {
      return [];
    }
  });
}

export async function saveSshProfiles(profiles: SshProfile[]): Promise<void> {
  await invokeOrPreview<null>("save_ssh_profiles_cmd", { profiles }, () => {
    localStorage.setItem(BROWSER_PROFILES_KEY, JSON.stringify(profiles));
    return null;
  });
}

export async function probeRemoteCluster(params: {
  host: string;
  port: number;
  username: string;
  identityFile: string | null;
  remoteEnvScript: string | null;
}): Promise<string> {
  return invokeStudioRpc<string>("probe_remote_cluster_cmd", params);
}

export async function listRemoteDir(params: {
  host: string;
  port: number;
  username: string;
  identityFile: string | null;
  remoteDir: string;
}): Promise<string[]> {
  return invokeStudioRpc<string[]>("list_remote_dir_cmd", params);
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
  return invokeStudioRpc<MdTelemetrySnapshot>("tail_remote_log_cmd", {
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
  return invokeStudioRpc<string>("pull_remote_artifact_cmd", params);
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
  return invokeStudioRpc<string>("scheduler_submit_cmd", params);
}

export async function schedulerStatus(params: {
  host: string;
  port: number;
  username: string;
  identityFile: string | null;
  scheduler: SchedulerKind;
  jobId: string;
}): Promise<string> {
  return invokeStudioRpc<string>("scheduler_status_cmd", params);
}

export async function schedulerCancel(params: {
  host: string;
  port: number;
  username: string;
  identityFile: string | null;
  scheduler: SchedulerKind;
  jobId: string;
}): Promise<string> {
  return invokeStudioRpc<string>("scheduler_cancel_cmd", params);
}

export async function detectAiCliBridges(): Promise<AiCliBridgeInfo[]> {
  return invokeOrPreview<AiCliBridgeInfo[]>("detect_ai_cli_bridges_cmd", {}, () => [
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
  ]);
}

export async function runAiCliBridge(
  provider: "codex" | "claude" | "gemini",
  prompt: string,
  timeoutSecs = 120
): Promise<string> {
  return invokeStudioRpc<string>("run_ai_cli_bridge_cmd", { provider, prompt, timeoutSecs });
}

export async function buildDiagnosticPrompt(params: {
  taskKind: "diagnose" | "lincs_nan" | "optimize";
  envSummary: string;
  manifestJson: string | null;
  telemetrySummary: string;
  xvgStats: string | null;
  userQuestion: string | null;
}): Promise<string> {
  return invokeOrPreview<string>("build_diagnostic_prompt_cmd", params, () => {
    const header =
      params.taskKind === "lincs_nan"
        ? "请重点排查 LINCS / NaN / Inf 数值崩溃原因并给出可审查修复建议。"
        : params.taskKind === "optimize"
        ? "请基于遥测给出下一阶段参数优化与 -cpi -append 续跑建议。"
        : "请诊断当前模拟执行状态与异常告警，区分退出码 0 与物理收敛。";
    return [
      "# DynaMol-Studio 模拟诊断请求（浏览器预览打包）",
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
  });
}

export async function validateAiEndpoint(endpointUrl: string): Promise<string> {
  return invokeOrPreview<string>("validate_ai_endpoint_cmd", { endpointUrl }, () => {
    if (!endpointUrl.trim().startsWith("https://")) {
      throw new Error("安全拦截：OpenAI 兼容端点必须使用 https:// 协议。");
    }
    return "浏览器预览模式仅做协议格式检查；真实 DNS/SSRF 阻断校验将在桌面端或守护进程执行。";
  });
}

export async function runOpenAiCompatibleChat(params: {
  endpointUrl: string;
  apiKey: string;
  model: string;
  prompt: string;
  timeoutSecs?: number;
}): Promise<string> {
  return invokeStudioRpc<string>("run_openai_compatible_chat_cmd", {
    endpointUrl: params.endpointUrl,
    apiKey: params.apiKey,
    model: params.model,
    prompt: params.prompt,
    timeoutSecs: params.timeoutSecs ?? 90,
  });
}

export async function getMcpClientConfig(binaryPath?: string): Promise<string> {
  return invokeOrPreview<string>(
    "get_mcp_client_config_cmd",
    { binaryPath: binaryPath ?? null },
    () =>
      JSON.stringify(
        {
          mcpServers: {
            "dynamol-studio": {
              command: binaryPath || "gmx-mcp.exe",
              args: [],
            },
          },
        },
        null,
        2
      )
  );
}

export async function buildSshDaemonTunnel(params: {
  host: string;
  port: number;
  username: string;
  identityFile: string | null;
  localPort: number;
  remotePort: number;
}): Promise<SshTunnelPlan> {
  return invokeOrPreview<SshTunnelPlan>("build_ssh_daemon_tunnel_cmd", params, () => {
    const lp = Math.max(1024, Math.min(65535, Math.floor(params.localPort || 18765)));
    const rp = Math.max(1024, Math.min(65535, Math.floor(params.remotePort || 18765)));
    const keyPart = params.identityFile ? ` -i ${params.identityFile}` : "";
    const cli = `ssh -p ${params.port || 22} -o BatchMode=yes -o ExitOnForwardFailure=yes -o StrictHostKeyChecking=yes -N -L 127.0.0.1:${lp}:127.0.0.1:${rp}${keyPart} ${params.username}@${params.host}`;
    return {
      tunnel_command: {
        program: "ssh",
        args: ["-p", String(params.port || 22), "-N", "-L", `127.0.0.1:${lp}:127.0.0.1:${rp}`, `${params.username}@${params.host}`],
        description: `建立零下载 SSH 守护进程隧道 (127.0.0.1:${lp} -> 127.0.0.1:${rp})`,
        stdin: null,
      },
      tunnel_cli_preview: cli,
      remote_daemon_command: `dynamol-daemon --port ${rp}`,
      local_url: `http://127.0.0.1:${lp}`,
      note: "浏览器预览生成的命令模板；在桌面端或守护进程中将执行完整 Fail-Closed 字符与端口校验。",
    };
  });
}

export async function buildMdpDiffProposal(params: {
  mdpPath: string;
  mdpText?: string | null;
  cpuLogicalThreads?: number;
  hasGpu?: boolean;
}): Promise<MdpDiffProposal> {
  return invokeOrPreview<MdpDiffProposal>(
    "build_mdp_diff_proposal_cmd",
    {
      mdpPath: params.mdpPath,
      mdpText: params.mdpText ?? null,
      cpuLogicalThreads: params.cpuLogicalThreads ?? 8,
      hasGpu: params.hasGpu ?? true,
    },
    () => ({
      file_path: params.mdpPath,
      stage_detected: "npt",
      estimated_speedup_range: "1.4x - 2.3x (预览示例)",
      has_changes: true,
      findings_count: 2,
      unified_diff: [
        `--- a/${params.mdpPath.split(/[\\/]/).pop() || "npt.mdp"}`,
        `+++ b/${params.mdpPath.split(/[\\/]/).pop() || "npt.mdp"}`,
        "@@ -1,4 +1,4 @@",
        " integrator = md",
        "-pcoupl = berendsen",
        "+pcoupl = C-rescale",
        "-tau_p = 0.5",
        "+tau_p = 5.0",
      ].join("\n"),
      patched_mdp: "integrator = md\npcoupl = C-rescale\ntau_p = 5.0\n",
      summary: "浏览器预览示例补丁；真实工作区 .mdp 参数审计请在桌面端或守护进程模式执行。",
    })
  );
}
