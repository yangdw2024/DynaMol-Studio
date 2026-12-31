import React from "react";
import { Edit3, FileCode, Play, Sparkles, Zap } from "lucide-react";
import { FilePathInput } from "../../../components/FilePathInput";
import type { CommandSpec } from "../../../types/gromacs";
import {
  buildEmSpecs,
  buildMdSpecs,
  buildNptSpecs,
  buildNvtSpecs,
  resolveActiveSpecs,
} from "../commandBuilders";
import type { MdPipelineSectionProps, MdPipelineState, NavKey } from "../types";
import { EditableCmdBox } from "./EditableCmdBox";

interface SimStageProps {
  title: string;
  subtitle: string;
  mdpKind: "em" | "nvt" | "npt" | "md";
  specs: [CommandSpec, CommandSpec];
  mdp: string;
  setMdp: (v: string) => void;
  inGro: string;
  setInGro: (v: string) => void;
  refGro?: string;
  setRefGro?: (v: string) => void;
  inCpt?: string;
  setInCpt?: (v: string) => void;
  top: string;
  setTop: (v: string) => void;
  tpr: string;
  setTpr: (v: string) => void;
  prefix: string;
  setPrefix: (v: string) => void;
  restartCpt: boolean;
  setRestartCpt: (v: boolean) => void;
  state: MdPipelineState;
  dispatch: MdPipelineSectionProps["dispatch"];
  workDir: string;
  overview: MdPipelineSectionProps["overview"];
  executeWithAudit: MdPipelineSectionProps["executeWithAudit"];
  generateMdp: MdPipelineSectionProps["generateMdp"];
  openEditorFile: MdPipelineSectionProps["openEditorFile"];
  onLog: MdPipelineSectionProps["onLog"];
}

