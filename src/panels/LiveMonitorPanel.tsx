import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as echarts from "echarts";
import type { CommandSpec, ExecutionTarget, MdTelemetrySnapshot, TelemetryPoint, ThemeMode, WorkspaceOverview } from "../types/gromacs";
import { buildResumeMdrun, isTauriRuntime, readMdTelemetry, tailRemoteLog } from "../services/tauriBridge";
import { triggerTextDownload } from "../utils/chartTheme";
import {
  buildLiveTrendChartOption, buildLocalLogPath, buildRemoteLogPath, deriveResumeDeffnm,
  getAvailableTelemetryFiles, mergeTelemetryWindow, METRIC_META, pickDefaultTelemetryLog,
  summarizeMonitorHealth, type MetricKey,
} from "./liveMonitor/liveMonitorHelpers";
import { buildEquilibrationMarkdownReport, evaluateEquilibrationQc } from "./liveMonitor/equilibrationQc";
import { EquilibrationQcCard } from "./liveMonitor/EquilibrationQcCard";
import { LiveMonitorToolbar } from "./liveMonitor/LiveMonitorToolbar";
import { LiveMonitorAlertsAndKpis } from "./liveMonitor/LiveMonitorAlertsAndKpis";
import { ResumeCommandCard } from "./liveMonitor/ResumeCommandCard";

interface LiveMonitorPanelProps {
  workDir: string;
  overview: WorkspaceOverview | null;
  target: ExecutionTarget;
  theme: ThemeMode;
  onExecuteCommands?: (cmds: CommandSpec[]) => void;
  onAppendLog: (stream: "stdout" | "stderr" | "system", text: string) => void;
}

