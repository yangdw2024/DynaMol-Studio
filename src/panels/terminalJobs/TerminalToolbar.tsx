import React from "react";
import {
  Activity,
  AlertTriangle,
  Cpu,
  Download,
  LineChart,
  RefreshCw,
  Search,
  ShieldCheck,
  Square,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import type { ExecutionTarget } from "../../types/gromacs";
import type { JobSnapshot } from "../../services/tauriBridge";
import {
  formatElapsedDuration,
  type LiveThroughputInfo,
  type LogStreamFilter,
  type SubView,
} from "./terminalJobsHelpers";

interface TerminalToolbarProps {
  subView: SubView;
  onSelectSubView: (view: SubView) => void;
  jobCount: number;
  diagnosticCount: number;
  isRunning: boolean;
  activeJob: JobSnapshot | null;
  elapsedSec: number;
  throughput: LiveThroughputInfo;
  target: ExecutionTarget;
  logFilter: LogStreamFilter;
  onLogFilterChange: (filter: LogStreamFilter) => void;
  searchQuery: string;
  onSearchQueryChange: (query: string) => void;
  errorsOnly: boolean;
  onToggleErrorsOnly: () => void;
  errorLogCount: number;
  autoScroll: boolean;
  onToggleAutoScroll: () => void;
  onStopActiveJob: () => void;
  onRefreshJobs: () => void;
  onExportLogs: () => void;
  onClearLogs: () => void;
}

export const TerminalToolbar: React.FC<TerminalToolbarProps> = ({
  subView,
  onSelectSubView,
  jobCount,
  diagnosticCount,
  isRunning,
  activeJob,
  elapsedSec,
  throughput,
  target,
  logFilter,
  onLogFilterChange,
  searchQuery,
  onSearchQueryChange,
  errorsOnly,
  onToggleErrorsOnly,
  errorLogCount,
  autoScroll,
  onToggleAutoScroll,
  onStopActiveJob,
  onRefreshJobs,
  onExportLogs,
  onClearLogs,
}) => {
  const isRemoteScheduler =
    target.type === "LinuxSsh" && Boolean(target.scheduler) && target.scheduler !== "direct";

  const tabs: Array<{ id: SubView; label: string; icon: React.ComponentType<{ className?: string }>; badge?: number }> = [
    { id: "live", label: "实时终端", icon: Terminal },
    { id: "monitor", label: "实时监控", icon: LineChart },
    { id: "jobs", label: `作业中心 (${jobCount})`, icon: Activity },
    { id: "diagnostics", label: "系统诊断", icon: Cpu, badge: diagnosticCount > 0 ? diagnosticCount : undefined },
    { id: "manifest", label: "审计清单", icon: ShieldCheck },
  ];

  return (
    <div
      className="px-3 py-1.5 flex items-center justify-between gap-2 overflow-x-auto shrink-0"
      style={{ borderBottom: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-subtle)" }}
    >
      <div className="flex items-center gap-1 shrink-0">
        {tabs.map((t) => {
          const Icon = t.icon;
          const active = subView === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => onSelectSubView(t.id)}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11.5px] font-medium whitespace-nowrap transition"
              style={{
                backgroundColor: active ? "var(--bg-active)" : "transparent",
                color: active ? "var(--accent)" : "var(--text-secondary)",
              }}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{t.label}</span>
              {t.badge !== undefined && (
                <span
                  className="px-1.5 rounded-full text-[10px] font-semibold"
                  style={{ backgroundColor: "var(--danger-soft)", color: "var(--danger)" }}
                >
                  {t.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        {isRunning && (
          <>
            <span
              className="text-[11px] font-mono px-2 py-0.5 rounded whitespace-nowrap"
              style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent)" }}
            >
              阶段 {activeJob?.stage ?? 1}/{activeJob?.steps.length ?? 1} · {formatElapsedDuration(elapsedSec)}
              {throughput.latestStep !== null ? ` · step=${throughput.latestStep}` : ""}
              {throughput.nsPerDay !== null ? ` · ${throughput.nsPerDay.toFixed(1)} ns/day` : ""}
            </span>
            <button
              type="button"
              onClick={onStopActiveJob}
              className="gmx-btn gmx-btn-sm"
              style={{ backgroundColor: "var(--danger-soft)", borderColor: "var(--danger)", color: "var(--danger)" }}
              title={
                isRemoteScheduler
                  ? `调用远端 ${target.scheduler} 取消命令 (scancel/qdel)`
                  : target.type !== "Local"
                  ? "终止本地 WSL/SSH 代理进程后仍需核查远端脱离会话子进程"
                  : "终止当前本地作业"
              }
            >
              <Square className="w-3 h-3 fill-current" />
              {isRemoteScheduler ? "取消队列作业" : "停止运行"}
            </button>
          </>
        )}

        {subView === "live" && (
          <>
            <div
              className="flex items-center gap-1 px-2 h-[27px] rounded-md"
              style={{ backgroundColor: "var(--bg-panel)", border: "1px solid var(--border-subtle)" }}
            >
              <Search className="w-3 h-3 shrink-0" style={{ color: "var(--text-muted)" }} />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => onSearchQueryChange(e.target.value)}
                placeholder="检索日志..."
                className="bg-transparent outline-none text-[11px] w-24"
                style={{ color: "var(--text-primary)" }}
              />
              {searchQuery && (
                <button type="button" onClick={() => onSearchQueryChange("")} title="清空检索" style={{ color: "var(--text-muted)" }}>
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={onToggleErrorsOnly}
              className="gmx-btn gmx-btn-sm"
              style={
                errorsOnly
                  ? { backgroundColor: "var(--danger-soft)", borderColor: "var(--danger)", color: "var(--danger)" }
                  : undefined
              }
              title="仅显示 stderr 或报错关键字日志"
            >
              <AlertTriangle className="w-3 h-3" />
              异常 ({errorLogCount})
            </button>
            <button
              type="button"
              onClick={onToggleAutoScroll}
              className="gmx-btn gmx-btn-sm"
              style={autoScroll ? { borderColor: "var(--accent-border)", color: "var(--accent)" } : undefined}
            >
              滚屏: {autoScroll ? "开" : "关"}
            </button>
            <select
              value={logFilter}
              onChange={(e) => onLogFilterChange(e.target.value as LogStreamFilter)}
              className="gmx-select h-[27px] w-auto text-[11px] py-0"
            >
              <option value="all">全部日志</option>
              <option value="stdout">STDOUT</option>
              <option value="stderr">STDERR</option>
              <option value="system">SYSTEM</option>
            </select>
          </>
        )}

        {subView === "jobs" && (
          <button type="button" onClick={onRefreshJobs} className="gmx-btn gmx-btn-sm">
            <RefreshCw className="w-3 h-3" />
            刷新
          </button>
        )}

        <button type="button" onClick={onExportLogs} className="gmx-btn gmx-btn-sm">
          <Download className="w-3 h-3" />
          导出
        </button>
        <button type="button" onClick={onClearLogs} className="gmx-btn gmx-btn-sm">
          <Trash2 className="w-3 h-3" />
          清空
        </button>
      </div>
    </div>
  );
};
