/**
 * Pure MD equilibration convergence & block-averaging QC diagnostics.
 * Zero React / ECharts imports; strictly iterative bounds (no spread Math.min/max).
 */

import type { TelemetryPoint } from "../../types/gromacs";
import { METRIC_META, type MetricKey } from "./liveMonitorHelpers";

export type QcMetricStatus = "pass" | "warn" | "fail" | "insufficient";
export type QcOverallVerdict = "converged" | "equilibrating" | "unconverged" | "insufficient";

export interface MetricQcRow {
  metric: MetricKey;
  label: string;
  unit: string;
  sampleCount: number;
  overallMean: number;
  overallSd: number;
  firstHalfMean: number;
  secondHalfMean: number;
  halfShift: number;
  blockSem: number;
  driftPerNs: number;
  status: QcMetricStatus;
  reason: string;
}

export interface EquilibrationQcReport {
  overallVerdict: QcOverallVerdict;
  timeSpanPs: number;
  evaluatedCount: number;
  passCount: number;
  warnCount: number;
  failCount: number;
  rows: MetricQcRow[];
}

const ALL_METRICS: MetricKey[] = ["temperature", "potential", "pressure", "density", "volume"];
const MIN_SAMPLES = 6;

function meanOf(vals: readonly number[]): number {
  if (vals.length === 0) return 0;
  let s = 0;
  for (let i = 0; i < vals.length; i++) s += vals[i];
  return s / vals.length;
}

function sampleSd(vals: readonly number[], mean: number): number {
  if (vals.length < 2) return 0;
  let sq = 0;
  for (let i = 0; i < vals.length; i++) {
    const d = vals[i] - mean;
    sq += d * d;
  }
  return Math.sqrt(sq / (vals.length - 1));
}

/**
 * Compute 4-block standard error of the mean (SEM_block) to capture temporal
 * autocorrelation in MD observables.
 */
export function computeBlockSem(vals: readonly number[], blockCount = 4): number {
  const n = vals.length;
  if (n < blockCount * 2) {
    const m = meanOf(vals);
    return n > 1 ? sampleSd(vals, m) / Math.sqrt(n) : 0;
  }
  const blockSize = Math.floor(n / blockCount);
  const blockMeans: number[] = [];
  for (let b = 0; b < blockCount; b++) {
    const start = b * blockSize;
    const end = b === blockCount - 1 ? n : start + blockSize;
    let sum = 0;
    for (let i = start; i < end; i++) sum += vals[i];
    blockMeans.push(sum / (end - start));
  }
  const grandMean = meanOf(blockMeans);
  const sd = sampleSd(blockMeans, grandMean);
  return sd / Math.sqrt(blockMeans.length);
}

/** Ordinary Least Squares slope (dy / dt_ns) where time is provided in ps. */
export function computeDriftPerNs(timesPs: readonly number[], vals: readonly number[]): number {
  const n = Math.min(timesPs.length, vals.length);
  if (n < 2) return 0;
  let sumX = 0;
  let sumY = 0;
  for (let i = 0; i < n; i++) {
    sumX += timesPs[i] / 1000;
    sumY += vals[i];
  }
  const meanX = sumX / n;
  const meanY = sumY / n;
  let cov = 0;
  let varX = 0;
  for (let i = 0; i < n; i++) {
    const dx = timesPs[i] / 1000 - meanX;
    cov += dx * (vals[i] - meanY);
    varX += dx * dx;
  }
  return varX > 1e-12 ? cov / varX : 0;
}

function judgeMetric(
  metric: MetricKey,
  secondHalfMean: number,
  halfShift: number,
  overallMean: number,
  overallSd: number,
  targetTempK: number | null
): { status: QcMetricStatus; reason: string } {
  const absShift = Math.abs(halfShift);
  const denom = Math.max(Math.abs(overallMean), 1e-9);
  const relShiftPct = (absShift / denom) * 100;

  if (metric === "temperature") {
    const targetErr =
      targetTempK !== null && Number.isFinite(targetTempK) && targetTempK > 1
        ? Math.abs(secondHalfMean - targetTempK)
        : 0;
    if (targetErr > 5 || absShift > 5) {
      return {
        status: "fail",
        reason:
          targetErr > 5
            ? `末段均值偏离目标温度 ${targetErr.toFixed(1)} K`
            : `前后半程温漂 ${absShift.toFixed(1)} K`,
      };
    }
    if (targetErr > 2 || absShift > 2) {
      return { status: "warn", reason: `轻微温度偏差 (${Math.max(targetErr, absShift).toFixed(1)} K)` };
    }
    return { status: "pass", reason: "热浴温度稳定" };
  }

  if (metric === "density" || metric === "volume") {
    if (relShiftPct > 1.5) {
      return { status: "fail", reason: `前后半程漂移 ${relShiftPct.toFixed(2)}% (>1.5%)` };
    }
    if (relShiftPct > 0.5) {
      return { status: "warn", reason: `前后半程漂移 ${relShiftPct.toFixed(2)}% (0.5–1.5%)` };
    }
    return { status: "pass", reason: `相对漂移 ${relShiftPct.toFixed(2)}%` };
  }

  const zShift = overallSd > 1e-9 ? absShift / overallSd : absShift > 1e-6 ? 99 : 0;
  const passCap = metric === "pressure" ? 1.5 : 1.0;
  const warnCap = metric === "pressure" ? 2.5 : 2.0;

  if (zShift > warnCap) {
    return { status: "fail", reason: `半程偏移 ${zShift.toFixed(2)}σ (> ${warnCap}σ)` };
  }
  if (zShift > passCap) {
    return { status: "warn", reason: `半程偏移 ${zShift.toFixed(2)}σ` };
  }
  return { status: "pass", reason: `半程偏移 ${zShift.toFixed(2)}σ` };
}

