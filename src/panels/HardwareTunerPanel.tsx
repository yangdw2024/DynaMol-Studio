import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Download,
  FileCheck2,
  Flame,
  Gauge,
  Play,
  RefreshCw,
  ShieldCheck,
  Wrench,
  Zap,
} from "lucide-react";
import type {
  BinaryIntegrityReport,
  CommandSpec,
  DualConcurrencyPlan,
  HostHardwareAudit,
  MdEngineKind,
  MdpAuditReport,
  WorkspaceOverview,
} from "../types/gromacs";
import {
  build20psBenchmark,
  buildScratchStagingScript,
  buildSmartResume,
  checkBinaryIntegrity,
  lintAndTuneMdp,
  planDualGpuConcurrency,
  probeHostHardware,
  readFile,
  writeFile,
} from "../services/tauriBridge";
import { triggerTextDownload } from "../utils/chartTheme";

interface HardwareTunerPanelProps {
  workDir: string;
  overview: WorkspaceOverview | null;
  onDryRun: (cmds: CommandSpec[]) => void;
  onExecuteCommands: (cmds: CommandSpec[]) => void;
  onOpenEditorFile: (file: string) => void;
  onRefreshWorkspace: () => Promise<void>;
  onLog: (stream: "stdout" | "stderr" | "system", text: string) => void;
}

const SAMPLE_LEGACY_MDP = `; Legacy NPT template with hidden GPU sync bottlenecks
integrator              = md
dt                      = 0.001
nsteps                  = 1000000
cutoff-scheme           = Verlet
nstlist                 = 20
nstcomm                 = 10
tcoupl                  = Berendsen
tc-grps                 = System
tau_t                   = 0.1
ref_t                   = 300
pcoupl                  = Parrinello-Rahman
pcoupltype              = isotropic
tau_p                   = 0.5
ref_p                   = 1.0
compressibility         = 4.5e-5
nstxout                 = 2000
nstvout                 = 2000
nstenergy               = 1000
`;

