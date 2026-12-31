import React, { useEffect, useState } from "react";
import { Activity, Box, Cpu, Layers } from "lucide-react";
import type {
  CommandSpec,
  DynamolRunBundle,
  EquilibrationGateVerdict,
  OpvQcCouplingsV1,
  OpvWorkflowTemplate,
  WorkspaceOverview,
} from "../types/gromacs";
import {
  buildCloudMuseScript,
  buildDualEngineMdCommands,
  buildDynamolAnalysis,
  buildMolforgePipeline,
  buildMolnovaRenderCommand,
  evaluateEquilibrationGate,
  exportMolnovaScene,
  exportRunBundle,
  inspectQcCouplings,
  inspectRunBundle,
  listOpvWorkflowTemplates,
  probeEnvironment,
  type EnvironmentProbe,
} from "../services/tauriBridge";
import { triggerTextDownload } from "../utils/chartTheme";
import {
  buildDualEngineMdRequest,
  buildMolnovaSceneRequest,
  buildRunBundleRequest,
  DEFAULT_DUAL_ENGINE_FORM,
  joinWorkspaceLogPath,
  resolveDefaultWorkspaceFiles,
  resolveOpvOutDir,
  type DualEngineFormState,
  type SectionKey,
} from "./dualEngine/dualEngineHelpers";
import { DualEngineAdapterSection } from "./dualEngine/DualEngineAdapterSection";
import { WorkflowGateSection } from "./dualEngine/WorkflowGateSection";
import { MolnovaHandoffSection } from "./dualEngine/MolnovaHandoffSection";

interface DualEngineEcosystemPanelProps {
  workDir: string;
  overview: WorkspaceOverview | null;
  targetBadge: string;
  onDryRun: (cmds: CommandSpec[]) => void;
  onExecuteCommands: (cmds: CommandSpec[]) => void;
  onOpenXvg: (file: string) => void;
  onRefreshWorkspace: () => Promise<void>;
  onLog: (stream: "stdout" | "stderr" | "system", text: string) => void;
}

const SECTION_TABS = [
  { id: "adapter", label: "双引擎 & RunBundle", icon: Cpu },
  { id: "workflow_gate", label: "OPV 工作流 & 平衡门禁", icon: Activity },
  { id: "molnova", label: "MolNova 600 DPI 移交", icon: Box },
] as const;

const EQUILIBRATION_GATE_HEADING =
  "阶段物理平衡判据门禁 (Equilibration Gatekeeper · 拦截盲目生产跑)";

