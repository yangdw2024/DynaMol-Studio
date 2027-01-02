/**
 * Pure 2D Free Energy Landscape (FEL) Boltzmann projection and minima finder.
 * Computes DeltaG(CV1, CV2) = -R * T * ln(P / P_max) in kJ/mol or kcal/mol.
 * Zero React / ECharts imports; strictly iterative min/max (no spread stack risk).
 */

import type { LoadedXvg } from "./xvgPlotHelpers";

export type FelEnergyUnit = "kJ/mol" | "kcal/mol";

export interface FelSeriesOption {
  id: string;
  label: string;
  fileName: string;
  yLabel: string;
  points: [number, number][];
}

export interface AlignedCvPair {
  time: number;
  cv1: number;
  cv2: number;
}

export interface FelCell {
  ix: number;
  iy: number;
  cv1Center: number;
  cv2Center: number;
  count: number;
  probability: number;
  deltaG: number | null;
}

export interface FelBasinMinimum {
  rank: number;
  ix: number;
  iy: number;
  cv1Center: number;
  cv2Center: number;
  deltaG: number;
  populationPct: number;
  nearestTime: number;
}

export interface FelResult {
  cv1Label: string;
  cv2Label: string;
  temperatureK: number;
  unit: FelEnergyUnit;
  bins: number;
  sampleCount: number;
  cv1Range: [number, number];
  cv2Range: [number, number];
  cv1Centers: number[];
  cv2Centers: number[];
  maxDeltaG: number;
  cells: FelCell[];
  minima: FelBasinMinimum[];
}

const GAS_CONSTANT_KJ = 0.008314462618; // kJ / (mol * K)
const GAS_CONSTANT_KCAL = 0.001987204259; // kcal / (mol * K)

/** Flatten all loaded XVG/EDR/CSV series into selectable collective variables. */
export function listFelSeriesOptions(loaded: LoadedXvg[]): FelSeriesOption[] {
  const out: FelSeriesOption[] = [];
  for (let f = 0; f < loaded.length; f++) {
    const item = loaded[f];
    for (let s = 0; s < item.data.series.length; s++) {
      const ser = item.data.series[s];
      const label = loaded.length > 1 ? `${item.fileName} · ${ser.label}` : ser.label;
      out.push({
        id: `${f}:${s}`,
        label,
        fileName: item.fileName,
        yLabel: item.data.y_label || ser.label,
        points: ser.points ?? [],
      });
    }
  }
  return out;
}

function interpolateAt(points: readonly [number, number][], targetX: number): number | null {
  const n = points.length;
  if (n === 0) return null;
  if (targetX < points[0][0] || targetX > points[n - 1][0]) return null;
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (points[mid][0] <= targetX) lo = mid;
    else hi = mid;
  }
  const [x0, y0] = points[lo];
  const [x1, y1] = points[hi];
  if (!Number.isFinite(y0) || !Number.isFinite(y1)) return null;
  if (x1 === x0) return y0;
  const t = (targetX - x0) / (x1 - x0);
  return y0 + t * (y1 - y0);
}

/**
 * Align two 1D collective variable trajectories onto their overlapping X-axis domain.
 * Uses direct index pairing when timestamps match, or binary-search linear interpolation
 * when frame grids are staggered.
 */
export function alignCollectiveVariables(
  ptsA: readonly [number, number][],
  ptsB: readonly [number, number][]
): AlignedCvPair[] {
  if (ptsA.length === 0 || ptsB.length === 0) return [];

  // Fast path: identical length and matching start/end X
  if (
    ptsA.length === ptsB.length &&
    Math.abs(ptsA[0][0] - ptsB[0][0]) <= 1e-9 &&
    Math.abs(ptsA[ptsA.length - 1][0] - ptsB[ptsB.length - 1][0]) <= 1e-9
  ) {
    const pairs: AlignedCvPair[] = [];
    for (let i = 0; i < ptsA.length; i++) {
      const time = ptsA[i][0];
      const cv1 = ptsA[i][1];
      const cv2 = ptsB[i][1];
      if (Number.isFinite(time) && Number.isFinite(cv1) && Number.isFinite(cv2)) {
        pairs.push({ time, cv1, cv2 });
      }
    }
    return pairs;
  }

  // General path: sort finite copies by X and linearly interpolate B onto A's overlapping domain
  const sortedA = ptsA.filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y)).slice().sort((a, b) => a[0] - b[0]);
  const sortedB = ptsB.filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y)).slice().sort((a, b) => a[0] - b[0]);
  if (sortedA.length === 0 || sortedB.length === 0) return [];

  const pairs: AlignedCvPair[] = [];
  for (let i = 0; i < sortedA.length; i++) {
    const [time, cv1] = sortedA[i];
    const cv2 = interpolateAt(sortedB, time);
    if (cv2 !== null && Number.isFinite(cv2)) {
      pairs.push({ time, cv1, cv2 });
    }
  }
  return pairs;
}

