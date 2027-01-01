import type {
  MdTelemetrySnapshot,
  TelemetryAlert,
  TelemetryPoint,
  WorkspaceOverview,
} from "../../types/gromacs";
import { PUBLICATION_FONT } from "../../utils/chartTheme";

export type MetricKey = "temperature" | "potential" | "pressure" | "density" | "volume";

export const METRIC_META: Record<MetricKey, { label: string; unit: string; color: string }> = {
  temperature: { label: "Temperature", unit: "K", color: "#D95F43" },
  potential: { label: "Potential", unit: "kJ/mol", color: "#17304C" },
  pressure: { label: "Pressure", unit: "bar", color: "#1F6F78" },
  density: { label: "Density", unit: "kg/m³", color: "#059669" },
  volume: { label: "Volume", unit: "nm³", color: "#7A5195" },
};

export const MAX_WINDOW_POINTS = 240;

export function fmtVal(val: number | null | undefined, digits = 1): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  return Math.abs(val) >= 1e5 ? val.toExponential(2) : val.toFixed(digits);
}

export function getAvailableTelemetryFiles(overview: WorkspaceOverview | null): string[] {
  const list = [...(overview?.jsonl_files ?? []), ...(overview?.log_files ?? [])];
  return list.length > 0 ? list : ["md.log"];
}

export function pickDefaultTelemetryLog(files: string[]): string {
  if (files.includes("outputs/telemetry.jsonl")) return "outputs/telemetry.jsonl";
  if (files.includes("md.log")) return "md.log";
  return files[0] || "md.log";
}

export function buildLocalLogPath(workDir: string, relLog: string): string {
  const sep = workDir.includes("\\") ? "\\" : "/";
  const trimmedDir = workDir.replace(/[/\\]+$/, "");
  const trimmedRel = relLog.replace(/^[/\\]+/, "");
  return `${trimmedDir}${sep}${trimmedRel}`;
}

export function buildRemoteLogPath(remoteWorkdir: string, relLog: string): string {
  const remoteBase = remoteWorkdir.replace(/\/+$/, "");
  const trimmedRel = relLog.replace(/^\/+/, "");
  return `${remoteBase}/${trimmedRel}`;
}

export function mergeTelemetryWindow(
  prev: TelemetryPoint[],
  incoming: TelemetryPoint[],
  reset: boolean
): TelemetryPoint[] {
  if (reset) {
    return incoming.slice(-MAX_WINDOW_POINTS);
  }
  if (incoming.length === 0) {
    return prev;
  }
  return [...prev, ...incoming].slice(-MAX_WINDOW_POINTS);
}

export function summarizeMonitorHealth(snapshot: MdTelemetrySnapshot | null): {
  criticalAlerts: TelemetryAlert[];
  warningAlerts: TelemetryAlert[];
  healthLabel: string;
  healthColor: string;
} {
  const alerts = snapshot?.alerts ?? [];
  const criticalAlerts = alerts.filter((a) => a.severity === "CRITICAL");
  const warningAlerts = alerts.filter((a) => a.severity === "WARNING");
  const healthLabel =
    criticalAlerts.length > 0
      ? "CRITICAL"
      : warningAlerts.length > 0
      ? "WARNING"
      : snapshot?.finished
      ? "已完成(待验证)"
      : "健康";
  const healthColor =
    criticalAlerts.length > 0
      ? "var(--danger)"
      : warningAlerts.length > 0
      ? "var(--warn)"
      : "var(--ok)";
  return { criticalAlerts, warningAlerts, healthLabel, healthColor };
}

export function extractMetricSeriesData(
  points: TelemetryPoint[],
  metric: MetricKey
): [number, number][] {
  return points
    .map((pt) => {
      const y = pt[metric];
      return y !== null && Number.isFinite(y) && Number.isFinite(pt.time_ps)
        ? ([pt.time_ps, y] as [number, number])
        : null;
    })
    .filter((item): item is [number, number] => item !== null);
}

export function buildLiveTrendChartOption(params: {
  points: TelemetryPoint[];
  metric: MetricKey;
  chartWhiteBg: boolean;
  textColor: string;
  splitColor: string;
}) {
  const { points, metric, chartWhiteBg, textColor, splitColor } = params;
  const bgColor = chartWhiteBg ? "#ffffff" : "transparent";
  const meta = METRIC_META[metric];
  const data = extractMetricSeriesData(points, metric);

  return {
    animation: false,
    backgroundColor: bgColor,
    textStyle: { fontFamily: PUBLICATION_FONT, color: textColor },
    grid: { top: 20, right: 16, bottom: 28, left: 56 },
    tooltip: {
      trigger: "axis",
      confine: true,
    },
    xAxis: {
      type: "value",
      name: "t (ps)",
      nameLocation: "middle",
      nameGap: 18,
      nameTextStyle: { fontSize: 10, color: textColor, fontWeight: 600 },
      axisLabel: { fontSize: 10, color: textColor },
      axisLine: { lineStyle: { color: textColor, width: 1.2 } },
      splitLine: { lineStyle: { color: splitColor, type: "dashed" } },
    },
    yAxis: {
      type: "value",
      scale: true,
      name: meta.unit,
      nameTextStyle: { fontSize: 10, color: textColor, fontWeight: 600 },
      axisLabel: { fontSize: 10, color: textColor },
      axisLine: { lineStyle: { color: textColor, width: 1.2 } },
      splitLine: { lineStyle: { color: splitColor, type: "dashed" } },
    },
    series: [
      {
        name: meta.label,
        type: "line",
        smooth: 0.15,
        showSymbol: data.length <= 40,
        symbolSize: 4,
        lineStyle: { width: 2, color: meta.color },
        itemStyle: { color: meta.color },
        areaStyle: { color: `${meta.color}22` },
        data,
      },
    ],
  };
}

export function deriveResumeDeffnm(selectedLog: string): string {
  const base = selectedLog.trim().replace(/\.log$/i, "");
  return base || "md";
}
