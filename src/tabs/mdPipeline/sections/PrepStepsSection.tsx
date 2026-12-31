import React from "react";
import { Edit3, Play, Sparkles } from "lucide-react";
import { FilePathInput } from "../../../components/FilePathInput";
import {
  buildStep1Spec,
  buildStep2Spec,
  buildStep3Spec,
  buildStep4Specs,
  resolveActiveSpecs,
} from "../commandBuilders";
import type { MdPipelineSectionProps, MdPipelineState, NavKey } from "../types";
import { EditableCmdBox } from "./EditableCmdBox";

export interface PrepStepsSectionProps extends MdPipelineSectionProps {
  activeNav: NavKey;
}

/** Steps 1-4: pdb2gmx, editconf, solvate, genion (structural preparation). */
export const PrepStepsSection: React.FC<PrepStepsSectionProps> = ({
  state,
  dispatch,
  workDir,
  overview,
  activeNav,
  executeWithAudit,
  generateMdp,
  openEditorFile,
  onLog,
}) => {
  const update = (patch: Partial<MdPipelineState>) => dispatch({ type: "update", patch });
  const specs1 = [buildStep1Spec(state)];
  const specs2 = [buildStep2Spec(state)];
  const specs3 = [buildStep3Spec(state)];
  const specs4 = buildStep4Specs(state);

  return (
    <>
      {activeNav === "pdb2gmx" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold">Step 1 · 拓扑与氢原子生成 (gmx pdb2gmx)</h2>
              <p className="text-xs mt-0.5" style={{ color: "var(--text-secondary)" }}>
                由原始 PDB 生成 GROMACS 坐标、拓扑与位置约束；若已有拓扑可勾选复用
              </p>
            </div>
            <label className="flex items-center gap-1.5 text-xs cursor-pointer font-medium" style={{ color: "var(--accent)" }}>
              <input type="checkbox" checked={state.useExistingTop} onChange={(e) => update({ useExistingTop: e.target.checked })} className="accent-blue-600" />
              <span>已有拓扑（跳过此步）</span>
            </label>
          </div>

          {state.useExistingTop ? (
            <div className="gmx-section space-y-3">
              <div className="text-xs font-medium" style={{ color: "var(--accent)" }}>
                已启用拓扑复用模式（支持有机体系如 NFA-C / 小分子复合物）
              </div>
              <div className="gmx-grid-2">
                <FilePathInput label="已有结构文件 (.gro)" value={state.existingGro} onChange={(v) => update({ existingGro: v })} extensions={["gro"]} workDir={workDir} existingFiles={overview?.gro_files} />
                <FilePathInput label="已有拓扑文件 (.top)" value={state.existingTop} onChange={(v) => update({ existingTop: v })} extensions={["top"]} workDir={workDir} existingFiles={overview?.top_files} />
              </div>
            </div>
          ) : (
            <>
              <div className="gmx-section space-y-3">
                <div className="gmx-grid-2">
                  <FilePathInput label="输入原始结构 (.pdb)" flagHint="-f" value={state.s1InPdb} onChange={(v) => update({ s1InPdb: v })} extensions={["pdb"]} workDir={workDir} existingFiles={overview?.pdb_files} />
                  <FilePathInput label="输出结构 (.gro)" flagHint="-o" value={state.s1OutGro} onChange={(v) => update({ s1OutGro: v })} extensions={["gro"]} workDir={workDir} existingFiles={overview?.gro_files} />
                  <FilePathInput label="输出拓扑 (.top)" flagHint="-p" value={state.s1OutTop} onChange={(v) => update({ s1OutTop: v })} extensions={["top"]} workDir={workDir} existingFiles={overview?.top_files} />
                  <FilePathInput label="输出位置约束 (.itp)" flagHint="-i" value={state.s1OutPosre} onChange={(v) => update({ s1OutPosre: v })} extensions={["itp"]} workDir={workDir} />
                </div>
                <div className="gmx-grid-3 items-end">
                  <div>
                    <label className="gmx-label">力场 (-ff)</label>
                    <select value={state.forceField} onChange={(e) => update({ forceField: e.target.value })} className="gmx-select">
                      <option value="amber99sb-ildn">amber99sb-ildn</option>
                      <option value="amber14sb">amber14sb</option>
                      <option value="charmm36-jul2022">charmm36-jul2022</option>
                      <option value="oplsaa">oplsaa</option>
                      <option value="gromos54a7">gromos54a7</option>
                    </select>
                  </div>
                  <div>
                    <label className="gmx-label">水模型 (-water)</label>
                    <select value={state.waterModel} onChange={(e) => update({ waterModel: e.target.value })} className="gmx-select">
                      <option value="tip3p">tip3p</option>
                      <option value="spce">spce</option>
                      <option value="spc">spc</option>
                      <option value="tip4p">tip4p</option>
                      <option value="none">none</option>
                    </select>
                  </div>
                  <label className="flex items-center gap-2 h-8 px-2.5 rounded-lg cursor-pointer text-xs" style={{ border: "1px solid var(--border-strong)", backgroundColor: "var(--bg-input)" }}>
                    <input type="checkbox" checked={state.s1IgnH} onChange={(e) => update({ s1IgnH: e.target.checked })} className="accent-blue-600" />
                    <span>忽略原氢原子 (-ignh)</span>
                  </label>
                </div>
              </div>
              <EditableCmdBox
                stageKey="pdb2gmx"
                defaultSpecs={specs1}
                titleLabel="Step 1: pdb2gmx"
                gmxBin={state.gmxBin}
                editedText={state.userEditedCmds["pdb2gmx"]}
                onChange={(text) => dispatch({ type: "setEditedCmd", stageKey: "pdb2gmx", text })}
                onClear={() => dispatch({ type: "clearEditedCmd", stageKey: "pdb2gmx" })}
                onExecute={(specs) => executeWithAudit("Step 1: pdb2gmx", specs)}
                onLog={onLog}
              />
              <div className="flex justify-end">
                <button type="button" onClick={() => executeWithAudit("Step 1: pdb2gmx", resolveActiveSpecs("pdb2gmx", specs1, state.userEditedCmds["pdb2gmx"], state.gmxBin))} className="gmx-btn gmx-btn-primary">
                  <Play className="w-3.5 h-3.5" />
                  运行 Step 1 (pdb2gmx)
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {activeNav === "editconf" && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold">Step 2 · 构建周期性模拟盒子 (gmx editconf)</h2>
              <p className="text-xs mt-0.5" style={{ color: "var(--text-secondary)" }}>
                定义模拟盒几何形状、边距或显式长宽高，并将溶质居中
              </p>
            </div>
            <label className="flex items-center gap-1.5 text-xs cursor-pointer">
              <input type="checkbox" checked={state.skipEditconf} onChange={(e) => update({ skipEditconf: e.target.checked })} className="accent-blue-600" />
              <span>跳过此步</span>
            </label>
          </div>
          <div className="gmx-section space-y-3">
            <div className="gmx-grid-2">
              <FilePathInput label="输入结构 (.gro)" flagHint="-f" value={state.s2InGro} onChange={(v) => update({ s2InGro: v })} extensions={["gro", "pdb"]} workDir={workDir} existingFiles={overview?.gro_files} />
              <FilePathInput label="输出盒子结构 (.gro)" flagHint="-o" value={state.s2OutGro} onChange={(v) => update({ s2OutGro: v })} extensions={["gro"]} workDir={workDir} existingFiles={overview?.gro_files} />
            </div>
            <div className="gmx-grid-4 items-end">
              <div>
                <label className="gmx-label">盒子类型 (-bt)</label>
                <select value={state.s2BoxType} onChange={(e) => update({ s2BoxType: e.target.value })} className="gmx-select">
                  <option value="cubic">cubic (正方体)</option>
                  <option value="triclinic">triclinic (三斜)</option>
                  <option value="dodecahedron">dodecahedron (十二面体)</option>
                  <option value="octahedron">octahedron (八面体)</option>
                </select>
              </div>
              <div>
                <label className="gmx-label">尺寸方式</label>
                <select value={state.s2BoxMode} onChange={(e) => update({ s2BoxMode: e.target.value as "margin" | "explicit" })} className="gmx-select">
                  <option value="margin">按边界距离 (-d)</option>
                  <option value="explicit">显式长宽高 (-box)</option>
                </select>
              </div>
              {state.s2BoxMode === "margin" ? (
                <div>
                  <label className="gmx-label">边界距离 -d (nm)</label>
                  <input type="number" step={0.1} value={state.s2Margin} onChange={(e) => update({ s2Margin: Number(e.target.value) })} className="gmx-input font-mono" />
                </div>
              ) : (
                <div>
                  <label className="gmx-label">X / Y / Z (nm)</label>
                  <div className="grid grid-cols-3 gap-1">
                    <input type="number" step={0.5} value={state.s2BoxX} onChange={(e) => update({ s2BoxX: Number(e.target.value) })} className="gmx-input font-mono px-1.5" />
                    <input type="number" step={0.5} value={state.s2BoxY} onChange={(e) => update({ s2BoxY: Number(e.target.value) })} className="gmx-input font-mono px-1.5" />
                    <input type="number" step={0.5} value={state.s2BoxZ} onChange={(e) => update({ s2BoxZ: Number(e.target.value) })} className="gmx-input font-mono px-1.5" />
                  </div>
                </div>
              )}
              <div className="flex items-center gap-3 h-8 text-xs">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={state.s2Center} onChange={(e) => update({ s2Center: e.target.checked })} className="accent-blue-600" />
                  <span>居中 (-c)</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={state.s2Princ} onChange={(e) => update({ s2Princ: e.target.checked })} className="accent-blue-600" />
                  <span>主轴</span>
                </label>
              </div>
            </div>
          </div>
          <EditableCmdBox
            stageKey="editconf"
            defaultSpecs={specs2}
            titleLabel="Step 2: editconf"
            gmxBin={state.gmxBin}
            editedText={state.userEditedCmds["editconf"]}
            onChange={(text) => dispatch({ type: "setEditedCmd", stageKey: "editconf", text })}
            onClear={() => dispatch({ type: "clearEditedCmd", stageKey: "editconf" })}
            onExecute={(specs) => executeWithAudit("Step 2: editconf", specs)}
            onLog={onLog}
          />
          <div className="flex justify-end">
            <button type="button" disabled={state.skipEditconf} onClick={() => executeWithAudit("Step 2: editconf", resolveActiveSpecs("editconf", specs2, state.userEditedCmds["editconf"], state.gmxBin))} className="gmx-btn gmx-btn-primary">
              <Play className="w-3.5 h-3.5" />
              运行 Step 2 (editconf)
            </button>
          </div>
        </div>
      )}

      {activeNav === "solvate" && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold">Step 3 · 溶剂填充 (gmx solvate)</h2>
              <p className="text-xs mt-0.5" style={{ color: "var(--text-secondary)" }}>
                向模拟盒填充水或有机溶剂并自动更新拓扑分子数
              </p>
            </div>
            <label className="flex items-center gap-1.5 text-xs cursor-pointer">
              <input type="checkbox" checked={state.skipSolvate} onChange={(e) => update({ skipSolvate: e.target.checked })} className="accent-blue-600" />
              <span>跳过此步</span>
            </label>
          </div>
          <div className="gmx-section">
            <div className="gmx-grid-2">
              <FilePathInput label="输入溶质盒子 (.gro)" flagHint="-cp" value={state.s3InGro} onChange={(v) => update({ s3InGro: v })} extensions={["gro"]} workDir={workDir} existingFiles={overview?.gro_files} />
              <FilePathInput label="溶剂构象库 (-cs)" flagHint="-cs" value={state.s3SolventCs} onChange={(v) => update({ s3SolventCs: v })} extensions={["gro"]} workDir={workDir} />
              <FilePathInput label="输出溶剂化结构 (.gro)" flagHint="-o" value={state.s3OutGro} onChange={(v) => update({ s3OutGro: v })} extensions={["gro"]} workDir={workDir} existingFiles={overview?.gro_files} />
              <FilePathInput label="同步更新拓扑 (.top)" flagHint="-p" value={state.s3Top} onChange={(v) => update({ s3Top: v })} extensions={["top"]} workDir={workDir} existingFiles={overview?.top_files} />
            </div>
          </div>
          <EditableCmdBox
            stageKey="solvate"
            defaultSpecs={specs3}
            titleLabel="Step 3: solvate"
            gmxBin={state.gmxBin}
            editedText={state.userEditedCmds["solvate"]}
            onChange={(text) => dispatch({ type: "setEditedCmd", stageKey: "solvate", text })}
            onClear={() => dispatch({ type: "clearEditedCmd", stageKey: "solvate" })}
            onExecute={(specs) => executeWithAudit("Step 3: solvate", specs)}
            onLog={onLog}
          />
          <div className="flex justify-end">
            <button type="button" disabled={state.skipSolvate} onClick={() => executeWithAudit("Step 3: solvate", resolveActiveSpecs("solvate", specs3, state.userEditedCmds["solvate"], state.gmxBin))} className="gmx-btn gmx-btn-primary">
              <Play className="w-3.5 h-3.5" />
              运行 Step 3 (solvate)
            </button>
          </div>
        </div>
      )}

      {activeNav === "genion" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold">Step 4 · 添加抗衡离子与生理盐 (grompp + genion)</h2>
              <p className="text-xs mt-0.5" style={{ color: "var(--text-secondary)" }}>
                自动中和体系净电荷并设置目标摩尔盐浓度
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => generateMdp("ions", state.s4Mdp)} className="gmx-btn gmx-btn-sm">
                <Sparkles className="w-3.5 h-3.5" style={{ color: "var(--warn)" }} />
                生成 ions.mdp
              </button>
              <button type="button" onClick={() => openEditorFile(state.s4Mdp)} className="gmx-btn gmx-btn-sm">
                <Edit3 className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />
                编辑 MDP
              </button>
              <label className="flex items-center gap-1.5 text-xs cursor-pointer">
                <input type="checkbox" checked={state.skipGenion} onChange={(e) => update({ skipGenion: e.target.checked })} className="accent-blue-600" />
                <span>跳过</span>
              </label>
            </div>
          </div>
          <div className="gmx-section space-y-3">
            <div className="gmx-grid-2">
              <FilePathInput label="离子参数文件 (.mdp)" flagHint="-f" value={state.s4Mdp} onChange={(v) => update({ s4Mdp: v })} extensions={["mdp"]} workDir={workDir} existingFiles={overview?.mdp_files} />
              <FilePathInput label="输入溶剂化结构 (.gro)" flagHint="-c" value={state.s4InGro} onChange={(v) => update({ s4InGro: v })} extensions={["gro"]} workDir={workDir} existingFiles={overview?.gro_files} />
              <FilePathInput label="拓扑文件 (.top)" flagHint="-p" value={state.s4Top} onChange={(v) => update({ s4Top: v })} extensions={["top"]} workDir={workDir} existingFiles={overview?.top_files} />
              <FilePathInput label="输出加离子后结构 (.gro)" flagHint="-o" value={state.s4OutGro} onChange={(v) => update({ s4OutGro: v })} extensions={["gro"]} workDir={workDir} existingFiles={overview?.gro_files} />
            </div>
            <div className="gmx-grid-4 items-end">
              <div>
                <label className="gmx-label">临时 TPR</label>
                <input value={state.s4TmpTpr} onChange={(e) => update({ s4TmpTpr: e.target.value })} className="gmx-input font-mono" />
              </div>
              <div>
                <label className="gmx-label">阳/阴离子 (-pname/-nname)</label>
                <div className="grid grid-cols-2 gap-1.5">
                  <input value={state.s4Pname} onChange={(e) => update({ s4Pname: e.target.value })} className="gmx-input font-mono" />
                  <input value={state.s4Nname} onChange={(e) => update({ s4Nname: e.target.value })} className="gmx-input font-mono" />
                </div>
              </div>
              <div>
                <label className="gmx-label">盐浓度 (M) / 替换组</label>
                <div className="grid grid-cols-2 gap-1.5">
                  <input type="number" step={0.05} min={0} value={state.s4Conc} onChange={(e) => update({ s4Conc: Number(e.target.value) })} className="gmx-input font-mono" />
                  <input value={state.s4ReplaceGroup} onChange={(e) => update({ s4ReplaceGroup: e.target.value })} className="gmx-input font-mono" />
                </div>
              </div>
              <label className="flex items-center gap-2 h-8 px-2.5 rounded-lg cursor-pointer text-xs" style={{ border: "1px solid var(--border-strong)", backgroundColor: "var(--bg-input)" }}>
                <input type="checkbox" checked={state.s4Neutral} onChange={(e) => update({ s4Neutral: e.target.checked })} className="accent-blue-600" />
                <span>电中性 (-neutral)</span>
              </label>
            </div>
          </div>
          <EditableCmdBox
            stageKey="genion"
            defaultSpecs={specs4}
            titleLabel="Step 4: genion"
            gmxBin={state.gmxBin}
            editedText={state.userEditedCmds["genion"]}
            onChange={(text) => dispatch({ type: "setEditedCmd", stageKey: "genion", text })}
            onClear={() => dispatch({ type: "clearEditedCmd", stageKey: "genion" })}
            onExecute={(specs) => executeWithAudit("Step 4: genion", specs)}
            onLog={onLog}
          />
          <div className="flex justify-end">
            <button type="button" disabled={state.skipGenion} onClick={() => executeWithAudit("Step 4: genion", resolveActiveSpecs("genion", specs4, state.userEditedCmds["genion"], state.gmxBin))} className="gmx-btn gmx-btn-primary">
              <Play className="w-3.5 h-3.5" />
              运行 Step 4 (grompp + genion)
            </button>
          </div>
        </div>
      )}
    </>
  );
};
