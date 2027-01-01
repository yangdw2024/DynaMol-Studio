import React, { useEffect, useMemo, useRef, useState } from "react";
import type {
  CommandSpec,
  ExecutionTarget,
  LogEntry,
  ThemeMode,
  WorkspaceOverview,
} from "../types/gromacs";
import { LiveMonitorPanel } from "./LiveMonitorPanel";
import {
  cancelJob,
  getJobLogsSince,
  listJobs,
  readManifest,
  type JobSnapshot,
} from "../services/tauriBridge";
import {
  extractLiveThroughput,
  filterTerminalLogs,
  formatLogsForExport,
  isErrorLikeLog,
  summarizeLogDiagnostics,
  type LogStreamFilter,
  type SubView,
} from "./terminalJobs/terminalJobsHelpers";
import { TerminalToolbar } from "./terminalJobs/TerminalToolbar";
import { JobsAndManifestViews } from "./terminalJobs/JobsAndManifestViews";

interface TerminalJobsPanelProps {
  workDir: string;
  overview?: WorkspaceOverview | null;
  target?: ExecutionTarget;
  theme?: ThemeMode;
  targetBadge: string;
  logs: LogEntry[];
  activeJob: JobSnapshot | null;
  isRunning: boolean;
  onAppendLog: (stream: "stdout" | "stderr" | "system", text: string) => void;
  onExecuteCommands?: (cmds: CommandSpec[]) => void;
  onClearLogs: () => void;
  onStopActiveJob: () => void;
}

