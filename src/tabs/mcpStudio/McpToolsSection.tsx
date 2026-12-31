import React from "react";
import { Check, Copy, Cpu } from "lucide-react";
import type { Language } from "../../types/gromacs";
import type { McpToolEntry } from "./mcpStudioHelpers";

interface McpToolsSectionProps {
  lang: Language;
  tools: readonly McpToolEntry[];
  configJson: string;
  copied: boolean;
  onCopyConfig: () => void;
}

export const McpToolsSection: React.FC<McpToolsSectionProps> = ({
  lang,
  tools,
  configJson,
  copied,
  onCopyConfig,
}) => {
  return (
    <div className="gmx-section space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          className="font-semibold flex items-center gap-2"
          style={{ color: "var(--text-primary)" }}
        >
          <Cpu className="w-4 h-4 shrink-0" style={{ color: "var(--accent)" }} />
          <span>
            {lang === "zh"
              ? `AI Agent MCP 服务器工作室 (Rust rmcp SDK · stdio · ${tools.length} 工具)`
              : `AI Agent MCP Studio (Rust rmcp SDK · stdio · ${tools.length} tools)`}
          </span>
        </div>
      </div>
      <p style={{ color: "var(--text-secondary)" }}>
        {lang === "zh"
          ? "提交计算前，请在 MCP 客户端设置 GMX_STUDIO_JOB_PROFILE。作业由启动该服务的 MCP 会话管理。"
          : "Set GMX_STUDIO_JOB_PROFILE in the MCP client before submitting. The MCP session manages its own jobs."}
      </p>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(240px,1fr))] gap-2">
        {tools.map((t) => (
          <div
            key={t.name}
            className="rounded-lg p-2.5 flex items-start gap-2"
            style={{
              backgroundColor: "var(--bg-panel)",
              border: "1px solid var(--border-subtle)",
            }}
          >
            <Cpu className="w-3.5 h-3.5 shrink-0 mt-0.5" style={{ color: "var(--accent)" }} />
            <div className="min-w-0">
              <div
                className="font-mono font-semibold truncate"
                style={{ color: "var(--text-primary)" }}
              >
                {t.name}
              </div>
              <div className="text-[11px] mt-0.5" style={{ color: "var(--text-secondary)" }}>
                {t.desc}
              </div>
            </div>
          </div>
        ))}
      </div>

      <div className="pt-2 space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-medium" style={{ color: "var(--text-secondary)" }}>
            {lang === "zh"
              ? "Antigravity / Claude Desktop / Cursor MCP 接入配置 (mcpServers JSON)"
              : "Antigravity / Claude Desktop / Cursor MCP Config JSON"}
          </span>
          <button type="button" onClick={onCopyConfig} className="gmx-btn gmx-btn-sm">
            {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
            {copied ? "Copied" : "Copy JSON"}
          </button>
        </div>
        <pre
          className="rounded-xl p-3 font-mono text-[11px] overflow-x-auto"
          style={{
            backgroundColor: "var(--bg-code)",
            border: "1px solid var(--border-subtle)",
            color: "var(--text-primary)",
          }}
        >
          {configJson}
        </pre>
      </div>
    </div>
  );
};
