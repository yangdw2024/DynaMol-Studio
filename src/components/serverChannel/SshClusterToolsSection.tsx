import React from "react";
import { Check, Copy, Download, FileCode2, Link2 } from "lucide-react";
import type { SchedulerKind, SshTunnelPlan } from "../../types/gromacs";
import type { BatchScriptFormState } from "./serverChannelHelpers";

interface SshClusterToolsSectionProps {
  scheduler: SchedulerKind;
  canQuerySsh: boolean;
  remoteFiles: string[];
  pullingFile: string | null;
  onPullArtifact: (fname: string) => void;
  hpcJobId: string;
  onChangeHpcJobId: (v: string) => void;
  schedulerMsg: string | null;
  onQuerySchedulerStatus: () => void;
  onCancelSchedulerJob: () => void;
  batchForm: BatchScriptFormState;
  onChangeBatchForm: (next: BatchScriptFormState) => void;
  batchScriptPreview: string | null;
  batchCopied: boolean;
  onGenerateBatchScript: () => void;
  onCopyBatchScript: () => void;
  tunnelLocalPort: number;
  tunnelRemotePort: number;
  tunnelPlan: SshTunnelPlan | null;
  tunnelCopied: "ssh" | "remote" | null;
  onChangeTunnelLocalPort: (v: number) => void;
  onChangeTunnelRemotePort: (v: number) => void;
  onBuildTunnel: () => void;
  onCopyTunnel: (kind: "ssh" | "remote", text: string) => void;
}