/**
 * Evaluate equilibration convergence across all 5 thermodynamic observables
 * from a live MD telemetry window.
 */
export function evaluateEquilibrationQc(
  points: readonly TelemetryPoint[],
  targetTempK: number | null
): EquilibrationQcReport {
  let minT = Number.POSITIVE_INFINITY;
  let maxT = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < points.length; i++) {
    const t = points[i].time_ps;
    if (Number.isFinite(t)) {
      if (t < minT) minT = t;
      if (t > maxT) maxT = t;
    }
  }
  const timeSpanPs = Number.isFinite(minT) && Number.isFinite(maxT) && maxT >= minT ? maxT - minT : 0;

  const rows: MetricQcRow[] = [];
  let passCount = 0;
  let warnCount = 0;
  let failCount = 0;

  for (let m = 0; m < ALL_METRICS.length; m++) {
    const metric = ALL_METRICS[m];
    const meta = METRIC_META[metric];
    const times: number[] = [];
    const vals: number[] = [];

    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      const raw = p[metric];
      if (typeof raw === "number" && Number.isFinite(raw) && Number.isFinite(p.time_ps)) {
        times.push(p.time_ps);
        vals.push(raw);
      }
    }

    if (vals.length < MIN_SAMPLES) {
      rows.push({
        metric,
        label: meta.label,
        unit: meta.unit,
        sampleCount: vals.length,
        overallMean: meanOf(vals),
        overallSd: 0,
        firstHalfMean: 0,
        secondHalfMean: 0,
        halfShift: 0,
        blockSem: 0,
        driftPerNs: 0,
        status: "insufficient",
        reason: `样本不足 (${vals.length}/${MIN_SAMPLES})`,
      });
      continue;
    }

    const mid = Math.floor(vals.length / 2);
    const firstHalfMean = meanOf(vals.slice(0, mid));
    const secondHalfMean = meanOf(vals.slice(mid));
    const halfShift = secondHalfMean - firstHalfMean;
    const overallMean = meanOf(vals);
    const overallSd = sampleSd(vals, overallMean);
    const blockSem = computeBlockSem(vals, 4);
    const driftPerNs = computeDriftPerNs(times, vals);
    const verdict = judgeMetric(metric, secondHalfMean, halfShift, overallMean, overallSd, targetTempK);

    if (verdict.status === "pass") passCount += 1;
    else if (verdict.status === "warn") warnCount += 1;
    else if (verdict.status === "fail") failCount += 1;

    rows.push({
      metric,
      label: meta.label,
      unit: meta.unit,
      sampleCount: vals.length,
      overallMean,
      overallSd,
      firstHalfMean,
      secondHalfMean,
      halfShift,
      blockSem,
      driftPerNs,
      status: verdict.status,
      reason: verdict.reason,
    });
  }

  const evaluatedCount = passCount + warnCount + failCount;
  const overallVerdict: QcOverallVerdict =
    evaluatedCount === 0
      ? "insufficient"
      : failCount > 0
        ? "unconverged"
        : warnCount > 0
          ? "equilibrating"
          : "converged";

  return {
    overallVerdict,
    timeSpanPs,
    evaluatedCount,
    passCount,
    warnCount,
    failCount,
    rows,
  };
}

/** Generate a lab-notebook / Supporting Information ready Markdown QC report. */
export function buildEquilibrationMarkdownReport(
  report: EquilibrationQcReport,
  logName: string,
  targetTempK: number | null
): string {
  const verdictText =
    report.overallVerdict === "converged"
      ? "PASS (Converged)"
      : report.overallVerdict === "equilibrating"
        ? "WARN (Equilibrating)"
        : report.overallVerdict === "unconverged"
          ? "FAIL (Unconverged)"
          : "INSUFFICIENT SAMPLES";

  const lines = [
    `# DynaMol-Studio Equilibration Convergence QC Report`,
    `- **Log Source**: \`${logName || "md.log"}\``,
    `- **Window Span**: ${report.timeSpanPs.toFixed(1)} ps (${(report.timeSpanPs / 1000).toFixed(3)} ns)`,
    `- **Target Temperature**: ${targetTempK !== null && Number.isFinite(targetTempK) ? `${targetTempK} K` : "N/A"}`,
    `- **Overall Verdict**: **${verdictText}** (${report.passCount} pass / ${report.warnCount} warn / ${report.failCount} fail)`,
    ``,
    `| Observable | Samples | Late-Half Mean ± Block SEM | Half-Block Shift | Drift (/ns) | Status | Diagnostic |`,
    `| --- | ---: | ---: | ---: | ---: | :---: | --- |`,
  ];

  for (let i = 0; i < report.rows.length; i++) {
    const r = report.rows[i];
    const meanStr =
      r.status === "insufficient"
        ? "—"
        : `${r.secondHalfMean.toFixed(2)} ± ${r.blockSem.toFixed(2)} ${r.unit}`;
    const shiftStr =
      r.status === "insufficient"
        ? "—"
        : `${r.halfShift >= 0 ? "+" : ""}${r.halfShift.toFixed(2)}`;
    const driftStr =
      r.status === "insufficient"
        ? "—"
        : `${r.driftPerNs >= 0 ? "+" : ""}${r.driftPerNs.toFixed(2)}`;
    lines.push(
      `| ${r.label} | ${r.sampleCount} | ${meanStr} | ${shiftStr} | ${driftStr} | ${r.status} | ${r.reason} |`
    );
  }

  return lines.join("\n");
}
