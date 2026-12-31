import React from "react";
import { CheckCircle2, FolderSearch, Plus, ShieldCheck, Trash2 } from "lucide-react";
import type { SchedulerKind, SshProfile } from "../../types/gromacs";
import type { EnvironmentProbe } from "../../services/tauriBridge";
import type { ServerChannelFormState } from "./serverChannelHelpers";

interface SshProfileSectionProps {
  profiles: SshProfile[];
  form: ServerChannelFormState;
  patchForm: (patch: Partial<ServerChannelFormState>) => void;
  envProbe: EnvironmentProbe | null;
  canQuerySsh: boolean;
  probing: boolean;
  probeMsg: string | null;
  probeFailed: boolean;
  clusterReport: string | null;
  onNewProfile: () => void;
  onSaveProfile: () => void;
  onLoadProfile: (id: string) => void;
  onDeleteProfile: (id: string) => void;
  onTestSsh: () => void;
  onProbeCluster: () => void;
  onListRemoteFiles: () => void;
}

export const SshProfileSection: React.FC<SshProfileSectionProps> = ({
  profiles,
  form,
  patchForm,
  envProbe,
  canQuerySsh,
  probing,
  probeMsg,
  probeFailed,
  clusterReport,
  onNewProfile,
  onSaveProfile,
  onLoadProfile,
  onDeleteProfile,
  onTestSsh,
  onProbeCluster,
  onListRemoteFiles,
}) => {
  const { selectedProfileId, label, host, port, username, identityFile, remoteEnv, remoteWorkdir, scheduler } = form;
  return (
    <>
      <div
        className="rounded-xl p-3 space-y-2"
        style={{
          backgroundColor: "var(--bg-subtle)",
          border: "1px solid var(--border-subtle)",
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold flex items-center gap-1.5 text-[11.5px]">
            <ShieldCheck className="w-3.5 h-3.5" style={{ color: "var(--ok)" }} />
            多节点 Profile（仅存非敏感元数据，绝不保存密码或私钥内容）
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onNewProfile}
              className="gmx-btn gmx-btn-sm h-[25px] text-[10.5px]"
            >
              <Plus className="w-3 h-3" />
              新建
            </button>
            <button
              type="button"
              onClick={onSaveProfile}
              className="gmx-btn gmx-btn-sm h-[25px] text-[10.5px]"
            >
              保存节点
            </button>
          </div>
        </div>
        {profiles.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {profiles.map((p) => {
              const active = selectedProfileId === p.id;
              return (
                <div
                  key={p.id}
                  className="inline-flex items-center rounded-md border text-[11px] overflow-hidden"
                  style={{
                    backgroundColor: active ? "var(--accent-soft)" : "var(--bg-panel)",
                    borderColor: active ? "var(--accent)" : "var(--border-subtle)",
                  }}
                >
                  <button
                    type="button"
                    onClick={() => onLoadProfile(p.id)}
                    className="px-2 py-1 font-medium"
                    style={{ color: active ? "var(--accent)" : "var(--text-primary)" }}
                  >
                    {p.label} ({p.scheduler})
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteProfile(p.id)}
                    title="删除节点"
                    className="px-1.5 py-1 hover:bg-[var(--danger-soft)]"
                    style={{ color: "var(--text-muted)" }}
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="text-[11px]" style={{ color: "var(--text-muted)" }}>
            暂无已保存节点，填写下方字段后点击「保存节点」即可复用。
          </div>
        )}
      </div>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(165px,1fr))] gap-3">
        <label className="space-y-1">
          <span className="gmx-label">节点备注名 (Label)</span>
          <input value={label} onChange={(e) => patchForm({ label: e.target.value })} placeholder="例如 校内 Slurm GPU" className="gmx-input" />
        </label>
        <label className="space-y-1">
          <span className="gmx-label">Host / ~/.ssh/config 别名</span>
          <input value={host} list="detected-ssh-list" onChange={(e) => patchForm({ host: e.target.value })} placeholder="主机名或 SSH config 别名" className="gmx-input font-mono" />
          <datalist id="detected-ssh-list">
            {(envProbe?.ssh_hosts ?? []).map((h) => (
              <option key={h} value={h} />
            ))}
          </datalist>
        </label>
        <label className="space-y-1">
          <span className="gmx-label">Port</span>
          <input type="number" min={1} max={65535} value={port} onChange={(e) => patchForm({ port: Number(e.target.value) })} className="gmx-input font-mono" />
        </label>
        <label className="space-y-1">
          <span className="gmx-label">Username</span>
          <input value={username} onChange={(e) => patchForm({ username: e.target.value })} placeholder="远端用户名" className="gmx-input font-mono" />
        </label>
        <label className="space-y-1">
          <span className="gmx-label">调度器 (Scheduler)</span>
          <select value={scheduler} onChange={(e) => patchForm({ scheduler: e.target.value as SchedulerKind })} className="gmx-select font-mono">
            <option value="direct">direct (直连)</option>
            <option value="slurm">slurm (sbatch/squeue/scancel)</option>
            <option value="sge">sge (qsub/qstat/qdel)</option>
            <option value="pbs">pbs (qsub/qstat/qdel)</option>
          </select>
        </label>
        <label className="space-y-1">
          <span className="gmx-label">SSH Key 路径 (可选)</span>
          <input value={identityFile} onChange={(e) => patchForm({ identityFile: e.target.value })} placeholder="留空使用 ssh-agent" className="gmx-input font-mono" />
        </label>
        <label className="space-y-1">
          <span className="gmx-label">Remote GMXRC (可选)</span>
          <input value={remoteEnv} onChange={(e) => patchForm({ remoteEnv: e.target.value })} placeholder="远端 GMXRC 路径" className="gmx-input font-mono" />
        </label>
        <label className="space-y-1">
          <span className="gmx-label">Remote Workdir</span>
          <input value={remoteWorkdir} onChange={(e) => patchForm({ remoteWorkdir: e.target.value })} placeholder="~/gromacs_runs" className="gmx-input font-mono" />
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <button type="button" disabled={!canQuerySsh} onClick={onTestSsh} className="gmx-btn gmx-btn-sm">
          {probing ? "探测中..." : "测试 SSH 连通性"}
        </button>
        <button type="button" disabled={!canQuerySsh} onClick={onProbeCluster} className="gmx-btn gmx-btn-sm">
          探测远端集群 (Slurm/SGE/PBS)
        </button>
        <button
          type="button"
          disabled={!canQuerySsh || !remoteWorkdir.trim()}
          onClick={onListRemoteFiles}
          className="gmx-btn gmx-btn-sm"
        >
          <FolderSearch className="w-3 h-3" />
          列出远端产物
        </button>
      </div>

      {probeMsg && (
        <div
          className="flex items-center gap-1.5 text-[11px]"
          style={{ color: probeFailed ? "var(--danger)" : "var(--ok)" }}
        >
          {!probeFailed && <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
          <span className="break-all">{probeMsg}</span>
        </div>
      )}

      {clusterReport && (
        <pre
          className="rounded-lg p-2.5 font-mono text-[11px] overflow-x-auto"
          style={{
            backgroundColor: "var(--bg-code)",
            border: "1px solid var(--border-subtle)",
            color: "var(--text-primary)",
          }}
        >
          {clusterReport}
        </pre>
      )}
    </>
  );
};
