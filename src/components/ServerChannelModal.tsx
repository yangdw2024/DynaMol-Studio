import React, { useEffect, useState } from "react";
import { RefreshCw, Server, X } from "lucide-react";
import type {
  ExecutionTarget,
  Language,
  SchedulerKind,
  SshProfile,
  SshTunnelPlan,
} from "../types/gromacs";
import {
  buildPbsScript,
  buildSlurmScript,
  buildSshDaemonTunnel,
  listRemoteDir,
  loadSshProfiles,
  probeEnvironment,
  probeRemoteCluster,
  pullRemoteArtifact,
  saveSshProfiles,
  schedulerCancel,
  schedulerStatus,
  testSshConnection,
  type EnvironmentProbe,
} from "../services/tauriBridge";
import {
  buildDefaultPbsJobConfig,
  buildDefaultSlurmJobConfig,
  buildExecutionTargetFromForm,
  DEFAULT_BATCH_SCRIPT_FORM,
  isAllowedPullArtifact,
  removeSshProfile,
  upsertSshProfile,
  type BatchScriptFormState,
  type ServerChannelFormState,
} from "./serverChannel/serverChannelHelpers";
import { LocalWslSection } from "./serverChannel/LocalWslSection";
import { SshProfileSection } from "./serverChannel/SshProfileSection";
import { SshClusterToolsSection } from "./serverChannel/SshClusterToolsSection";

interface ServerChannelModalProps {
  open: boolean;
  lang: Language;
  workDir?: string;
  target: ExecutionTarget;
  onChangeTarget: (t: ExecutionTarget) => void;
  onOpenStructure3D?: (file: string) => void;
  onOpenXvg?: (file: string) => void;
  onRefreshWorkspace?: () => void;
  onLog?: (stream: "stdout" | "stderr" | "system", text: string) => void;
  onClose: () => void;
}

function initialFormFromTarget(target: ExecutionTarget): ServerChannelFormState {
  return {
    mode: target.type,
    distro: target.type === "Wsl2" ? target.distro : "",
    gromacsRoot: target.type === "Wsl2" ? target.gromacs_root : "",
    wslEnv: target.type === "Wsl2" ? target.env_script ?? "" : "",
    selectedProfileId: "",
    label: target.type === "LinuxSsh" ? target.label ?? "" : "",
    host: target.type === "LinuxSsh" ? target.host : "",
    port: target.type === "LinuxSsh" ? target.port : 22,
    username: target.type === "LinuxSsh" ? target.username : "",
    identityFile: target.type === "LinuxSsh" ? target.identity_file ?? "" : "",
    remoteEnv: target.type === "LinuxSsh" ? target.remote_env_script ?? "" : "",
    remoteWorkdir: target.type === "LinuxSsh" ? target.remote_workdir : "",
    scheduler: target.type === "LinuxSsh" && target.scheduler ? target.scheduler : "direct",
  };
}

