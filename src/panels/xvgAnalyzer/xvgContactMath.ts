/**
 * Pure Hydrogen-Bond & Salt-Bridge contact occupancy and lifetime analysis helpers.
 * Zero React / ECharts imports; strictly iterative min/max (no spread stack risk).
 */

import type { LoadedXvg } from "./xvgPlotHelpers";

export type ContactMode = "count_ge" | "distance_le";
export type ContactStability = "persistent" | "moderate" | "transient";

export interface ContactSeriesReport {
  name: string;
  color: string;
  mode: ContactMode;
  threshold: number;
  xUnit: string;
  activeFrames: number;
  totalFrames: number;
  occupancyPct: number;
  meanActiveValue: number;
  meanLifetime: number;
  maxLifetime: number;
  transitions: number;
  stability: ContactStability;
}

/**
 * Infer default contact analysis mode and cutoff from loaded XVG metadata.
 * - `hbnum` / `hbond` / `hydrogen` -> count mode (`Y >= 1`)
 * - `salt` -> distance mode (`Y <= 0.40 nm`)
 * - `dist` / `mindist` -> distance mode (`Y <= 0.35 nm`)
 */
export function inferContactPreset(loaded: LoadedXvg[]): {
  mode: ContactMode;
  threshold: number;
} {
  for (let i = 0; i < loaded.length; i++) {
    const item = loaded[i];
    const haystack = `${item.fileName} ${item.data.title} ${item.data.y_label}`.toLowerCase();
    if (haystack.includes("hbnum") || haystack.includes("hbond") || haystack.includes("hydrogen")) {
      return { mode: "count_ge", threshold: 1 };
    }
    if (haystack.includes("salt")) {
      return { mode: "distance_le", threshold: 0.4 };
    }
    if (haystack.includes("mindist") || haystack.includes("dist")) {
      return { mode: "distance_le", threshold: 0.35 };
    }
  }
  return { mode: "count_ge", threshold: 1 };
}

function classifyStability(occupancyPct: number): ContactStability {
  if (occupancyPct >= 75) return "persistent";
  if (occupancyPct >= 30) return "moderate";
  return "transient";
}

function estimateStepDx(xs: number[]): number {
  if (xs.length < 2) return 0;
  const diffs: number[] = [];
  for (let i = 1; i < xs.length; i++) {
    const d = xs[i] - xs[i - 1];
    if (Number.isFinite(d) && d > 0) diffs.push(d);
  }
  if (diffs.length === 0) return 0;
  diffs.sort((a, b) => a - b);
  return diffs[Math.floor(diffs.length / 2)];
}

/**
 * Compute contact occupancy (%), continuous contact burst lifetimes (mean & max),
 * and formation/breakage transition counts for a single `(x, y)` series.
 */
export function analyzeSeriesContact(
  xs: number[],
  ys: number[],
  mode: ContactMode,
  threshold: number,
  meta: { name: string; color: string; xUnit: string }
): ContactSeriesReport {
  const n = Math.min(xs.length, ys.length);
  const finiteX: number[] = [];
  const activeFlags: boolean[] = [];
  let activeFrames = 0;
  let activeSum = 0;

  for (let i = 0; i < n; i++) {
    const x = xs[i];
    const y = ys[i];
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const isActive = mode === "count_ge" ? y >= threshold : y <= threshold;
    finiteX.push(x);
    activeFlags.push(isActive);
    if (isActive) {
      activeFrames += 1;
      activeSum += y;
    }
  }

  const totalFrames = finiteX.length;
  if (totalFrames === 0) {
    return {
      name: meta.name,
      color: meta.color,
      mode,
      threshold,
      xUnit: meta.xUnit,
      activeFrames: 0,
      totalFrames: 0,
      occupancyPct: 0,
      meanActiveValue: 0,
      meanLifetime: 0,
      maxLifetime: 0,
      transitions: 0,
      stability: "transient",
    };
  }

  const dx = estimateStepDx(finiteX);
  const bursts: number[] = [];
  let runLen = 0;
  let transitions = 0;

  for (let i = 0; i < totalFrames; i++) {
    const cur = activeFlags[i];
    if (i > 0 && cur !== activeFlags[i - 1]) {
      transitions += 1;
    }
    if (cur) {
      runLen += 1;
    } else if (runLen > 0) {
      bursts.push(runLen * (dx > 0 ? dx : 1));
      runLen = 0;
    }
  }
  if (runLen > 0) {
    bursts.push(runLen * (dx > 0 ? dx : 1));
  }

  let sumLifetime = 0;
  let maxLifetime = 0;
  for (let i = 0; i < bursts.length; i++) {
    sumLifetime += bursts[i];
    if (bursts[i] > maxLifetime) maxLifetime = bursts[i];
  }

  const occupancyPct = (activeFrames / totalFrames) * 100;
  return {
    name: meta.name,
    color: meta.color,
    mode,
    threshold,
    xUnit: meta.xUnit,
    activeFrames,
    totalFrames,
    occupancyPct,
    meanActiveValue: activeFrames > 0 ? activeSum / activeFrames : 0,
    meanLifetime: bursts.length > 0 ? sumLifetime / bursts.length : 0,
    maxLifetime,
    transitions,
    stability: classifyStability(occupancyPct),
  };
}