export const DualEngineEcosystemPanel: React.FC<DualEngineEcosystemPanelProps> = ({
  workDir,
  overview,
  targetBadge,
  onDryRun,
  onExecuteCommands,
  onOpenXvg,
  onRefreshWorkspace,
  onLog,
}) => {
  const [section, setSection] = useState<SectionKey>("adapter");
  const [envProbe, setEnvProbe] = useState<EnvironmentProbe | null>(null);
  const [existingBundle, setExistingBundle] = useState<DynamolRunBundle | null>(null);
  const [qcSidecars, setQcSidecars] = useState<OpvQcCouplingsV1[]>([]);
  const [templates, setTemplates] = useState<OpvWorkflowTemplate[]>([]);
  const [gateVerdict, setGateVerdict] = useState<EquilibrationGateVerdict | null>(null);
  const [lastSceneJson, setLastSceneJson] = useState<string>("");
  const [form, setForm] = useState<DualEngineFormState>(DEFAULT_DUAL_ENGINE_FORM);

  const patchForm = (patch: Partial<DualEngineFormState>) => {
    setForm((prev) => ({ ...prev, ...patch }));
  };

  useEffect(() => {
    probeEnvironment()
      .then((p) => {
        setEnvProbe(p);
        setForm((prev) => ({
          ...prev,
          gmxBin: p.detected_gmx || prev.gmxBin,
          dynamolBin: p.detected_dynamol || prev.dynamolBin,
          molnovaBin: p.detected_molnova || prev.molnovaBin,
        }));
      })
      .catch(() => {});
    listOpvWorkflowTemplates().then(setTemplates).catch(() => {});
  }, []);

  useEffect(() => {
    inspectRunBundle(workDir)
      .then((b) => {
        setExistingBundle(b);
        if (b) {
          setForm((prev) => ({
            ...prev,
            groFile: b.structure_gro,
            topFile: b.topology_top,
            mdpFile: b.mdp_file,
            engine: b.engine === "gromacs" || b.engine === "dynamol" ? b.engine : prev.engine,
          }));
        }
      })
      .catch(() => setExistingBundle(null));
    inspectQcCouplings(workDir)
      .then((list) => {
        setQcSidecars(list);
        if (list.length > 0) {
          setForm((prev) => ({
            ...prev,
            kmcCouplingJson: prev.kmcCouplingJson || list[0].rel_file,
          }));
        }
      })
      .catch(() => setQcSidecars([]));
  }, [workDir, overview?.has_run_bundle]);

  useEffect(() => {
    const resolved = resolveDefaultWorkspaceFiles(overview, {
      groFile: form.groFile,
      topFile: form.topFile,
      gateLogFile: form.gateLogFile,
    });
    if (
      resolved.groFile !== form.groFile ||
      resolved.topFile !== form.topFile ||
      resolved.gateLogFile !== form.gateLogFile
    ) {
      setForm((prev) => ({ ...prev, ...resolved }));
    }
  }, [overview, form.groFile, form.topFile, form.gateLogFile]);

  const buildCurrentCommands = async (): Promise<CommandSpec[]> =>
    buildDualEngineMdCommands(buildDualEngineMdRequest(form), workDir);

  const handleExportBundle = async () => {
    try {
      const res = await exportRunBundle(workDir, buildRunBundleRequest(form));
      setExistingBundle(res.bundle);
      onLog("system", `已导出零盘符跨仓运行包 dynamol.run_bundle.v1 -> ${res.bundle_json_path}`);
      await onRefreshWorkspace();
    } catch (err) {
      onLog("stderr", `导出 dynamol.run_bundle.v1 失败: ${err}`);
    }
  };

  const handleExportCloudMuse = async () => {
    try {
      const cmds = await buildCurrentCommands();
      const script = await buildCloudMuseScript({
        jobName: form.deffnm,
        gpuTier: form.cloudGpuTier,
        commands: cmds,
      });
      triggerTextDownload(`run_cloud_muse_${form.deffnm}.sh`, script, "text/x-shellscript;charset=utf-8");
      onLog("system", `已生成 Cloud-Ops-Muse (${form.cloudGpuTier}) 无值守云端运行脚本`);
    } catch (err) {
      onLog("stderr", `生成云端脚本失败: ${err}`);
    }
  };

  const handleDryRunCommands = async () => {
    try {
      onDryRun(await buildCurrentCommands());
    } catch (err) {
      onLog("stderr", String(err));
    }
  };

  const handleExecuteBuiltCommands = async () => {
    try {
      onExecuteCommands(await buildCurrentCommands());
    } catch (err) {
      onLog("stderr", String(err));
    }
  };

  const handleCheckGate = async () => {
    try {
      const verdict = await evaluateEquilibrationGate({
        stage: form.gateStage,
        logPath: joinWorkspaceLogPath(workDir, form.gateLogFile),
        targetTempK: form.gateTargetTemp,
        maxFmax: form.gateMaxFmax,
      });
      setGateVerdict(verdict);
      onLog(verdict.passed ? "system" : "stderr", verdict.summary);
    } catch (err) {
      onLog("stderr", `执行物理平衡门禁检查失败: ${err}`);
    }
  };

  const handleRunOpvPost = async (task: "opv_analyze" | "opv_transport", dryOnly: boolean) => {
    try {
      const spec = await buildDynamolAnalysis({
        exe: form.dynamolBin,
        task,
        trajFile: form.analysisTraj,
        topFile: form.topFile,
        csvOutDir: resolveOpvOutDir(task),
        kmcMode: "all",
        couplingJson: form.kmcCouplingJson.trim() || undefined,
        workDir,
      });
      if (dryOnly) onDryRun([spec]);
      else onExecuteCommands([spec]);
    } catch (err) {
      onLog("stderr", `生成 DynaMol OPV 后处理命令失败: ${err}`);
    }
  };

  const handleBuildMolforgePipeline = async () => {
    try {
      const cmds = await buildMolforgePipeline({
        workDir,
        dynamolExe: form.dynamolBin,
        device: form.device,
        ntomp: form.ntomp,
      });
      onDryRun(cmds);
      onLog(
        "system",
        `已生成 MolForge (opv.qc_couplings.v1) → DynaMol 全链路 3 步流水线预览 (${cmds.length} 条命令)`
      );
    } catch (err) {
      onLog("stderr", `构建 MolForge → DynaMol 流水线失败: ${err}`);
    }
  };

  const handleMolnovaExport = async (launchMode: "json_only" | "interactive" | "headless_png") => {
    try {
      const res = await exportMolnovaScene(workDir, buildMolnovaSceneRequest(form));
      const pretty = JSON.stringify(res.scene, null, 2);
      setLastSceneJson(pretty);
      onLog("system", `已写入 molnova.scene.v1 顶刊渲染清单 -> ${res.scene_path}`);
      await onRefreshWorkspace();

      if (launchMode === "json_only") {
        triggerTextDownload("molnova_scene.json", pretty, "application/json;charset=utf-8");
        return;
      }
      const cmd = await buildMolnovaRenderCommand({
        molnovaBin: form.molnovaBin,
        sceneRelPath: "outputs/molnova_scene.json",
        headlessOutPng: launchMode === "headless_png" ? "outputs/fig_morphology_600dpi.png" : null,
        workDir,
        dpi: form.molnovaDpi,
      });
      onExecuteCommands([cmd]);
    } catch (err) {
      onLog("stderr", `移交 MolNova 失败: ${err}`);
    }
  };

  return (
    <div className="gmx-panel p-3.5 space-y-3 text-xs overflow-y-auto">
      <div className="gmx-section space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-semibold">
            <Layers className="w-4 h-4 shrink-0" style={{ color: "var(--accent)" }} />
            <span>GROMACS + DynaMol 双引擎与 8 仓库生态联动中枢</span>
            <span
              className="px-2 py-0.5 rounded font-mono text-[10.5px]"
              style={{
                backgroundColor: "var(--bg-subtle)",
                border: "1px solid var(--border-subtle)",
              }}
            >
              {targetBadge}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1">
            {SECTION_TABS.map((t) => {
              const Icon = t.icon;
              const active = section === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSection(t.id)}
                  className="gmx-btn gmx-btn-sm"
                  style={
                    active
                      ? {
                          backgroundColor: "var(--accent-soft)",
                          borderColor: "var(--accent)",
                          color: "var(--accent)",
                        }
                      : undefined
                  }
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div
          className="px-2.5 py-1.5 rounded-lg flex flex-wrap items-center gap-3 text-[11px] font-mono"
          style={{
            backgroundColor: "var(--bg-subtle)",
            border: "1px solid var(--border-subtle)",
          }}
        >
          <span>gmx: <strong>{envProbe?.detected_gmx ?? "PATH 未检出 (手动指定)"}</strong></span>
          <span>dynamol: <strong>{envProbe?.detected_dynamol ?? "PATH 未检出 (手动指定)"}</strong></span>
          <span>molnova: <strong>{envProbe?.detected_molnova ?? "PATH 未检出 (手动指定)"}</strong></span>
          {existingBundle && (
            <span style={{ color: "var(--ok)" }}>✓ 已挂载 bundle.json ({existingBundle.engine})</span>
          )}
          {qcSidecars.length > 0 && (
            <span style={{ color: "var(--accent)" }}>
              ✓ opv.qc_couplings.v1 ({qcSidecars.map((q) => `${q.molecule_name}:${q.charge_model}`).join(", ")})
            </span>
          )}
        </div>
      </div>

      {section === "adapter" && (
        <DualEngineAdapterSection
          form={form}
          onPatch={patchForm}
          onExportBundle={handleExportBundle}
          onDryRunCommands={handleDryRunCommands}
          onExecuteBuiltCommands={handleExecuteBuiltCommands}
          onExportCloudMuse={handleExportCloudMuse}
        />
      )}

      {section === "workflow_gate" && (
        <WorkflowGateSection
          gateHeading={EQUILIBRATION_GATE_HEADING}
          form={form}
          onPatch={patchForm}
          gateVerdict={gateVerdict}
          onCheckGate={handleCheckGate}
          onRunOpvPost={handleRunOpvPost}
          onBuildMolforgePipeline={handleBuildMolforgePipeline}
          csvFiles={overview?.csv_files ?? []}
          onOpenXvg={onOpenXvg}
          templates={templates}
        />
      )}

      {section === "molnova" && (
        <MolnovaHandoffSection
          form={form}
          onPatch={patchForm}
          lastSceneJson={lastSceneJson}
          onMolnovaExport={handleMolnovaExport}
        />
      )}
    </div>
  );
};
