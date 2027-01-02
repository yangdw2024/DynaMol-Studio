export type DecompRole = "Receptor" | "Ligand" | "Other";
export type DecompSortMode = "most_favorable" | "most_unfavorable" | "abs_magnitude";
export type DecompRoleFilter = "all" | "Receptor" | "Ligand";

export interface ResidueDecompRow {
  residue: string;
  chain: string;
  role: DecompRole;
  vdw: number;
  elec: number;
  polar: number;
  nonpolar: number;
  total: number;
  sd: number;
  sem: number;
}

export interface DecompSummary {
  totalResidues: number;
  favorableCount: number;
  unfavorableCount: number;
  hotspotCount: number;
  sumTotal: number;
  maxAbsTotal: number;
}

export interface DecompFilterOptions {
  role: DecompRoleFilter;
  sortMode: DecompSortMode;
  search: string;
  topN: number;
}

function classifyRole(label: string): { role: DecompRole; chain: string } {
  const trimmed = label.trim();
  const parts = trimmed.split(":");
  if (parts.length >= 3) {
    const prefix = parts[0].toUpperCase();
    const role: DecompRole =
      prefix === "R" ? "Receptor" : prefix === "L" ? "Ligand" : "Other";
    return { role, chain: parts[1] || "-" };
  }
  if (/^LIG\b/i.test(trimmed)) return { role: "Ligand", chain: "-" };
  return { role: "Other", chain: "-" };
}

function parseFinite(token: string | undefined, fallback = 0): number {
  if (token === undefined) return fallback;
  const n = Number(token.trim());
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Parses `gmx_MMPBSA` / `MMPBSA.py` `FINAL_DECOMP_MMPBSA.dat` text.
 * When a `DELTAS:` block is present, skips Complex/Receptor/Ligand raw sections
 * and extracts the binding ΔG per-residue Total Energy Decomposition rows.
 */
export function parseMmpbsaDecompText(text: string): ResidueDecompRow[] {
  const lines = text.split(/\r?\n/);
  const hasDeltasSection = lines.some((l) => /^DELTAS\s*:/i.test(l.trim()));
  let inDeltas = !hasDeltasSection;
  let inTotalBlock = !hasDeltasSection;
  const rows: ResidueDecompRow[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (/^DELTAS\s*:/i.test(line)) {
      inDeltas = true;
      inTotalBlock = false;
      continue;
    }
    if (inDeltas && /^Total Energy Decomposition/i.test(line)) {
      inTotalBlock = true;
      continue;
    }
    if (
      inTotalBlock &&
      (/^(Sidechain|Backbone) Energy Decomposition/i.test(line) ||
        /^(COMPLEX|RECEPTOR|LIGAND)\s*:/i.test(line))
    ) {
      if (rows.length > 0) break;
      inTotalBlock = false;
      continue;
    }
    if (!inTotalBlock) continue;
    if (/^Residue\b/i.test(line) || /^[-=,|\s]+$/.test(line)) continue;

    const cols = line.includes(",")
      ? line.split(",").map((c) => c.trim())
      : line.split(/\s+/);
    if (cols.length < 6) continue;

    const residue = cols[0];
    if (!residue || /^[-+]?\d+(\.\d+)?$/.test(residue)) continue;

    // Standard gmx_MMPBSA 19-column CSV:
    // [0]Residue, [1..3]Internal, [4..6]VDW, [7..9]Elec, [10..12]Polar, [13..15]NonPolar, [16..18]TOTAL(Avg,SD,SEM)
    if (cols.length >= 19) {
      const total = Number(cols[16]);
      if (!Number.isFinite(total)) continue;
      const { role, chain } = classifyRole(residue);
      rows.push({
        residue,
        chain,
        role,
        vdw: parseFinite(cols[4]),
        elec: parseFinite(cols[7]),
        polar: parseFinite(cols[10]),
        nonpolar: parseFinite(cols[13]),
        total,
        sd: parseFinite(cols[17]),
        sem: parseFinite(cols[18]),
      });
      continue;
    }

    // Compact 6..8-column format: Residue, VDW, Elec, Polar, NonPolar, Total [, SD [, SEM]]
    const total = Number(cols[5]);
    if (!Number.isFinite(total)) continue;
    const { role, chain } = classifyRole(residue);
    rows.push({
      residue,
      chain,
      role,
      vdw: parseFinite(cols[1]),
      elec: parseFinite(cols[2]),
      polar: parseFinite(cols[3]),
      nonpolar: parseFinite(cols[4]),
      total,
      sd: parseFinite(cols[6]),
      sem: parseFinite(cols[7]),
    });
  }

  return rows;
}

export function summarizeDecompRows(
  rows: ResidueDecompRow[],
  hotspotThresholdKcal = 1.0
): DecompSummary {
  const threshold = Number.isFinite(hotspotThresholdKcal) && hotspotThresholdKcal > 0
    ? hotspotThresholdKcal
    : 1.0;
  let favorableCount = 0;
  let unfavorableCount = 0;
  let hotspotCount = 0;
  let sumTotal = 0;
  let maxAbsTotal = 0;

  for (const r of rows) {
    if (r.total < 0) favorableCount += 1;
    else if (r.total > 0) unfavorableCount += 1;
    const absVal = Math.abs(r.total);
    if (absVal >= threshold) hotspotCount += 1;
    if (absVal > maxAbsTotal) maxAbsTotal = absVal;
    sumTotal += r.total;
  }

  return {
    totalResidues: rows.length,
    favorableCount,
    unfavorableCount,
    hotspotCount,
    sumTotal,
    maxAbsTotal,
  };
}

export function filterAndSortDecompRows(
  rows: ResidueDecompRow[],
  opts: DecompFilterOptions
): ResidueDecompRow[] {
  const needle = opts.search.trim().toLowerCase();
  const filtered = rows.filter((r) => {
    if (opts.role !== "all" && r.role !== opts.role) return false;
    if (needle && !r.residue.toLowerCase().includes(needle)) return false;
    return true;
  });

  const sorted = [...filtered].sort((a, b) => {
    if (opts.sortMode === "most_favorable") return a.total - b.total;
    if (opts.sortMode === "most_unfavorable") return b.total - a.total;
    return Math.abs(b.total) - Math.abs(a.total);
  });

  if (opts.topN > 0 && sorted.length > opts.topN) {
    return sorted.slice(0, opts.topN);
  }
  return sorted;
}

export function buildDecompCsv(rows: ResidueDecompRow[]): string {
  const header = "Residue,Role,VDW_kcal,Elec_kcal,Polar_kcal,NonPolar_kcal,Total_kcal,SD,SEM";
  const body = rows.map(
    (r) =>
      `"${r.residue.replace(/"/g, '""')}",${r.role},${r.vdw.toFixed(3)},${r.elec.toFixed(3)},${r.polar.toFixed(3)},${r.nonpolar.toFixed(3)},${r.total.toFixed(3)},${r.sd.toFixed(3)},${r.sem.toFixed(3)}`
  );
  return `${[header, ...body].join("\n")}\n`;
}

export function buildDecompInSnippet(printRes = "within 4"): string {
  const cleanRes = printRes.replace(/[\r\n"]+/g, " ").trim() || "within 4";
  return [
    "&decomp",
    "  idecomp=2, dec_verbose=3,",
    `  print_res="${cleanRes}",`,
    "/",
  ].join("\n");
}
