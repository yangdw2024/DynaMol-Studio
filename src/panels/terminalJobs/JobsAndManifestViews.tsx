import React from "react";
import type { JobSnapshot } from "../../services/tauriBridge";
import {
  classifyJobStatusStyle,
  type LiveThroughputInfo,
  type LogDiagnosticSummary,
  type SubView,
} from "./terminalJobsHelpers";

interface JobsAndManifestViewsProps {
  subView: Exclude<SubView, "live" | "monitor">;
  workDir: string;
  targetBadge: string;
  activeJob: JobSnapshot | null;
  jobHistory: JobSnapshot[];
  manifestText: string | null;
  throughput: LiveThroughputInfo;
  diagnostics: LogDiagnosticSummary;
  onLoadJobLogs: (jobId: string) => void;
  onCancelJob: (jobId: string) => void;
}

export const JobsAndManifestViews: React.FC<JobsAndManifestViewsProps> = ({
  subView,
  workDir,
  targetBadge,
  activeJob,
  jobHistory,
  manifestText,
  throughput,
  diagnostics,
  onLoadJobLogs,
  onCancelJob,
}) => {
  if (subView === "jobs") {
    return (
      <div className="space-y-2 py-1">
        {jobHistory.length === 0 ? (
          <div style={{ color: "var(--text-muted)" }}>
            暂无持久化作业记录（在桌面端运行 GROMACS 作业后将自动落盘并在此展示）
          </div>
        ) : (
          jobHistory.map((j) => (
            <div
              key={j.id}
              className="flex items-center justify-between gap-3 px-3 py-2 rounded-lg"
              style={{
                backgroundColor: "var(--bg-panel)",
                border: "1px solid var(--border-subtle)",
              }}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  className="px-2 py-0.5 rounded text-[10px] font-semibold shrink-0"
                  style={classifyJobStatusStyle(j.status)}
                >
                  {j.status}
                </span>
                <span
                  className="truncate font-medium"
                  style={{ color: "var(--text-primary)" }}
                >
                  {j.steps.join(" → ") || j.id}
                </span>
                {j.latest_step !== null && (
                  <span style={{ color: "var(--accent)" }} className="shrink-0">
                    step={j.latest_step}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => onLoadJobLogs(j.id)}
                  className="gmx-btn gmx-btn-sm"
                >
                  加载日志
                </button>
                {j.status === "running" && (
                  <button
                    type="button"
                    onClick={() => onCancelJob(j.id)}
                    className="gmx-btn gmx-btn-sm"
                    style={{ color: "var(--danger)" }}
                  >
                    终止
                  </button>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    );
  }

  if (subView === "diagnostics") {
    return (
      <div className="space-y-2.5 py-1" style={{ color: "var(--text-primary)" }}>
        <div
          className="grid grid-cols-1 md:grid-cols-2 gap-2 p-2.5 rounded-lg"
          style={{
            backgroundColor: "var(--bg-panel)",
            border: "1px solid var(--border-subtle)",
          }}
        >
          <div>计算通道：{targetBadge}</div>
          <div>当前工作目录：{activeJob?.work_dir ?? workDir}</div>
          <div>
            当前作业：
            {activeJob
              ? `${activeJob.id} · ${activeJob.status} · step=${activeJob.latest_step ?? "—"} · exit=${activeJob.exit_code ?? "—"}`
              : "空闲"}
          </div>
          <div>
            吞吐与进度：
            {throughput.nsPerDay !== null
              ? `${throughput.nsPerDay.toFixed(2)} ns/day`
              : "待 mdrun 输出"}
            {throughput.hourPerNs !== null ? ` (${throughput.hourPerNs.toFixed(3)} h/ns)` : ""}
            {throughput.etaText ? ` · ETA ${throughput.etaText}` : ""}
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="font-semibold flex items-center gap-2">
            <span>自动日志诊断</span>
            <span style={{ color: "var(--text-muted)" }} className="font-normal">
              致命 {diagnostics.fatalCount} · 错误 {diagnostics.errorCount} · 告警{" "}
              {diagnostics.warningCount}
            </span>
          </div>

          {diagnostics.findings.length === 0 ? (
            <div style={{ color: "var(--ok)" }}>
              未在当前会话日志中检测到 LINCS 失稳、NaN 发散、OOM 或 GROMACS Fatal Error。
            </div>
          ) : (
            diagnostics.findings.map((f) => {
              const isWarn = f.severity === "warning";
              return (
                <div
                  key={f.id}
                  className="p-2.5 rounded-lg space-y-1"
                  style={{
                    backgroundColor: isWarn
                      ? "var(--accent-soft)"
                      : "var(--danger-soft)",
                    border: "1px solid var(--border-subtle)",
                  }}
                >
                  <div
                    className="font-semibold"
                    style={{ color: isWarn ? "var(--accent)" : "var(--danger)" }}
                  >
                    [{f.severity}] {f.category} ({f.timestamp})
                  </div>
                  <div style={{ color: "var(--text-primary)" }}>{f.suggestion}</div>
                  <div
                    className="text-[10.5px] truncate"
                    style={{ color: "var(--text-muted)" }}
                    title={f.line}
                  >
                    {f.line}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2 py-1" style={{ color: "var(--text-primary)" }}>
      <div className="font-semibold" style={{ color: "var(--ok)" }}>
        科研安全防线与 -maxwarn 审计记录 (simulation_manifest.json)
      </div>
      <div>• 默认规则：-maxwarn 0（零告警容忍）</div>
      <div>• 审计文件路径：{workDir}/simulation_manifest.json</div>
      <div style={{ color: "var(--text-muted)" }}>
        概念区分：<strong>回滚（Rollback）</strong>恢复覆盖前自动保存的 <code>.bak</code>{" "}
        备份；<strong>复用（Reuse）</strong>直接加载目录内已有 <code>.xvg / .gro</code>{" "}
        产物避免重复计算。
      </div>
      {manifestText ? (
        <pre
          className="p-2.5 rounded-lg overflow-auto max-h-40 text-[11px] whitespace-pre-wrap"
          style={{
            backgroundColor: "var(--bg-panel)",
            border: "1px solid var(--border-subtle)",
          }}
        >
          {manifestText}
        </pre>
      ) : (
        <div className="text-[11px]" style={{ color: "var(--text-muted)" }}>
          当前工作目录暂无 <code>simulation_manifest.json</code> 放行记录（默认严格遵循
          -maxwarn 0）。
        </div>
      )}
    </div>
  );
};
