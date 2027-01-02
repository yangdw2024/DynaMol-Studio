/**
 * Pure per-residue B-factor / RMSF thermal coloring helpers for MoleculeViewport3D.
 * Zero React / 3Dmol runtime dependencies so all math is unit-testable in Vitest.
 */

export interface BfactorAtomLike {
  resi?: number | string;
  resn?: string;
  chain?: string;
  b?: number;
  serial?: number;
  elem?: string;
}

export type BfactorGradient = "rwb" | "roygb";
export type BfactorSource = "pdb" | "rmsf_xvg";

export interface RmsfResiduePoint {
  resi: number;
  rmsfNm: number;
  bfactorA2: number;
}

export interface ResidueFlexEntry {
  chain: string;
  resi: number;
  resn: string;
  meanB: number;
  estRmsfNm: number;
  atomCount: number;
}

export interface BfactorStats {
  count: number;
  min: number;
  max: number;
  mean: number;
  p95: number;
  source: BfactorSource;
  sourceLabel: string;
  matchedResidues: number;
  totalResidues: number;
  topFlexible: ResidueFlexEntry[];
}

/** Debye-Waller factor coefficient: 8 * pi^2 / 3 (~26.318945). */
export const DEBYE_WALLER_COEFF = (8 * Math.PI * Math.PI) / 3;

/**
 * Convert GROMACS per-residue RMSF (in nm) to crystallographic B-factor (in A^2):
 *   B = (8 * pi^2 / 3) * (10 * RMSF_nm)^2
 */
export function rmsfNmToBfactorA2(rmsfNm: number): number {
  if (!Number.isFinite(rmsfNm) || rmsfNm <= 0) return 0;
  const rmsfAngstrom = rmsfNm * 10;
  return DEBYE_WALLER_COEFF * rmsfAngstrom * rmsfAngstrom;
}

/** Inverse Debye-Waller conversion: B-factor (A^2) -> estimated RMSF (nm). */
export function bfactorA2ToRmsfNm(bfactorA2: number): number {
  if (!Number.isFinite(bfactorA2) || bfactorA2 <= 0) return 0;
  return Math.sqrt(bfactorA2 / DEBYE_WALLER_COEFF) / 10;
}

function parseResiNumber(raw: number | string | undefined): number | null {
  if (typeof raw === "number") return Number.isFinite(raw) ? Math.trunc(raw) : null;
  if (typeof raw === "string") {
    const n = Number.parseInt(raw.trim(), 10);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/**
 * Parse a GROMACS `gmx rmsf -o rmsf.xvg` (or two-column residue-vs-RMSF) file.
 * Ignores `#` and `@` directives, accepts whitespace- or comma-separated columns.
 */
export function parseRmsfXvg(rawText: string): RmsfResiduePoint[] {
  const byResi = new Map<number, RmsfResiduePoint>();
  const lines = rawText.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("@")) continue;
    const parts = trimmed.split(/[\s,]+/);
    if (parts.length < 2) continue;
    const resiRaw = Number(parts[0]);
    const rmsfNm = Number(parts[1]);
    if (!Number.isFinite(resiRaw) || !Number.isFinite(rmsfNm)) continue;
    const resi = Math.round(resiRaw);
    const clampedRmsf = rmsfNm < 0 ? 0 : rmsfNm;
    byResi.set(resi, {
      resi,
      rmsfNm: clampedRmsf,
      bfactorA2: rmsfNmToBfactorA2(clampedRmsf),
    });
  }

  return Array.from(byResi.values()).sort((a, b) => a.resi - b.resi);
}

/**
 * Map parsed RMSF points onto live 3Dmol atoms by residue number (`resi`).
 * Mutates `atom.b` in-place to the Debye-Waller B-factor (A^2).
 */
export function applyRmsfToAtoms(
  atoms: BfactorAtomLike[],
  points: RmsfResiduePoint[]
): { matchedAtoms: number; matchedResidues: number; totalResidues: number } {
  const lookup = new Map<number, number>();
  for (let i = 0; i < points.length; i++) {
    lookup.set(points[i].resi, points[i].bfactorA2);
  }

  const allResidues = new Set<number>();
  const matchedResidueSet = new Set<number>();
  let matchedAtoms = 0;

  for (let i = 0; i < atoms.length; i++) {
    const atom = atoms[i];
    const resi = parseResiNumber(atom.resi);
    if (resi === null) continue;
    allResidues.add(resi);
    const mappedB = lookup.get(resi);
    if (mappedB !== undefined) {
      atom.b = mappedB;
      matchedAtoms += 1;
      matchedResidueSet.add(resi);
    }
  }

  return {
    matchedAtoms,
    matchedResidues: matchedResidueSet.size,
    totalResidues: allResidues.size,
  };
}

