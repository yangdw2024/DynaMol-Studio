import React, { useMemo, useReducer, useState } from "react";
import type { CommandSpec } from "../types/gromacs";
import { buildMdpFile, deleteSolventSa, writeFile } from "../services/tauriBridge";
import {
  annealTempsString,
  annealTimesString,
  assembleFullPipeline,
  buildSaEquilSpecs,
  computeMdpNsteps,
  joinPath,
} from "./mdPipeline/commandBuilders";
import {
  createInitialMdPipelineState,
  mdPipelineReducer,
} from "./mdPipeline/state";
import type { MdPipelineTabProps, MdpKind, NavItem, NavKey } from "./mdPipeline/types";
import { PipelineNavRail } from "./mdPipeline/sections/PipelineNavRail";
import { GlobalConfigSection } from "./mdPipeline/sections/GlobalConfigSection";
import { PrepStepsSection } from "./mdPipeline/sections/PrepStepsSection";
import { DynamicsStepsSection } from "./mdPipeline/sections/DynamicsStepsSection";
import { EvapAnnealSection } from "./mdPipeline/sections/EvapAnnealSection";

export type {
  MdPipelineTabProps,
  NavKey,
  AnnealPoint,
  MdPipelineState,
  MdPipelineAction,
  BuiltStepCommand,
  MdPipelinePreset,
} from "./mdPipeline/types";

