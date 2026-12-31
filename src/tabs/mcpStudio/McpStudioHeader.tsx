import React from "react";
import {
  Bot,
  Cpu,
  Download,
  ShieldCheck,
  Sparkles,
  Terminal,
  Wrench,
} from "lucide-react";
import type { Language } from "../../types/gromacs";
import type { AiWorkspaceMode, DiagnosticTaskKind } from "./mcpStudioHelpers";

interface McpStudioHeaderProps {
  lang: Language;
  mode: AiWorkspaceMode;
  mcpToolsLabel: string;
  busy: boolean;
  onChangeMode: (mode: AiWorkspaceMode) => void;
  onAssemblePrompt: (kind: DiagnosticTaskKind) => void;
  onPrepareResume: () => void;
  onPrepareMdpDiff: () => void;
  onExportReport: () => void;
}

export const McpStudioHeader: React.FC<McpStudioHeaderProps> = ({
  lang,
  mode,
  mcpToolsLabel,
  busy,
  onChangeMode,
  onAssemblePrompt,
  onPrepareResume,
  onPrepareMdpDiff,
  onExportReport,
}) => {
  return (
    <div className="gmx-section space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          className="font-semibold flex items-center gap-2"
          style={{ color: "var(--text-primary)" }}
        >
          <Bot className="w-4 h-4 shrink-0" style={{ color: "var(--accent)" }} />
          <span>
            {lang === "zh"
              ? "AI 智能体与诊断闭环工作台"
              : "AI Agent & Diagnostics Workspace"}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {(
            [
              { id: "prompt_handoff", label: "Prompt 接力 (零 Key)", icon: Sparkles },
              { id: "cli_bridge", label: "本机 CLI 桥接", icon: Terminal },
              { id: "mcp_tools", label: mcpToolsLabel, icon: Cpu },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = mode === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => onChangeMode(tab.id)}
                className="gmx-btn gmx-btn-sm"
                style={
                  active
                    ? {
                        backgroundColor: "var(--accent-soft)",
                        borderColor: "var(--accent)",
                        color: "var(--accent)",
                      }
                    : undefined
                }
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {mode !== "mcp_tools" && (
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => onAssemblePrompt("diagnose")}
            className="gmx-btn gmx-btn-sm gmx-btn-primary"
          >
            诊断当前模拟
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => onAssemblePrompt("lincs_nan")}
            className="gmx-btn gmx-btn-sm"
          >
            解释 LINCS / NaN 崩溃
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => onAssemblePrompt("optimize")}
            className="gmx-btn gmx-btn-sm"
          >
            生成下一阶段优化建议
          </button>
          <button type="button" onClick={onPrepareResume} className="gmx-btn gmx-btn-sm">
            <Wrench className="w-3 h-3" />
            预览续跑建议
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onPrepareMdpDiff}
            className="gmx-btn gmx-btn-sm"
          >
            <ShieldCheck className="w-3 h-3" />
            生成 MDP 性能补丁 Diff
          </button>
          <button type="button" onClick={onExportReport} className="gmx-btn gmx-btn-sm">
            <Download className="w-3 h-3" />
            导出 Markdown 报告
          </button>
        </div>
      )}
    </div>
  );
};