export const SshClusterToolsSection: React.FC<SshClusterToolsSectionProps> = ({
  scheduler,
  canQuerySsh,
  remoteFiles,
  pullingFile,
  onPullArtifact,
  hpcJobId,
  onChangeHpcJobId,
  schedulerMsg,
  onQuerySchedulerStatus,
  onCancelSchedulerJob,
  batchForm,
  onChangeBatchForm,
  batchScriptPreview,
  batchCopied,
  onGenerateBatchScript,
  onCopyBatchScript,
  tunnelLocalPort,
  tunnelRemotePort,
  tunnelPlan,
  tunnelCopied,
  onChangeTunnelLocalPort,
  onChangeTunnelRemotePort,
  onBuildTunnel,
  onCopyTunnel,
}) => {
  const isPbs = scheduler === "pbs";

  return (
    <>
      {remoteFiles.length > 0 && (
        <div className="space-y-1.5 pt-1">
          <div className="text-[11px] font-semibold" style={{ color: "var(--text-secondary)" }}>
            远端白名单产物（安全 <code>scp</code> 拉回至本地工作区，覆盖前写 <code>.bak</code>）
          </div>
          <div className="max-h-36 overflow-y-auto space-y-1">
            {remoteFiles.map((fname) => (
              <div
                key={fname}
                className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg"
                style={{
                  backgroundColor: "var(--bg-panel)",
                  border: "1px solid var(--border-subtle)",
                }}
              >
                <span className="font-mono text-[11px] truncate">{fname}</span>
                <button
                  type="button"
                  disabled={pullingFile === fname}
                  onClick={() => onPullArtifact(fname)}
                  className="gmx-btn gmx-btn-sm h-[24px] text-[10.5px] shrink-0"
                >
                  <Download className="w-3 h-3" />
                  {pullingFile === fname ? "拉取中..." : "拉回本地"}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {scheduler !== "direct" && (
        <div
          className="rounded-lg p-3 space-y-2"
          style={{
            backgroundColor: "var(--bg-panel)",
            border: "1px solid var(--border-subtle)",
          }}
        >
          <div className="text-[11px] font-semibold">队列作业控制 ({scheduler})</div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={hpcJobId}
              onChange={(e) => onChangeHpcJobId(e.target.value)}
              placeholder="输入数字 Job ID"
              className="gmx-input h-[28px] w-40 font-mono text-[11px]"
            />
            <button
              type="button"
              disabled={!canQuerySsh || !hpcJobId.trim()}
              onClick={onQuerySchedulerStatus}
              className="gmx-btn gmx-btn-sm"
            >
              查询状态 ({scheduler === "slurm" ? "squeue" : "qstat"})
            </button>
            <button
              type="button"
              disabled={!canQuerySsh || !hpcJobId.trim()}
              onClick={onCancelSchedulerJob}
              className="gmx-btn gmx-btn-sm"
              style={{ color: "var(--danger)", borderColor: "var(--danger)" }}
            >
              取消作业 ({scheduler === "slurm" ? "scancel" : "qdel"})
            </button>
          </div>
          {schedulerMsg && (
            <pre
              className="font-mono text-[10.5px] p-2 rounded overflow-x-auto"
              style={{ backgroundColor: "var(--bg-code)" }}
            >
              {schedulerMsg}
            </pre>
          )}
        </div>
      )}

      <div
        className="rounded-lg p-3 space-y-2"
        style={{
          backgroundColor: "var(--bg-panel)",
          border: "1px solid var(--border-subtle)",
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] font-semibold flex items-center gap-1.5">
            <FileCode2 className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />
            HPC 批处理提交脚本预览 ({isPbs ? "PBS Pro / Torque (#PBS)" : "Slurm (#SBATCH)"})
          </span>
          <div className="flex items-center gap-1.5">
            <button type="button" onClick={onGenerateBatchScript} className="gmx-btn gmx-btn-sm">
              生成 {isPbs ? "PBS" : "Slurm"} 脚本
            </button>
            {batchScriptPreview && (
              <button
                type="button"
                onClick={onCopyBatchScript}
                className="gmx-btn gmx-btn-sm h-[24px] text-[10px]"
              >
                {batchCopied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                {batchCopied ? "已复制" : "复制脚本"}
              </button>
            )}
          </div>
        </div>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(110px,1fr))] gap-2">
          <label className="space-y-1">
            <span className="gmx-label">作业名</span>
            <input
              value={batchForm.jobName}
              onChange={(e) => onChangeBatchForm({ ...batchForm, jobName: e.target.value })}
              className="gmx-input h-[28px] font-mono text-[11px]"
            />
          </label>
          <label className="space-y-1">
            <span className="gmx-label">{isPbs ? "队列 (Queue)" : "分区 (Partition)"}</span>
            <input
              value={batchForm.partitionOrQueue}
              onChange={(e) => onChangeBatchForm({ ...batchForm, partitionOrQueue: e.target.value })}
              className="gmx-input h-[28px] font-mono text-[11px]"
            />
          </label>
          <label className="space-y-1">
            <span className="gmx-label">节点数</span>
            <input
              type="number"
              min={1}
              value={batchForm.nodes}
              onChange={(e) => onChangeBatchForm({ ...batchForm, nodes: Number(e.target.value) })}
              className="gmx-input h-[28px] font-mono text-[11px]"
            />
          </label>
          <label className="space-y-1">
            <span className="gmx-label">CPU 核数</span>
            <input
              type="number"
              min={1}
              value={batchForm.cpus}
              onChange={(e) => onChangeBatchForm({ ...batchForm, cpus: Number(e.target.value) })}
              className="gmx-input h-[28px] font-mono text-[11px]"
            />
          </label>
          <label className="space-y-1">
            <span className="gmx-label">GPU 卡数</span>
            <input
              type="number"
              min={0}
              value={batchForm.gpus}
              onChange={(e) => onChangeBatchForm({ ...batchForm, gpus: Number(e.target.value) })}
              className="gmx-input h-[28px] font-mono text-[11px]"
            />
          </label>
          <label className="space-y-1">
            <span className="gmx-label">时长 (Walltime)</span>
            <input
              value={batchForm.walltime}
              onChange={(e) => onChangeBatchForm({ ...batchForm, walltime: e.target.value })}
              className="gmx-input h-[28px] font-mono text-[11px]"
            />
          </label>
        </div>
        {batchScriptPreview && (
          <pre
            className="font-mono text-[10.5px] p-2.5 rounded overflow-x-auto max-h-44"
            style={{ backgroundColor: "var(--bg-code)", color: "var(--text-primary)" }}
          >
            {batchScriptPreview}
          </pre>
        )}
      </div>

      <div
        className="rounded-lg p-3 space-y-2"
        style={{
          backgroundColor: "var(--bg-panel)",
          border: "1px solid var(--border-subtle)",
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] font-semibold flex items-center gap-1.5">
            <Link2 className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />
            零下载远端 Web 守护进程 SSH 隧道 (Zero-Download HPC Streaming)
          </span>
          <button type="button" disabled={!canQuerySsh} onClick={onBuildTunnel} className="gmx-btn gmx-btn-sm">
            生成隧道命令
          </button>
        </div>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-2">
          <label className="space-y-1">
            <span className="gmx-label">本地映射端口 (&gt;= 1024)</span>
            <input
              type="number"
              min={1024}
              max={65535}
              value={tunnelLocalPort}
              onChange={(e) => onChangeTunnelLocalPort(Number(e.target.value))}
              className="gmx-input h-[28px] font-mono text-[11px]"
            />
          </label>
          <label className="space-y-1">
            <span className="gmx-label">远端守护进程端口 (&gt;= 1024)</span>
            <input
              type="number"
              min={1024}
              max={65535}
              value={tunnelRemotePort}
              onChange={(e) => onChangeTunnelRemotePort(Number(e.target.value))}
              className="gmx-input h-[28px] font-mono text-[11px]"
            />
          </label>
        </div>
        {tunnelPlan && (
          <div className="space-y-1.5 text-[10.5px]">
            <div style={{ color: "var(--text-secondary)" }}>{tunnelPlan.note}</div>
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold">① 远端 HPC 节点启动守护进程：</span>
              <button
                type="button"
                onClick={() => onCopyTunnel("remote", tunnelPlan.remote_daemon_command)}
                className="gmx-btn gmx-btn-sm h-[22px] text-[10px]"
              >
                {tunnelCopied === "remote" ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                {tunnelCopied === "remote" ? "已复制" : "复制"}
              </button>
            </div>
            <pre className="font-mono text-[10.5px] p-2 rounded overflow-x-auto" style={{ backgroundColor: "var(--bg-code)" }}>
              {tunnelPlan.remote_daemon_command}
            </pre>
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold">② 本机建立 SSH 隧道（打开 {tunnelPlan.local_url}）：</span>
              <button
                type="button"
                onClick={() => onCopyTunnel("ssh", tunnelPlan.tunnel_cli_preview)}
                className="gmx-btn gmx-btn-sm h-[22px] text-[10px]"
              >
                {tunnelCopied === "ssh" ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                {tunnelCopied === "ssh" ? "已复制" : "复制"}
              </button>
            </div>
            <pre
              className="font-mono text-[10.5px] p-2 rounded overflow-x-auto whitespace-pre-wrap break-all"
              style={{ backgroundColor: "var(--bg-code)" }}
            >
              {tunnelPlan.tunnel_cli_preview}
            </pre>
          </div>
        )}
      </div>
    </>
  );
};
