import React from "react";
import { Check, Play, ShieldCheck } from "lucide-react";
import type { CommandSpec, MdpDiffProposal } from "../../types/gromacs";
import { classifyDiffLineTone, type DiffLineTone } from "./mcpStudioHelpers";

interface PendingApprovalsSectionProps {
  pendingDiff: MdpDiffProposal | null;
  pendingAction: CommandSpec | null;
  busy: boolean;
  onApplyPendingDiff: () => void;
  onDismissPendingDiff: () => void;
  onExecuteCommands?: (cmds: CommandSpec[]) => void;
  onDismissPendingAction: () => void;
}

const DIFF_TONE_COLOR: Record<DiffLineTone, string> = {
  added: "var(--ok)",
  removed: "var(--danger)",
  hunk: "var(--accent)",
  context: "var(--text-primary)",
};

export const PendingApprovalsSection: React.FC<PendingApprovalsSectionProps> = ({
  pendingDiff,
  pendingAction,
  busy,
  onApplyPendingDiff,
  onDismissPendingDiff,
  onExecuteCommands,
  onDismissPendingAction,
}) => {
  return (
    <>
      {/* Pending HITL MDP Unified Diff — MUST be explicitly approved by human */}
      {pendingDiff && (
        <div
          className="rounded-xl p-3 space-y-2"
          style={{
            backgroundColor: "var(--bg-subtle)",
            border: "1px solid var(--accent-border)",
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span
              className="font-semibold flex items-center gap-1.5"
              style={{ color: "var(--accent)" }}
            >
              <ShieldCheck className="w-4 h-4" />
              MDP 参数 Unified Diff 补丁预览（HITL 人工确认）
            </span>
            <div className="flex items-center gap-1.5">
              {pendingDiff.has_changes && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={onApplyPendingDiff}
                  className="gmx-btn gmx-btn-sm gmx-btn-primary"
                >
                  <Check className="w-3 h-3" />
                  批准并写入（自动 .bak 备份）
                </button>
              )}
              <button
                type="button"
                onClick={onDismissPendingDiff}
                className="gmx-btn gmx-btn-sm"
              >
                忽略
              </button>
            </div>
          </div>
          <div className="text-[11px]" style={{ color: "var(--text-secondary)" }}>
            {pendingDiff.summary}
          </div>
          {pendingDiff.has_changes && (
            <pre
              className="font-mono text-[11px] px-3 py-2 rounded-lg max-h-56 overflow-auto whitespace-pre-wrap break-words"
              style={{ backgroundColor: "var(--bg-code)", color: "var(--text-primary)" }}
            >
              {pendingDiff.unified_diff.split("\n").map((line, idx) => (
                <div key={idx} style={{ color: DIFF_TONE_COLOR[classifyDiffLineTone(line)] }}>
                  {line}
                </div>
              ))}
            </pre>
          )}
        </div>
      )}

      {/* Pending Action Preview — MUST be explicitly confirmed by human */}
      {pendingAction && (
        <div
          className="rounded-xl p-3 space-y-2"
          style={{
            backgroundColor: "var(--bg-subtle)",
            border: "1px solid var(--accent-border)",
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span
              className="font-semibold flex items-center gap-1.5"
              style={{ color: "var(--accent)" }}
            >
              <ShieldCheck className="w-4 h-4" />
              AI 建议操作预览（须人工显式确认，绝不静默执行）
            </span>
            <div className="flex items-center gap-1.5">
              {onExecuteCommands && (
                <button
                  type="button"
                  onClick={() => {
                    onExecuteCommands([pendingAction]);
                    onDismissPendingAction();
                  }}
                  className="gmx-btn gmx-btn-sm gmx-btn-primary"
                >
                  <Play className="w-3 h-3" />
                  确认执行
                </button>
              )}
              <button
                type="button"
                onClick={onDismissPendingAction}
                className="gmx-btn gmx-btn-sm"
              >
                忽略
              </button>
            </div>
          </div>
          <pre
            className="font-mono text-[11px] px-3 py-2 rounded-lg overflow-x-auto"
            style={{ backgroundColor: "var(--bg-code)", color: "var(--text-primary)" }}
          >
            {pendingAction.program} {pendingAction.args.join(" ")}
          </pre>
        </div>
      )}
    </>
  );
};
