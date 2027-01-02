import React from "react";
import { Activity, Pause, Play, RefreshCw, RotateCcw } from "lucide-react";
import type { ExecutionTarget } from "../../types/gromacs";

interface LiveMonitorToolbarProps {
  availableTelemetryFiles: string[];
  selectedLog: string;
  onSelectLog: (log: string) => void;
  target: ExecutionTarget;
  targetTempK: string;
  onTargetTempKChange: (value: string) => void;
  polling: boolean;
  onTogglePolling: () => void;
  onRefresh: () => void;
  onResetAndRead: () => void;
  onPrepareResume: () => void;
  qcOpen: boolean;
  onToggleQc: () => void;
  isTauri: boolean;
}

export const LiveMonitorToolbar: React.FC<LiveMonitorToolbarProps> = ({
  availableTelemetryFiles,
  selectedLog,
  onSelectLog,
  target,
  targetTempK,
  onTargetTempKChange,
  polling,
  onTogglePolling,
  onRefresh,
  onResetAndRead,
  onPrepareResume,
  qcOpen,
  onToggleQc,
  isTauri,
}) => {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <select
          value={selectedLog}
          onChange={(e) => onSelectLog(e.target.value)}
          className="gmx-select h-[27px] w-auto text-[11px] py-0 font-mono"
          title="选择监控的日志文件 (md.log 或 DynaMol telemetry.jsonl)"
        >
          {availableTelemetryFiles.map((f) => (
            <option key={f} value={f}>
              {target.type === "LinuxSsh" ? `SSH:${f}` : f}
            </option>
          ))}
        </select>
        <label
          className="flex items-center gap-1 text-[11px] whitespace-nowrap shrink-0"
          style={{ color: "var(--text-secondary)" }}
        >
          <span>目标 T(K):</span>
          <input
            type="number"
            value={targetTempK}
            onChange={(e) => onTargetTempKChange(e.target.value)}
            style={{ width: 68 }}
            className="gmx-input h-[27px] text-[11px] font-mono px-1.5 shrink-0"
          />
        </label>
        <button
          type="button"
          onClick={onTogglePolling}
          className="gmx-btn gmx-btn-sm"
          style={
            polling
              ? {
                  backgroundColor: "var(--accent-soft)",
                  borderColor: "var(--accent)",
                  color: "var(--accent)",
                }
              : undefined
          }
        >
          {polling ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
          {polling ? "暂停轮询" : "自动轮询"}
        </button>
        <button
          type="button"
          onClick={onRefresh}
          className="gmx-btn gmx-btn-sm"
          title="立即增量读取最新日志"
        >
          <RefreshCw className="w-3 h-3" />
          刷新
        </button>
        <button
          type="button"
          onClick={onResetAndRead}
          className="gmx-btn gmx-btn-sm"
          title="重置字节偏移从头读取"
        >
          <RotateCcw className="w-3 h-3" />
          重读
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={onToggleQc}
          className="gmx-btn gmx-btn-sm"
          title="四分段块平均收敛性诊断与 Markdown 质控报告"
          style={
            qcOpen
              ? {
                  backgroundColor: "var(--accent-soft)",
                  borderColor: "var(--accent)",
                  color: "var(--accent)",
                }
              : undefined
          }
        >
          <Activity className="w-3 h-3" />
          平衡收敛诊断
        </button>
        <button type="button" onClick={onPrepareResume} className="gmx-btn gmx-btn-sm">
          生成 -cpi -append 续跑命令
        </button>
        {!isTauri && (
          <span
            className="px-2 py-0.5 rounded text-[10.5px] font-mono"
            style={{
              backgroundColor: "var(--warn-soft)",
              color: "var(--warn)",
            }}
          >
            示例预览数据
          </span>
        )}
      </div>
    </div>
  );
};
