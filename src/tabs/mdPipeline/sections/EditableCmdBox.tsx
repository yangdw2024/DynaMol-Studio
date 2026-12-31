import React from "react";
import { Copy, Play, RotateCcw, Terminal } from "lucide-react";
import type { CommandSpec } from "../../../types/gromacs";
import { formatCmdPreview, resolveActiveSpecs } from "../commandBuilders";

export interface EditableCmdBoxProps {
  stageKey: string;
  defaultSpecs: CommandSpec[];
  titleLabel?: string;
  gmxBin: string;
  editedText?: string;
  onChange: (text: string) => void;
  onClear: () => void;
  onExecute: (specs: CommandSpec[]) => void;
  onLog: (stream: "stdout" | "stderr" | "system", text: string) => void;
}

/** Shared live command preview / edit / execute bar reused across pipeline steps. */
export const EditableCmdBox: React.FC<EditableCmdBoxProps> = ({
  stageKey,
  defaultSpecs,
  titleLabel,
  gmxBin,
  editedText,
  onChange,
  onClear,
  onExecute,
  onLog,
}) => {
  const defaultText = defaultSpecs.map(formatCmdPreview).join("\n");
  const currentText = editedText !== undefined ? editedText : defaultText;
  const isCustomized = editedText !== undefined && editedText !== defaultText;
  const activeSpecs = resolveActiveSpecs(stageKey, defaultSpecs, editedText, gmxBin);

  return (
    <div
      className="rounded-xl p-3 font-mono text-[11.5px] space-y-2 transition"
      style={{
        backgroundColor: "var(--bg-code)",
        border: isCustomized ? "1px solid var(--accent)" : "1px solid var(--border-subtle)",
        boxShadow: isCustomized ? "0 0 0 1px var(--accent-border)" : "none",
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex items-center gap-2 font-sans font-medium">
          <Terminal className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />
          <span style={{ color: "var(--text-primary)" }}>实时命令行控制台 (支持自由手动更改)</span>
          <span
            className="text-[10px] px-1.5 py-0.5 rounded font-mono font-normal"
            style={{
              backgroundColor: isCustomized ? "var(--warn-soft)" : "var(--accent-soft)",
              color: isCustomized ? "var(--warn)" : "var(--accent)",
            }}
          >
            {isCustomized ? "● 已手动自定义" : "联动生成中"}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          {isCustomized && (
            <button
              type="button"
              onClick={onClear}
              title="清除手动输入，还原为表单自动联动生成的默认命令"
              className="gmx-btn gmx-btn-sm h-6 px-2 text-[11px]"
            >
              <RotateCcw className="w-3 h-3" />
              还原默认联动
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              navigator.clipboard?.writeText(currentText);
              onLog("system", `已复制 ${titleLabel || stageKey} 命令行至剪贴板`);
            }}
            className="gmx-btn gmx-btn-sm h-6 px-2 text-[11px]"
          >
            <Copy className="w-3 h-3" />
            复制
          </button>
        </div>
      </div>

      <div className="relative">
        <textarea
          value={currentText}
          onChange={(e) => onChange(e.target.value)}
          rows={Math.min(6, Math.max(2, currentText.split("\n").length))}
          placeholder="在此直接输入或编辑 GROMACS 命令..."
          className="w-full font-mono text-[11.5px] p-2.5 rounded-lg outline-none leading-relaxed transition resize-y"
          style={{
            backgroundColor: "var(--bg-panel)",
            color: "var(--text-primary)",
            border: "1px solid var(--border-strong)",
          }}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px]">
        <span className="font-mono text-[11px]" style={{ color: "var(--text-muted)" }}>
          💡 提示：可任意增减参数（如 -v, -maxwarn 1, -nb gpu, -nt 8），点击右侧直接运行修改后的命令
        </span>
        <button
          type="button"
          onClick={() => onExecute(activeSpecs)}
          className="gmx-btn gmx-btn-sm gmx-btn-primary ml-auto"
        >
          <Play className="w-3 h-3 fill-current" />
          立即执行此命令行
        </button>
      </div>
    </div>
  );
};
