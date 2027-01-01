import React from "react";
import { Cpu, Flame, Play } from "lucide-react";
import type { DualConcurrencyPlan } from "../../types/gromacs";
import { normalizePositiveNumber } from "./hardwareTunerHelpers";

interface BenchmarkAndConcurrencySectionProps {
  dualTitle: string;
  benchGro: string;
  onBenchGroChange: (value: string) => void;
  benchTop: string;
  onBenchTopChange: (value: string) => void;
  benchDt: number;
  onBenchDtChange: (value: number) => void;
  onRun20psBenchmark: (execute: boolean) => void;
  dualDeffnmA: string;
  onDualDeffnmAChange: (value: string) => void;
  dualDeffnmB: string;
  onDualDeffnmBChange: (value: string) => void;
  singleJobVramMib: number;
  onSingleJobVramMibChange: (value: number) => void;
  dualPlan: DualConcurrencyPlan | null;
  onComputeDualConcurrency: () => void;
  onPreviewDualCommands: () => void;
}

export const BenchmarkAndConcurrencySection: React.FC<BenchmarkAndConcurrencySectionProps> = ({
  dualTitle,
  benchGro,
  onBenchGroChange,
  benchTop,
  onBenchTopChange,
  benchDt,
  onBenchDtChange,
  onRun20psBenchmark,
  dualDeffnmA,
  onDualDeffnmAChange,
  dualDeffnmB,
  onDualDeffnmBChange,
  singleJobVramMib,
  onSingleJobVramMibChange,
  dualPlan,
  onComputeDualConcurrency,
  onPreviewDualCommands,
}) => (
  <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
    <div className="gmx-section space-y-2.5">
      <div className="font-semibold flex items-center gap-1.5">
        <Flame className="w-4 h-4" style={{ color: "var(--accent)" }} />
        <span>长跑前必做：20 ps 自动微基准 (Sync-Tuned vs CUDA Graph)</span>
      </div>
      <div className="grid grid-cols-3 gap-2">
        <div>
          <label className="gmx-label">结构 (.gro)</label>
          <input value={benchGro} onChange={(e) => onBenchGroChange(e.target.value)} className="gmx-input font-mono" />
        </div>
        <div>
          <label className="gmx-label">拓扑 (.top)</label>
          <input value={benchTop} onChange={(e) => onBenchTopChange(e.target.value)} className="gmx-input font-mono" />
        </div>
        <div>
          <label className="gmx-label">步长 dt (ps)</label>
          <input
            type="number"
            step={0.001}
            value={benchDt}
            onChange={(e) => onBenchDtChange(normalizePositiveNumber(Number(e.target.value), 0.002))}
            className="gmx-input font-mono"
          />
        </div>
      </div>
      <div className="flex items-center gap-2">
        <button type="button" onClick={() => onRun20psBenchmark(false)} className="gmx-btn gmx-btn-sm">
          预览 20 ps 基准命令
        </button>
        <button type="button" onClick={() => onRun20psBenchmark(true)} className="gmx-btn gmx-btn-sm gmx-btn-primary">
          <Play className="w-3.5 h-3.5" />
          一键实测 20 ps 微基准
        </button>
      </div>
    </div>

    <div className="gmx-section space-y-2.5">
      <div className="font-semibold flex items-center gap-1.5">
        <Cpu className="w-4 h-4" style={{ color: "var(--accent)" }} />
        <span>{dualTitle}</span>
      </div>
      <div className="grid grid-cols-3 gap-2">
        <div>
          <label className="gmx-label">作业 A (deffnm)</label>
          <input value={dualDeffnmA} onChange={(e) => onDualDeffnmAChange(e.target.value)} className="gmx-input font-mono" />
        </div>
        <div>
          <label className="gmx-label">作业 B (deffnm)</label>
          <input value={dualDeffnmB} onChange={(e) => onDualDeffnmBChange(e.target.value)} className="gmx-input font-mono" />
        </div>
        <div>
          <label className="gmx-label">单作业显存 (MiB)</label>
          <input
            type="number"
            value={singleJobVramMib}
            onChange={(e) => onSingleJobVramMibChange(normalizePositiveNumber(Number(e.target.value), 1500))}
            className="gmx-input font-mono"
          />
        </div>
      </div>
      <div className="flex items-center gap-2">
        <button type="button" onClick={onComputeDualConcurrency} className="gmx-btn gmx-btn-sm gmx-btn-primary">
          校验护栏并生成双并发命令
        </button>
        {dualPlan && (
          <button type="button" onClick={onPreviewDualCommands} className="gmx-btn gmx-btn-sm">
            发送双命令至终端预览
          </button>
        )}
      </div>
      {dualPlan && (
        <div
          className="p-2 rounded text-[11px]"
          style={{
            backgroundColor: "var(--bg-subtle)",
            color: dualPlan.safe_to_run_dual ? "var(--ok)" : "#dc2626",
          }}
        >
          {dualPlan.guard_reason}
        </div>
      )}
    </div>
  </div>
);