/** Compute 2D Boltzmann Free Energy Landscape & Top-K local energy minima basins. */
export function computeFreeEnergyLandscape(
  pairs: readonly AlignedCvPair[],
  options: {
    cv1Label: string;
    cv2Label: string;
    temperatureK: number;
    bins: number;
    unit: FelEnergyUnit;
    maxMinima?: number;
  }
): FelResult {
  const temperatureK = Number.isFinite(options.temperatureK) && options.temperatureK > 1 ? options.temperatureK : 300;
  const bins = Math.max(6, Math.min(48, Math.round(Number.isFinite(options.bins) ? options.bins : 24)));
  const unit = options.unit;
  const maxMinima = options.maxMinima ?? 3;
  const rConst = unit === "kcal/mol" ? GAS_CONSTANT_KCAL : GAS_CONSTANT_KJ;
  const rt = rConst * temperatureK;

  if (pairs.length < 4) {
    return {
      cv1Label: options.cv1Label,
      cv2Label: options.cv2Label,
      temperatureK,
      unit,
      bins,
      sampleCount: pairs.length,
      cv1Range: [0, 1],
      cv2Range: [0, 1],
      cv1Centers: [],
      cv2Centers: [],
      maxDeltaG: 0,
      cells: [],
      minima: [],
    };
  }

  let min1 = Number.POSITIVE_INFINITY;
  let max1 = Number.NEGATIVE_INFINITY;
  let min2 = Number.POSITIVE_INFINITY;
  let max2 = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < pairs.length; i++) {
    const p = pairs[i];
    if (p.cv1 < min1) min1 = p.cv1;
    if (p.cv1 > max1) max1 = p.cv1;
    if (p.cv2 < min2) min2 = p.cv2;
    if (p.cv2 > max2) max2 = p.cv2;
  }
  const span1 = max1 - min1 > 1e-12 ? max1 - min1 : 1;
  const span2 = max2 - min2 > 1e-12 ? max2 - min2 : 1;

  const counts = new Int32Array(bins * bins);
  const nearestDistSq = new Float64Array(bins * bins);
  const nearestTime = new Float64Array(bins * bins);
  nearestDistSq.fill(Number.POSITIVE_INFINITY);

  const cv1Centers: number[] = [];
  const cv2Centers: number[] = [];
  for (let b = 0; b < bins; b++) {
    cv1Centers.push(min1 + ((b + 0.5) / bins) * span1);
    cv2Centers.push(min2 + ((b + 0.5) / bins) * span2);
  }

  for (let i = 0; i < pairs.length; i++) {
    const p = pairs[i];
    const ix = Math.min(bins - 1, Math.max(0, Math.floor(((p.cv1 - min1) / span1) * bins)));
    const iy = Math.min(bins - 1, Math.max(0, Math.floor(((p.cv2 - min2) / span2) * bins)));
    const idx = iy * bins + ix;
    counts[idx] += 1;

    const dx = (p.cv1 - cv1Centers[ix]) / span1;
    const dy = (p.cv2 - cv2Centers[iy]) / span2;
    const d2 = dx * dx + dy * dy;
    if (d2 < nearestDistSq[idx]) {
      nearestDistSq[idx] = d2;
      nearestTime[idx] = p.time;
    }
  }

  let maxCount = 0;
  for (let i = 0; i < counts.length; i++) {
    if (counts[i] > maxCount) maxCount = counts[i];
  }

  const cells: FelCell[] = [];
  const dgGrid = new Float64Array(bins * bins);
  dgGrid.fill(Number.POSITIVE_INFINITY);
  let maxDeltaG = 0;

  for (let iy = 0; iy < bins; iy++) {
    for (let ix = 0; ix < bins; ix++) {
      const idx = iy * bins + ix;
      const c = counts[idx];
      const probability = c / pairs.length;
      const deltaG = c > 0 && maxCount > 0 ? -rt * Math.log(c / maxCount) : null;
      if (deltaG !== null) {
        const cleanDg = deltaG <= 1e-12 ? 0 : deltaG;
        dgGrid[idx] = cleanDg;
        if (cleanDg > maxDeltaG) maxDeltaG = cleanDg;
        cells.push({
          ix,
          iy,
          cv1Center: cv1Centers[ix],
          cv2Center: cv2Centers[iy],
          count: c,
          probability,
          deltaG: cleanDg,
        });
      } else {
        cells.push({
          ix,
          iy,
          cv1Center: cv1Centers[ix],
          cv2Center: cv2Centers[iy],
          count: 0,
          probability: 0,
          deltaG: null,
        });
      }
    }
  }

  // Detect local energy minima (cells <= all 8 neighbors, sorted by lowest DeltaG)
  const candidates: Omit<FelBasinMinimum, "rank">[] = [];
  for (let iy = 0; iy < bins; iy++) {
    for (let ix = 0; ix < bins; ix++) {
      const idx = iy * bins + ix;
      const c = counts[idx];
      if (c === 0) continue;
      const dg = dgGrid[idx];
      let isLocalMin = true;
      for (let dy = -1; dy <= 1 && isLocalMin; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = ix + dx;
          const ny = iy + dy;
          if (nx < 0 || nx >= bins || ny < 0 || ny >= bins) continue;
          const nIdx = ny * bins + nx;
          if (dgGrid[nIdx] < dg - 1e-12 || (Math.abs(dgGrid[nIdx] - dg) <= 1e-12 && nIdx < idx)) {
            isLocalMin = false;
            break;
          }
        }
      }
      if (isLocalMin) {
        candidates.push({
          ix,
          iy,
          cv1Center: cv1Centers[ix],
          cv2Center: cv2Centers[iy],
          deltaG: dg,
          populationPct: (c / pairs.length) * 100,
          nearestTime: nearestTime[idx],
        });
      }
    }
  }

  candidates.sort((a, b) => a.deltaG - b.deltaG || b.populationPct - a.populationPct);
  const minima: FelBasinMinimum[] = candidates.slice(0, maxMinima).map((m, idx) => ({
    ...m,
    rank: idx + 1,
  }));

  return {
    cv1Label: options.cv1Label,
    cv2Label: options.cv2Label,
    temperatureK,
    unit,
    bins,
    sampleCount: pairs.length,
    cv1Range: [min1, max1],
    cv2Range: [min2, max2],
    cv1Centers,
    cv2Centers,
    maxDeltaG,
    cells,
    minima,
  };
}