/** Aggregate per-residue mean B-factors across an atom array (sorted by chain + resi). */
export function aggregateResidueFlexibility(atoms: BfactorAtomLike[]): ResidueFlexEntry[] {
  const acc = new Map<
    string,
    { chain: string; resi: number; resn: string; sumB: number; count: number }
  >();

  for (let i = 0; i < atoms.length; i++) {
    const atom = atoms[i];
    const resi = parseResiNumber(atom.resi);
    if (resi === null) continue;
    const chain = (atom.chain ?? "").trim() || "A";
    const resn = (atom.resn ?? "UNK").trim() || "UNK";
    const bVal = typeof atom.b === "number" && Number.isFinite(atom.b) ? atom.b : 0;
    const key = `${chain}:${resi}`;
    const existing = acc.get(key);
    if (existing) {
      existing.sumB += bVal;
      existing.count += 1;
    } else {
      acc.set(key, { chain, resi, resn, sumB: bVal, count: 1 });
    }
  }

  const rows: ResidueFlexEntry[] = [];
  for (const item of acc.values()) {
    const meanB = item.count > 0 ? item.sumB / item.count : 0;
    rows.push({
      chain: item.chain,
      resi: item.resi,
      resn: item.resn,
      meanB,
      estRmsfNm: bfactorA2ToRmsfNm(meanB),
      atomCount: item.count,
    });
  }

  rows.sort((a, b) => (a.chain === b.chain ? a.resi - b.resi : a.chain.localeCompare(b.chain)));
  return rows;
}

/**
 * Compute B-factor distribution statistics (min, max, mean, 95th percentile)
 * and top-5 most flexible residues without spread-argument stack risk.
 */
export function computeBfactorStats(
  atoms: BfactorAtomLike[],
  source: BfactorSource,
  sourceLabel: string,
  matchedResidues?: number,
  totalResidues?: number
): BfactorStats {
  const values: number[] = [];
  let minVal = Number.POSITIVE_INFINITY;
  let maxVal = Number.NEGATIVE_INFINITY;
  let sum = 0;

  for (let i = 0; i < atoms.length; i++) {
    const b = atoms[i].b;
    const v = typeof b === "number" && Number.isFinite(b) ? b : 0;
    values.push(v);
    if (v < minVal) minVal = v;
    if (v > maxVal) maxVal = v;
    sum += v;
  }

  const count = values.length;
  if (count === 0) {
    return {
      count: 0,
      min: 0,
      max: 0,
      mean: 0,
      p95: 0,
      source,
      sourceLabel,
      matchedResidues: matchedResidues ?? 0,
      totalResidues: totalResidues ?? 0,
      topFlexible: [],
    };
  }

  values.sort((a, b) => a - b);
  const p95Idx = Math.min(count - 1, Math.floor(0.95 * (count - 1)));
  const residueRows = aggregateResidueFlexibility(atoms);
  const topFlexible = [...residueRows].sort((a, b) => b.meanB - a.meanB).slice(0, 5);

  return {
    count,
    min: minVal,
    max: maxVal,
    mean: sum / count,
    p95: values[p95Idx],
    source,
    sourceLabel,
    matchedResidues: matchedResidues ?? residueRows.length,
    totalResidues: totalResidues ?? residueRows.length,
    topFlexible,
  };
}

/**
 * Build a 3Dmol `colorscheme` gradient spec on atom property `b` (B-factor).
 * Safeguards degenerate constant-B structures by expanding `[min, max]` to `[min, min + 1]`.
 */
export function buildBfactorColorSpec(
  range: Pick<BfactorStats, "min" | "max"> | null,
  gradient: BfactorGradient = "rwb"
): Record<string, unknown> {
  const min = range && Number.isFinite(range.min) ? range.min : 0;
  const rawMax = range && Number.isFinite(range.max) ? range.max : 100;
  const max = rawMax - min < 1e-4 ? min + 1 : rawMax;
  return {
    colorscheme: {
      prop: "b",
      gradient,
      min,
      max,
    },
  };
}

/** Build a CSV report of per-residue mean B-factor (A^2) and estimated RMSF (nm). */
export function buildBfactorCsv(atoms: BfactorAtomLike[]): string {
  const rows = aggregateResidueFlexibility(atoms);
  const header = "chain,resi,resn,mean_b_A2,est_rmsf_nm,atom_count";
  const body = rows.map(
    (r) =>
      `${r.chain},${r.resi},${r.resn},${r.meanB.toFixed(3)},${r.estRmsfNm.toFixed(4)},${r.atomCount}`
  );
  return [header, ...body].join("\n");
}