/** Shared grompp + mdrun simulation stage renderer (EM / NVT / NPT / Production MD). */
const SimStage: React.FC<SimStageProps> = ({
  title,
  subtitle,
  mdpKind,
  specs,
  mdp,
  setMdp,
  inGro,
  setInGro,
  refGro,
  setRefGro,
  inCpt,
  setInCpt,
  top,
  setTop,
  tpr,
  setTpr,
  prefix,
  setPrefix,
  restartCpt,
  setRestartCpt,
  state,
  dispatch,
  workDir,
  overview,
  executeWithAudit,
  generateMdp,
  openEditorFile,
  onLog,
}) => {
  const activeSpecs = resolveActiveSpecs(mdpKind, specs, state.userEditedCmds[mdpKind], state.gmxBin);
  const [gromppSpec, mdrunSpec] = specs;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold">{title}</h2>
          <p className="text-xs mt-0.5" style={{ color: "var(--text-secondary)" }}>
            {subtitle}
          </p>
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
          <button type="button" onClick={() => generateMdp(mdpKind, mdp)} className="gmx-btn gmx-btn-sm">
            <Sparkles className="w-3.5 h-3.5" style={{ color: "var(--warn)" }} />
            生成默认 {mdpKind}.mdp
          </button>
          <button type="button" onClick={() => openEditorFile(mdp)} className="gmx-btn gmx-btn-sm">
            <Edit3 className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />
            在编辑器打开 MDP
          </button>
        </div>
      </div>

      <div className="gmx-section space-y-3">
        <div className="text-xs font-semibold" style={{ color: "var(--accent)" }}>
          A. 预处理打包 (gmx grompp)
        </div>
        <div className="gmx-grid-2">
          <FilePathInput label="参数文件 (.mdp)" flagHint="-f" value={mdp} onChange={setMdp} extensions={["mdp"]} workDir={workDir} existingFiles={overview?.mdp_files} />
          <FilePathInput label="输入结构 (.gro / .pdb)" flagHint="-c" value={inGro} onChange={setInGro} extensions={["gro", "pdb"]} workDir={workDir} existingFiles={overview?.gro_files} />
          <FilePathInput label="拓扑文件 (.top)" flagHint="-p" value={top} onChange={setTop} extensions={["top"]} workDir={workDir} existingFiles={overview?.top_files} />
          <FilePathInput label="输出运行文件 (.tpr)" flagHint="-o" value={tpr} onChange={setTpr} extensions={["tpr"]} workDir={workDir} />
          {setRefGro && (
            <FilePathInput label="位置约束参考结构 (可选)" flagHint="-r" value={refGro ?? ""} onChange={setRefGro} placeholder="留空则不传 -r" extensions={["gro", "pdb"]} workDir={workDir} existingFiles={overview?.gro_files} />
          )}
          {setInCpt && (
            <FilePathInput label="上阶段检查点 (可选)" flagHint="-t" value={inCpt ?? ""} onChange={setInCpt} placeholder="留空则不传 -t" extensions={["cpt"]} workDir={workDir} />
          )}
        </div>
      </div>

      <div className="gmx-section space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold" style={{ color: "var(--ok)" }}>
            B. 引擎计算 (gmx mdrun)
          </span>
          <label className="flex items-center gap-1.5 text-xs cursor-pointer" style={{ color: "var(--text-secondary)" }}>
            <input type="checkbox" checked={restartCpt} onChange={(e) => setRestartCpt(e.target.checked)} className="accent-blue-600" />
            <span>断点续跑 (-cpi {prefix}.cpt)</span>
          </label>
        </div>
        <div className="gmx-grid-2 items-end">
          <div>
            <label className="gmx-label">输出文件前缀 (-deffnm)</label>
            <input value={prefix} onChange={(e) => setPrefix(e.target.value)} className="gmx-input font-mono" />
          </div>
          <div
            className="rounded-lg px-3 py-2 text-[11.5px] font-mono flex flex-wrap gap-x-3 gap-y-1"
            style={{
              backgroundColor: "var(--bg-panel)",
              border: "1px solid var(--border-subtle)",
              color: "var(--text-secondary)",
            }}
          >
            <span>结构: <strong style={{ color: "var(--text-primary)" }}>{prefix}.gro</strong></span>
            <span>能量: <strong style={{ color: "var(--text-primary)" }}>{prefix}.edr</strong></span>
            <span>日志: <strong style={{ color: "var(--text-primary)" }}>{prefix}.log</strong></span>
            {mdpKind !== "em" && (
              <span>轨迹: <strong style={{ color: "var(--text-primary)" }}>{prefix}.xtc</strong></span>
            )}
          </div>
        </div>
      </div>

      <EditableCmdBox
        stageKey={mdpKind}
        defaultSpecs={specs}
        titleLabel={title}
        gmxBin={state.gmxBin}
        editedText={state.userEditedCmds[mdpKind]}
        onChange={(text) => dispatch({ type: "setEditedCmd", stageKey: mdpKind, text })}
        onClear={() => dispatch({ type: "clearEditedCmd", stageKey: mdpKind })}
        onExecute={(resolved) => executeWithAudit(title, resolved)}
        onLog={onLog}
      />

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => executeWithAudit(`${title} grompp`, [activeSpecs[0] || gromppSpec])}
          className="gmx-btn"
        >
          <FileCode className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />
          1. 仅运行 grompp
        </button>
        <button
          type="button"
          onClick={() => executeWithAudit(`${title} mdrun`, [activeSpecs[1] || mdrunSpec])}
          className="gmx-btn"
        >
          <Play className="w-3.5 h-3.5" style={{ color: "var(--ok)" }} />
          2. 仅运行 mdrun
        </button>
        <button
          type="button"
          onClick={() => executeWithAudit(title, activeSpecs)}
          className="gmx-btn gmx-btn-primary ml-auto"
        >
          <Zap className="w-3.5 h-3.5" />
          连续运行 (grompp → mdrun)
        </button>
      </div>
    </div>
  );
};

export interface DynamicsStepsSectionProps extends MdPipelineSectionProps {
  activeNav: NavKey;
}

