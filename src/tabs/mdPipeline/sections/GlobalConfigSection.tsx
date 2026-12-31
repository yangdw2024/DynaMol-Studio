import React from "react";
import { Sliders } from "lucide-react";
import { FilePathInput } from "../../../components/FilePathInput";
import type { MdPipelineSectionProps, MdPipelineState } from "../types";

/** Global engine/physics/GPU and topology-reuse / skip toggles. */
export const GlobalConfigSection: React.FC<MdPipelineSectionProps> = ({
  state,
  dispatch,
  workDir,
  overview,
}) => {
  const update = (patch: Partial<MdPipelineState>) => dispatch({ type: "update", patch });

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-sm font-semibold flex items-center gap-2">
          <Sliders className="w-4 h-4" style={{ color: "var(--accent)" }} />
          全局力场、跳过策略与计算硬件引擎
        </h2>
        <p className="text-xs mt-0.5" style={{ color: "var(--text-secondary)" }}>
          在此配置 GROMACS 路径、热力学默认参数、MPI/OpenMP 并行线程与拓扑复用策略
        </p>
      </div>

      <div className="gmx-section space-y-3">
        <div className="gmx-grid-2">
          <FilePathInput label="GROMACS 二进制路径 (gmx / gmx.exe)" value={state.gmxBin} onChange={(v) => update({ gmxBin: v })} extensions={["exe"]} workDir={workDir} />
          <div>
            <label className="gmx-label">安全 -maxwarn 阈值 (默认 0，超限触发审计)</label>
            <input type="number" min={0} max={10} value={state.maxwarn} onChange={(e) => update({ maxwarn: Number(e.target.value) })} className="gmx-input font-mono" />
          </div>
        </div>

        <div className="gmx-grid-4">
          <div>
            <label className="gmx-label">目标温度 (K)</label>
            <input type="number" value={state.tempK} onChange={(e) => update({ tempK: Number(e.target.value) })} className="gmx-input font-mono" />
          </div>
          <div>
            <label className="gmx-label">目标压力 (bar)</label>
            <input type="number" value={state.pressBar} onChange={(e) => update({ pressBar: Number(e.target.value) })} className="gmx-input font-mono" />
          </div>
          <div>
            <label className="gmx-label">步长 dt (ps)</label>
            <input type="number" step={0.001} value={state.dtPs} onChange={(e) => update({ dtPs: Number(e.target.value) })} className="gmx-input font-mono" />
          </div>
          <div>
            <label className="gmx-label">生产步数 ({((state.nsteps * state.dtPs) / 1000).toFixed(2)} ns)</label>
            <input type="number" value={state.nsteps} onChange={(e) => update({ nsteps: Number(e.target.value) })} className="gmx-input font-mono" />
          </div>
        </div>

        <div className="gmx-grid-4 items-end">
          <div>
            <label className="gmx-label">thread-MPI (-ntmpi)</label>
            <input type="number" min={1} value={state.ntmpi} onChange={(e) => update({ ntmpi: Math.max(1, Number(e.target.value)) })} className="gmx-input font-mono" />
          </div>
          <div>
            <label className="gmx-label">OpenMP 线程 (-ntomp)</label>
            <input type="number" min={1} value={state.ntomp} onChange={(e) => update({ ntomp: Math.max(1, Number(e.target.value)) })} className="gmx-input font-mono" />
          </div>
          <label className="flex items-center gap-2 h-8 px-2.5 rounded-lg cursor-pointer text-xs" style={{ border: "1px solid var(--border-strong)", backgroundColor: "var(--bg-input)" }}>
            <input type="checkbox" checked={state.useGpu} onChange={(e) => update({ useGpu: e.target.checked })} className="accent-blue-600" />
            <span>GPU (-nb/-pme gpu)</span>
          </label>
          <label className="flex items-center gap-2 h-8 px-2.5 rounded-lg cursor-pointer text-xs" style={{ border: "1px solid var(--border-strong)", backgroundColor: "var(--bg-input)" }}>
            <input type="checkbox" disabled={!state.useGpu} checked={state.gpuUpdate} onChange={(e) => update({ gpuUpdate: e.target.checked })} className="accent-blue-600" />
            <span>GPU 积分 (-update)</span>
          </label>
        </div>
      </div>

      <div className="gmx-section space-y-3">
        <div className="text-xs font-semibold">复用已有拓扑 & 阶段跳过控制</div>
        <div className="flex flex-wrap gap-4 text-xs">
          <label className="flex items-center gap-1.5 cursor-pointer font-medium" style={{ color: "var(--accent)" }}>
            <input type="checkbox" checked={state.useExistingTop} onChange={(e) => update({ useExistingTop: e.target.checked })} className="accent-blue-600" />
            <span>复用已有 .gro + .top (跳过 Step 1)</span>
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input type="checkbox" checked={state.skipEditconf} onChange={(e) => update({ skipEditconf: e.target.checked })} className="accent-blue-600" />
            <span>跳过 editconf</span>
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input type="checkbox" checked={state.skipSolvate} onChange={(e) => update({ skipSolvate: e.target.checked })} className="accent-blue-600" />
            <span>跳过 solvate</span>
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input type="checkbox" checked={state.skipGenion} onChange={(e) => update({ skipGenion: e.target.checked })} className="accent-blue-600" />
            <span>跳过 genion</span>
          </label>
        </div>

        {state.useExistingTop && (
          <div className="gmx-grid-2 pt-2" style={{ borderTop: "1px solid var(--border-subtle)" }}>
            <FilePathInput label="已有体系结构 (.gro)" value={state.existingGro} onChange={(v) => update({ existingGro: v })} extensions={["gro"]} workDir={workDir} existingFiles={overview?.gro_files} />
            <FilePathInput label="已有体系拓扑 (.top)" value={state.existingTop} onChange={(v) => update({ existingTop: v })} extensions={["top"]} workDir={workDir} existingFiles={overview?.top_files} />
          </div>
        )}
      </div>
    </div>
  );
};