export const TerminalJobsPanel: React.FC<TerminalJobsPanelProps> = ({
  workDir,
  overview = null,
  target = { type: "Local" },
  theme = "light",
  targetBadge,
  logs,
  activeJob,
  isRunning,
  onAppendLog,
  onExecuteCommands,
  onClearLogs,
  onStopActiveJob,
}) => {
  const [subView, setSubView] = useState<SubView>("live");
  const [logFilter, setLogFilter] = useState<LogStreamFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [errorsOnly, setErrorsOnly] = useState(false);
  const [autoScroll, setAutoScroll] = useState(true);
  const [jobHistory, setJobHistory] = useState<JobSnapshot[]>([]);
  const [manifestText, setManifestText] = useState<string | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isRunning || !activeJob?.started_at) {
      setElapsedSec(0);
      return;
    }
    const startMs = Date.parse(activeJob.started_at);
    const update = () => {
      if (Number.isFinite(startMs)) {
        setElapsedSec(Math.max(0, Math.floor((Date.now() - startMs) / 1000)));
      }
    };
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [isRunning, activeJob?.started_at]);

  useEffect(() => {
    if (subView === "manifest") {
      readManifest(workDir).then(setManifestText).catch(() => setManifestText(null));
    }
  }, [subView, workDir]);

  useEffect(() => {
    if (autoScroll && subView === "live") endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [logs, autoScroll, subView]);

  const refreshJobs = async () => {
    try {
      setJobHistory(await listJobs());
    } catch {
      /* ignore in browser mode */
    }
  };

  useEffect(() => {
    if (subView === "jobs") refreshJobs();
  }, [subView, activeJob?.status]);

  const filteredLogs = useMemo(
    () => filterTerminalLogs(logs, logFilter, searchQuery, errorsOnly),
    [logs, logFilter, searchQuery, errorsOnly]
  );
  const errorLogCount = useMemo(
    () => logs.reduce((acc, entry) => acc + (isErrorLikeLog(entry) ? 1 : 0), 0),
    [logs]
  );
  const throughput = useMemo(
    () => extractLiveThroughput(logs, activeJob?.latest_step ?? null),
    [logs, activeJob?.latest_step]
  );
  const diagnostics = useMemo(() => summarizeLogDiagnostics(logs), [logs]);

  const handleExportLogs = () => {
    const text = formatLogsForExport(filteredLogs.length > 0 ? filteredLogs : logs);
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `gromacs_studio_${Date.now()}.log`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleLoadJobLogs = async (jobId: string) => {
    const entries = await getJobLogsSince(jobId, 0);
    entries.forEach((e) => onAppendLog(e.stream, `[${jobId.slice(0, 6)}] ${e.text}`));
    setSubView("live");
  };

  const handleCancelJob = (jobId: string) => {
    cancelJob(jobId).then(refreshJobs).catch(() => {});
  };

  const criticalCount = diagnostics.fatalCount + diagnostics.errorCount;

  return (
    <div
      className="h-full w-full flex flex-col overflow-hidden"
      style={{ backgroundColor: "var(--bg-panel)", color: "var(--text-primary)", containerType: "inline-size" }}
    >
      <TerminalToolbar
        subView={subView}
        onSelectSubView={setSubView}
        jobCount={jobHistory.length}
        diagnosticCount={criticalCount}
        isRunning={isRunning}
        activeJob={activeJob}
        elapsedSec={elapsedSec}
        throughput={throughput}
        target={target}
        logFilter={logFilter}
        onLogFilterChange={setLogFilter}
        searchQuery={searchQuery}
        onSearchQueryChange={setSearchQuery}
        errorsOnly={errorsOnly}
        onToggleErrorsOnly={() => setErrorsOnly((v) => !v)}
        errorLogCount={errorLogCount}
        autoScroll={autoScroll}
        onToggleAutoScroll={() => setAutoScroll((v) => !v)}
        onStopActiveJob={onStopActiveJob}
        onRefreshJobs={refreshJobs}
        onExportLogs={handleExportLogs}
        onClearLogs={onClearLogs}
      />

      <div
        className="flex-1 overflow-y-auto px-3.5 py-2 font-mono text-[11.5px] leading-relaxed"
        style={{ backgroundColor: "var(--bg-code)" }}
      >
        {subView === "live" && (
          <div className="space-y-0.5">
            {criticalCount > 0 && diagnostics.findings[0] && (
              <div
                className="mb-2 px-2.5 py-1.5 rounded-md flex items-center justify-between gap-2 text-[11px]"
                style={{ backgroundColor: "var(--danger-soft)", color: "var(--danger)", border: "1px solid var(--border-subtle)" }}
              >
                <span className="truncate">
                  检测到 {diagnostics.findings[0].category}：{diagnostics.findings[0].suggestion}
                </span>
                <button type="button" onClick={() => setSubView("diagnostics")} className="gmx-btn gmx-btn-sm shrink-0">
                  查看诊断 ({diagnostics.findings.length})
                </button>
              </div>
            )}
            {filteredLogs.map((l) => (
              <div
                key={l.id}
                style={{ color: l.stream === "stderr" ? "var(--danger)" : l.stream === "system" ? "var(--accent)" : "var(--text-primary)" }}
              >
                <span className="mr-2 select-none" style={{ color: "var(--text-muted)" }}>
                  [{l.timestamp}]
                </span>
                <span className="select-text break-all">{l.text}</span>
              </div>
            ))}
            <div ref={endRef} />
          </div>
        )}

        {subView === "monitor" && (
          <LiveMonitorPanel
            workDir={workDir}
            overview={overview}
            target={target}
            theme={theme}
            onExecuteCommands={onExecuteCommands}
            onAppendLog={onAppendLog}
          />
        )}

        {(subView === "jobs" || subView === "diagnostics" || subView === "manifest") && (
          <JobsAndManifestViews
            subView={subView}
            workDir={workDir}
            targetBadge={targetBadge}
            activeJob={activeJob}
            jobHistory={jobHistory}
            manifestText={manifestText}
            throughput={throughput}
            diagnostics={diagnostics}
            onLoadJobLogs={handleLoadJobLogs}
            onCancelJob={handleCancelJob}
          />
        )}
      </div>
    </div>
  );
};
