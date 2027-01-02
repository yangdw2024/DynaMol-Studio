import React from "react";
import { CheckCircle2, Copy, Download, ShieldAlert, X } from "lucide-react";
import type { EquilibrationQcReport, QcMetricStatus, QcOverallVerdict } from "./equilibrationQc";

interface EquilibrationQcCardProps {
  report: EquilibrationQcReport;
  onCopyMarkdown: () => void;
  onExportMarkdown: () => void;
  onClose: () => void;
}

function verdictMeta(v: QcOverallVerdict): { label: string; color: string; bg: string } {
  if (v === "converged") return { label: "已收敛 (PASS)", color: "var(--ok)", bg: "var(--ok-soft)" };
  if (v === "equilibrating") return { label: "平衡中 (WARN)", color: "var(--warn)", bg: "var(--warn-soft)" };
  if (v === "unconverged") return { label: "未收敛 (FAIL)", color: "var(--danger)", bg: "var(--danger-soft)" };
  return { label: "样本不足", color: "var(--text-muted)", bg: "var(--bg-subtle)" };
}

function rowStatusColor(s: QcMetricStatus): string {
  if (s === "pass") return "var(--ok)";
  if (s === "warn") return "var(--warn)";
  if (s === "fail") return "var(--danger)";
  return "var(--text-muted)";
}

/** Block-averaged equilibration convergence matrix & Markdown QC report exporter. */
export const EquilibrationQcCard: React.FC<EquilibrationQcCardProps> = ({
  report,
  onCopyMarkdown,
  onExportMarkdown,
  onClose,
}) => {
  const badge = verdictMeta(report.overallVerdict);

  return (
    <div
      className="rounded-lg overflow-hidden text-[11px]"
      style={{ backgroundColor: "var(--bg-panel)", border: "1px solid var(--border-subtle)" }}
    >
      <div
        className="px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2"
        style={{ backgroundColor: "var(--bg-subtle)", borderBottom: "1px solid var(--border-subtle)" }}
      >
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 font-semibold" style={{ color: "var(--text-primary)" }}>
            {report.overallVerdict === "converged" ? (
              <CheckCircle2 className="w-3.5 h-3.5" style={{ color: "var(--ok)" }} />
            ) : (
              <ShieldAlert className="w-3.5 h-3.5" style={{ color: badge.color }} />
            )}
            平衡收敛诊断矩阵
          </span>
          <span
            className="px-2 py-0.5 rounded font-mono text-[10.5px] font-semibold"
            style={{ backgroundColor: badge.bg, color: badge.color }}
          >
            {badge.label}
          </span>
          <span className="font-mono text-[10.5px]" style={{ color: "var(--text-muted)" }}>
            窗口跨度 {report.timeSpanPs.toFixed(1)} ps ({report.passCount}✓ / {report.warnCount}! / {report.failCount}✕)
          </span>
        </div>

        <div className="flex items-center gap-1">
          <button type="button" onClick={onCopyMarkdown} className="gmx-btn gmx-btn-sm px-2 py-0.5 text-[10.5px]">
            <Copy className="w-3 h-3" />
            复制 MD
          </button>
          <button type="button" onClick={onExportMarkdown} className="gmx-btn gmx-btn-sm px-2 py-0.5 text-[10.5px]">
            <Download className="w-3 h-3" />
            导出 QC (.md)
          </button>
          <button type="button" onClick={onClose} className="gmx-btn gmx-btn-sm px-1.5 py-0.5" title="收起诊断矩阵">
            <X className="w-3 h-3" />
          </button>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse font-mono text-[10.5px]">
          <thead>
            <tr style={{ borderBottom: "1px solid var(--border-subtle)", color: "var(--text-muted)" }}>
              <th className="py-1 px-2.5 font-medium">物理量</th>
              <th className="py-1 px-2 font-medium text-right">末段均值 ± Block SEM</th>
              <th className="py-1 px-2 font-medium text-right">半程漂移</th>
              <th className="py-1 px-2 font-medium text-right">线性斜率 (/ns)</th>
              <th className="py-1 px-2.5 font-medium">判定说明</th>
            </tr>
          </thead>
          <tbody>
            {report.rows.map((r) => (
              <tr key={r.metric} style={{ borderBottom: "1px solid var(--border-subtle)" }}>
                <td className="py-1 px-2.5 font-semibold" style={{ color: "var(--text-primary)" }}>
                  {r.label}
                </td>
                <td className="py-1 px-2 text-right" style={{ color: "var(--text-primary)" }}>
                  {r.status === "insufficient"
                    ? "—"
                    : `${r.secondHalfMean.toFixed(2)} ± ${r.blockSem.toFixed(2)} ${r.unit}`}
                </td>
                <td className="py-1 px-2 text-right" style={{ color: "var(--text-secondary)" }}>
                  {r.status === "insufficient" ? "—" : `${r.halfShift >= 0 ? "+" : ""}${r.halfShift.toFixed(2)}`}
                </td>
                <td className="py-1 px-2 text-right" style={{ color: "var(--text-secondary)" }}>
                  {r.status === "insufficient" ? "—" : `${r.driftPerNs >= 0 ? "+" : ""}${r.driftPerNs.toFixed(2)}`}
                </td>
                <td className="py-1 px-2.5 font-medium" style={{ color: rowStatusColor(r.status) }}>
                  {r.reason}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