/**
 * Compute contact occupancy reports across all loaded XVG files within the
 * active ECharts `zoomRange` (`[startPct, endPct]`, 0..100).
 */
export function computeZoomedContactReports(
  loaded: LoadedXvg[],
  zoomRange: [number, number],
  activeColors: readonly string[],
  mode: ContactMode,
  threshold: number
): ContactSeriesReport[] {
  const reports: ContactSeriesReport[] = [];
  const startFrac = Math.max(0, Math.min(1, zoomRange[0] / 100));
  const endFrac = Math.max(startFrac, Math.min(1, zoomRange[1] / 100));
  let colorIdx = 0;

  for (let f = 0; f < loaded.length; f++) {
    const item = loaded[f];
    const xUnit = extractUnitHint(item.data.x_label);

    for (let s = 0; s < item.data.series.length; s++) {
      const ser = item.data.series[s];
      const pts = ser.points ?? [];
      const total = pts.length;
      const lo = Math.floor(total * startFrac);
      const hi = Math.max(lo, Math.ceil(total * endFrac));
      const sliceX: number[] = [];
      const sliceY: number[] = [];
      for (let k = lo; k < hi; k++) {
        sliceX.push(pts[k][0]);
        sliceY.push(pts[k][1]);
      }
      const label = loaded.length > 1 ? `${item.fileName} · ${ser.label}` : ser.label;
      const color = activeColors[colorIdx % Math.max(1, activeColors.length)] || "#2563eb";
      colorIdx += 1;
      reports.push(
        analyzeSeriesContact(sliceX, sliceY, mode, threshold, {
          name: label,
          color,
          xUnit,
        })
      );
    }
  }

  return reports;
}

function extractUnitHint(xLabel: string): string {
  const match = /\(([^)]+)\)/.exec(xLabel || "");
  return match ? match[1].trim() : "frames";
}

function csvEscape(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, "\"\"")}"`;
  }
  return value;
}

/** Export contact occupancy & lifetime table as RFC-4180 CSV. */
export function buildContactOccupancyCsv(
  reports: ContactSeriesReport[],
  rangeLabel: string
): string {
  const header =
    "Series,Mode,Threshold,Range,Occupancy_Pct,Active_Frames,Total_Frames,Mean_Active_Val,Mean_Lifetime,Max_Lifetime,Unit,Transitions,Stability";
  const rows = reports.map((r) =>
    [
      csvEscape(r.name),
      r.mode === "count_ge" ? "H-Bond Count (>=)" : "Distance Cutoff (<=)",
      r.threshold.toString(),
      csvEscape(rangeLabel),
      r.occupancyPct.toFixed(2),
      r.activeFrames.toString(),
      r.totalFrames.toString(),
      r.meanActiveValue.toFixed(4),
      r.meanLifetime.toFixed(3),
      r.maxLifetime.toFixed(3),
      csvEscape(r.xUnit),
      r.transitions.toString(),
      r.stability,
    ].join(",")
  );
  return [header, ...rows].join("\n");
}

/** Build a ready-to-run GROMACS `gmx hbond` command snippet with safe group tokens. */
export function buildGmxHbondCommand(
  groupA = "Protein",
  groupB = "Ligand",
  cutoffNm = 0.35,
  angleDeg = 30
): string {
  const safeA = groupA.replace(/[^A-Za-z0-9_+-]/g, "") || "Protein";
  const safeB = groupB.replace(/[^A-Za-z0-9_+-]/g, "") || "Ligand";
  const safeR = Number.isFinite(cutoffNm) && cutoffNm > 0 ? cutoffNm.toFixed(2) : "0.35";
  const safeAdeg = Number.isFinite(angleDeg) && angleDeg > 0 ? Math.round(angleDeg) : 30;
  return `printf "${safeA}\\n${safeB}\\n" | gmx hbond -f md.xtc -s md.tpr -n index.ndx -num hbnum.xvg -dist hbdist.xvg -hbm hbmap.xpm -r ${safeR} -a ${safeAdeg}`;
}
