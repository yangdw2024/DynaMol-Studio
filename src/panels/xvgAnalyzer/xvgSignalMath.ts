import type * as echarts from "echarts";
import type { LoadedXvg } from "./xvgPlotHelpers";

export type YNormalizationMode = "raw" | "minmax" | "zscore" | "delta_t0";

export const Y_NORMALIZATION_OPTIONS: readonly {
  id: YNormalizationMode;
  label: string;
}[] = [
  { id: "raw", label: "原始物理量" },
  { id: "minmax", label: "[0, 1] 归一化" },
  { id: "zscore", label: "Z-Score 标准化" },
  { id: "delta_t0", label: "相对初值 Δ(t−t₀)" },
];

export const MOVING_AVERAGE_WINDOWS = [0, 5, 11, 21, 51, 101] as const;

export function normalizeSeriesPoints(
  points: readonly [number, number][],
  mode: YNormalizationMode
): [number, number][] {
  if (mode === "raw" || points.length === 0) {
    return points.map(([x, y]) => [x, y]);
  }

  let count = 0;
  let sum = 0;
  let minY = Infinity;
  let maxY = -Infinity;
  let firstFiniteY: number | null = null;

  for (let i = 0; i < points.length; i++) {
    const y = points[i][1];
    if (!Number.isFinite(y)) continue;
    if (firstFiniteY === null) firstFiniteY = y;
    count++;
    sum += y;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }

  if (count === 0) {
    return points.map(([x, y]) => [x, y]);
  }

  if (mode === "delta_t0") {
    const base = firstFiniteY ?? 0;
    return points.map(([x, y]) => [x, Number.isFinite(y) ? y - base : y]);
  }

  if (mode === "minmax") {
    const span = maxY - minY;
    if (span <= 0) {
      return points.map(([x, y]) => [x, Number.isFinite(y) ? 0 : y]);
    }
    return points.map(([x, y]) => [x, Number.isFinite(y) ? (y - minY) / span : y]);
  }

  // zscore
  const mean = sum / count;
  let sqSum = 0;
  for (let i = 0; i < points.length; i++) {
    const y = points[i][1];
    if (!Number.isFinite(y)) continue;
    const d = y - mean;
    sqSum += d * d;
  }
  const sd = Math.sqrt(sqSum / count);
  if (sd <= 0) {
    return points.map(([x, y]) => [x, Number.isFinite(y) ? 0 : y]);
  }
  return points.map(([x, y]) => [x, Number.isFinite(y) ? (y - mean) / sd : y]);
}

export function computeCenteredMovingAverage(
  points: readonly [number, number][],
  windowSize: number
): [number, number][] {
  const n = points.length;
  const w = Math.floor(windowSize);
  if (w <= 1 || n === 0) {
    return points.map(([x, y]) => [x, y]);
  }

  const half = Math.floor(w / 2);
  const out: [number, number][] = new Array(n);

  for (let i = 0; i < n; i++) {
    const lo = i - half > 0 ? i - half : 0;
    const hi = i + half < n - 1 ? i + half : n - 1;
    let sum = 0;
    let cnt = 0;
    for (let j = lo; j <= hi; j++) {
      const y = points[j][1];
      if (!Number.isFinite(y)) continue;
      sum += y;
      cnt++;
    }
    out[i] = [points[i][0], cnt > 0 ? sum / cnt : points[i][1]];
  }
  return out;
}

export function computeLinearDriftSlope(
  points: readonly [number, number][],
  startIdx: number,
  endIdx: number
): number {
  const lo = startIdx > 0 ? startIdx : 0;
  const hi = endIdx < points.length ? endIdx : points.length;
  let n = 0;
  let sumX = 0;
  let sumY = 0;

  for (let i = lo; i < hi; i++) {
    const pt = points[i];
    if (!pt || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) continue;
    n++;
    sumX += pt[0];
    sumY += pt[1];
  }
  if (n < 2) return 0;

  const meanX = sumX / n;
  const meanY = sumY / n;
  let cov = 0;
  let varX = 0;
  for (let i = lo; i < hi; i++) {
    const pt = points[i];
    if (!pt || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) continue;
    const dx = pt[0] - meanX;
    cov += dx * (pt[1] - meanY);
    varX += dx * dx;
  }
  if (varX <= 0) return 0;
  return cov / varX;
}

export function formatSlopeBadge(slope: number): string {
  if (!Number.isFinite(slope) || Math.abs(slope) < 1e-12) return "0.00";
  const sign = slope > 0 ? "+" : "";
  if (Math.abs(slope) >= 0.01 && Math.abs(slope) < 100) {
    return `${sign}${slope.toFixed(3)}`;
  }
  return `${sign}${slope.toExponential(1)}`;
}

export function resolveNormalizedYAxisLabel(
  baseLabel: string | undefined,
  mode: YNormalizationMode
): string {
  const base = baseLabel || "Value";
  if (mode === "minmax") return `${base} (Normalized 0–1)`;
  if (mode === "zscore") return `${base} (Z-Score)`;
  if (mode === "delta_t0") return `Δ ${base} (t − t₀)`;
  return base;
}

export function buildNormalizedPlotSeries(params: {
  loaded: readonly LoadedXvg[];
  activeColors: readonly string[];
  smooth: boolean;
  lineWidth: number;
  maWindow: number;
  normMode: YNormalizationMode;
}): echarts.SeriesOption[] {
  const { loaded, activeColors, smooth, lineWidth, maWindow, normMode } = params;
  const series: echarts.SeriesOption[] = [];
  if (activeColors.length === 0) return series;

  const showMa = Math.floor(maWindow) > 1;
  let colorIdx = 0;

  for (const item of loaded) {
    for (const s of item.data.series) {
      const lineColor = activeColors[colorIdx % activeColors.length];
      const baseName = loaded.length > 1 ? `${item.fileName} · ${s.label}` : s.label;
      const pts = normalizeSeriesPoints(s.points, normMode);

      series.push({
        name: baseName,
        type: "line",
        smooth,
        showSymbol: false,
        sampling: "lttb",
        lineStyle: {
          width: showMa ? Math.max(1.0, lineWidth * 0.65) : lineWidth,
          color: lineColor,
          opacity: showMa ? 0.28 : 1,
        },
        itemStyle: { color: lineColor },
        data: pts,
      });

      if (showMa) {
        series.push({
          name: `${baseName} (MA-${Math.floor(maWindow)})`,
          type: "line",
          smooth,
          showSymbol: false,
          sampling: "lttb",
          lineStyle: {
            width: lineWidth + 0.6,
            color: lineColor,
          },
          itemStyle: { color: lineColor },
          data: computeCenteredMovingAverage(pts, maWindow),
        });
      }
      colorIdx++;
    }
  }
  return series;
}
