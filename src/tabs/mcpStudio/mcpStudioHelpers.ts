import type { MdTelemetrySnapshot, WorkspaceOverview } from "../../types/gromacs";

export type AiWorkspaceMode = "prompt_handoff" | "cli_bridge" | "mcp_tools";
export type AiCliProviderId = "codex" | "claude" | "gemini";
export type DiagnosticTaskKind = "diagnose" | "lincs_nan" | "optimize";

export interface McpToolEntry {
  name: string;
  desc: string;
}

export const MCP_TOOLS_CATALOG: readonly McpToolEntry[] = [
  { name: "submit_mdrun", desc: "在已配置的本地或 Linux SSH 工作目录启动 GROMACS 或 DynaMol" },
  { name: "gromacs_job_status", desc: "查询双引擎作业阶段、最新进度步和实时日志（跨进程共享账本）" },
  { name: "list_gromacs_jobs", desc: "列出全部活动与历史持久化的 GROMACS / DynaMol 作业" },
  { name: "cancel_gromacs_job", desc: "跨会话安全终止当前活动本地或远程代理进程" },
  { name: "gromacs_job_report", desc: "读取结束时间、退出码和日志证据" },
  { name: "generate_scientific_report", desc: "联合执行证据与 .gro/md.log/telemetry.jsonl 校验生成可溯源科研报告" },
  { name: "inspect_workspace", desc: "全量扫描 18 类模拟与后处理产物、RunBundle 并检测 SA 循环" },
  { name: "validate_structure_and_log", desc: "物理校验 .gro、md.log/telemetry.jsonl 及二进制轨迹 CRLF 完整性" },
  { name: "build_md_pipeline_dry_run", desc: "生成 GROMACS (-maxwarn 0) 或 DynaMol (--evap-z) 全流程 Dry-Run 命令" },
  { name: "check_grompp_safety", desc: "执行 -maxwarn 0 安全策略并记录至 simulation_manifest.json" },
  { name: "parse_ndx_and_convert_mmpbsa", desc: "解析 .ndx 索引分组并换算 ps -> 1-based MMPBSA 帧" },
  { name: "preview_gro_structure", desc: "提取原子坐标与盒子矢量供 AI 或 WebGPU 视口检查" },
  { name: "build_remote_ssh_command", desc: "生成 POSIX 安全转义的 Linux HPC SSH 双引擎远程执行命令" },
  { name: "build_analysis_tool_command", desc: "生成 GROMACS 分析或 DynaMol OPV 形貌/KPM-TLT 输运命令" },
  { name: "audit_and_tune_mdp", desc: "MDP 隐形同步杀手扫描、sm_120 PTX 预检与单卡 -pinoffset 双并发规划" },
  { name: "manage_dynamol_run_bundle", desc: "导入或导出零绝对盘符跨仓契约包 dynamol.run_bundle.v1" },
  { name: "evaluate_stage_equilibration_gate", desc: "执行 EM/NVT/NPT/蒸发阶段物理平衡门禁裁决" },
  { name: "export_molnova_scene_bundle", desc: "导出 molnova.scene.v1 清单移交 MolNova 600 DPI 离线 AO 渲染" },
  { name: "inspect_xtc_trajectory", desc: "纯 Rust 稀疏帧头扫描 .xtc 与 DynaMol 变原子 .dmtj 轨迹与拓扑配平" },
  { name: "seed_demo_workspace", desc: "一键生成自包含 24 原子 .xtc + enx v5 .edr + 蒸发 .dmtj + QC 耦合示例盒" },
  { name: "inspect_edr_energy", desc: "零 gmx 依赖纯 Rust 直读单/双精度 .edr 二进制热力学曲线与收敛统计" },
  { name: "audit_topology_and_qc_couplings", desc: "纯 Rust 拓扑 #ifdef 预编译、净电荷/抗衡离子审计与 opv.qc_couplings.v1 发现" },
];

export function joinWorkspaceFile(workDir: string, fileName: string): string {
  const sep = workDir.includes("\\") ? "\\" : "/";
  const trimmed = workDir.replace(/[/\\]+$/, "");
  return `${trimmed}${sep}${fileName}`;
}

export function pickDefaultLogFile(overview?: WorkspaceOverview | null): string {
  if (overview?.log_files?.includes("md.log")) return "md.log";
  return overview?.log_files?.[0] || "md.log";
}

export function pickDefaultMdpFile(overview?: WorkspaceOverview | null): string {
  return overview?.mdp_files?.[0] || "npt.mdp";
}

export function formatTelemetrySummary(snap: MdTelemetrySnapshot): string {
  return [
    `Log=${snap.file_path} mode=${snap.mode} step=${snap.latest_step ?? "—"} time_ps=${snap.latest_time_ps ?? "—"}`,
    `Temp_K=${snap.temperature ?? "—"} Press_bar=${snap.pressure ?? "—"} Density=${snap.density ?? "—"} Volume=${snap.volume ?? "—"}`,
    `Perf_ns_day=${snap.performance_ns_per_day ?? "—"} ETA=${snap.eta_text ?? "—"} LINCS=${snap.lincs_warning_count}`,
    `NonFinite=${snap.has_non_finite} Fatal=${snap.has_fatal_error} Finished=${snap.finished}`,
    snap.alerts.length > 0
      ? `Alerts:\n${snap.alerts.map((a) => `- [${a.severity}] ${a.code}: ${a.message}`).join("\n")}`
      : "Alerts: none",
  ].join("\n");
}

export interface DiagnosticReportParams {
  timestampIso: string;
  targetBadge: string;
  isDesktopRuntime: boolean;
  readyPrompt: string;
  aiResponse: string;
  pastedReply: string;
}

export function buildDiagnosticReportMarkdown(params: DiagnosticReportParams): string {
  return [
    "# DynaMol-Studio AI 诊断报告",
    "",
    `- 时间：${params.timestampIso}`,
    `- 计算通道：${params.targetBadge}`,
    `- 运行模式：${params.isDesktopRuntime ? "Desktop Runtime" : "Browser Preview"}`,
    "",
    "## 诊断提示词上下文",
    "",
    params.readyPrompt || "（未生成）",
    "",
    "## AI 诊断回复（纯文本安全存档，不代表自动执行）",
    "",
    params.aiResponse || params.pastedReply || "（暂无）",
    "",
  ].join("\n");
}

export type DiffLineTone = "added" | "removed" | "hunk" | "context";

export function classifyDiffLineTone(line: string): DiffLineTone {
  if (line.startsWith("+") && !line.startsWith("+++")) return "added";
  if (line.startsWith("-") && !line.startsWith("---")) return "removed";
  if (line.startsWith("@@")) return "hunk";
  return "context";
}
