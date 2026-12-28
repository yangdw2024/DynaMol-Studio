import React from "react";
import { FileCode2, LayoutGrid, Terminal } from "lucide-react";
import type { WorkspaceOverview } from "../types/gromacs";
import { isTauriRuntime, type JobSnapshot } from "../services/tauriBridge";
import type { PanelId, PresetId } from "./dockPresets";

interface StudioFooterProps {
  isRunning: boolean;
  job: JobSnapshot | null;
  overview: WorkspaceOverview | null;
  noticeExpanded: boolean;
  activePreset: PresetId;
  onToggleNotice: () => void;
  onCloseNotice: () => void;
  onOpenPanel: (id: PanelId) => void;
  onResetPreset: (preset: PresetId) => void;
}

export const StudioFooter: React.FC<StudioFooterProps> = ({
  isRunning,
  job,
  overview,
  noticeExpanded,
  activePreset,
  onToggleNotice,
  onCloseNotice,
  onOpenPanel,
  onResetPreset,
}) => {
  return (
    <>
      {noticeExpanded && (
        <div
          className="shrink-0 px-3 py-2 text-[11px] flex flex-wrap items-center justify-between gap-2"
          style={{
            backgroundColor: "var(--bg-panel)",
            borderTop: "1px solid var(--border-subtle)",
            color: "var(--text-secondary)",
          }}
        >
          <span>
            <strong>能力边界提示：</strong>
            {isTauriRuntime()
              ? "当前为桌面端运行时，退出码 0 仅表示进程成功结束，不代表力场/系综/收敛科学校验已通过；请结合 .gro/.log 与平衡判据核查。"
              : "当前为浏览器预览模式（使用示例数据展示 UI），真实 GROMACS / DynaMol 计算请在桌面端或无头守护进程下执行。"}
            {" · "}默认 <code>-maxwarn 0</code>{" · "}区分「回滚（恢复 .bak）」与「复用（载入已有 .xvg/.gro）」。
          </span>
          <button
            type="button"
            onClick={onCloseNotice}
            className="hover:underline shrink-0"
            style={{ color: "var(--accent)" }}
          >
            收起
          </button>
        </div>
      )}

      <footer
        className="h-6 shrink-0 px-3 flex items-center justify-between text-[11px] font-mono"
        style={{
          backgroundColor: "var(--bg-subtle)",
          borderTop: "1px solid var(--border-subtle)",
          color: "var(--text-muted)",
        }}
      >
        <div className="flex items-center gap-3 truncate">
          <span>
            状态:{" "}
            <strong style={{ color: isRunning ? "var(--accent)" : "var(--ok)" }}>
              {isRunning
                ? `运行中 (step=${job?.latest_step ?? "…"})`
                : isTauriRuntime()
                ? "桌面引擎就绪"
                : "浏览器预览"}
            </strong>
          </span>
          <span>
            文件: .gro({overview?.gro_files?.length ?? 0}) · .xvg(
            {overview?.xvg_files?.length ?? 0}) · .mdp({overview?.mdp_files?.length ?? 0})
          </span>
          <button
            type="button"
            onClick={onToggleNotice}
            className="hover:underline shrink-0"
            style={{ color: "var(--text-secondary)" }}
          >
            {noticeExpanded ? "隐藏边界提示" : "科学边界提示 ▾"}
          </button>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => onOpenPanel("terminal")}
            className="hover:underline flex items-center gap-1"
          >
            <Terminal className="w-3 h-3" />
            终端
          </button>
          <button
            type="button"
            onClick={() => onOpenPanel("omni")}
            className="hover:underline flex items-center gap-1"
          >
            <Terminal className="w-3 h-3" />
            全命令库
          </button>
          <button
            type="button"
            onClick={() => onOpenPanel("editor")}
            className="hover:underline flex items-center gap-1"
          >
            <FileCode2 className="w-3 h-3" />
            编辑器
          </button>
          <button
            type="button"
            onClick={() => onResetPreset(activePreset)}
            className="hover:underline flex items-center gap-1"
            title="重置当前布局预设"
          >
            <LayoutGrid className="w-3 h-3" />
            重置布局
          </button>
        </div>
      </footer>
    </>
  );
};
