import type * as echarts from "echarts";
import type { LoadedXvg } from "./xvgPlotHelpers";
import { normalizeSeriesPoints, type YNormalizationMode } from "./xvgSignalMath";

export interface EnsemblePoint {
  x: number;
  mean: number;
  sd: number;
  lower: number;
  upper: number;
  count: number;
}

export interface EnsembleSummary {
  replicateCount: number;
  gridPoints: number;
  meanOfMeans: number;
  meanSd: number;
  maxSd: number;
  overlapRange: [number, number] | null;
  points: EnsemblePoint[];
}

function cleanAndSortCurve(points: readonly [number, number][]): [number, number][] {
  const finite: [number, number][] = [];
  for (let i = 0; i < points.length; i++) {
    const pt = points[i];
    if (pt && Number.isFinite(pt[0]) && Number.isFinite(pt[1])) {
      finite.push([pt[0], pt[1]]);
    }
  }
  finite.sort((a, b) => a[0] - b[0]);
  return finite;
}

export function linearInterpolateAtX(
  sortedPoints: readonly [number, number][],
  x: number
): number | null {
  const n = sortedPoints.length;
  if (n === 0 || !Number.isFinite(x)) return null;
  if (x < sortedPoints[0][0] || x > sortedPoints[n - 1][0]) return null;
  if (n === 1) return sortedPoints[0][1];

  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (sortedPoints[mid][0] <= x) lo = mid;
    else hi = mid;
  }

  const [x0, y0] = sortedPoints[lo];
  const [x1, y1] = sortedPoints[hi];
  const dx = x1 - x0;
  if (dx <= 0) return (y0 + y1) * 0.5;
  const t = (x - x0) / dx;
  return y0 + t * (y1 - y0);
}

export function computeReplicateEnsemble(
  seriesList: readonly (readonly [number, number][])[],
  maxGridPoints = 400
): EnsembleSummary {
  const cleaned: [number, number][][] = [];
  for (let i = 0; i < seriesList.length; i++) {
    const curve = cleanAndSortCurve(seriesList[i]);
    if (curve.length >= 2) cleaned.push(curve);
  }

  if (cleaned.length < 2) {
    return {
      replicateCount: cleaned.length,
      gridPoints: 0,
      meanOfMeans: 0,
      meanSd: 0,
      maxSd: 0,
      overlapRange: null,
      points: [],
    };
  }

  let overlapMin = -Infinity;
  let overlapMax = Infinity;
  let maxLen = 0;
  for (let i = 0; i < cleaned.length; i++) {
    const c = cleaned[i];
    if (c[0][0] > overlapMin) overlapMin = c[0][0];
    if (c[c.length - 1][0] < overlapMax) overlapMax = c[c.length - 1][0];
    if (c.length > maxLen) maxLen = c.length;
  }

  if (!Number.isFinite(overlapMin) || !Number.isFinite(overlapMax) || overlapMax <= overlapMin) {
    return {
      replicateCount: cleaned.length,
      gridPoints: 0,
      meanOfMeans: 0,
      meanSd: 0,
      maxSd: 0,
      overlapRange: null,
      points: [],
    };
  }

  const cap = Math.max(2, Math.min(2000, Math.floor(maxGridPoints)));
  const gridN = Math.max(2, Math.min(cap, maxLen));
  const step = (overlapMax - overlapMin) / (gridN - 1);

  const out: EnsemblePoint[] = [];
  let sumMean = 0;
  let sumSd = 0;
  let maxSd = 0;

  for (let g = 0; g < gridN; g++) {
    const x = g === gridN - 1 ? overlapMax : overlapMin + g * step;
    const vals: number[] = [];
    for (let r = 0; r < cleaned.length; r++) {
      const y = linearInterpolateAtX(cleaned[r], x);
      if (y !== null && Number.isFinite(y)) vals.push(y);
    }
    if (vals.length < 2) continue;

    let s = 0;
    for (let k = 0; k < vals.length; k++) s += vals[k];
    const mean = s / vals.length;

    let sq = 0;
    for (let k = 0; k < vals.length; k++) {
      const d = vals[k] - mean;
      sq += d * d;
    }
    const sd = Math.sqrt(sq / (vals.length - 1));
    if (sd > maxSd) maxSd = sd;
    sumMean += mean;
    sumSd += sd;

    out.push({
      x,
      mean,
      sd,
      lower: mean - sd,
      upper: mean + sd,
      count: vals.length,
    });
  }

  return {
    replicateCount: cleaned.length,
    gridPoints: out.length,
    meanOfMeans: out.length > 0 ? sumMean / out.length : 0,
    meanSd: out.length > 0 ? sumSd / out.length : 0,
    maxSd,
    overlapRange: out.length > 0 ? [overlapMin, overlapMax] : null,
    points: out,
  };
}

export function buildEnsembleEnvelopeSeries(params: {
  loaded: readonly LoadedXvg[];
  normMode: YNormalizationMode;
  smooth: boolean;
  lineWidth: number;
  ensembleColor?: string;
}): { series: echarts.SeriesOption[]; summary: EnsembleSummary } {
  const { loaded, normMode, smooth, lineWidth, ensembleColor = "#111827" } = params;
  const curves: [number, number][][] = [];
  for (const item of loaded) {
    for (const s of item.data.series) {
      curves.push(normalizeSeriesPoints(s.points, normMode));
    }
  }
  const summary = computeReplicateEnsemble(curves, 400);
  if (summary.points.length < 2) {
    return { series: [], summary };
  }

  const meanData: [number, number][] = summary.points.map((p) => [p.x, p.mean]);
  const upperData: [number, number][] = summary.points.map((p) => [p.x, p.upper]);
  const lowerData: [number, number][] = summary.points.map((p) => [p.x, p.lower]);
  const label = `Ensemble Mean (N=${summary.replicateCount})`;

  return {
    summary,
    series: [
      {
        name: `${label} +1σ`,
        type: "line",
        smooth,
        showSymbol: false,
        lineStyle: { width: 1.1, type: "dashed", color: ensembleColor, opacity: 0.65 },
        itemStyle: { color: ensembleColor },
        data: upperData,
        z: 9,
      },
      {
        name: `${label} -1σ`,
        type: "line",
        smooth,
        showSymbol: false,
        lineStyle: { width: 1.1, type: "dashed", color: ensembleColor, opacity: 0.65 },
        itemStyle: { color: ensembleColor },
        data: lowerData,
        z: 9,
      },
      {
        name: label,
        type: "line",
        smooth,
        showSymbol: false,
        lineStyle: { width: Math.max(2.4, lineWidth + 0.8), color: ensembleColor },
        itemStyle: { color: ensembleColor },
        data: meanData,
        z: 10,
      },
    ],
  };
}

export function buildEnsembleCsv(summary: EnsembleSummary): string {
  const header = "x,mean,sd,lower_1sd,upper_1sd,n";
  const rows = summary.points.map(
    (p) =>
      `${p.x.toFixed(6)},${p.mean.toFixed(6)},${p.sd.toFixed(6)},${p.lower.toFixed(6)},${p.upper.toFixed(6)},${p.count}`
  );
  return [header, ...rows].join("\n") + "\n";
}