export const HardwareTunerPanel: React.FC<HardwareTunerPanelProps> = ({
  workDir,
  overview,
  onDryRun,
  onExecuteCommands,
  onOpenEditorFile,
  onRefreshWorkspace,
  onLog,
}) => {
  const [gmxBin, setGmxBin] = useState("gmx");
  const [hw, setHw] = useState<HostHardwareAudit | null>(null);

  // MDP Doctor state
  const [selectedMdpFile, setSelectedMdpFile] = useState("npt.mdp");
  const [mdpInput, setMdpInput] = useState(SAMPLE_LEGACY_MDP);
  const [audit, setAudit] = useState<MdpAuditReport | null>(null);

  // 20 ps Benchmark & Single-GPU Dual-Job Concurrency
  const [benchGro, setBenchGro] = useState("npt.gro");
  const [benchTop, setBenchTop] = useState("topol.top");
  const [benchDt, setBenchDt] = useState(0.002);
  const [dualDeffnmA, setDualDeffnmA] = useState("md_isomer_A");
  const [dualDeffnmB, setDualDeffnmB] = useState("md_isomer_B");
  const [singleJobVramMib, setSingleJobVramMib] = useState(1500);
  const [dualPlan, setDualPlan] = useState<DualConcurrencyPlan | null>(null);

  // Windows Guardrails: Binary CRLF scan, Smart .cpt Resume, NVMe Scratch
  const [trajToScan, setTrajToScan] = useState("md.xtc");
  const [integrityReport, setIntegrityReport] = useState<BinaryIntegrityReport | null>(null);
  const [resumeEngine, setResumeEngine] = useState<MdEngineKind>("gromacs");
  const [resumeDeffnm, setResumeDeffnm] = useState("md");

  const refreshHardware = async () => {
    try {
      const res = await probeHostHardware(gmxBin);
      setHw(res);
    } catch (err) {
      onLog("stderr", `探测本机 GPU 硬件失败: ${err}`);
    }
  };

  useEffect(() => {
    refreshHardware();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const threads = hw?.cpu_logical_threads ?? 16;
    const hasGpu = (hw?.gpus?.length ?? 1) > 0;
    lintAndTuneMdp(mdpInput, threads, hasGpu)
      .then(setAudit)
      .catch(() => {});
  }, [mdpInput, hw]);

  const joinWorkPath = (rel: string): string => {
    const sep = workDir.includes("\\") ? "\\" : "/";
    return `${workDir.replace(/[/\\]+$/, "")}${sep}${rel}`;
  };

  const handleLoadWorkspaceMdp = async (fname: string) => {
    setSelectedMdpFile(fname);
    try {
      const content = await readFile(joinWorkPath(fname));
      if (content.trim()) {
        setMdpInput(content);
        onLog("system", `MDP 医生已读取 ${fname}`);
      }
    } catch (err) {
      onLog("stderr", `读取 ${fname} 失败: ${err}`);
    }
  };

  const handleApplyPatchedMdp = async () => {
    if (!audit) return;
    try {
      const dest = joinWorkPath(selectedMdpFile || "tuned.mdp");
      await writeFile(dest, audit.patched_mdp);
      setMdpInput(audit.patched_mdp);
      onLog("system", `已将热力学等价 GPU 调优补丁写入 ${dest}（原文件已自动备份 .bak）`);
      await onRefreshWorkspace();
    } catch (err) {
      onLog("stderr", `写回优化 MDP 失败: ${err}`);
    }
  };

  const handleRun20psBenchmark = async (execute: boolean) => {
    try {
      const plan = await build20psBenchmark({
        gmxBin,
        mdpText: mdpInput,
        groFile: benchGro,
        topFile: benchTop,
        dtPs: benchDt,
        cpuThreads: hw?.cpu_logical_threads ?? 16,
        workDir,
      });
      await writeFile(joinWorkPath(plan.tuned_mdp_filename), plan.tuned_mdp_content);
      if (execute) {
        onExecuteCommands(plan.commands);
      } else {
        onDryRun(plan.commands);
      }
    } catch (err) {
      onLog("stderr", `生成 20ps 微基准失败: ${err}`);
    }
  };

  const handleComputeDualConcurrency = async () => {
    try {
      const gpu0 = hw?.gpus?.[0];
      const plan = await planDualGpuConcurrency({
        gmxBin,
        deffnmA: dualDeffnmA,
        deffnmB: dualDeffnmB,
        cpuThreads: hw?.cpu_logical_threads ?? 16,
        totalVramMib: gpu0?.vram_total_mib ?? 8192,
        singleJobVramMib,
        gpuTempC: gpu0?.temperature_c ?? 55.0,
        workDir,
      });
      setDualPlan(plan);
      onLog(plan.safe_to_run_dual ? "system" : "stderr", plan.guard_reason);
    } catch (err) {
      onLog("stderr", `计算双并发方案失败: ${err}`);
    }
  };

  const handleScanBinary = async () => {
    try {
      const rep = await checkBinaryIntegrity(joinWorkPath(trajToScan));
      setIntegrityReport(rep);
      onLog(rep.corrupted_ascii_transfer ? "stderr" : "system", rep.summary);
    } catch (err) {
      onLog("stderr", `扫描二进制轨迹失败: ${err}`);
    }
  };

  const handleSmartResume = async (execute: boolean) => {
    try {
      const plan = await buildSmartResume({
        workDir,
        deffnm: resumeDeffnm,
        engine: resumeEngine,
        exePath: resumeEngine === "dynamol" ? "dynamol" : gmxBin,
        groFile: benchGro,
        topFile: benchTop,
      });
      onLog("system", plan.note);
      if (execute) {
        onExecuteCommands([plan.command]);
      } else {
        onDryRun([plan.command]);
      }
    } catch (err) {
      onLog("stderr", `生成智能续跑命令失败: ${err}`);
    }
  };

  const handleDownloadScratchScript = async () => {
    try {
      const ps1 = await buildScratchStagingScript({
        jobName: resumeDeffnm || "opv_md",
        deffnm: resumeDeffnm || "md",
        gmxBin,
      });
      triggerTextDownload(`run_nvme_scratch_${resumeDeffnm || "md"}.ps1`, ps1, "text/plain;charset=utf-8");
      onLog("system", "已导出 Windows NVMe Scratch 暂存区隔离运行与 SHA-256 归档脚本");
    } catch (err) {
      onLog("stderr", `生成暂存区脚本失败: ${err}`);
    }
  };

  const gpu0 = hw?.gpus?.[0];

  return (
    <div className="gmx-panel p-3.5 space-y-3 text-xs overflow-y-auto">
      {/* 1. Host GPU & sm_120 PTX Pre-flight */}
      <div className="gmx-section space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-semibold flex items-center gap-2">
            <Gauge className="w-4 h-4" style={{ color: "var(--accent)" }} />
            <span>本机硬件与 Blackwell sm_120 PTX 预检中心</span>
          </div>
          <div className="flex items-center gap-1.5">
            <input
              value={gmxBin}
              onChange={(e) => setGmxBin(e.target.value)}
              className="gmx-input font-mono w-44"
              placeholder="gmx 可执行路径"
            />
            <button type="button" onClick={refreshHardware} className="gmx-btn gmx-btn-sm">
              <RefreshCw className="w-3.5 h-3.5" />
              重新探测
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 font-mono text-[11px]">
          <div className="p-2 rounded-lg" style={{ backgroundColor: "var(--bg-subtle)" }}>
            <div style={{ color: "var(--text-muted)" }}>CPU 逻辑线程 / 推荐绑核</div>
            <div className="font-semibold text-xs mt-0.5">
              {hw?.cpu_logical_threads ?? "—"}T · 推荐 -ntomp {hw?.recommended_single_job_ntomp ?? 8} -pin on
            </div>
          </div>
          <div className="p-2 rounded-lg" style={{ backgroundColor: "var(--bg-subtle)" }}>
            <div style={{ color: "var(--text-muted)" }}>GPU 架构与算力</div>
            <div className="font-semibold text-xs mt-0.5 truncate">
              {gpu0 ? `${gpu0.name} (cc ${gpu0.compute_cap})` : "未检出 NVIDIA GPU"}
            </div>
          </div>
          <div className="p-2 rounded-lg" style={{ backgroundColor: "var(--bg-subtle)" }}>
            <div style={{ color: "var(--text-muted)" }}>显存 / 温度 / 功耗</div>
            <div className="font-semibold text-xs mt-0.5">
              {gpu0
                ? `${gpu0.vram_used_mib}/${gpu0.vram_total_mib} MiB · ${gpu0.temperature_c}°C · ${gpu0.power_draw_w}W`
                : "—"}
            </div>
          </div>
          <div className="p-2 rounded-lg" style={{ backgroundColor: "var(--bg-subtle)" }}>
            <div style={{ color: "var(--text-muted)" }}>sm_120 PTX #218 校验</div>
            <div
              className="font-semibold text-xs mt-0.5"
              style={{
                color:
                  hw?.sm120_ptx_compatible === false
                    ? "#dc2626"
                    : "var(--ok)",
              }}
            >
              {hw?.sm120_ptx_compatible === false
                ? "✕ 缺少 sm_120 (必崩 #218)"
                : hw?.sm120_ptx_compatible === true
                ? "✓ 原生包含 sm_120"
                : hw?.gmx_cuda_targets ?? "待探测 gmx --version"}
            </div>
          </div>
        </div>

        {hw?.alerts && hw.alerts.length > 0 && (
          <div className="space-y-1">
            {hw.alerts.map((al) => (
              <div
                key={al}
                className="p-2 rounded flex items-center gap-1.5 text-[11px]"
                style={{ backgroundColor: "var(--bg-subtle)", color: "#dc2626" }}
              >
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>{al}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 2. MDP Performance Doctor */}
      <div className="gmx-section space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-semibold flex items-center gap-1.5">
            <Wrench className="w-4 h-4" style={{ color: "var(--accent)" }} />
            <span>MDP 隐形 CPU-GPU 同步杀手扫描器 (热力学等价无损提速)</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {(overview?.mdp_files ?? []).map((mf) => (
              <button
                key={mf}
                type="button"
                onClick={() => handleLoadWorkspaceMdp(mf)}
                className="gmx-btn gmx-btn-sm font-mono text-[11px]"
              >
                载入 {mf}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
          <div>
            <label className="gmx-label">待审查 .mdp 原文 ({selectedMdpFile})</label>
            <textarea
              rows={9}
              value={mdpInput}
              onChange={(e) => setMdpInput(e.target.value)}
              className="gmx-input font-mono text-[11px] w-full"
            />
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="gmx-label mb-0">
                诊断阶段: <strong>{audit?.stage_detected ?? "—"}</strong> · 预计提速:{" "}
                <strong style={{ color: "var(--ok)" }}>{audit?.estimated_speedup_range ?? "1.0x"}</strong>
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleApplyPatchedMdp}
                  className="gmx-btn gmx-btn-sm gmx-btn-primary"
                >
                  <Zap className="w-3.5 h-3.5" />
                  一键写回优化版 .mdp
                </button>
                <button
                  type="button"
                  onClick={() => onOpenEditorFile(selectedMdpFile)}
                  className="gmx-btn gmx-btn-sm"
                >
                  编辑器打开
                </button>
              </div>
            </div>

            <div className="space-y-1.5 max-h-44 overflow-y-auto">
              {audit && audit.findings.length === 0 && (
                <div className="p-2 rounded-lg flex items-center gap-1.5" style={{ color: "var(--ok)" }}>
                  <CheckCircle2 className="w-4 h-4" />
                  <span>当前 .mdp 未检出高频 CPU-GPU 同步陷阱，可满血驻留 GPU。</span>
                </div>
              )}
              {audit?.findings.map((f) => (
                <div
                  key={`${f.code}-${f.key}`}
                  className="p-2 rounded-lg space-y-0.5"
                  style={{ backgroundColor: "var(--bg-subtle)", border: "1px solid var(--border-subtle)" }}
                >
                  <div className="font-semibold flex items-center justify-between">
                    <span>
                      [{f.severity}] {f.key}: <code>{f.current_value}</code> →{" "}
                      <code style={{ color: "var(--ok)" }}>{f.recommended_value}</code>
                    </span>
                    <span className="font-mono text-[10px]" style={{ color: "var(--text-muted)" }}>
                      {f.code}
                    </span>
                  </div>
                  <p className="text-[11px]" style={{ color: "var(--text-secondary)" }}>
                    {f.rationale}
                  </p>
                </div>
              ))}
            </div>

            {audit && (
              <div
                className="p-2 rounded font-mono text-[10.5px]"
                style={{ backgroundColor: "var(--bg-subtle)" }}
              >
                推荐 mdrun 参数: {audit.recommend_cuda_graph ? "GMX_CUDA_GRAPH=1 " : ""}
                gmx mdrun {audit.recommended_mdrun_args.join(" ")}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* 3. 20 ps Micro-Benchmark & Single-GPU -pinoffset Dual Concurrency */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div className="gmx-section space-y-2.5">
          <div className="font-semibold flex items-center gap-1.5">
            <Flame className="w-4 h-4" style={{ color: "var(--accent)" }} />
            <span>长跑前必做：20 ps 自动微基准 (Sync-Tuned vs CUDA Graph)</span>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="gmx-label">结构 (.gro)</label>
              <input value={benchGro} onChange={(e) => setBenchGro(e.target.value)} className="gmx-input font-mono" />
            </div>
            <div>
              <label className="gmx-label">拓扑 (.top)</label>
              <input value={benchTop} onChange={(e) => setBenchTop(e.target.value)} className="gmx-input font-mono" />
            </div>
            <div>
              <label className="gmx-label">步长 dt (ps)</label>
              <input
                type="number"
                step={0.001}
                value={benchDt}
                onChange={(e) => setBenchDt(Number(e.target.value) || 0.002)}
                className="gmx-input font-mono"
              />
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => handleRun20psBenchmark(false)}
              className="gmx-btn gmx-btn-sm"
            >
              预览 20 ps 基准命令
            </button>
            <button
              type="button"
              onClick={() => handleRun20psBenchmark(true)}
              className="gmx-btn gmx-btn-sm gmx-btn-primary"
            >
              <Play className="w-3.5 h-3.5" />
              一键实测 20 ps 微基准
            </button>
          </div>
        </div>

        <div className="gmx-section space-y-2.5">
          <div className="font-semibold flex items-center gap-1.5">
            <Cpu className="w-4 h-4" style={{ color: "var(--accent)" }} />
            <span>单卡双作业 -pinoffset 物理核隔离并发计算器 (榨干 8GB 显存)</span>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="gmx-label">作业 A (deffnm)</label>
              <input value={dualDeffnmA} onChange={(e) => setDualDeffnmA(e.target.value)} className="gmx-input font-mono" />
            </div>
            <div>
              <label className="gmx-label">作业 B (deffnm)</label>
              <input value={dualDeffnmB} onChange={(e) => setDualDeffnmB(e.target.value)} className="gmx-input font-mono" />
            </div>
            <div>
              <label className="gmx-label">单作业显存 (MiB)</label>
              <input
                type="number"
                value={singleJobVramMib}
                onChange={(e) => setSingleJobVramMib(Number(e.target.value) || 1500)}
                className="gmx-input font-mono"
              />
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleComputeDualConcurrency}
              className="gmx-btn gmx-btn-sm gmx-btn-primary"
            >
              校验护栏并生成双并发命令
            </button>
            {dualPlan && (
              <button
                type="button"
                onClick={() => onDryRun([dualPlan.job_a_command, dualPlan.job_b_command])}
                className="gmx-btn gmx-btn-sm"
              >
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

      {/* 4. Windows Engineering Safety Guards */}
      <div className="gmx-section space-y-2.5">
        <div className="font-semibold flex items-center gap-1.5">
          <ShieldCheck className="w-4 h-4" style={{ color: "var(--ok)" }} />
          <span>Windows 本机工程避坑护栏：二进制 CRLF 损坏体检 · 智能 .cpt 续跑 · NVMe 权限暂存</span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
          <div className="flex items-end gap-1.5">
            <div className="flex-1">
              <label className="gmx-label">轨迹/拓扑二进制完整性检查</label>
              <input
                value={trajToScan}
                onChange={(e) => setTrajToScan(e.target.value)}
                placeholder="md.xtc / outputs/traj.dmtj"
                className="gmx-input font-mono"
              />
            </div>
            <button type="button" onClick={handleScanBinary} className="gmx-btn gmx-btn-sm">
              <FileCheck2 className="w-3.5 h-3.5" />
              体检
            </button>
          </div>

          <div className="flex items-end gap-1.5">
            <div className="w-28">
              <label className="gmx-label">续跑引擎</label>
              <select
                value={resumeEngine}
                onChange={(e) => setResumeEngine(e.target.value as MdEngineKind)}
                className="gmx-select"
              >
                <option value="gromacs">GROMACS</option>
                <option value="dynamol">DynaMol</option>
              </select>
            </div>
            <div className="flex-1">
              <label className="gmx-label">前缀 (自动探测 .cpt)</label>
              <input
                value={resumeDeffnm}
                onChange={(e) => setResumeDeffnm(e.target.value)}
                className="gmx-input font-mono"
              />
            </div>
            <button
              type="button"
              onClick={() => handleSmartResume(false)}
              className="gmx-btn gmx-btn-sm"
            >
              预览续跑
            </button>
            <button
              type="button"
              onClick={() => handleSmartResume(true)}
              className="gmx-btn gmx-btn-sm gmx-btn-primary"
            >
              安全续跑
            </button>
          </div>

          <div className="flex items-end">
            <button
              type="button"
              onClick={handleDownloadScratchScript}
              className="gmx-btn gmx-btn-sm w-full justify-center"
              title="规避 Windows Low Integrity 目录 fopen error 13 权限拒绝并自动 SHA-256 归档"
            >
              <Download className="w-3.5 h-3.5" />
              导出 NVMe Scratch 暂存归档脚本 (.ps1)
            </button>
          </div>
        </div>
        {integrityReport && (
          <div
            className="p-2 rounded text-[11px] font-mono"
            style={{
              backgroundColor: "var(--bg-subtle)",
              color: integrityReport.corrupted_ascii_transfer ? "#dc2626" : "var(--ok)",
            }}
          >
            {integrityReport.summary}
          </div>
        )}
      </div>
    </div>
  );
};
