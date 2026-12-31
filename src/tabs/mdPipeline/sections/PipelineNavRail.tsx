import React from "react";
import {
  CheckCircle2,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  RefreshCw,
  Terminal,
} from "lucide-react";
import type { NavItem, NavKey } from "../types";

export interface PipelineNavRailProps {
  navItems: NavItem[];
  activeNav: NavKey;
  railCollapsed: boolean;
  maxwarn: number;
  hasFile: (name: string) => boolean;
  onSelect: (key: NavKey) => void;
  onToggleCollapse: () => void;
  onSyncChain: () => void;
  onDryRun: () => void;
  onRunPipeline: () => void;
}

/** Left navigation rail with collapse toggle and pipeline-wide quick actions. */
export const PipelineNavRail: React.FC<PipelineNavRailProps> = ({
  navItems,
  activeNav,
  railCollapsed,
  maxwarn,
  hasFile,
  onSelect,
  onToggleCollapse,
  onSyncChain,
  onDryRun,
  onRunPipeline,
}) => {
  return (
    <aside
      className={`gmx-master-rail p-2 flex flex-col gap-2.5 transition-all select-none ${
        railCollapsed ? "collapsed" : ""
      }`}
    >
      <div className="space-y-1.5">
        <div className="flex items-center justify-between px-1">
          {!railCollapsed && (
            <div className="flex items-center gap-1.5 truncate">
              <span
                className="text-[11px] font-semibold tracking-wide truncate"
                style={{ color: "var(--text-muted)" }}
              >
                MD 12 步流程
              </span>
              <span
                className="text-[10px] font-mono px-1 py-0.2 rounded"
                style={{
                  backgroundColor: maxwarn === 0 ? "var(--ok-soft)" : "var(--warn-soft)",
                  color: maxwarn === 0 ? "var(--ok)" : "var(--warn)",
                }}
              >
                mw={maxwarn}
              </span>
            </div>
          )}
          <button
            type="button"
            onClick={onToggleCollapse}
            title={railCollapsed ? "展开步骤导航栏" : "折叠步骤导航栏（让出 100% 宽度给右侧表单）"}
            className={`p-1 rounded hover:bg-[var(--bg-hover)] transition ${
              railCollapsed ? "mx-auto" : "ml-auto"
            }`}
            style={{ color: "var(--text-secondary)" }}
          >
            {railCollapsed ? (
              <PanelLeftOpen className="w-4 h-4" />
            ) : (
              <PanelLeftClose className="w-4 h-4" />
            )}
          </button>
        </div>

        <div className="flex flex-row flex-wrap gap-1 [@container(min-width:760px)]:flex-col">
          {navItems.map((item) => {
            const active = activeNav === item.key;
            const ready = item.checkFile && !item.skipped && hasFile(item.checkFile);

            if (railCollapsed) {
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => onSelect(item.key)}
                  title={`${item.badge}: ${item.label}`}
                  className="relative w-8 h-8 rounded-lg flex items-center justify-center font-mono text-[11px] font-semibold transition mx-auto my-0.5"
                  style={{
                    backgroundColor: active ? "var(--accent)" : "transparent",
                    color: active ? "var(--text-inverse)" : "var(--text-secondary)",
                  }}
                >
                  {item.badge}
                  {ready && (
                    <span
                      className="absolute top-1 right-1 w-2 h-2 rounded-full border border-[var(--bg-subtle)]"
                      style={{ backgroundColor: "var(--ok)" }}
                    />
                  )}
                </button>
              );
            }

            return (
              <button
                key={item.key}
                type="button"
                onClick={() => onSelect(item.key)}
                className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-left text-[12px] transition"
                style={{
                  backgroundColor: active ? "var(--bg-active)" : "transparent",
                  color: active
                    ? "var(--accent)"
                    : item.skipped
                    ? "var(--text-muted)"
                    : "var(--text-primary)",
                  fontWeight: active ? 600 : 500,
                  textDecoration: item.skipped ? "line-through" : "none",
                }}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <span
                    className="font-mono text-[10px] px-1.5 py-0.5 rounded shrink-0"
                    style={{
                      backgroundColor: active ? "var(--accent)" : "var(--bg-panel)",
                      color: active ? "var(--text-inverse)" : "var(--text-muted)",
                      border: active ? "none" : "1px solid var(--border-subtle)",
                    }}
                  >
                    {item.badge}
                  </span>
                  <span className="truncate">{item.label}</span>
                </span>
                {ready && (
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--ok)" }} />
                )}
              </button>
            );
          })}
        </div>
      </div>

      <div className="mt-auto pt-2 space-y-1" style={{ borderTop: "1px solid var(--border-subtle)" }}>
        {railCollapsed ? (
          <div className="flex flex-col items-center gap-1.5">
            <button
              type="button"
              onClick={onSyncChain}
              title="联动同步上下游文件名"
              className="p-1.5 rounded hover:bg-[var(--bg-hover)]"
            >
              <RefreshCw className="w-4 h-4" style={{ color: "var(--accent)" }} />
            </button>
            <button
              type="button"
              onClick={onDryRun}
              title="Dry-Run 预览全流程"
              className="p-1.5 rounded hover:bg-[var(--bg-hover)]"
            >
              <Terminal className="w-4 h-4" style={{ color: "var(--text-secondary)" }} />
            </button>
            <button
              type="button"
              onClick={onRunPipeline}
              title="一键运行未跳过步骤"
              className="p-1.5 rounded bg-[var(--accent)] text-white hover:opacity-90"
            >
              <Play className="w-4 h-4 fill-current" />
            </button>
          </div>
        ) : (
          <>
            <button type="button" onClick={onSyncChain} className="gmx-btn gmx-btn-sm w-full justify-start">
              <RefreshCw className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />
              联动同步上下游文件名
            </button>
            <button
              type="button"
              onClick={onDryRun}
              className="gmx-btn gmx-btn-sm w-full justify-start"
            >
              <Terminal className="w-3.5 h-3.5" style={{ color: "var(--text-secondary)" }} />
              Dry-Run 预览全流程
            </button>
            <button
              type="button"
              onClick={onRunPipeline}
              className="gmx-btn gmx-btn-sm gmx-btn-primary w-full justify-center"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              一键运行未跳过步骤
            </button>
          </>
        )}
      </div>
    </aside>
  );
};
