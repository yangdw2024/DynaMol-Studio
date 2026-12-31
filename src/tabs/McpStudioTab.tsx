import React, { useEffect, useState } from "react";
import type {
  AiCliBridgeInfo,
  CommandSpec,
  Language,
  MdpDiffProposal,
  WorkspaceOverview,
} from "../types/gromacs";
import {
  buildDiagnosticPrompt,
  buildMdpDiffProposal,
  buildResumeMdrun,
  detectAiCliBridges,
  getMcpClientConfig,
  isTauriRuntime,
  probeEnvironment,
  readManifest,
  readMdTelemetry,
  runAiCliBridge,
  runOpenAiCompatibleChat,
  validateAiEndpoint,
  writeFile,
} from "../services/tauriBridge";
import { triggerTextDownload } from "../utils/chartTheme";
import {
  buildDiagnosticReportMarkdown,
  formatTelemetrySummary,
  joinWorkspaceFile,
  pickDefaultLogFile,
  pickDefaultMdpFile,
  type AiCliProviderId,
  type AiWorkspaceMode,
  type DiagnosticTaskKind,
  type McpToolEntry,
} from "./mcpStudio/mcpStudioHelpers";
import { McpStudioHeader } from "./mcpStudio/McpStudioHeader";
import { PendingApprovalsSection } from "./mcpStudio/PendingApprovalsSection";
import { PromptHandoffSection } from "./mcpStudio/PromptHandoffSection";
import { CliBridgeSection } from "./mcpStudio/CliBridgeSection";
import { McpToolsSection } from "./mcpStudio/McpToolsSection";

interface McpStudioTabProps {
  lang: Language;
  workDir?: string;
  overview?: WorkspaceOverview | null;
  targetBadge?: string;
  onExecuteCommands?: (cmds: CommandSpec[]) => void;
  onAppendLog?: (stream: "stdout" | "stderr" | "system", text: string) => void;
}

