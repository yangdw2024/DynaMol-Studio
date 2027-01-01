import React from "react";
import type { MmpbsaResultSummary } from "../../types/gromacs";
import { formatDeltaTotalBadge, isTotalEnergyComponent } from "./mmpbsaHelpers";

interface MmpbsaResultsPanelProps {
  mmpbsaIn: string;
  resultSummary: MmpbsaResultSummary | null;
}

export const MmpbsaResultsPanel: React.FC<MmpbsaResultsPanelProps> = ({
  mmpbsaIn,
  resultSummary,
}) => {
  const totalBadge = resultSummary
    ? formatDeltaTotalBadge(resultSummary.delta_total, resultSummary.delta_total_sem)
    : null;

  return (
    <>
      {mmpbsaIn && (
        <pre
          className="rounded-xl p-4 font-mono text-[11px] overflow-x-auto"
          style={{
            backgroundColor: "var(--bg-code)",
            border: "1px solid var(--border-subtle)",
            color: "var(--text-primary)",
          }}
        >
          {mmpbsaIn}
        </pre>
      )}

      {resultSummary && (
        <div className="gmx-section space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold" style={{ color: "var(--text-primary)" }}>
              结合自由能热力学分项汇总 ({resultSummary.source_path})
            </span>
            {totalBadge && (
              <span
                className="px-2.5 py-0.5 rounded-md font-mono font-semibold"
                style={{
                  backgroundColor: "var(--ok-soft)",
                  color: "var(--ok)",
                }}
              >
                {totalBadge}
              </span>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full font-mono text-[11.5px] border-collapse">
              <thead>
                <tr
                  style={{
                    borderTop: "1.8px solid var(--text-primary)",
                    borderBottom: "1px solid var(--border-strong)",
                    color: "var(--text-secondary)",
                  }}
                >
                  <th className="py-1.5 px-2 text-left">Energy Component</th>
                  <th className="py-1.5 px-2 text-right">Average</th>
                  <th className="py-1.5 px-2 text-right">SD</th>
                  <th className="py-1.5 px-2 text-right">SEM</th>
                </tr>
              </thead>
              <tbody>
                {resultSummary.terms.map((t, idx) => {
                  const isTotal = isTotalEnergyComponent(t.component);
                  return (
                    <tr
                      key={idx}
                      style={{
                        borderBottom:
                          idx === resultSummary.terms.length - 1
                            ? "1.8px solid var(--text-primary)"
                            : "1px solid var(--border-subtle)",
                        fontWeight: isTotal ? 700 : 400,
                        color: isTotal ? "var(--accent)" : "var(--text-primary)",
                      }}
                    >
                      <td className="py-1.5 px-2">{t.component}</td>
                      <td className="py-1.5 px-2 text-right">{t.average.toFixed(2)}</td>
                      <td className="py-1.5 px-2 text-right">{t.sd.toFixed(2)}</td>
                      <td className="py-1.5 px-2 text-right">{t.sem.toFixed(2)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
};
