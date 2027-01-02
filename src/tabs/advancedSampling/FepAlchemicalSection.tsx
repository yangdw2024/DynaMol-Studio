import { FileText, FlaskConical, Play, Save } from "lucide-react";
import type { Language } from "../../types/gromacs";
import { clampLambdaState, getFepLambdaSchedule } from "./fepHelpers";
import type { FepConfig, FepLambdaPreset, FepMode, FepNeighborMode } from "./fepHelpers";

export interface FepAlchemicalSectionProps {
  lang: Language;
  config: FepConfig;
  activeKind: string;
  onChange: (next: FepConfig) => void;
  onGenerateFepMdp: () => void;
  onWriteBatchScript: () => void;
  onRunBar: () => void;
}

export function FepAlchemicalSection(props: FepAlchemicalSectionProps) {
  const { config, onChange } = props;
  const schedule = getFepLambdaSchedule(config.preset, config.mode);
  const activeIdx = clampLambdaState(config.initLambdaState, schedule.count);
  const patch = (partial: Partial<FepConfig>) => onChange({ ...config, ...partial });

  return (
    <div className="gmx-section space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-semibold flex items-center gap-2" style={{ color: "var(--text-primary)" }}>
          <FlaskConical className="w-4 h-4 shrink-0" style={{ color: "var(--accent)" }} />
          <span>
            {props.lang === "zh"
              ? "炼金术自由能微扰 (FEP / λ-Window) MDP 与 gmx bar 工作流"
              : "Alchemical Free-Energy Perturbation (FEP / λ-Window) & gmx bar"}
          </span>
        </div>
        <span
          className="px-2 py-0.5 rounded font-mono text-[11px]"
          style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent)" }}
        >
          {schedule.count} 个 λ 窗口 · λ[{activeIdx}] (q={schedule.coulLambdas[activeIdx].toFixed(2)}, vdw=
          {schedule.vdwLambdas[activeIdx].toFixed(2)})
        </span>
      </div>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(135px,1fr))] gap-2.5">
        <label className="space-y-1">
          <span className="gmx-label">FEP 模式</span>
          <select
            value={config.mode}
            onChange={(e) => patch({ mode: e.target.value as FepMode })}
            className="gmx-select font-mono"
          >
            <option value="solvation_decouple">solvation_decouple (解偶联)</option>
            <option value="relative_fep">relative_fep (相对突变 A→B)</option>
          </select>
        </label>
        <label className="space-y-1">
          <span className="gmx-label">λ 窗口调度预设</span>
          <select
            value={config.preset}
            onChange={(e) => {
              const nextPreset = e.target.value as FepLambdaPreset;
              const nextSched = getFepLambdaSchedule(nextPreset, config.mode);
              patch({
                preset: nextPreset,
                initLambdaState: clampLambdaState(config.initLambdaState, nextSched.count),
              });
            }}
            className="gmx-select font-mono"
          >
            <option value="staged_21">staged_21 (经典 21 窗)</option>
            <option value="standard_11">standard_11 (快速 11 窗)</option>
            <option value="dense_31">dense_31 (高重叠 31 窗)</option>
          </select>
        </label>
        {config.mode === "solvation_decouple" && (
          <label className="space-y-1">
            <span className="gmx-label">偶联分子 (couple-moltype)</span>
            <input
              value={config.coupleMoltype}
              onChange={(e) => patch({ coupleMoltype: e.target.value })}
              className="gmx-input font-mono"
            />
          </label>
        )}
        <label className="space-y-1">
          <span className="gmx-label">当前 λ 索引 (0..{schedule.count - 1})</span>
          <input
            type="number"
            min={0}
            max={schedule.count - 1}
            value={activeIdx}
            onChange={(e) =>
              patch({ initLambdaState: clampLambdaState(Number(e.target.value), schedule.count) })
            }
            className="gmx-input font-mono"
          />
        </label>
        <label className="space-y-1">
          <span className="gmx-label">软核 sc-alpha / sc-sigma</span>
          <div className="flex gap-1">
            <input
              type="number"
              step={0.05}
              min={0}
              value={config.scAlpha}
              onChange={(e) => patch({ scAlpha: Number(e.target.value) })}
              className="gmx-input font-mono"
              title="sc-alpha"
            />
            <input
              type="number"
              step={0.05}
              min={0.05}
              value={config.scSigma}
              onChange={(e) => patch({ scSigma: Number(e.target.value) })}
              className="gmx-input font-mono"
              title="sc-sigma (nm)"
            />
          </div>
        </label>
      </div>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(135px,1fr))] gap-2.5">
        <label className="space-y-1">
          <span className="gmx-label">邻近态评估 (MBAR / BAR)</span>
          <select
            value={config.calcLambdaNeighbors}
            onChange={(e) => patch({ calcLambdaNeighbors: Number(e.target.value) as FepNeighborMode })}
            className="gmx-select font-mono"
          >
            <option value={-1}>-1 (全态 MBAR 矩阵)</option>
            <option value={1}>1 (仅相邻 BAR)</option>
          </select>
        </label>
        <label className="space-y-1">
          <span className="gmx-label">单窗步数 (nsteps)</span>
          <input
            type="number"
            step={250000}
            value={config.nsteps}
            onChange={(e) => patch({ nsteps: Number(e.target.value) })}
            className="gmx-input font-mono"
          />
        </label>
        <label className="space-y-1">
          <span className="gmx-label">dH/dλ 间隔 (nstdhdl)</span>
          <input
            type="number"
            min={10}
            step={50}
            value={config.nstdhdl}
            onChange={(e) => patch({ nstdhdl: Number(e.target.value) })}
            className="gmx-input font-mono"
          />
        </label>
        <label className="space-y-1">
          <span className="gmx-label">BAR 平衡丢弃 (ps)</span>
          <input
            type="number"
            min={0}
            step={50}
            value={config.barBeginPs}
            onChange={(e) => patch({ barBeginPs: Number(e.target.value) })}
            className="gmx-input font-mono"
          />
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <button
          type="button"
          onClick={props.onGenerateFepMdp}
          className="gmx-btn gmx-btn-sm font-mono"
          style={
            props.activeKind === "fep_window"
              ? { backgroundColor: "var(--accent-soft)", borderColor: "var(--accent)", color: "var(--accent)" }
              : undefined
          }
        >
          <FileText className="w-3.5 h-3.5" />
          生成 FEP 窗口 (fep_lambda.mdp)
        </button>
        <button type="button" onClick={props.onWriteBatchScript} className="gmx-btn gmx-btn-sm">
          <Save className="w-3.5 h-3.5" style={{ color: "var(--ok)" }} />
          写入批处理脚本 (run_fep_windows.sh)
        </button>
        <button type="button" onClick={props.onRunBar} className="gmx-btn gmx-btn-sm gmx-btn-primary">
          <Play className="w-3.5 h-3.5" />
          运行 gmx bar 计算 ΔG
        </button>
      </div>
    </div>
  );
}