// Exact 1:1 parity with all 22 tools exposed by `crates/gmx-mcp/src/lib.rs`
export const MCP_TOOLS: readonly McpToolEntry[] = [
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

export const McpStudioTab: React.FC<McpStudioTabProps> = ({
  lang,
  workDir = ".",
  overview = null,
  targetBadge = "Local",
  onExecuteCommands,
  onAppendLog,
}) => {
  const [mode, setMode] = useState<AiWorkspaceMode>("prompt_handoff");
  const [configJson, setConfigJson] = useState("");
  const [copied, setCopied] = useState(false);

  const [userQuestion, setUserQuestion] = useState("");
  const [xvgStatsInput, setXvgStatsInput] = useState("");
  const [readyPrompt, setReadyPrompt] = useState("");
  const [promptCopied, setPromptCopied] = useState(false);
  const [pastedReply, setPastedReply] = useState("");
  const [aiResponse, setAiResponse] = useState("");
  const [busy, setBusy] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);

  const [bridges, setBridges] = useState<AiCliBridgeInfo[]>([]);
  const [selectedCli, setSelectedCli] = useState<AiCliProviderId>("codex");

  const [showApiConfig, setShowApiConfig] = useState(false);
  const [endpointUrl, setEndpointUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [modelName, setModelName] = useState("");
  const [endpointStatus, setEndpointStatus] = useState<string | null>(null);

  const [pendingAction, setPendingAction] = useState<CommandSpec | null>(null);
  const [pendingDiff, setPendingDiff] = useState<MdpDiffProposal | null>(null);
  const [diffStatusMsg, setDiffStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    getMcpClientConfig().then(setConfigJson);
    detectAiCliBridges().then(setBridges).catch(() => setBridges([]));
  }, []);

  const copyConfig = () => {
    navigator.clipboard.writeText(configJson);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const assembleContextPrompt = async (taskKind: DiagnosticTaskKind) => {
    setStatusError(null);
    setBusy(true);
    try {
      const env = await probeEnvironment();
      const envSummary = `Target=${targetBadge}; OS=${env.os}/${env.arch}; Threads=${env.cpu_threads}; PATH gmx=${env.detected_gmx ?? "not_detected"}`;
      let manifestJson: string | null = null;
      try {
        manifestJson = await readManifest(workDir);
      } catch {
        manifestJson = null;
      }

      const logFile = pickDefaultLogFile(overview);
      let telemetrySummary = "未找到可读 md.log，请结合手动粘贴的日志片段诊断。";
      try {
        const snap = await readMdTelemetry(joinWorkspaceFile(workDir, logFile), 0, 300);
        telemetrySummary = formatTelemetrySummary(snap);
      } catch {
        /* keep fallback note */
      }

      const built = await buildDiagnosticPrompt({
        taskKind,
        envSummary,
        manifestJson,
        telemetrySummary,
        xvgStats: xvgStatsInput.trim() || null,
        userQuestion: userQuestion.trim() || null,
      });
      setReadyPrompt(built);
      return built;
    } catch (err) {
      setStatusError(String(err));
      return "";
    } finally {
      setBusy(false);
    }
  };

  const handleRunCli = async () => {
    setStatusError(null);
    const prompt = readyPrompt.trim() || (await assembleContextPrompt("diagnose"));
    if (!prompt) return;
    setBusy(true);
    try {
      const reply = await runAiCliBridge(selectedCli, prompt, 120);
      setAiResponse(reply);
      onAppendLog?.("system", `AI CLI (${selectedCli}) 已返回诊断结果`);
    } catch (err) {
      setStatusError(String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRunEndpoint = async () => {
    setStatusError(null);
    const prompt = readyPrompt.trim() || (await assembleContextPrompt("diagnose"));
    if (!prompt) return;
    setBusy(true);
    try {
      const reply = await runOpenAiCompatibleChat({
        endpointUrl: endpointUrl.trim(),
        apiKey: apiKey.trim(),
        model: modelName.trim(),
        prompt,
        timeoutSecs: 90,
      });
      setAiResponse(reply);
    } catch (err) {
      setStatusError(String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleExportReport = () => {
    const content = buildDiagnosticReportMarkdown({
      timestampIso: new Date().toISOString(),
      targetBadge,
      isDesktopRuntime: isTauriRuntime(),
      readyPrompt,
      aiResponse,
      pastedReply,
    });
    triggerTextDownload(`gmx_ai_diagnosis_${Date.now()}.md`, content, "text/markdown;charset=utf-8");
  };

  const prepareResumeSuggestion = async () => {
    try {
      setPendingAction(await buildResumeMdrun("md", "gmx"));
    } catch (err) {
      setStatusError(String(err));
    }
  };

  const prepareMdpDiffSuggestion = async () => {
    setStatusError(null);
    setDiffStatusMsg(null);
    setBusy(true);
    try {
      const fullPath = joinWorkspaceFile(workDir, pickDefaultMdpFile(overview));
      const env = await probeEnvironment();
      setPendingDiff(
        await buildMdpDiffProposal({
          mdpPath: fullPath,
          cpuLogicalThreads: env.cpu_threads || 8,
          hasGpu: true,
        })
      );
    } catch (err) {
      setStatusError(String(err));
    } finally {
      setBusy(false);
    }
  };

  const applyPendingDiff = async () => {
    if (!pendingDiff || !pendingDiff.has_changes) return;
    setStatusError(null);
    setBusy(true);
    try {
      await writeFile(pendingDiff.file_path, pendingDiff.patched_mdp);
      const notice = `已人工确认并写入 MDP 补丁（原文件已自动保留 .bak 备份）：${pendingDiff.file_path}`;
      setDiffStatusMsg(notice);
      onAppendLog?.("system", notice);
      setPendingDiff(null);
    } catch (err) {
      setStatusError(String(err));
    } finally {
      setBusy(false);
    }
  };

  const activeBridge = bridges.find((b) => b.id === selectedCli);

  return (
    <div className="space-y-3.5 text-xs">
      <McpStudioHeader
        lang={lang}
        mode={mode}
        mcpToolsLabel="外部 MCP (22 工具)"
        busy={busy}
        onChangeMode={setMode}
        onAssemblePrompt={assembleContextPrompt}
        onPrepareResume={prepareResumeSuggestion}
        onPrepareMdpDiff={prepareMdpDiffSuggestion}
        onExportReport={handleExportReport}
      />

      {statusError && (
        <div
          className="rounded-lg px-3 py-2 text-[11.5px]"
          style={{
            backgroundColor: "var(--danger-soft)",
            border: "1px solid var(--danger)",
            color: "var(--danger)",
          }}
        >
          {statusError}
        </div>
      )}

      {diffStatusMsg && (
        <div
          className="rounded-lg px-3 py-2 text-[11.5px]"
          style={{
            backgroundColor: "var(--ok-soft)",
            border: "1px solid var(--ok)",
            color: "var(--ok)",
          }}
        >
          {diffStatusMsg}
        </div>
      )}

      <PendingApprovalsSection
        pendingDiff={pendingDiff}
        pendingAction={pendingAction}
        busy={busy}
        onApplyPendingDiff={applyPendingDiff}
        onDismissPendingDiff={() => setPendingDiff(null)}
        onExecuteCommands={onExecuteCommands}
        onDismissPendingAction={() => setPendingAction(null)}
      />

      {mode === "prompt_handoff" && (
        <PromptHandoffSection
          xvgStatsInput={xvgStatsInput}
          userQuestion={userQuestion}
          readyPrompt={readyPrompt}
          promptCopied={promptCopied}
          pastedReply={pastedReply}
          onChangeXvgStatsInput={setXvgStatsInput}
          onChangeUserQuestion={setUserQuestion}
          onCopyPrompt={() => {
            navigator.clipboard.writeText(readyPrompt);
            setPromptCopied(true);
            setTimeout(() => setPromptCopied(false), 1800);
          }}
          onChangePastedReply={setPastedReply}
        />
      )}

      {mode === "cli_bridge" && (
        <CliBridgeSection
          bridges={bridges}
          selectedCli={selectedCli}
          activeBridge={activeBridge}
          busy={busy}
          showApiConfig={showApiConfig}
          endpointUrl={endpointUrl}
          modelName={modelName}
          apiKey={apiKey}
          endpointStatus={endpointStatus}
          aiResponse={aiResponse}
          onRefreshBridges={() => detectAiCliBridges().then(setBridges)}
          onSelectCli={setSelectedCli}
          onRunCli={handleRunCli}
          onToggleApiConfig={() => setShowApiConfig((v) => !v)}
          onChangeEndpointUrl={setEndpointUrl}
          onChangeModelName={setModelName}
          onChangeApiKey={setApiKey}
          onValidateEndpoint={async () => {
            try {
              setEndpointStatus(await validateAiEndpoint(endpointUrl.trim()));
            } catch (err) {
              setEndpointStatus(String(err));
            }
          }}
          onRunEndpoint={handleRunEndpoint}
        />
      )}

      {mode === "mcp_tools" && (
        <McpToolsSection
          lang={lang}
          tools={MCP_TOOLS}
          configJson={configJson}
          copied={copied}
          onCopyConfig={copyConfig}
        />
      )}
    </div>
  );
};
