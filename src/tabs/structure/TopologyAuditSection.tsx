import React from "react";
import { FileCheck2 } from "lucide-react";
import type { TopologyPreflightReport } from "../../types/gromacs";
import { FilePathInput } from "../../components/FilePathInput";

interface TopologyAuditSectionProps {
  workDir: string;
  auditTop: string;
  auditStruct: string;
  definesText: string;
  report: TopologyPreflightReport | null;
  errMsg: string | null;
  onAuditTopChange: (v: string) => void;
  onAuditStructChange: (v: string) => void;
  onDefinesTextChange: (v: string) => void;
  onRunAudit: () => void;
}

export const TopologyAuditSection: React.FC<TopologyAuditSectionProps> = ({
  workDir,
  auditTop,
  auditStruct,
  definesText,
  report,
  errMsg,
  onAuditTopChange,
  onAuditStructChange,
  onDefinesTextChange,
  onRunAudit,
}) => (
  <div className="gmx-section space-y-3">
    <div className="font-semibold text-sm flex items-center gap-2">
      <FileCheck2 className="w-4 h-4" style={{ color: "var(--accent)" }} />
      <span>纯 Rust 拓扑预检与净电荷/抗衡离子审计 (#include / #ifdef / [ atomtypes ] / .gro 原子数配平)</span>
    </div>
    <div className="space-y-2.5 text-xs">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(170px,1fr))] gap-2.5 items-end">
        <FilePathInput
          label="主拓扑 (.top)"
          value={auditTop}
          onChange={onAuditTopChange}
          extensions={["top"]}
          workDir={workDir}
        />
        <FilePathInput
          label="对照结构 (.gro / .pdb，可选)"
          value={auditStruct}
          onChange={onAuditStructChange}
          extensions={["gro", "pdb"]}
          workDir={workDir}
        />
        <label className="space-y-1">
          <span className="gmx-label">预编译宏 (#define / -D)</span>
          <input
            value={definesText}
            onChange={(e) => onDefinesTextChange(e.target.value)}
            placeholder="如 POSRES FLEXIBLE"
            className="gmx-input font-mono"
          />
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={onRunAudit} className="gmx-btn gmx-btn-primary">
          <FileCheck2 className="w-3.5 h-3.5" />
          一键执行拓扑预编译与净电荷配平审计
        </button>
      </div>
      {errMsg && (
        <div
          className="p-2.5 rounded-lg font-mono text-[11px]"
          style={{ backgroundColor: "var(--danger-soft)", color: "var(--danger)" }}
        >
          {errMsg}
        </div>
      )}
      {report && (
        <div
          className="p-3 rounded-lg font-mono text-[11px] space-y-1.5"
          style={{
            backgroundColor: report.passed ? "var(--ok-soft)" : "var(--warn-soft)",
            border: `1px solid ${report.passed ? "var(--ok)" : "var(--warn)"}`,
          }}
        >
          <div className="font-semibold flex flex-wrap items-center gap-3">
            <span style={{ color: report.passed ? "var(--ok)" : "var(--warn)" }}>
              [{report.passed ? "PASS" : "CHECK"}] {report.top_file}
            </span>
            <span>
              拓扑展开原子: <strong>{report.total_topology_atoms}</strong>
              {report.structure_atoms !== null ? ` / 结构原子: ${report.structure_atoms}` : ""}
            </span>
            <span>
              净电荷:{" "}
              <strong>
                {report.net_charge_e >= 0
                  ? `+${report.net_charge_e.toFixed(4)}`
                  : report.net_charge_e.toFixed(4)}{" "}
                e
              </strong>
            </span>
            <span>
              [ atomtypes ] 顺序: <strong>{report.directive_order_ok ? "合法" : "乱序风险"}</strong> (
              {report.defined_atomtypes_count} 类)
            </span>
          </div>
          {report.molecule_summaries.length > 0 && (
            <div style={{ color: "var(--text-secondary)" }}>
              组分明细:{" "}
              {report.molecule_summaries
                .map(
                  (m) =>
                    `${m.name} × ${m.count} (${m.subtotal_atoms} atoms, ${m.subtotal_charge_e >= 0 ? "+" : ""}${m.subtotal_charge_e.toFixed(3)} e)`
                )
                .join(" · ")}
            </div>
          )}
          {report.counter_ion_hint && (
            <div style={{ color: "var(--warn)" }}>⚡ {report.counter_ion_hint}</div>
          )}
          {report.warnings.map((w, i) => (
            <div key={i} style={{ color: "var(--danger)" }}>
              • {w}
            </div>
          ))}
        </div>
      )}
    </div>
  </div>
);