/** Steps 5-12: EM, NVT, NPT and Production MD equilibration/production stages. */
export const DynamicsStepsSection: React.FC<DynamicsStepsSectionProps> = ({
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

  const shared = {
    state,
    dispatch,
    workDir,
    overview,
    executeWithAudit,
    generateMdp,
    openEditorFile,
    onLog,
  };

  return (
    <>
      {activeNav === "em" && (
        <SimStage
          title="Step 5–6 · 能量最小化 (Energy Minimization)"
          subtitle="消除初始结构原子重叠与高能坏接触，确保最大力 Fmax 收敛"
          mdpKind="em"
          specs={buildEmSpecs(state)}
          mdp={state.emMdp}
          setMdp={(v) => update({ emMdp: v })}
          inGro={state.emInGro}
          setInGro={(v) => update({ emInGro: v })}
          top={state.emTop}
          setTop={(v) => update({ emTop: v })}
          tpr={state.emTpr}
          setTpr={(v) => update({ emTpr: v })}
          prefix={state.emPrefix}
          setPrefix={(v) => update({ emPrefix: v })}
          restartCpt={state.emRestartCpt}
          setRestartCpt={(v) => update({ emRestartCpt: v })}
          {...shared}
        />
      )}

      {activeNav === "nvt" && (
        <SimStage
          title="Step 7–8 · NVT 恒温平衡 (NVT Equilibration)"
          subtitle={`在固定体积下耦合至目标温度 ${state.tempK} K（建议施加位置约束 -r）`}
          mdpKind="nvt"
          specs={buildNvtSpecs(state)}
          mdp={state.nvtMdp}
          setMdp={(v) => update({ nvtMdp: v })}
          inGro={state.nvtInGro}
          setInGro={(v) => update({ nvtInGro: v })}
          refGro={state.nvtRefGro}
          setRefGro={(v) => update({ nvtRefGro: v })}
          top={state.nvtTop}
          setTop={(v) => update({ nvtTop: v })}
          tpr={state.nvtTpr}
          setTpr={(v) => update({ nvtTpr: v })}
          prefix={state.nvtPrefix}
          setPrefix={(v) => update({ nvtPrefix: v })}
          restartCpt={state.nvtRestartCpt}
          setRestartCpt={(v) => update({ nvtRestartCpt: v })}
          {...shared}
        />
      )}

      {activeNav === "npt" && (
        <SimStage
          title="Step 9–10 · NPT 恒压平衡 (NPT Equilibration)"
          subtitle={`承接 NVT 检查点在 ${state.pressBar} bar 下弛豫盒子密度与压力`}
          mdpKind="npt"
          specs={buildNptSpecs(state)}
          mdp={state.nptMdp}
          setMdp={(v) => update({ nptMdp: v })}
          inGro={state.nptInGro}
          setInGro={(v) => update({ nptInGro: v })}
          refGro={state.nptRefGro}
          setRefGro={(v) => update({ nptRefGro: v })}
          inCpt={state.nptInCpt}
          setInCpt={(v) => update({ nptInCpt: v })}
          top={state.nptTop}
          setTop={(v) => update({ nptTop: v })}
          tpr={state.nptTpr}
          setTpr={(v) => update({ nptTpr: v })}
          prefix={state.nptPrefix}
          setPrefix={(v) => update({ nptPrefix: v })}
          restartCpt={state.nptRestartCpt}
          setRestartCpt={(v) => update({ nptRestartCpt: v })}
          {...shared}
        />
      )}

      {activeNav === "md" && (
        <SimStage
          title="Step 11–12 · 生产动力学模拟 (Production MD)"
          subtitle={`释放位置约束，采集生产轨迹（当前配置 ${((state.nsteps * state.dtPs) / 1000).toFixed(2)} ns）`}
          mdpKind="md"
          specs={buildMdSpecs(state)}
          mdp={state.mdMdp}
          setMdp={(v) => update({ mdMdp: v })}
          inGro={state.mdInGro}
          setInGro={(v) => update({ mdInGro: v })}
          inCpt={state.mdInCpt}
          setInCpt={(v) => update({ mdInCpt: v })}
          top={state.mdTop}
          setTop={(v) => update({ mdTop: v })}
          tpr={state.mdTpr}
          setTpr={(v) => update({ mdTpr: v })}
          prefix={state.mdPrefix}
          setPrefix={(v) => update({ mdPrefix: v })}
          restartCpt={state.mdRestartCpt}
          setRestartCpt={(v) => update({ mdRestartCpt: v })}
          {...shared}
        />
      )}
    </>
  );
};
