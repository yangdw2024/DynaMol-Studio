import React from "react";
import { CheckCircle2, Wrench, Zap } from "lucide-react";
import type { MdpAuditReport } from "../../types/gromacs";
import { formatRecommendedMdrunCommand } from "./hardwareTunerHelpers";

interface MdpDoctorSectionProps {
  mdpFiles: string[];
  selectedMdpFile: string;
  mdpInput: string;
  onMdpInputChange: (value: string) => void;
  audit: MdpAuditReport | null;
  cudaGraphEnvPrefix: string;
  onLoadWorkspaceMdp: (file: string) => void;
  onApplyPatchedMdp: () => void;
  onOpenEditorFile: (file: string) => void;
}

export const MdpDoctorSection: React.FC<MdpDoctorSectionProps> = ({
  mdpFiles,
  selectedMdpFile,
  mdpInput,
  onMdpInputChange,
  audit,
  cudaGraphEnvPrefix,
  onLoadWorkspaceMdp,
  onApplyPatchedMdp,
  onOpenEditorFile,
}) => (
  <div className="gmx-section space-y-2.5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="font-semibold flex items-center gap-1.5">
        <Wrench className="w-4 h-4" style={{ color: "var(--accent)" }} />
        <span>MDP 隐形 CPU-GPU 同步杀手扫描器 (热力学等价无损提速)</span>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {mdpFiles.map((mf) => (
          <button
            key={mf}
            type="button"
            onClick={() => onLoadWorkspaceMdp(mf)}
            className="gmx-btn gmx-btn-sm font-mono text-[11px]"
          >
            载入 {mf}
          </button>
        ))}
      </div>
    </div>

    <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
      <div>
        <label className="gmx-label">待审查 .mdp 原文 ({selectedMdpFile})</label>
        <textarea
          rows={9}
          value={mdpInput}
          onChange={(e) => onMdpInputChange(e.target.value)}
          className="gmx-input font-mono text-[11px] w-full"
        />
      </div>
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="gmx-label mb-0">
            诊断阶段: <strong>{audit?.stage_detected ?? "—"}</strong> · 预计提速:{" "}
            <strong style={{ color: "var(--ok)" }}>{audit?.estimated_speedup_range ?? "1.0x"}</strong>
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onApplyPatchedMdp}
              className="gmx-btn gmx-btn-sm gmx-btn-primary"
            >
              <Zap className="w-3.5 h-3.5" />
              一键写回优化版 .mdp
            </button>
            <button
              type="button"
              onClick={() => onOpenEditorFile(selectedMdpFile)}
              className="gmx-btn gmx-btn-sm"
            >
              编辑器打开
            </button>
          </div>
        </div>

        <div className="space-y-1.5 max-h-44 overflow-y-auto">
          {audit && audit.findings.length === 0 && (
            <div className="p-2 rounded-lg flex items-center gap-1.5" style={{ color: "var(--ok)" }}>
              <CheckCircle2 className="w-4 h-4" />
              <span>当前 .mdp 未检出高频 CPU-GPU 同步陷阱，可满血驻留 GPU。</span>
            </div>
          )}
          {audit?.findings.map((f) => (
            <div
              key={`${f.code}-${f.key}`}
              className="p-2 rounded-lg space-y-0.5"
              style={{ backgroundColor: "var(--bg-subtle)", border: "1px solid var(--border-subtle)" }}
            >
              <div className="font-semibold flex items-center justify-between">
                <span>
                  [{f.severity}] {f.key}: <code>{f.current_value}</code> →{" "}
                  <code style={{ color: "var(--ok)" }}>{f.recommended_value}</code>
                </span>
                <span className="font-mono text-[10px]" style={{ color: "var(--text-muted)" }}>
                  {f.code}
                </span>
              </div>
              <p className="text-[11px]" style={{ color: "var(--text-secondary)" }}>
                {f.rationale}
              </p>
            </div>
          ))}
        </div>

        {audit && (
          <div className="p-2 rounded font-mono text-[10.5px]" style={{ backgroundColor: "var(--bg-subtle)" }}>
            推荐 mdrun 参数: {formatRecommendedMdrunCommand(audit, cudaGraphEnvPrefix)}
          </div>
        )}
      </div>
    </div>
  </div>
);