export const MdPipelineTab: React.FC<MdPipelineTabProps> = ({
  workDir,
  overview,
  onDryRunResult,
  onExecuteCommands,
  onRequestMaxwarnAudit,
  onLog,
  onRefreshPreview,
  onOpenEditorFile,
}) => {
  const [state, dispatch] = useReducer(mdPipelineReducer, overview, createInitialMdPipelineState);
  const [activeNav, setActiveNav] = useState<NavKey>("pdb2gmx");
  const [railCollapsed, setRailCollapsed] = useState(false);

  const allWorkspaceFiles = useMemo(() => {
    if (!overview) return [];
    return [
      ...(overview.pdb_files ?? []),
      ...(overview.gro_files ?? []),
      ...(overview.top_files ?? []),
      ...(overview.mdp_files ?? []),
      ...(overview.ndx_files ?? []),
      ...(overview.log_files ?? []),
    ];
  }, [overview]);

  const hasFile = (name: string) => {
    const base = name.split(/[/\\]/).pop() || name;
    return allWorkspaceFiles.includes(base);
  };

  const syncChainFilenames = () => {
    dispatch({ type: "syncChainFilenames" });
    onLog("system", "已按当前跳过策略自动联动 Step 1–12 上下游输入输出文件名");
  };

  const executeWithAudit = (label: string, specs: CommandSpec[]) => {
    const hasMaxwarn = state.maxwarn > 0 && specs.some((s) => s.args.includes("-maxwarn"));
    const doRun = () => {
      onExecuteCommands(specs);
      onLog("system", `提交执行: ${label} (${specs.length} 条命令)`);
    };
    if (hasMaxwarn) onRequestMaxwarnAudit(state.maxwarn, doRun);
    else doRun();
  };

  const generateMdp = async (kind: MdpKind, targetFilename: string) => {
    try {
      const nstepsByKind = computeMdpNsteps(kind, state);
      const content = await buildMdpFile({
        kind: kind === "ions" ? "em" : kind,
        tempK: kind === "anneal" ? state.annealPoints[0]?.tempK ?? state.tempK : state.tempK,
        nsteps: nstepsByKind,
        dt: state.dtPs,
        tauT: 0.1,
        annealTimes: kind === "anneal" ? annealTimesString(state.annealPoints) : undefined,
        annealTemps: kind === "anneal" ? annealTempsString(state.annealPoints) : undefined,
      });
      const fullPath = joinPath(workDir, targetFilename);
      await writeFile(fullPath, content);
      onLog("stdout", `已生成并写入 MDP: ${fullPath}`);
      onRefreshPreview();
      onOpenEditorFile?.(targetFilename);
    } catch (err) {
      onLog("stderr", `生成 MDP 失败: ${err}`);
    }
  };

  const runSaEvaporate = async (andRunMd: boolean) => {
    try {
      const nextLoop = overview?.next_sa_loop ?? state.saCurrentLoop;
      const outGroName = `sa_loop_${nextLoop}.gro`;
      const outTopName = `sa_loop_${nextLoop}.top`;
      const res = await deleteSolventSa({
        inGro: joinPath(workDir, state.saInGro),
        outGro: joinPath(workDir, outGroName),
        inTop: joinPath(workDir, state.saInTop),
        outTop: joinPath(workDir, outTopName),
        solventResname: state.saResname,
        deleteCount: state.saDeleteCount,
        strategy: state.saStrategy,
      });
      onLog(
        "stdout",
        `SA Loop #${nextLoop} 完成 (${res.strategy}): 移除 ${res.removed_molecules} 个 ${state.saResname}，剩余 ${res.remaining_solvent_molecules} → ${outGroName}`
      );
      dispatch({ type: "advanceSaLoop", nextLoop, inGro: outGroName, inTop: outTopName });
      onRefreshPreview();

      if (andRunMd) {
        executeWithAudit(`SA Loop #${nextLoop} 蒸发后平衡`, buildSaEquilSpecs(state, nextLoop, outGroName, outTopName));
      }
    } catch (err) {
      onLog("stderr", `SA 溶剂蒸发失败: ${err}`);
    }
  };

  const navItems: NavItem[] = useMemo(
    () => [
      { key: "global", badge: "CFG", label: "引擎与全局参数", group: "基础配置" },
      { key: "pdb2gmx", badge: "01", label: "pdb2gmx 拓扑", checkFile: state.s1OutGro, skipped: state.useExistingTop, group: "阶段 A · 结构准备" },
      { key: "editconf", badge: "02", label: "editconf 盒子", checkFile: state.s2OutGro, skipped: state.skipEditconf, group: "阶段 A · 结构准备" },
      { key: "solvate", badge: "03", label: "solvate 溶剂化", checkFile: state.s3OutGro, skipped: state.skipSolvate, group: "阶段 A · 结构准备" },
      { key: "genion", badge: "04", label: "genion 加离子", checkFile: state.s4OutGro, skipped: state.skipGenion, group: "阶段 A · 结构准备" },
      { key: "em", badge: "05-06", label: "EM 能量最小化", checkFile: `${state.emPrefix}.gro`, group: "阶段 B · 平衡与生产" },
      { key: "nvt", badge: "07-08", label: "NVT 恒温平衡", checkFile: `${state.nvtPrefix}.gro`, group: "阶段 B · 平衡与生产" },
      { key: "npt", badge: "09-10", label: "NPT 恒压平衡", checkFile: `${state.nptPrefix}.gro`, group: "阶段 B · 平衡与生产" },
      { key: "md", badge: "11-12", label: "Production MD", checkFile: `${state.mdPrefix}.gro`, group: "阶段 B · 平衡与生产" },
      { key: "evap", badge: "SA", label: "SA 溶剂蒸发循环", group: "高级流程" },
      { key: "anneal", badge: "ANN", label: "升降温退火模拟", group: "高级流程" },
    ],
    [
      state.s1OutGro,
      state.s2OutGro,
      state.s3OutGro,
      state.s4OutGro,
      state.emPrefix,
      state.nvtPrefix,
      state.nptPrefix,
      state.mdPrefix,
      state.useExistingTop,
      state.skipEditconf,
      state.skipSolvate,
      state.skipGenion,
    ]
  );

  const sectionProps = {
    state,
    dispatch,
    workDir,
    overview,
    executeWithAudit,
    generateMdp,
    openEditorFile: (fileName: string) => onOpenEditorFile?.(fileName),
    runSaEvaporate,
    onLog,
  };

  return (
    <div className="gmx-panel">
      <div className="gmx-master-detail">
        <PipelineNavRail
          navItems={navItems}
          activeNav={activeNav}
          railCollapsed={railCollapsed}
          maxwarn={state.maxwarn}
          hasFile={hasFile}
          onSelect={setActiveNav}
          onToggleCollapse={() => setRailCollapsed((v) => !v)}
          onSyncChain={syncChainFilenames}
          onDryRun={() => {
            const cmds = assembleFullPipeline(state);
            onDryRunResult(cmds);
            onLog("system", `已生成完整流水线 Dry-Run (${cmds.length} 条命令)`);
          }}
          onRunPipeline={() => executeWithAudit("完整 MD 流水线", assembleFullPipeline(state))}
        />

        <section className="flex-1 min-w-0 overflow-y-auto p-4 md:p-5">
          {activeNav === "global" && <GlobalConfigSection {...sectionProps} />}
          {(activeNav === "pdb2gmx" ||
            activeNav === "editconf" ||
            activeNav === "solvate" ||
            activeNav === "genion") && <PrepStepsSection {...sectionProps} activeNav={activeNav} />}
          {(activeNav === "em" ||
            activeNav === "nvt" ||
            activeNav === "npt" ||
            activeNav === "md") && <DynamicsStepsSection {...sectionProps} activeNav={activeNav} />}
          {(activeNav === "evap" || activeNav === "anneal") && (
            <EvapAnnealSection {...sectionProps} activeNav={activeNav} />
          )}
        </section>
      </div>
    </div>
  );
};
