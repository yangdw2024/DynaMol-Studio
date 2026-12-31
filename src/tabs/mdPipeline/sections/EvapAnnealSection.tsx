import React from "react";
import { Droplets, Flame, Play, Plus, Sparkles, Trash2 } from "lucide-react";
import { FilePathInput } from "../../../components/FilePathInput";
import type { SolventDeleteStrategy } from "../../../types/gromacs";
import { buildAnnealSpecs } from "../commandBuilders";
import type { MdPipelineSectionProps, MdPipelineState, NavKey } from "../types";

export interface EvapAnnealSectionProps extends MdPipelineSectionProps {
  activeNav: NavKey;
}

/** Solvent-evaporation SA loop and piecewise temperature annealing. */
export const EvapAnnealSection: React.FC<EvapAnnealSectionProps> = ({
  state,
  dispatch,
  workDir,
  overview,
  activeNav,
  executeWithAudit,
  generateMdp,
  runSaEvaporate,
}) => {
  const update = (patch: Partial<MdPipelineState>) => dispatch({ type: "update", patch });

  return (
    <>
      {activeNav === "evap" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold flex items-center gap-2">
                <Droplets className="w-4 h-4" style={{ color: "var(--accent)" }} />
                SA 溶剂/添加剂退火蒸发成膜循环
              </h2>
              <p className="text-xs mt-0.5" style={{ color: "var(--text-secondary)" }}>
                内置防覆盖保护（自动生成 .bak 并禁止原地覆写），支持按真实空间 Z 轴删除并同步拓扑
              </p>
            </div>
            <span className="px-2.5 py-1 rounded-md font-mono text-xs" style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent)" }}>
              Next Loop #{overview?.next_sa_loop ?? state.saCurrentLoop} / {state.saTotalLoops}
            </span>
          </div>

          <div className="gmx-section space-y-3">
            <div className="gmx-grid-3">
              <FilePathInput label="当前输入结构 (.gro)" value={state.saInGro} onChange={(v) => update({ saInGro: v })} extensions={["gro"]} workDir={workDir} existingFiles={overview?.gro_files} />
              <FilePathInput label="当前输入拓扑 (.top)" value={state.saInTop} onChange={(v) => update({ saInTop: v })} extensions={["top"]} workDir={workDir} existingFiles={overview?.top_files} />
              <FilePathInput label="蒸发后平衡 MDP (.mdp)" value={state.saMdp} onChange={(v) => update({ saMdp: v })} extensions={["mdp"]} workDir={workDir} existingFiles={overview?.mdp_files} />
            </div>
            <div className="gmx-grid-4">
              <div>
                <label className="gmx-label">目标溶剂残基名 (如 SOL / DIO)</label>
                <input value={state.saResname} onChange={(e) => update({ saResname: e.target.value })} className="gmx-input font-mono" />
              </div>
              <div>
                <label className="gmx-label">单轮删除分子数</label>
                <input type="number" value={state.saDeleteCount} onChange={(e) => update({ saDeleteCount: Number(e.target.value) })} className="gmx-input font-mono" />
              </div>
              <div>
                <label className="gmx-label">目标总轮数</label>
                <input type="number" value={state.saTotalLoops} onChange={(e) => update({ saTotalLoops: Number(e.target.value) })} className="gmx-input font-mono" />
              </div>
              <div>
                <label className="gmx-label">空间策略</label>
                <select value={state.saStrategy} onChange={(e) => update({ saStrategy: e.target.value as SolventDeleteStrategy })} className="gmx-select">
                  <option value="z_top">z_top · 表面最高 Z 蒸发</option>
                  <option value="z_bottom">z_bottom · 底部最低 Z</option>
                  <option value="bottom">bottom · 文件末尾</option>
                  <option value="top">top · 文件首部</option>
                </select>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => runSaEvaporate(false)} className="gmx-btn">
              <Droplets className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />
              仅执行单轮溶剂删除与拓扑同步
            </button>
            <button type="button" onClick={() => runSaEvaporate(true)} className="gmx-btn gmx-btn-primary">
              <Flame className="w-3.5 h-3.5" />
              执行单轮 SA 闭环 (删溶剂 → grompp → mdrun)
            </button>
          </div>
        </div>
      )}

      {activeNav === "anneal" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold flex items-center gap-2">
                <Flame className="w-4 h-4" style={{ color: "var(--warn)" }} />
                升降温退火模拟 (Annealing)
              </h2>
              <p className="text-xs mt-0.5" style={{ color: "var(--text-secondary)" }}>
                编辑时间-温度控制曲线，写入 anneal.mdp 并执行 grompp + mdrun
              </p>
            </div>
            <button type="button" onClick={() => dispatch({ type: "addAnnealPoint" })} className="gmx-btn gmx-btn-sm">
              <Plus className="w-3.5 h-3.5" />
              添加控制点
            </button>
          </div>

          <div className="gmx-section space-y-3">
            <div className="gmx-grid-2">
              <FilePathInput label="输入结构 (.gro)" flagHint="-c" value={state.annealInGro} onChange={(v) => update({ annealInGro: v })} extensions={["gro"]} workDir={workDir} existingFiles={overview?.gro_files} />
              <FilePathInput label="拓扑文件 (.top)" flagHint="-p" value={state.annealTop} onChange={(v) => update({ annealTop: v })} extensions={["top"]} workDir={workDir} existingFiles={overview?.top_files} />
              <FilePathInput label="退火参数 (.mdp)" flagHint="-f" value={state.annealMdpFile} onChange={(v) => update({ annealMdpFile: v })} extensions={["mdp"]} workDir={workDir} existingFiles={overview?.mdp_files} />
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="gmx-label">输出 TPR</label>
                  <input value={state.annealTpr} onChange={(e) => update({ annealTpr: e.target.value })} className="gmx-input font-mono" />
                </div>
                <div>
                  <label className="gmx-label">输出前缀</label>
                  <input value={state.annealPrefix} onChange={(e) => update({ annealPrefix: e.target.value })} className="gmx-input font-mono" />
                </div>
              </div>
            </div>

            <table className="w-full text-xs font-mono text-left">
              <thead>
                <tr style={{ borderBottom: "1px solid var(--border-subtle)", color: "var(--text-muted)" }}>
                  <th className="py-1.5 px-2">阶段</th>
                  <th className="py-1.5 px-2">累积时间 (ps)</th>
                  <th className="py-1.5 px-2">目标温度 (K)</th>
                  <th className="py-1.5 px-2 text-right">删除</th>
                </tr>
              </thead>
              <tbody>
                {state.annealPoints.map((pt, idx) => (
                  <tr key={idx} style={{ borderBottom: "1px solid var(--border-subtle)" }}>
                    <td className="py-1.5 px-2">#{idx + 1}</td>
                    <td className="py-1.5 px-2">
                      <input
                        type="number"
                        value={pt.timePs}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          dispatch({ type: "updateAnnealPoint", index: idx, patch: { timePs: v } });
                        }}
                        className="gmx-input h-7 w-28"
                      />
                    </td>
                    <td className="py-1.5 px-2">
                      <input
                        type="number"
                        value={pt.tempK}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          dispatch({ type: "updateAnnealPoint", index: idx, patch: { tempK: v } });
                        }}
                        className="gmx-input h-7 w-28"
                      />
                    </td>
                    <td className="py-1.5 px-2 text-right">
                      {state.annealPoints.length > 2 && (
                        <button
                          type="button"
                          onClick={() => dispatch({ type: "removeAnnealPoint", index: idx })}
                          className="gmx-btn gmx-btn-sm px-1.5"
                          style={{ color: "var(--danger)" }}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => generateMdp("anneal", state.annealMdpFile)} className="gmx-btn">
              <Sparkles className="w-3.5 h-3.5" style={{ color: "var(--warn)" }} />
              生成并写入 {state.annealMdpFile}
            </button>
            <button
              type="button"
              onClick={() => executeWithAudit("退火模拟", buildAnnealSpecs(state))}
              className="gmx-btn gmx-btn-primary"
            >
              <Play className="w-3.5 h-3.5" />
              运行退火模拟 (grompp → mdrun)
            </button>
          </div>
        </div>
      )}
    </>
  );
};