export const LiveMonitorPanel: React.FC<LiveMonitorPanelProps> = ({
  workDir, overview, target, theme, onExecuteCommands, onAppendLog,
}) => {
  const availableTelemetryFiles = useMemo(() => getAvailableTelemetryFiles(overview), [overview]);
  const defaultLog = useMemo(() => pickDefaultTelemetryLog(availableTelemetryFiles), [availableTelemetryFiles]);

  const [selectedLog, setSelectedLog] = useState(defaultLog);
  const [targetTempK, setTargetTempK] = useState("300");
  const [polling, setPolling] = useState(false);
  const [metric, setMetric] = useState<MetricKey>("temperature");
  const [chartWhiteBg, setChartWhiteBg] = useState(false);
  const [alertsExpanded, setAlertsExpanded] = useState(false);
  const [snapshot, setSnapshot] = useState<MdTelemetrySnapshot | null>(null);
  const [windowPoints, setWindowPoints] = useState<TelemetryPoint[]>([]);
  const [offset, setOffset] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [resumePreview, setResumePreview] = useState<CommandSpec | null>(null);
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [qcOpen, setQcOpen] = useState(false);

  const chartHostRef = useRef<HTMLDivElement | null>(null);
  const chartInstRef = useRef<echarts.ECharts | null>(null);

  useEffect(() => {
    if (!selectedLog && defaultLog) setSelectedLog(defaultLog);
  }, [defaultLog, selectedLog]);

  const pollOnce = useCallback(
    async (resetOffset = false) => {
      const tempNum = Number(targetTempK);
      const tVal = Number.isFinite(tempNum) && tempNum > 1 ? tempNum : null;
      try {
        setErrorMsg(null);
        let nextSnap: MdTelemetrySnapshot;
        if (target.type === "LinuxSsh" && isTauriRuntime()) {
          nextSnap = await tailRemoteLog({
            host: target.host,
            port: target.port,
            username: target.username,
            identityFile: target.identity_file,
            remoteLogPath: buildRemoteLogPath(target.remote_workdir, selectedLog),
            maxBytes: 262144,
            targetTempK: tVal,
          });
          setWindowPoints(mergeTelemetryWindow([], nextSnap.series, true));
        } else {
          const logPath = buildLocalLogPath(workDir, selectedLog);
          const useOffset = resetOffset ? 0 : offset;
          nextSnap = await readMdTelemetry(logPath, useOffset, tVal);
          setOffset(nextSnap.next_offset);
          setWindowPoints((prev) =>
            mergeTelemetryWindow(
              prev,
              nextSnap.series,
              resetOffset || nextSnap.reset_detected || useOffset === 0
            )
          );
        }
        setSnapshot(nextSnap);
        if (nextSnap.alerts.some((a) => a.severity === "CRITICAL")) {
          setAlertsExpanded(true);
        }
      } catch (err) {
        setErrorMsg(String(err));
      }
    },
    [workDir, selectedLog, targetTempK, target, offset]
  );

  // Initial load on mount / log switch (reset window cleanly so logs never mix)
  useEffect(() => {
    setOffset(0);
    setWindowPoints([]);
    pollOnce(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workDir, selectedLog, target.type]);

  useEffect(() => {
    if (!polling) return;
    const id = window.setInterval(() => {
      pollOnce(false);
    }, target.type === "LinuxSsh" ? 4000 : 1800);
    return () => window.clearInterval(id);
  }, [polling, pollOnce, target.type]);

  // ECharts mini trend curve (disposed cleanly on unmount)
  useEffect(() => {
    const el = chartHostRef.current;
    if (!el) return;
    const chart = echarts.init(el, undefined, { renderer: "canvas" });
    chartInstRef.current = chart;
    const ro = new ResizeObserver(() => chart.resize());
    ro.observe(el);
    return () => { ro.disconnect(); chart.dispose(); chartInstRef.current = null; };
  }, []);

  useEffect(() => {
    const chart = chartInstRef.current;
    if (!chart) return;
    const cs = getComputedStyle(document.documentElement);
    const textColor = chartWhiteBg ? "#0f172a" : cs.getPropertyValue("--text-secondary").trim() || "#475569";
    const splitColor = chartWhiteBg ? "#cbd5e1" : cs.getPropertyValue("--border-subtle").trim() || "#e2e8f0";
    chart.setOption(buildLiveTrendChartOption({ points: windowPoints, metric, chartWhiteBg, textColor, splitColor }));
  }, [windowPoints, metric, chartWhiteBg, theme]);

  const { criticalAlerts, warningAlerts, healthLabel, healthColor } = useMemo(
    () => summarizeMonitorHealth(snapshot),
    [snapshot]
  );

  const targetTempVal = useMemo(() => {
    const n = Number(targetTempK);
    return Number.isFinite(n) && n > 1 ? n : null;
  }, [targetTempK]);

  const qcReport = useMemo(
    () => evaluateEquilibrationQc(windowPoints, targetTempVal),
    [windowPoints, targetTempVal]
  );

  const handleCopyQc = () => {
    navigator.clipboard.writeText(buildEquilibrationMarkdownReport(qcReport, selectedLog || "md.log", targetTempVal));
    onAppendLog("system", `已复制平衡收敛 QC 报告 (${qcReport.overallVerdict.toUpperCase()})`);
  };

  const handleExportQc = () => {
    const base = deriveResumeDeffnm(selectedLog || "md");
    const md = buildEquilibrationMarkdownReport(qcReport, selectedLog || "md.log", targetTempVal);
    triggerTextDownload(`${base}_equilibration_qc.md`, md, "text/markdown");
    onAppendLog("system", `已导出平衡收敛 QC 报告: ${base}_equilibration_qc.md`);
  };

  const handlePrepareResume = async () => {
    try { setResumePreview(await buildResumeMdrun(deriveResumeDeffnm(selectedLog), "gmx")); }
    catch (err) { setErrorMsg(String(err)); }
  };

  const handleResetAndRead = () => { setOffset(0); setWindowPoints([]); pollOnce(true); };

  const handleCopyResume = () => {
    if (!resumePreview) return;
    navigator.clipboard.writeText(`${resumePreview.program} ${resumePreview.args.join(" ")}`);
    setCopiedCmd(true);
    setTimeout(() => setCopiedCmd(false), 1500);
  };

  return (
    <div className="space-y-2.5 py-1 text-xs">
      <LiveMonitorToolbar
        availableTelemetryFiles={availableTelemetryFiles}
        selectedLog={selectedLog}
        onSelectLog={setSelectedLog}
        target={target}
        targetTempK={targetTempK}
        onTargetTempKChange={setTargetTempK}
        polling={polling}
        onTogglePolling={() => setPolling((v) => !v)}
        onRefresh={() => pollOnce(false)}
        onResetAndRead={handleResetAndRead}
        onPrepareResume={handlePrepareResume}
        qcOpen={qcOpen}
        onToggleQc={() => setQcOpen((v) => !v)}
        isTauri={isTauriRuntime()}
      />

      <LiveMonitorAlertsAndKpis
        snapshot={snapshot}
        criticalAlerts={criticalAlerts}
        warningAlerts={warningAlerts}
        healthLabel={healthLabel}
        healthColor={healthColor}
        alertsExpanded={alertsExpanded}
        onToggleAlertsExpanded={() => setAlertsExpanded((v) => !v)}
        errorMsg={errorMsg}
        windowPointsCount={windowPoints.length}
      />

      {qcOpen && (
        <EquilibrationQcCard
          report={qcReport}
          onCopyMarkdown={handleCopyQc}
          onExportMarkdown={handleExportQc}
          onClose={() => setQcOpen(false)}
        />
      )}

      <div className="rounded-lg overflow-hidden" style={{ backgroundColor: "var(--bg-panel)", border: "1px solid var(--border-subtle)" }}>
        <div
          className="px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2"
          style={{ backgroundColor: "var(--bg-subtle)", borderBottom: "1px solid var(--border-subtle)" }}
        >
          <div className="flex flex-wrap items-center gap-1">
            {(Object.keys(METRIC_META) as MetricKey[]).map((k) => {
              const active = metric === k;
              return (
                <button
                  key={k}
                  type="button"
                  onClick={() => setMetric(k)}
                  className="px-2 py-0.5 rounded text-[10.5px] font-medium transition"
                  style={{
                    backgroundColor: active ? "var(--accent-soft)" : "transparent",
                    color: active ? "var(--accent)" : "var(--text-secondary)",
                  }}
                >
                  {METRIC_META[k].label}
                </button>
              );
            })}
          </div>
          <button type="button" onClick={() => setChartWhiteBg((v) => !v)} className="gmx-btn gmx-btn-sm h-[24px] text-[10.5px]">
            {chartWhiteBg ? "画布: ACS 白底" : "画布: 跟随主题"}
          </button>
        </div>
        <div ref={chartHostRef} className="w-full h-[148px]" />
      </div>

      {resumePreview && (
        <ResumeCommandCard
          resumePreview={resumePreview}
          copiedCmd={copiedCmd}
          onCopy={handleCopyResume}
          onConfirmExecute={onExecuteCommands ? () => {
            onExecuteCommands([resumePreview]);
            onAppendLog("system", `已确认提交断点续跑: ${resumePreview.description}`);
            setResumePreview(null);
          } : undefined}
          onClose={() => setResumePreview(null)}
        />
      )}
    </div>
  );
};
