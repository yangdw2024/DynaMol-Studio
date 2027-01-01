import React, { useEffect, useState } from "react";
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
import {
  buildScratchFilename,
  joinWorkspacePath,
  resolveHardwareDefaults,
  SAMPLE_LEGACY_MDP,
} from "./hardwareTuner/hardwareTunerHelpers";
import { HardwareAuditSection } from "./hardwareTuner/HardwareAuditSection";
import { MdpDoctorSection } from "./hardwareTuner/MdpDoctorSection";
import { BenchmarkAndConcurrencySection } from "./hardwareTuner/BenchmarkAndConcurrencySection";
import { WindowsGuardrailsSection } from "./hardwareTuner/WindowsGuardrailsSection";

interface HardwareTunerPanelProps {
  workDir: string;
  overview: WorkspaceOverview | null;
  onDryRun: (cmds: CommandSpec[]) => void;
  onExecuteCommands: (cmds: CommandSpec[]) => void;
  onOpenEditorFile: (file: string) => void;
  onRefreshWorkspace: () => Promise<void>;
  onLog: (stream: "stdout" | "stderr" | "system", text: string) => void;
}

const AUDIT_TITLE = "本机硬件与 Blackwell sm_120 PTX 预检中心";
const DUAL_CONCURRENCY_TITLE = "单卡双作业 -pinoffset 物理核隔离并发计算器 (榨干 8GB 显存)";
const CUDA_GRAPH_ENV_PREFIX = "GMX_CUDA_GRAPH=1 ";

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
  const [selectedMdpFile, setSelectedMdpFile] = useState("npt.mdp");
  const [mdpInput, setMdpInput] = useState(SAMPLE_LEGACY_MDP);
  const [audit, setAudit] = useState<MdpAuditReport | null>(null);

  const [benchGro, setBenchGro] = useState("npt.gro");
  const [benchTop, setBenchTop] = useState("topol.top");
  const [benchDt, setBenchDt] = useState(0.002);
  const [dualDeffnmA, setDualDeffnmA] = useState("md_isomer_A");
  const [dualDeffnmB, setDualDeffnmB] = useState("md_isomer_B");
  const [singleJobVramMib, setSingleJobVramMib] = useState(1500);
  const [dualPlan, setDualPlan] = useState<DualConcurrencyPlan | null>(null);

  const [trajToScan, setTrajToScan] = useState("md.xtc");
  const [integrityReport, setIntegrityReport] = useState<BinaryIntegrityReport | null>(null);
  const [resumeEngine, setResumeEngine] = useState<MdEngineKind>("gromacs");
  const [resumeDeffnm, setResumeDeffnm] = useState("md");

  const refreshHardware = async () => {
    try {
      setHw(await probeHostHardware(gmxBin));
    } catch (err) {
      onLog("stderr", `探测本机 GPU 硬件失败: ${err}`);
    }
  };

  useEffect(() => {
    refreshHardware();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const { cpuThreads, hasGpu } = resolveHardwareDefaults(hw);
    lintAndTuneMdp(mdpInput, cpuThreads, hasGpu).then(setAudit).catch(() => {});
  }, [mdpInput, hw]);

  const handleLoadWorkspaceMdp = async (fname: string) => {
    setSelectedMdpFile(fname);
    try {
      const content = await readFile(joinWorkspacePath(workDir, fname));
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
      const dest = joinWorkspacePath(workDir, selectedMdpFile || "tuned.mdp");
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
      const { cpuThreads } = resolveHardwareDefaults(hw);
      const plan = await build20psBenchmark({
        gmxBin, mdpText: mdpInput, groFile: benchGro, topFile: benchTop,
        dtPs: benchDt, cpuThreads, workDir,
      });
      await writeFile(joinWorkspacePath(workDir, plan.tuned_mdp_filename), plan.tuned_mdp_content);
      if (execute) onExecuteCommands(plan.commands);
      else onDryRun(plan.commands);
    } catch (err) {
      onLog("stderr", `生成 20ps 微基准失败: ${err}`);
    }
  };

  const handleComputeDualConcurrency = async () => {
    try {
      const { cpuThreads, totalVramMib, gpuTempC } = resolveHardwareDefaults(hw);
      const plan = await planDualGpuConcurrency({
        gmxBin, deffnmA: dualDeffnmA, deffnmB: dualDeffnmB,
        cpuThreads, totalVramMib, singleJobVramMib, gpuTempC, workDir,
      });
      setDualPlan(plan);
      onLog(plan.safe_to_run_dual ? "system" : "stderr", plan.guard_reason);
    } catch (err) {
      onLog("stderr", `计算双并发方案失败: ${err}`);
    }
  };

  const handleScanBinary = async () => {
    try {
      const rep = await checkBinaryIntegrity(joinWorkspacePath(workDir, trajToScan));
      setIntegrityReport(rep);
      onLog(rep.corrupted_ascii_transfer ? "stderr" : "system", rep.summary);
    } catch (err) {
      onLog("stderr", `扫描二进制轨迹失败: ${err}`);
    }
  };

  const handleSmartResume = async (execute: boolean) => {
    try {
      const plan = await buildSmartResume({
        workDir, deffnm: resumeDeffnm, engine: resumeEngine,
        exePath: resumeEngine === "dynamol" ? "dynamol" : gmxBin,
        groFile: benchGro, topFile: benchTop,
      });
      onLog("system", plan.note);
      if (execute) onExecuteCommands([plan.command]);
      else onDryRun([plan.command]);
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
      triggerTextDownload(buildScratchFilename(resumeDeffnm), ps1, "text/plain;charset=utf-8");
      onLog("system", "已导出 Windows NVMe Scratch 暂存区隔离运行与 SHA-256 归档脚本");
    } catch (err) {
      onLog("stderr", `生成暂存区脚本失败: ${err}`);
    }
  };

  return (
    <div className="gmx-panel p-3.5 space-y-3 text-xs overflow-y-auto">
      <HardwareAuditSection
        title={AUDIT_TITLE}
        gmxBin={gmxBin}
        onGmxBinChange={setGmxBin}
        onRefresh={refreshHardware}
        hw={hw}
      />

      <MdpDoctorSection
        mdpFiles={overview?.mdp_files ?? []}
        selectedMdpFile={selectedMdpFile}
        mdpInput={mdpInput}
        onMdpInputChange={setMdpInput}
        audit={audit}
        cudaGraphEnvPrefix={CUDA_GRAPH_ENV_PREFIX}
        onLoadWorkspaceMdp={handleLoadWorkspaceMdp}
        onApplyPatchedMdp={handleApplyPatchedMdp}
        onOpenEditorFile={onOpenEditorFile}
      />

      <BenchmarkAndConcurrencySection
        dualTitle={DUAL_CONCURRENCY_TITLE}
        benchGro={benchGro}
        onBenchGroChange={setBenchGro}
        benchTop={benchTop}
        onBenchTopChange={setBenchTop}
        benchDt={benchDt}
        onBenchDtChange={setBenchDt}
        onRun20psBenchmark={handleRun20psBenchmark}
        dualDeffnmA={dualDeffnmA}
        onDualDeffnmAChange={setDualDeffnmA}
        dualDeffnmB={dualDeffnmB}
        onDualDeffnmBChange={setDualDeffnmB}
        singleJobVramMib={singleJobVramMib}
        onSingleJobVramMibChange={setSingleJobVramMib}
        dualPlan={dualPlan}
        onComputeDualConcurrency={handleComputeDualConcurrency}
        onPreviewDualCommands={() => dualPlan && onDryRun([dualPlan.job_a_command, dualPlan.job_b_command])}
      />

      <WindowsGuardrailsSection
        trajToScan={trajToScan}
        onTrajToScanChange={setTrajToScan}
        onScanBinary={handleScanBinary}
        integrityReport={integrityReport}
        resumeEngine={resumeEngine}
        onResumeEngineChange={setResumeEngine}
        resumeDeffnm={resumeDeffnm}
        onResumeDeffnmChange={setResumeDeffnm}
        onSmartResume={handleSmartResume}
        onDownloadScratchScript={handleDownloadScratchScript}
      />
    </div>
  );
};
