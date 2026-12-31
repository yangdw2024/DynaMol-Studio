import React from "react";
import { CheckCircle2, FileJson, LineChart, RefreshCw, ShieldAlert, Sparkles } from "lucide-react";
import type { EquilibrationGateVerdict, OpvWorkflowTemplate } from "../../types/gromacs";
import type { DualEngineFormState } from "./dualEngineHelpers";

interface WorkflowGateSectionProps {
  gateHeading: string;
  form: DualEngineFormState;
  onPatch: (patch: Partial<DualEngineFormState>) => void;
  gateVerdict: EquilibrationGateVerdict | null;
  onCheckGate: () => void;
  onRunOpvPost: (task: "opv_analyze" | "opv_transport", dryOnly: boolean) => void;
  onBuildMolforgePipeline: () => void;
  csvFiles: string[];
  onOpenXvg: (file: string) => void;
  templates: OpvWorkflowTemplate[];
}

export const WorkflowGateSection: React.FC<WorkflowGateSectionProps> = ({
  gateHeading,
  form,
  onPatch,
  gateVerdict,
  onCheckGate,
  onRunOpvPost,
  onBuildMolforgePipeline,
  csvFiles,
  onOpenXvg,
  templates,
}) => {
  return (
    <div className="space-y-3">
      {/* Physical Equilibration Gatekeeper */}
      <div className="gmx-section space-y-2.5">
        <div className="font-semibold flex items-center gap-1.5">
          <CheckCircle2 className="w-4 h-4" style={{ color: "var(--ok)" }} />
          <span>{gateHeading}</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
          <div>
            <label className="gmx-label">待裁决阶段</label>
            <select
              value={form.gateStage}
              onChange={(e) => onPatch({ gateStage: e.target.value })}
              className="gmx-select"
            >
              <option value="em">EM 能量最小化</option>
              <option value="nvt">NVT 等容预热</option>
              <option value="npt">NPT 等压平衡</option>
              <option value="evaporation">SA 溶剂挥发成膜</option>
            </select>
          </div>
          <div>
            <label className="gmx-label">日志文件 (md.log / telemetry.jsonl)</label>
            <input
              value={form.gateLogFile}
              onChange={(e) => onPatch({ gateLogFile: e.target.value })}
              className="gmx-input font-mono"
            />
          </div>
          <div>
            <label className="gmx-label">目标温度 (K) / Fmax 上限</label>
            <div className="flex items-center gap-1.5">
              <input
                type="number"
                value={form.gateTargetTemp}
                onChange={(e) => onPatch({ gateTargetTemp: Number(e.target.value) || 300 })}
                className="gmx-input font-mono"
              />
              <input
                type="number"
                value={form.gateMaxFmax}
                onChange={(e) => onPatch({ gateMaxFmax: Number(e.target.value) || 1000 })}
                className="gmx-input font-mono"
              />
            </div>
          </div>
          <div className="flex items-end">
            <button
              type="button"
              onClick={onCheckGate}
              className="gmx-btn gmx-btn-sm gmx-btn-primary w-full justify-center"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              执行物理平衡裁决
            </button>
          </div>
        </div>

        {gateVerdict && (
          <div
            className="p-2.5 rounded-lg space-y-1.5"
            style={{
              backgroundColor: "var(--bg-subtle)",
              border: `1px solid ${gateVerdict.passed ? "var(--ok)" : "var(--danger, #dc2626)"}`,
            }}
          >
            <div className="font-semibold flex items-center gap-1.5">
              {gateVerdict.passed ? (
                <CheckCircle2 className="w-4 h-4" style={{ color: "var(--ok)" }} />
              ) : (
                <ShieldAlert className="w-4 h-4" style={{ color: "#dc2626" }} />
              )}
              <span>{gateVerdict.summary}</span>
            </div>
            {gateVerdict.checks.map((c) => (
              <div key={c} className="text-[11px]" style={{ color: "var(--ok)" }}>
                ✓ {c}
              </div>
            ))}
            {gateVerdict.blockers.map((b) => (
              <div key={b} className="text-[11px]" style={{ color: "#dc2626" }}>
                ✕ {b}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* DynaMol OPV Post-Processing -> ecofig.style.v1 */}
      <div className="gmx-section space-y-2.5">
        <div className="font-semibold flex items-center gap-1.5">
          <LineChart className="w-4 h-4" style={{ color: "var(--accent)" }} />
          <span>OPV 纳米形貌与电荷输运后处理 (直连 ecofig.style.v1 顶刊 2D 画布)</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <div>
            <label className="gmx-label">轨迹路径 (.dmtj / .xtc)</label>
            <input
              value={form.analysisTraj}
              onChange={(e) => onPatch({ analysisTraj: e.target.value })}
              className="gmx-input font-mono"
            />
          </div>
          <div>
            <label className="gmx-label">CalChem 耦合参数 (opv.qc_couplings.v1 JSON · 可选)</label>
            <input
              value={form.kmcCouplingJson}
              onChange={(e) => onPatch({ kmcCouplingJson: e.target.value })}
              placeholder="couplings_vij.json"
              className="gmx-input font-mono"
            />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onRunOpvPost("opv_analyze", false)}
            className="gmx-btn gmx-btn-sm gmx-btn-primary"
          >
            计算形貌 (ρ(z) / π-π g(r) / Herman P₂)
          </button>
          <button
            type="button"
            onClick={() => onRunOpvPost("opv_transport", false)}
            className="gmx-btn gmx-btn-sm"
          >
            计算输运 (相纯度 / KPM-TLT / ToF 光电流)
          </button>
          <button
            type="button"
            onClick={onBuildMolforgePipeline}
            className="gmx-btn gmx-btn-sm"
            title="自动串联 MolForge bundle.json + opv.qc_couplings.v1 → DynaMol MD → 形貌分析 → KPM-TLT 迁移率预测"
          >
            <FileJson className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />
            一键预览 MolForge → DynaMol 全链路流水线
          </button>
          {csvFiles.map((cf) => (
            <button
              key={cf}
              type="button"
              onClick={() => onOpenXvg(cf)}
              className="gmx-btn gmx-btn-sm font-mono text-[11px]"
            >
              <Sparkles className="w-3 h-3" style={{ color: "var(--accent)" }} />
              出图: {cf}
            </button>
          ))}
        </div>
      </div>

      {/* 3 Reproducible Vertical OPV Workflow Templates */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-2.5">
        {templates.map((tpl) => (
          <div key={tpl.id} className="gmx-section space-y-1.5">
            <div className="font-semibold" style={{ color: "var(--accent)" }}>
              {tpl.title}
            </div>
            <p className="text-[11px]" style={{ color: "var(--text-secondary)" }}>
              {tpl.scenario}
            </p>
            <div className="space-y-0.5 pt-1 text-[11px]">
              {tpl.stages.map((st) => (
                <div key={st}>• {st}</div>
              ))}
            </div>
            <div className="pt-1 text-[10.5px]" style={{ color: "var(--text-muted)" }}>
              门禁: {tpl.gate_criteria.join(" · ")}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