function csvCell(val: string): string {
  if (val.includes(",") || val.includes("\"") || val.includes("\n")) {
    return `"${val.replace(/"/g, "\"\"")}"`;
  }
  return val;
}

/** Export populated 2D FEL grid cells to RFC-4180 CSV. */
export function buildFelMatrixCsv(fel: FelResult): string {
  const lines = [
    `# DynaMol-Studio 2D Free Energy Landscape (T=${fel.temperatureK} K, bins=${fel.bins}x${fel.bins}, N=${fel.sampleCount})`,
    `${csvCell(fel.cv1Label)},${csvCell(fel.cv2Label)},Count,Probability,DeltaG (${fel.unit})`,
  ];
  for (let i = 0; i < fel.cells.length; i++) {
    const c = fel.cells[i];
    if (c.deltaG === null) continue;
    lines.push(
      `${c.cv1Center.toFixed(6)},${c.cv2Center.toFixed(6)},${c.count},${c.probability.toFixed(6)},${c.deltaG.toFixed(4)}`
    );
  }
  return lines.join("\n");
}

function sanitizeGmxToken(raw: string, fallback: string): string {
  const cleaned = raw.trim().replace(/[^A-Za-z0-9._-]/g, "");
  return cleaned || fallback;
}

/** Build a sanitized GROMACS `gmx sham` CLI command corresponding to the current FEL settings. */
export function buildGmxShamCommand(
  inputXvg = "rmsd_rg_combined.xvg",
  temperatureK = 300,
  bins = 24
): string {
  const safeIn = sanitizeGmxToken(inputXvg, "rmsd_rg_combined.xvg");
  const safeT = Number.isFinite(temperatureK) && temperatureK > 1 ? temperatureK.toFixed(1) : "300.0";
  const safeBins = Math.max(6, Math.min(64, Math.round(Number.isFinite(bins) ? bins : 24)));
  return `gmx sham -f ${safeIn} -ls gibbs.xpm -notime -temp ${safeT} -ngrid ${safeBins}`;
}
