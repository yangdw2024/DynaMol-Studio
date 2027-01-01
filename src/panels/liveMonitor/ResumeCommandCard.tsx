import React from "react";
import { Check, Copy } from "lucide-react";
import type { CommandSpec } from "../../types/gromacs";

interface ResumeCommandCardProps {
  resumePreview: CommandSpec;
  copiedCmd: boolean;
  onCopy: () => void;
  onConfirmExecute?: () => void;
  onClose: () => void;
}

export const ResumeCommandCard: React.FC<ResumeCommandCardProps> = ({
  resumePreview,
  copiedCmd,
  onCopy,
  onConfirmExecute,
  onClose,
}) => {
  return (
    <div
      className="rounded-lg p-2.5 space-y-2"
      style={{
        backgroundColor: "var(--bg-panel)",
        border: "1px solid var(--accent-border)",
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold text-[11px]" style={{ color: "var(--accent)" }}>
          断点续跑命令预览（须人工确认后再执行）
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onCopy}
            className="gmx-btn gmx-btn-sm h-[24px] text-[10.5px]"
          >
            {copiedCmd ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
            复制
          </button>
          {onConfirmExecute && (
            <button
              type="button"
              onClick={onConfirmExecute}
              className="gmx-btn gmx-btn-sm gmx-btn-primary h-[24px] text-[10.5px]"
            >
              确认执行续跑
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="gmx-btn gmx-btn-sm h-[24px] text-[10.5px]"
          >
            关闭
          </button>
        </div>
      </div>
      <pre
        className="font-mono text-[11px] px-2.5 py-1.5 rounded overflow-x-auto"
        style={{ backgroundColor: "var(--bg-code)", color: "var(--text-primary)" }}
      >
        {resumePreview.program} {resumePreview.args.join(" ")}
      </pre>
    </div>
  );
};
