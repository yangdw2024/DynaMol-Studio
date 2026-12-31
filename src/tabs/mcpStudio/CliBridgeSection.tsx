import React from "react";
import { Play, RefreshCw } from "lucide-react";
import type { AiCliBridgeInfo } from "../../types/gromacs";
import type { AiCliProviderId } from "./mcpStudioHelpers";

interface CliBridgeSectionProps {
  bridges: AiCliBridgeInfo[];
  selectedCli: AiCliProviderId;
  activeBridge?: AiCliBridgeInfo;
  busy: boolean;
  showApiConfig: boolean;
  endpointUrl: string;
  modelName: string;
  apiKey: string;
  endpointStatus: string | null;
  aiResponse: string;
  onRefreshBridges: () => void;
  onSelectCli: (id: AiCliProviderId) => void;
  onRunCli: () => void;
  onToggleApiConfig: () => void;
  onChangeEndpointUrl: (val: string) => void;
  onChangeModelName: (val: string) => void;
  onChangeApiKey: (val: string) => void;
  onValidateEndpoint: () => void;
  onRunEndpoint: () => void;
}

export const CliBridgeSection: React.FC<CliBridgeSectionProps> = ({
  bridges,
  selectedCli,
  activeBridge,
  busy,
  showApiConfig,
  endpointUrl,
  modelName,
  apiKey,
  endpointStatus,
  aiResponse,
  onRefreshBridges,
  onSelectCli,
  onRunCli,
  onToggleApiConfig,
  onChangeEndpointUrl,
  onChangeModelName,
  onChangeApiKey,
  onValidateEndpoint,
  onRunEndpoint,
}) => {
  return (
    <div className="space-y-3">
      <div className="gmx-section space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold">
            只读探测本机 AI CLI（直接参数数组 spawn，不经 cmd.exe /C）
          </span>
          <button type="button" onClick={onRefreshBridges} className="gmx-btn gmx-btn-sm">
            <RefreshCw className="w-3 h-3" />
            重新探测 PATH
          </button>
        </div>

        <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-2">
          {bridges.map((b) => {
            const active = selectedCli === b.id;
            return (
              <button
                key={b.id}
                type="button"
                onClick={() => onSelectCli(b.id as AiCliProviderId)}
                className="rounded-lg p-2.5 text-left border transition"
                style={{
                  backgroundColor: active ? "var(--accent-soft)" : "var(--bg-panel)",
                  borderColor: active ? "var(--accent)" : "var(--border-subtle)",
                }}
              >
                <div className="flex items-center justify-between gap-1 font-semibold">
                  <span style={{ color: "var(--text-primary)" }}>{b.name}</span>
                  <span
                    className="text-[10px] font-mono"
                    style={{ color: b.available ? "var(--ok)" : "var(--text-muted)" }}
                  >
                    {b.available ? "已就绪" : "未检测"}
                  </span>
                </div>
                <div
                  className="text-[10.5px] font-mono truncate mt-0.5"
                  style={{ color: "var(--text-secondary)" }}
                >
                  {b.bin_path ?? b.setup_commands[0]}
                </div>
              </button>
            );
          })}
        </div>

        {activeBridge && (
          <div
            className="rounded-lg p-3 space-y-1.5 text-[11px]"
            style={{
              backgroundColor: "var(--bg-panel)",
              border: "1px solid var(--border-subtle)",
            }}
          >
            <div className="font-semibold">配置与运行说明：{activeBridge.name}</div>
            <pre
              className="font-mono text-[10.5px] p-2 rounded overflow-x-auto"
              style={{ backgroundColor: "var(--bg-code)" }}
            >
              {activeBridge.setup_commands.join("\n")}
            </pre>
            {activeBridge.notes.map((n, i) => (
              <div key={i} style={{ color: "var(--text-secondary)" }}>
                • {n}
              </div>
            ))}
            {activeBridge.warning && (
              <div style={{ color: "var(--warn)" }}>⚠ {activeBridge.warning}</div>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onRunCli}
            className="gmx-btn gmx-btn-sm gmx-btn-primary"
          >
            <Play className="w-3 h-3" />
            {busy ? "正在调用..." : `通过 ${selectedCli} 执行诊断`}
          </button>
          <button type="button" onClick={onToggleApiConfig} className="gmx-btn gmx-btn-sm">
            {showApiConfig ? "隐藏可选 HTTPS API" : "展开可选 OpenAI 兼容 HTTPS 端点"}
          </button>
        </div>

        {showApiConfig && (
          <div
            className="rounded-lg p-3 space-y-2.5"
            style={{
              backgroundColor: "var(--bg-panel)",
              border: "1px solid var(--border-subtle)",
            }}
          >
            <div className="text-[11px]" style={{ color: "var(--text-secondary)" }}>
              强制 <code>https://</code> + SSRF 内网/元数据（<code>169.254.169.254</code>）阻断 + 禁用 <code>30x</code> 重定向 + IP 钉死防 DNS 重绑定。API Key 仅通过 <code>curl -K -</code> stdin 临时转发，<strong>绝不落盘或记录日志</strong>。
            </div>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-2">
              <label className="space-y-1">
                <span className="gmx-label">HTTPS Endpoint URL</span>
                <input
                  value={endpointUrl}
                  onChange={(e) => onChangeEndpointUrl(e.target.value)}
                  placeholder="https://example.org/v1/chat/completions"
                  className="gmx-input font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="gmx-label">模型名称（手动填写）</span>
                <input
                  value={modelName}
                  onChange={(e) => onChangeModelName(e.target.value)}
                  placeholder="不预设假默认模型"
                  className="gmx-input font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="gmx-label">API Key（仅内存转发）</span>
                <input
                  type="password"
                  value={apiKey}
                  onChange={(e) => onChangeApiKey(e.target.value)}
                  placeholder="不保存至磁盘或浏览器存储"
                  className="gmx-input font-mono"
                />
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!endpointUrl.trim()}
                onClick={onValidateEndpoint}
                className="gmx-btn gmx-btn-sm"
              >
                校验 SSRF 安全性
              </button>
              <button
                type="button"
                disabled={busy || !endpointUrl.trim() || !modelName.trim()}
                onClick={onRunEndpoint}
                className="gmx-btn gmx-btn-sm gmx-btn-primary"
              >
                发送 HTTPS 诊断请求
              </button>
              {endpointStatus && (
                <span
                  className="text-[11px] font-mono"
                  style={{ color: "var(--text-secondary)" }}
                >
                  {endpointStatus}
                </span>
              )}
            </div>
          </div>
        )}
      </div>

      {aiResponse && (
        <div className="gmx-section space-y-1.5">
          <div className="font-semibold text-[11px]" style={{ color: "var(--ok)" }}>
            AI 诊断输出（纯文本安全渲染）
          </div>
          <pre
            className="rounded-lg p-3 font-mono text-[11px] max-h-72 overflow-auto whitespace-pre-wrap break-words"
            style={{
              backgroundColor: "var(--bg-code)",
              border: "1px solid var(--border-subtle)",
              color: "var(--text-primary)",
            }}
          >
            {aiResponse}
          </pre>
        </div>
      )}
    </div>
  );
};
