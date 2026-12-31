import React from "react";
import { Check, Copy } from "lucide-react";

interface PromptHandoffSectionProps {
  xvgStatsInput: string;
  userQuestion: string;
  readyPrompt: string;
  promptCopied: boolean;
  pastedReply: string;
  onChangeXvgStatsInput: (val: string) => void;
  onChangeUserQuestion: (val: string) => void;
  onCopyPrompt: () => void;
  onChangePastedReply: (val: string) => void;
}

export const PromptHandoffSection: React.FC<PromptHandoffSectionProps> = ({
  xvgStatsInput,
  userQuestion,
  readyPrompt,
  promptCopied,
  pastedReply,
  onChangeXvgStatsInput,
  onChangeUserQuestion,
  onCopyPrompt,
  onChangePastedReply,
}) => {
  return (
    <div className="space-y-3">
      <div className="gmx-section space-y-2.5">
        <div className="text-[11px]" style={{ color: "var(--text-secondary)" }}>
          零 Key 默认模式：自动脱敏打包 <code>simulation_manifest.json</code>、
          <code>md.log</code> 遥测摘要、XVG 统计区间与运行环境版本（严禁包含宿主用户名或密钥）。复制到任意大模型对话后，可将回复粘贴回下方存档导出。
        </div>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(220px,1fr))] gap-2.5">
          <label className="space-y-1">
            <span className="gmx-label">补充 XVG 统计 (Mean / SD / Min / Max，可选)</span>
            <textarea
              rows={2}
              value={xvgStatsInput}
              onChange={(e) => onChangeXvgStatsInput(e.target.value)}
              placeholder="例如 Backbone RMSD: Mean=0.24 nm, SD=0.03, Min=0.11, Max=0.31"
              className="w-full rounded-lg p-2 font-mono text-[11px]"
              style={{
                backgroundColor: "var(--bg-input)",
                border: "1px solid var(--border-strong)",
                color: "var(--text-primary)",
              }}
            />
          </label>
          <label className="space-y-1">
            <span className="gmx-label">补充问题 (可选)</span>
            <textarea
              rows={2}
              value={userQuestion}
              onChange={(e) => onChangeUserQuestion(e.target.value)}
              placeholder="例如 NPT 阶段密度偏低，是否需要延长平衡时间？"
              className="w-full rounded-lg p-2 text-[11px]"
              style={{
                backgroundColor: "var(--bg-input)",
                border: "1px solid var(--border-strong)",
                color: "var(--text-primary)",
              }}
            />
          </label>
        </div>

        {readyPrompt && (
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span
                className="font-semibold text-[11px]"
                style={{ color: "var(--text-secondary)" }}
              >
                已生成脱敏诊断提示词 (Markdown)
              </span>
              <button
                type="button"
                onClick={onCopyPrompt}
                className="gmx-btn gmx-btn-sm"
              >
                {promptCopied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                {promptCopied ? "已复制" : "复制 Prompt"}
              </button>
            </div>
            <pre
              className="rounded-lg p-3 font-mono text-[11px] max-h-56 overflow-auto whitespace-pre-wrap break-words"
              style={{
                backgroundColor: "var(--bg-code)",
                border: "1px solid var(--border-subtle)",
                color: "var(--text-primary)",
              }}
            >
              {readyPrompt}
            </pre>
          </div>
        )}

        <label className="block space-y-1">
          <span className="gmx-label">
            粘贴外部 AI 回复（纯文本安全展示与报告导出，不执行 HTML/脚本）
          </span>
          <textarea
            rows={4}
            value={pastedReply}
            onChange={(e) => onChangePastedReply(e.target.value)}
            placeholder="将外部大模型返回的诊断建议粘贴至此，然后点击「导出 Markdown 报告」。"
            className="w-full rounded-lg p-2.5 text-[11.5px]"
            style={{
              backgroundColor: "var(--bg-input)",
              border: "1px solid var(--border-strong)",
              color: "var(--text-primary)",
            }}
          />
        </label>
      </div>
    </div>
  );
};
