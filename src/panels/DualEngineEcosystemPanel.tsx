import React, { useEffect, useState } from "react";
import {
  Activity,
  Box,
  CheckCircle2,
  Cloud,
  Cpu,
  Download,
  Droplets,
  FileJson,
  Layers,
  LineChart,
  Play,
  RefreshCw,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import type {
  CommandSpec,
  DynamolRunBundle,
  EquilibrationGateVerdict,
  MdEngineKind,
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

type SectionKey = "adapter" | "workflow_gate" | "molnova";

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

  // Dual-Engine & RunBundle parameters
  const [engine, setEngine] = useState<MdEngineKind>("dynamol");
  const [gmxBin, setGmxBin] = useState("gmx");
  const [dynamolBin, setDynamolBin] = useState("dynamol");
  const [molnovaBin, setMolnovaBin] = useState("molnova");
  const [bundleTitle, setBundleTitle] = useState("PM6:BTP-eC9 OPV Active Layer");
  const [groFile, setGroFile] = useState("npt.gro");
  const [topFile, setTopFile] = useState("topol.top");
  const [mdpFile, setMdpFile] = useState("md.mdp");
  const [deffnm, setDeffnm] = useState("opv_prod");
  const [device, setDevice] = useState<"cuda" | "cpu">("cuda");
  const [ntomp, setNtomp] = useState(8);
  const [enableEvap, setEnableEvap] = useState(true);
  const [evapZ, setEvapZ] = useState(9.0);
  const [evapEvery, setEvapEvery] = useState(500);
  const [evapTemplatesText, setEvapTemplatesText] = useState("CF,CN");
  const [emitJsonl, setEmitJsonl] = useState(true);
  const [cloudGpuTier, setCloudGpuTier] = useState("NVIDIA-H100-80GB");

  // Equilibration Gatekeeper & OPV Post-processing
  const [gateStage, setGateStage] = useState("npt");
  const [gateLogFile, setGateLogFile] = useState("md.log");
  const [gateTargetTemp, setGateTargetTemp] = useState(300.0);
  const [gateMaxFmax, setGateMaxFmax] = useState(1000.0);
  const [gateVerdict, setGateVerdict] = useState<EquilibrationGateVerdict | null>(null);
  const [analysisTraj, setAnalysisTraj] = useState("outputs/traj.dmtj");
  const [kmcCouplingJson, setKmcCouplingJson] = useState("");

  // MolNova 600 DPI Handoff
  const [donorRes, setDonorRes] = useState("PM6");
  const [acceptorRes, setAcceptorRes] = useState("BTP");
  const [guestRes, setGuestRes] = useState("");
  const [molnovaBg, setMolnovaBg] = useState<"transparent" | "#FFFFFF">("transparent");
  const [molnovaDpi, setMolnovaDpi] = useState(600);
  const [lastSceneJson, setLastSceneJson] = useState<string>("");

  useEffect(() => {
    probeEnvironment()
      .then((p) => {
        setEnvProbe(p);
        if (p.detected_gmx) setGmxBin(p.detected_gmx);
        if (p.detected_dynamol) setDynamolBin(p.detected_dynamol);
        if (p.detected_molnova) setMolnovaBin(p.detected_molnova);
      })
      .catch(() => {});
    listOpvWorkflowTemplates().then(setTemplates).catch(() => {});
  }, []);

  useEffect(() => {
    inspectRunBundle(workDir)
      .then((b) => {
        setExistingBundle(b);
        if (b) {
          setGroFile(b.structure_gro);
          setTopFile(b.topology_top);
          setMdpFile(b.mdp_file);
          if (b.engine === "gromacs" || b.engine === "dynamol") {
            setEngine(b.engine);
          }
        }
      })
      .catch(() => setExistingBundle(null));
    inspectQcCouplings(workDir)
      .then((list) => {
        setQcSidecars(list);
        if (list.length > 0) {
          setKmcCouplingJson((prev) => prev || list[0].rel_file);
        }
      })
      .catch(() => setQcSidecars([]));
  }, [workDir, overview?.has_run_bundle]);

  useEffect(() => {
    if (overview?.gro_files && overview.gro_files.length > 0 && !overview.gro_files.includes(groFile)) {
      setGroFile(overview.gro_files[0]);
    }
    if (overview?.top_files && overview.top_files.length > 0 && !overview.top_files.includes(topFile)) {
      setTopFile(overview.top_files[0]);
    }
    const logsAndJsonl = [...(overview?.jsonl_files ?? []), ...(overview?.log_files ?? [])];
    if (logsAndJsonl.length > 0 && !logsAndJsonl.includes(gateLogFile)) {
      setGateLogFile(logsAndJsonl[0]);
    }
  }, [overview, groFile, topFile, gateLogFile]);

  const parsedEvapTemplates = () =>
    evapTemplatesText
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

  const buildCurrentCommands = async (): Promise<CommandSpec[]> => {
    const exe = engine === "dynamol" ? dynamolBin : gmxBin;
    return buildDualEngineMdCommands(
      {
        engine,
        executable: exe,
        gro: groFile,
        top: topFile,
        mdp: mdpFile,
        deffnm,
        is_em: false,
        maxwarn: 0,
        device,
        ntomp,
        use_gpu_resident: device === "cuda",
        enable_cuda_graph: device === "cuda",
        evap_z: engine === "dynamol" && enableEvap ? evapZ : null,
        evap_every: engine === "dynamol" && enableEvap ? evapEvery : null,
        evap_templates: engine === "dynamol" && enableEvap ? parsedEvapTemplates() : [],
        use_workflow_json: null,
        emit_telemetry_jsonl: emitJsonl,
      },
      workDir
    );
  };

  const handleExportBundle = async () => {
    try {
      const res = await exportRunBundle(workDir, {
        engine,
        title: bundleTitle,
        structure_gro: groFile,
        topology_top: topFile,
        mdp_file: mdpFile,
        device,
        temp_k: gateTargetTemp,
        pressure_bar: 1.0,
        nsteps: 500000,
        dt_ps: 0.002,
        evap_z: enableEvap ? evapZ : null,
        evap_every: enableEvap ? evapEvery : null,
        evap_templates: parsedEvapTemplates(),
        include_workflow: true,
      });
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
        jobName: deffnm,
        gpuTier: cloudGpuTier,
        commands: cmds,
      });
      triggerTextDownload(`run_cloud_muse_${deffnm}.sh`, script, "text/x-shellscript;charset=utf-8");
      onLog("system", `已生成 Cloud-Ops-Muse (${cloudGpuTier}) 无值守云端运行脚本`);
    } catch (err) {
      onLog("stderr", `生成云端脚本失败: ${err}`);
    }
  };

  const handleCheckGate = async () => {
    try {
      const sep = workDir.includes("\\") ? "\\" : "/";
      const fullPath = `${workDir.replace(/[/\\]+$/, "")}${sep}${gateLogFile}`;
      const verdict = await evaluateEquilibrationGate({
        stage: gateStage,
        logPath: fullPath,
        targetTempK: gateTargetTemp,
        maxFmax: gateMaxFmax,
      });
      setGateVerdict(verdict);
      onLog(verdict.passed ? "system" : "stderr", verdict.summary);
    } catch (err) {
      onLog("stderr", `执行物理平衡门禁检查失败: ${err}`);
    }
  };

  const handleRunOpvPost = async (task: "opv_analyze" | "opv_transport", dryOnly: boolean) => {
    try {
      const outDir = task === "opv_transport" ? "transport_csv" : "analysis_csv";
      const spec = await buildDynamolAnalysis({
        exe: dynamolBin,
        task,
        trajFile: analysisTraj,
        topFile,
        csvOutDir: outDir,
        kmcMode: "all",
        couplingJson: kmcCouplingJson.trim() || undefined,
        workDir,
      });
      if (dryOnly) {
        onDryRun([spec]);
      } else {
        onExecuteCommands([spec]);
      }
    } catch (err) {
      onLog("stderr", `生成 DynaMol OPV 后处理命令失败: ${err}`);
    }
  };

  const handleMolnovaExport = async (launchMode: "json_only" | "interactive" | "headless_png") => {
    try {
      const res = await exportMolnovaScene(workDir, {
        title: bundleTitle,
        structure_file: groFile,
        trajectory_file: analysisTraj.trim() || null,
        topology_file: topFile.trim() || null,
        donor_resname: donorRes.trim() || null,
        acceptor_resname: acceptorRes.trim() || null,
        guest_resname: guestRes.trim() || null,
        background: molnovaBg,
        dpi: molnovaDpi,
      });
      const pretty = JSON.stringify(res.scene, null, 2);
      setLastSceneJson(pretty);
      onLog("system", `已写入 molnova.scene.v1 顶刊渲染清单 -> ${res.scene_path}`);
      await onRefreshWorkspace();

      if (launchMode === "json_only") {
        triggerTextDownload("molnova_scene.json", pretty, "application/json;charset=utf-8");
        return;
      }
      const cmd = await buildMolnovaRenderCommand({
        molnovaBin,
        sceneRelPath: "outputs/molnova_scene.json",
        headlessOutPng: launchMode === "headless_png" ? "outputs/fig_morphology_600dpi.png" : null,
        workDir,
        dpi: molnovaDpi,
      });
      onExecuteCommands([cmd]);
    } catch (err) {
      onLog("stderr", `移交 MolNova 失败: ${err}`);
    }
  };

  const csvFiles = overview?.csv_files ?? [];

  return (
    <div className="gmx-panel p-3.5 space-y-3 text-xs overflow-y-auto">
      {/* Header & Sub-navigation */}
      <div className="gmx-section space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-semibold">
            <Layers className="w-4 h-4 shrink-0" style={{ color: "var(--accent)" }} />
            <span>GROMACS + DynaMol 双引擎与 8 仓库生态联动中枢</span>
            <span
              className="px-2 py-0.5 rounded font-mono text-[10.5px]"
              style={{ backgroundColor: "var(--bg-subtle)", border: "1px solid var(--border-subtle)" }}
            >
              {targetBadge}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                { id: "adapter", label: "双引擎 & RunBundle", icon: Cpu },
                { id: "workflow_gate", label: "OPV 工作流 & 平衡门禁", icon: Activity },
                { id: "molnova", label: "MolNova 600 DPI 移交", icon: Box },
              ] as const
            ).map((t) => {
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

        {/* Detected Ecosystem Binaries Strip */}
        <div
          className="px-2.5 py-1.5 rounded-lg flex flex-wrap items-center gap-3 text-[11px] font-mono"
          style={{ backgroundColor: "var(--bg-subtle)", border: "1px solid var(--border-subtle)" }}
        >
          <span>gmx: <strong>{envProbe?.detected_gmx ?? "PATH 未检出 (手动指定)"}</strong></span>
          <span>dynamol: <strong>{envProbe?.detected_dynamol ?? "PATH 未检出 (手动指定)"}</strong></span>
          <span>molnova: <strong>{envProbe?.detected_molnova ?? "PATH 未检出 (手动指定)"}</strong></span>
          {existingBundle && (
            <span style={{ color: "var(--ok)" }}>
              ✓ 已挂载 bundle.json ({existingBundle.engine})
            </span>
          )}
          {qcSidecars.length > 0 && (
            <span style={{ color: "var(--accent)" }}>
              ✓ opv.qc_couplings.v1 ({qcSidecars.map((q) => `${q.molecule_name}:${q.charge_model}`).join(", ")})
            </span>
          )}
        </div>
      </div>

      {section === "adapter" && (
        <div className="space-y-3">
          <div className="gmx-section space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold">1. 动力学求解引擎切换 (MdEngineAdapter)</span>
              <div className="flex items-center gap-1.5">
                {(["gromacs", "dynamol"] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setEngine(k)}
                    className="gmx-btn gmx-btn-sm font-semibold"
                    style={
                      engine === k
                        ? {
                            backgroundColor: "var(--accent)",
                            borderColor: "var(--accent)",
                            color: "var(--text-inverse)",
                          }
                        : undefined
                    }
                  >
                    {k === "gromacs" ? "GROMACS (gmx)" : "DynaMol (Rust + CUDA)"}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
              <div>
                <label className="gmx-label">实验包标题 (RunBundle / MolNova Title)</label>
                <input
                  value={bundleTitle}
                  onChange={(e) => setBundleTitle(e.target.value)}
                  className="gmx-input"
                />
              </div>
              <div>
                <label className="gmx-label">
                  {engine === "dynamol" ? "DynaMol 可执行文件" : "GROMACS 可执行文件"}
                </label>
                <input
                  value={engine === "dynamol" ? dynamolBin : gmxBin}
                  onChange={(e) =>
                    engine === "dynamol" ? setDynamolBin(e.target.value) : setGmxBin(e.target.value)
                  }
                  className="gmx-input font-mono"
                />
              </div>
              <div>
                <label className="gmx-label">初始结构 (.gro)</label>
                <input value={groFile} onChange={(e) => setGroFile(e.target.value)} className="gmx-input font-mono" />
              </div>
              <div>
                <label className="gmx-label">系统拓扑 (.top · 零绝对盘符)</label>
                <input value={topFile} onChange={(e) => setTopFile(e.target.value)} className="gmx-input font-mono" />
              </div>
              <div>
                <label className="gmx-label">参数文件 (.mdp)</label>
                <input value={mdpFile} onChange={(e) => setMdpFile(e.target.value)} className="gmx-input font-mono" />
              </div>
              <div>
                <label className="gmx-label">输出前缀 (deffnm)</label>
                <input value={deffnm} onChange={(e) => setDeffnm(e.target.value)} className="gmx-input font-mono" />
              </div>
              <div>
                <label className="gmx-label">计算设备 / 线程 (-ntomp)</label>
                <div className="flex items-center gap-1.5">
                  <select
                    value={device}
                    onChange={(e) => setDevice(e.target.value as "cuda" | "cpu")}
                    className="gmx-select"
                  >
                    <option value="cuda">CUDA GPU 全驻留</option>
                    <option value="cpu">CPU 双精度基准</option>
                  </select>
                  <input
                    type="number"
                    min={1}
                    max={64}
                    value={ntomp}
                    onChange={(e) => setNtomp(Number(e.target.value) || 8)}
                    className="gmx-input w-20 font-mono"
                  />
                </div>
              </div>
            </div>

            {/* Dual-Track Solvent Evaporation Comparison Box */}
            <div
              className="p-2.5 rounded-lg space-y-2"
              style={{ backgroundColor: "var(--bg-subtle)", border: "1px solid var(--border-subtle)" }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 font-semibold">
                  <Droplets className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />
                  <span>OPV 溶剂蒸发退火 (SA) 双引擎机制对照</span>
                </div>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={enableEvap}
                    onChange={(e) => setEnableEvap(e.target.checked)}
                  />
                  <span>启用气液界面动态溶剂挥发 (--evap-z)</span>
                </label>
              </div>
              <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-secondary)" }}>
                {engine === "dynamol"
                  ? "当前为 DynaMol 原生蒸发模式：自动启用 3dc 偶极修正 + Z 轴 9-3 墙 + 半各向同性控压，在单次 GPU 驻留事务内按频率动态剔除越过气相阈值的溶剂分子并流式输出 .dmtj 变粒子数轨迹，零停机拓扑错位。"
                  : "当前为 GROMACS 经典模式：采用多轮短步长 NPT 停机 → 按真实空间 Z 坐标剔除顶层溶剂并重编 .top → 重新 grompp 编译循环（可在「MD 12 步流程 -> 溶剂蒸发」执行单轮操作）。"}
              </p>
              {engine === "dynamol" && enableEvap && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                  <div>
                    <label className="gmx-label">气相剔除高度 Z (nm)</label>
                    <input
                      type="number"
                      step={0.2}
                      value={evapZ}
                      onChange={(e) => setEvapZ(Number(e.target.value) || 8.5)}
                      className="gmx-input font-mono"
                    />
                  </div>
                  <div>
                    <label className="gmx-label">蒸发探测步频 (--evap-every)</label>
                    <input
                      type="number"
                      step={100}
                      value={evapEvery}
                      onChange={(e) => setEvapEvery(Number(e.target.value) || 500)}
                      className="gmx-input font-mono"
                    />
                  </div>
                  <div>
                    <label className="gmx-label">挥发溶剂模板名 (逗号分隔)</label>
                    <input
                      value={evapTemplatesText}
                      onChange={(e) => setEvapTemplatesText(e.target.value)}
                      placeholder="CF,CB,CN"
                      className="gmx-input font-mono"
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex items-center gap-1.5 mr-2">
                <input
                  type="checkbox"
                  checked={emitJsonl}
                  onChange={(e) => setEmitJsonl(e.target.checked)}
                />
                <span>流式输出 outputs/telemetry.jsonl</span>
              </label>

              <button
                type="button"
                onClick={handleExportBundle}
                className="gmx-btn gmx-btn-sm"
              >
                <FileJson className="w-3.5 h-3.5" />
                封装 dynamol.run_bundle.v1
              </button>
              <button
                type="button"
                onClick={async () => {
                  try {
                    onDryRun(await buildCurrentCommands());
                  } catch (err) {
                    onLog("stderr", String(err));
                  }
                }}
                className="gmx-btn gmx-btn-sm"
              >
                Dry-Run 预览命令
              </button>
              <button
                type="button"
                onClick={async () => {
                  try {
                    onExecuteCommands(await buildCurrentCommands());
                  } catch (err) {
                    onLog("stderr", String(err));
                  }
                }}
                className="gmx-btn gmx-btn-sm gmx-btn-primary"
              >
                <Play className="w-3.5 h-3.5" />
                启动双引擎模拟
              </button>
              <div className="ml-auto flex items-center gap-1.5">
                <select
                  value={cloudGpuTier}
                  onChange={(e) => setCloudGpuTier(e.target.value)}
                  className="gmx-select text-[11px]"
                >
                  <option value="NVIDIA-H100-80GB">Cloud Muse · H100</option>
                  <option value="Colab-A100-HighMem">Colab · A100 80G</option>
                </select>
                <button type="button" onClick={handleExportCloudMuse} className="gmx-btn gmx-btn-sm">
                  <Cloud className="w-3.5 h-3.5" />
                  导出云端无值守脚本
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {section === "workflow_gate" && (
        <div className="space-y-3">
          {/* Physical Equilibration Gatekeeper */}
          <div className="gmx-section space-y-2.5">
            <div className="font-semibold flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4" style={{ color: "var(--ok)" }} />
              <span>阶段物理平衡判据门禁 (Equilibration Gatekeeper · 拦截盲目生产跑)</span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
              <div>
                <label className="gmx-label">待裁决阶段</label>
                <select
                  value={gateStage}
                  onChange={(e) => setGateStage(e.target.value)}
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
                  value={gateLogFile}
                  onChange={(e) => setGateLogFile(e.target.value)}
                  className="gmx-input font-mono"
                />
              </div>
              <div>
                <label className="gmx-label">目标温度 (K) / Fmax 上限</label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    value={gateTargetTemp}
                    onChange={(e) => setGateTargetTemp(Number(e.target.value) || 300)}
                    className="gmx-input font-mono"
                  />
                  <input
                    type="number"
                    value={gateMaxFmax}
                    onChange={(e) => setGateMaxFmax(Number(e.target.value) || 1000)}
                    className="gmx-input font-mono"
                  />
                </div>
              </div>
              <div className="flex items-end">
                <button
                  type="button"
                  onClick={handleCheckGate}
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
                  value={analysisTraj}
                  onChange={(e) => setAnalysisTraj(e.target.value)}
                  className="gmx-input font-mono"
                />
              </div>
              <div>
                <label className="gmx-label">CalChem 耦合参数 (opv.qc_couplings.v1 JSON · 可选)</label>
                <input
                  value={kmcCouplingJson}
                  onChange={(e) => setKmcCouplingJson(e.target.value)}
                  placeholder="couplings_vij.json"
                  className="gmx-input font-mono"
                />
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => handleRunOpvPost("opv_analyze", false)}
                className="gmx-btn gmx-btn-sm gmx-btn-primary"
              >
                计算形貌 (ρ(z) / π-π g(r) / Herman P₂)
              </button>
              <button
                type="button"
                onClick={() => handleRunOpvPost("opv_transport", false)}
                className="gmx-btn gmx-btn-sm"
              >
                计算输运 (相纯度 / KPM-TLT / ToF 光电流)
              </button>
              <button
                type="button"
                onClick={async () => {
                  try {
                    const cmds = await buildMolforgePipeline({
                      workDir,
                      dynamolExe: dynamolBin,
                      device,
                      ntomp,
                    });
                    onDryRun(cmds);
                    onLog(
                      "system",
                      `已生成 MolForge (opv.qc_couplings.v1) → DynaMol 全链路 3 步流水线预览 (${cmds.length} 条命令)`
                    );
                  } catch (err) {
                    onLog("stderr", `构建 MolForge → DynaMol 流水线失败: ${err}`);
                  }
                }}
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
      )}

      {section === "molnova" && (
        <div className="gmx-section space-y-3">
          <div className="font-semibold flex items-center gap-1.5">
            <Box className="w-4 h-4" style={{ color: "var(--accent)" }} />
            <span>一键移交 MolNova 600 DPI 顶刊 3D 渲染 (molnova.scene.v1 · 超越 VMD + Tachyon)</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div>
              <label className="gmx-label">MolNova 可执行文件</label>
              <input
                value={molnovaBin}
                onChange={(e) => setMolnovaBin(e.target.value)}
                className="gmx-input font-mono"
              />
            </div>
            <div>
              <label className="gmx-label">给体残基名 (Okabe-Ito 蓝 Licorice)</label>
              <input value={donorRes} onChange={(e) => setDonorRes(e.target.value)} className="gmx-input font-mono" />
            </div>
            <div>
              <label className="gmx-label">受体残基名 (Okabe-Ito 朱红 CPK 0.85)</label>
              <input value={acceptorRes} onChange={(e) => setAcceptorRes(e.target.value)} className="gmx-input font-mono" />
            </div>
            <div>
              <label className="gmx-label">第三组分残基名 (可选 · 蓝绿)</label>
              <input value={guestRes} onChange={(e) => setGuestRes(e.target.value)} placeholder="HDO / PCBM" className="gmx-input font-mono" />
            </div>
            <div>
              <label className="gmx-label">导出背景</label>
              <select
                value={molnovaBg}
                onChange={(e) => setMolnovaBg(e.target.value as "transparent" | "#FFFFFF")}
                className="gmx-select"
              >
                <option value="transparent">Alpha 透明底 (组图首选)</option>
                <option value="#FFFFFF">纯白底 (#FFFFFF)</option>
              </select>
            </div>
            <div>
              <label className="gmx-label">物理印刷分辨率 (DPI)</label>
              <input
                type="number"
                min={300}
                max={1200}
                step={100}
                value={molnovaDpi}
                onChange={(e) => setMolnovaDpi(Number(e.target.value) || 600)}
                className="gmx-input font-mono"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleMolnovaExport("json_only")}
              className="gmx-btn gmx-btn-sm"
            >
              <Download className="w-3.5 h-3.5" />
              导出 molnova_scene.json
            </button>
            <button
              type="button"
              onClick={() => handleMolnovaExport("interactive")}
              className="gmx-btn gmx-btn-sm gmx-btn-primary"
            >
              <Play className="w-3.5 h-3.5" />
              在 MolNova 中打开轨迹与形貌
            </button>
            <button
              type="button"
              onClick={() => handleMolnovaExport("headless_png")}
              className="gmx-btn gmx-btn-sm"
            >
              无头直出 600 DPI 顶刊大图
            </button>
          </div>

          {lastSceneJson && (
            <pre
              className="p-2.5 rounded-lg font-mono text-[11px] overflow-x-auto max-h-48"
              style={{ backgroundColor: "var(--bg-subtle)", border: "1px solid var(--border-subtle)" }}
            >
              {lastSceneJson}
            </pre>
          )}
        </div>
      )}
    </div>
  );
};