export const ServerChannelModal: React.FC<ServerChannelModalProps> = ({
  open,
  lang,
  workDir = ".",
  target,
  onChangeTarget,
  onOpenStructure3D,
  onOpenXvg,
  onRefreshWorkspace,
  onLog,
  onClose,
}) => {
  const [form, setForm] = useState<ServerChannelFormState>(() => initialFormFromTarget(target));
  const [profiles, setProfiles] = useState<SshProfile[]>([]);
  const [envProbe, setEnvProbe] = useState<EnvironmentProbe | null>(null);
  const [probeMsg, setProbeMsg] = useState<string | null>(null);
  const [clusterReport, setClusterReport] = useState<string | null>(null);
  const [remoteFiles, setRemoteFiles] = useState<string[]>([]);
  const [hpcJobId, setHpcJobId] = useState("");
  const [schedulerMsg, setSchedulerMsg] = useState<string | null>(null);
  const [probing, setProbing] = useState(false);
  const [pullingFile, setPullingFile] = useState<string | null>(null);
  const [probeFailed, setProbeFailed] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [tunnelLocalPort, setTunnelLocalPort] = useState(18765);
  const [tunnelRemotePort, setTunnelRemotePort] = useState(18765);
  const [tunnelPlan, setTunnelPlan] = useState<SshTunnelPlan | null>(null);
  const [tunnelCopied, setTunnelCopied] = useState<"ssh" | "remote" | null>(null);
  const [batchForm, setBatchForm] = useState<BatchScriptFormState>(DEFAULT_BATCH_SCRIPT_FORM);
  const [batchScriptPreview, setBatchScriptPreview] = useState<string | null>(null);
  const [batchCopied, setBatchCopied] = useState(false);

  const patchForm = (patch: Partial<ServerChannelFormState>) =>
    setForm((prev) => ({ ...prev, ...patch }));

  const runEnvProbe = async () => {
    try {
      setEnvProbe(await probeEnvironment());
    } catch {
      setEnvProbe(null);
    }
  };

  useEffect(() => {
    if (open) {
      setFormError(null);
      runEnvProbe();
      loadSshProfiles().then(setProfiles).catch(() => setProfiles([]));
    }
  }, [open]);

  if (!open) return null;

  const sshParams = {
    host: form.host.trim(),
    port: form.port,
    username: form.username.trim(),
    identityFile: form.identityFile.trim() || null,
  };
  const canQuerySsh = Boolean(form.host.trim() && form.username.trim() && !probing);

  const handleLoadProfile = (id: string) => {
    const p = profiles.find((x) => x.id === id);
    if (!p) {
      patchForm({ selectedProfileId: id });
      return;
    }
    patchForm({
      selectedProfileId: id,
      label: p.label,
      host: p.host,
      port: p.port,
      username: p.username,
      identityFile: p.identity_file ?? "",
      remoteEnv: p.remote_env_script ?? "",
      remoteWorkdir: p.remote_workdir,
      scheduler: p.scheduler,
    });
    setFormError(null);
  };

  const handleSaveProfile = async () => {
    if (!form.host.trim() || !form.username.trim()) {
      setFormError("保存节点 Profile 前请填写 Host 与 Username。");
      return;
    }
    const id = form.selectedProfileId || `node-${Date.now()}`;
    const entry: SshProfile = {
      id,
      label: form.label.trim() || `${form.username.trim()}@${form.host.trim()}`,
      host: form.host.trim(),
      port: Number(form.port) || 22,
      username: form.username.trim(),
      identity_file: form.identityFile.trim() || null,
      remote_env_script: form.remoteEnv.trim() || null,
      remote_workdir: form.remoteWorkdir.trim() || "~",
      scheduler: form.scheduler,
    };
    const next = upsertSshProfile(profiles, entry);
    try {
      await saveSshProfiles(next);
      setProfiles(next);
      patchForm({ selectedProfileId: id });
      setProbeFailed(false);
      setProbeMsg(`已保存节点「${entry.label}」（仅非敏感元数据，不含密码或私钥内容）`);
    } catch (err) {
      setFormError(String(err));
    }
  };

  const handleDeleteProfile = async (id: string) => {
    const next = removeSshProfile(profiles, id);
    try {
      await saveSshProfiles(next);
      setProfiles(next);
      if (form.selectedProfileId === id) patchForm({ selectedProfileId: "" });
    } catch (err) {
      setFormError(String(err));
    }
  };

  const apply = () => {
    setFormError(null);
    const res = buildExecutionTargetFromForm(form, lang);
    if ("error" in res) {
      setFormError(res.error);
      return;
    }
    onChangeTarget(res.target);
    onClose();
  };

  const handleGenerateBatchScript = async () => {
    setFormError(null);
    try {
      const script =
        form.scheduler === "pbs"
          ? await buildPbsScript(buildDefaultPbsJobConfig(batchForm, form.remoteWorkdir, form.remoteEnv))
          : await buildSlurmScript(buildDefaultSlurmJobConfig(batchForm, form.remoteWorkdir, form.remoteEnv));
      setBatchScriptPreview(script);
    } catch (err) {
      setFormError(String(err));
    }
  };

  return (
    <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-black/55 backdrop-blur-sm p-4">
      <div
        className="w-full max-w-3xl max-h-[90vh] flex flex-col rounded-2xl overflow-hidden"
        style={{
          backgroundColor: "var(--bg-panel)",
          border: "1px solid var(--border-strong)",
          boxShadow: "var(--shadow-md)",
          color: "var(--text-primary)",
        }}
      >
        <div
          className="flex items-center justify-between px-5 py-3.5 shrink-0"
          style={{ borderBottom: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-subtle)" }}
        >
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Server className="w-4 h-4" style={{ color: "var(--accent)" }} />
            <span>
              {lang === "zh"
                ? "计算通道配置 (Local / WSL2 / 多节点 SSH & HPC)"
                : "Compute Target Channel (Local / WSL2 / Multi-Node SSH & HPC)"}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={runEnvProbe} title="重新探测本机 PATH / WSL / ~/.ssh/config" className="gmx-btn gmx-btn-sm">
              <RefreshCw className="w-3 h-3" />
              重新探测
            </button>
            <button type="button" onClick={onClose} className="p-1 rounded hover:bg-[var(--bg-hover)]" style={{ color: "var(--text-secondary)" }}>
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-5 space-y-4 text-xs overflow-y-auto flex-1">
          <LocalWslSection
            lang={lang}
            form={form}
            patchForm={patchForm}
            onChangeMode={(mode) => {
              patchForm({ mode });
              setFormError(null);
            }}
            envProbe={envProbe}
            formError={formError}
          />

          {form.mode === "LinuxSsh" && (
            <div
              className="space-y-3 rounded-xl p-4"
              style={{ backgroundColor: "var(--bg-subtle)", border: "1px solid var(--border-subtle)" }}
            >
              <SshProfileSection
                profiles={profiles}
                form={form}
                patchForm={patchForm}
                envProbe={envProbe}
                canQuerySsh={canQuerySsh}
                probing={probing}
                probeMsg={probeMsg}
                probeFailed={probeFailed}
                clusterReport={clusterReport}
                onNewProfile={() =>
                  patchForm({ selectedProfileId: "", label: "", host: "", username: "", identityFile: "", remoteEnv: "", remoteWorkdir: "", scheduler: "direct" })
                }
                onSaveProfile={handleSaveProfile}
                onLoadProfile={handleLoadProfile}
                onDeleteProfile={handleDeleteProfile}
                onTestSsh={async () => {
                  setProbing(true);
                  setProbeFailed(false);
                  setProbeMsg(null);
                  try {
                    setProbeMsg(await testSshConnection({ ...sshParams, remoteEnvScript: form.remoteEnv.trim() || null, remoteWorkdir: form.remoteWorkdir.trim() }));
                  } catch (err) {
                    setProbeFailed(true);
                    setProbeMsg(String(err));
                  } finally {
                    setProbing(false);
                  }
                }}
                onProbeCluster={async () => {
                  setProbing(true);
                  setClusterReport(null);
                  setProbeFailed(false);
                  try {
                    const report = await probeRemoteCluster({ ...sshParams, remoteEnvScript: form.remoteEnv.trim() || null });
                    setClusterReport(report.trim());
                    const m = report.match(/^SCHEDULER=(slurm|sge|pbs|none)/m);
                    if (m) patchForm({ scheduler: m[1] === "none" ? "direct" : (m[1] as SchedulerKind) });
                  } catch (err) {
                    setProbeFailed(true);
                    setProbeMsg(String(err));
                  } finally {
                    setProbing(false);
                  }
                }}
                onListRemoteFiles={async () => {
                  setProbing(true);
                  try {
                    const files = await listRemoteDir({ ...sshParams, remoteDir: form.remoteWorkdir.trim() });
                    setRemoteFiles(files.filter(isAllowedPullArtifact));
                    setProbeFailed(false);
                    setProbeMsg(`远端目录返回 ${files.length} 个文件（仅展示白名单扩展名）`);
                  } catch (err) {
                    setProbeFailed(true);
                    setProbeMsg(String(err));
                  } finally {
                    setProbing(false);
                  }
                }}
              />

              <div className="text-[10.5px]" style={{ color: "var(--text-muted)" }}>
                安全基线：强制 <code>BatchMode=yes</code> + <code>StrictHostKeyChecking=yes</code> + POSIX 单引号转义；停止直连作业终止本地 ssh 代理后请核查远端脱离进程，队列作业调用真实 <code>scancel/qdel</code>。
              </div>

              <SshClusterToolsSection
                scheduler={form.scheduler}
                canQuerySsh={canQuerySsh}
                remoteFiles={remoteFiles}
                pullingFile={pullingFile}
                onPullArtifact={async (fname) => {
                  setPullingFile(fname);
                  try {
                    const remoteFull = `${form.remoteWorkdir.trim().replace(/\/+$/, "")}/${fname}`;
                    const msg = await pullRemoteArtifact({ ...sshParams, remoteFile: remoteFull, localWorkDir: workDir, localFilename: fname });
                    setProbeFailed(false);
                    setProbeMsg(msg);
                    onLog?.("system", msg);
                    onRefreshWorkspace?.();
                    if (fname.toLowerCase().endsWith(".xvg")) onOpenXvg?.(fname);
                    if (fname.toLowerCase().endsWith(".gro") || fname.toLowerCase().endsWith(".pdb")) onOpenStructure3D?.(fname);
                  } catch (err) {
                    setProbeFailed(true);
                    setProbeMsg(String(err));
                  } finally {
                    setPullingFile(null);
                  }
                }}
                hpcJobId={hpcJobId}
                onChangeHpcJobId={setHpcJobId}
                schedulerMsg={schedulerMsg}
                onQuerySchedulerStatus={async () => {
                  try {
                    const out = await schedulerStatus({ ...sshParams, scheduler: form.scheduler, jobId: hpcJobId.trim() });
                    setSchedulerMsg(out.trim() || "队列无返回内容");
                  } catch (err) {
                    setSchedulerMsg(String(err));
                  }
                }}
                onCancelSchedulerJob={async () => {
                  try {
                    const out = await schedulerCancel({ ...sshParams, scheduler: form.scheduler, jobId: hpcJobId.trim() });
                    setSchedulerMsg(out.trim() || "已发送取消指令");
                  } catch (err) {
                    setSchedulerMsg(String(err));
                  }
                }}
                batchForm={batchForm}
                onChangeBatchForm={setBatchForm}
                batchScriptPreview={batchScriptPreview}
                batchCopied={batchCopied}
                onGenerateBatchScript={handleGenerateBatchScript}
                onCopyBatchScript={() => {
                  if (!batchScriptPreview) return;
                  navigator.clipboard.writeText(batchScriptPreview);
                  setBatchCopied(true);
                  setTimeout(() => setBatchCopied(false), 1500);
                }}
                tunnelLocalPort={tunnelLocalPort}
                tunnelRemotePort={tunnelRemotePort}
                tunnelPlan={tunnelPlan}
                tunnelCopied={tunnelCopied}
                onChangeTunnelLocalPort={setTunnelLocalPort}
                onChangeTunnelRemotePort={setTunnelRemotePort}
                onBuildTunnel={async () => {
                  setFormError(null);
                  try {
                    setTunnelPlan(await buildSshDaemonTunnel({ ...sshParams, localPort: Number(tunnelLocalPort) || 18765, remotePort: Number(tunnelRemotePort) || 18765 }));
                  } catch (err) {
                    setFormError(String(err));
                  }
                }}
                onCopyTunnel={(kind, text) => {
                  navigator.clipboard.writeText(text);
                  setTunnelCopied(kind);
                  setTimeout(() => setTunnelCopied(null), 1500);
                }}
              />
            </div>
          )}
        </div>

        <div
          className="flex items-center justify-end gap-2 px-5 py-3 shrink-0"
          style={{ borderTop: "1px solid var(--border-subtle)", backgroundColor: "var(--bg-subtle)" }}
        >
          <button type="button" onClick={onClose} className="gmx-btn">{lang === "zh" ? "取消" : "Cancel"}</button>
          <button type="button" onClick={apply} className="gmx-btn gmx-btn-primary">{lang === "zh" ? "应用计算通道" : "Apply Target"}</button>
        </div>
      </div>
    </div>
  );
};
