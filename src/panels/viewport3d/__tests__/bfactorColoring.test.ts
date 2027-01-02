import { describe, expect, it } from "vitest";
import {
  DEBYE_WALLER_COEFF,
  aggregateResidueFlexibility,
  applyRmsfToAtoms,
  bfactorA2ToRmsfNm,
  buildBfactorColorSpec,
  buildBfactorCsv,
  computeBfactorStats,
  parseRmsfXvg,
  rmsfNmToBfactorA2,
} from "../bfactorColoring";
import { buildColorSpec } from "../viewportMath";

const SAMPLE_RMSF_XVG = `# Created by gmx rmsf
@    title "RMS fluctuation"
@    xaxis  label "Residue"
@    yaxis  label "(nm)"
@TYPE xy
    1   0.0850
    2   0.1420
    3   0.3100
    4   0.0500
`;

describe("bfactorColoring", () => {
  it("converts RMSF (nm) <-> Debye-Waller B-factor (A^2) accurately", () => {
    const b = rmsfNmToBfactorA2(0.1); // 1.0 A -> 8*pi^2/3 ~= 26.3189 A^2
    expect(b).toBeCloseTo(DEBYE_WALLER_COEFF, 5);
    expect(bfactorA2ToRmsfNm(b)).toBeCloseTo(0.1, 6);
    expect(rmsfNmToBfactorA2(-0.5)).toBe(0);
    expect(bfactorA2ToRmsfNm(Number.NaN)).toBe(0);
  });

  it("parses GROMACS rmsf.xvg ignoring headers and sorting by residue index", () => {
    const pts = parseRmsfXvg(SAMPLE_RMSF_XVG);
    expect(pts).toHaveLength(4);
    expect(pts[0].resi).toBe(1);
    expect(pts[0].rmsfNm).toBeCloseTo(0.085, 5);
    expect(pts[2].resi).toBe(3);
    expect(pts[2].bfactorA2).toBeCloseTo(rmsfNmToBfactorA2(0.31), 5);
  });

  it("maps parsed RMSF values onto live atoms by residue number and reports coverage", () => {
    const atoms = [
      { resi: 1, resn: "ALA", chain: "A", b: 10 },
      { resi: 1, resn: "ALA", chain: "A", b: 12 },
      { resi: 2, resn: "GLY", chain: "A", b: 15 },
      { resi: 99, resn: "TRP", chain: "A", b: 20 },
    ];
    const pts = parseRmsfXvg(SAMPLE_RMSF_XVG);
    const cov = applyRmsfToAtoms(atoms, pts);
    expect(cov.matchedAtoms).toBe(3);
    expect(cov.matchedResidues).toBe(2);
    expect(cov.totalResidues).toBe(3);
    expect(atoms[0].b).toBeCloseTo(rmsfNmToBfactorA2(0.085), 4);
    expect(atoms[3].b).toBe(20);
  });

  it("computes B-factor stats (min, max, mean, p95) and topFlexible hotspots", () => {
    const atoms = [
      { resi: 1, resn: "ALA", chain: "A", b: 10 },
      { resi: 2, resn: "GLU", chain: "A", b: 55 },
      { resi: 3, resn: "LYS", chain: "A", b: 80 },
      { resi: 4, resn: "VAL", chain: "A", b: 25 },
    ];
    const stats = computeBfactorStats(atoms, "pdb", "PDB (md.pdb)");
    expect(stats.count).toBe(4);
    expect(stats.min).toBe(10);
    expect(stats.max).toBe(80);
    expect(stats.mean).toBeCloseTo(42.5, 5);
    expect(stats.topFlexible[0].resn).toBe("LYS");
    expect(stats.topFlexible[0].resi).toBe(3);
  });

  it("guards degenerate constant-B structures in buildBfactorColorSpec and buildColorSpec", () => {
    const flat = buildBfactorColorSpec({ min: 20, max: 20 }, "rwb") as {
      colorscheme: { prop: string; gradient: string; min: number; max: number };
    };
    expect(flat.colorscheme.prop).toBe("b");
    expect(flat.colorscheme.gradient).toBe("rwb");
    expect(flat.colorscheme.min).toBe(20);
    expect(flat.colorscheme.max).toBe(21);

    const viaViewport = buildColorSpec("bfactor", { min: 5, max: 65 }) as {
      colorscheme: { prop: string; min: number; max: number };
    };
    expect(viaViewport.colorscheme.prop).toBe("b");
    expect(viaViewport.colorscheme.min).toBe(5);
    expect(viaViewport.colorscheme.max).toBe(65);
  });

  it("aggregates per-residue flexibility and exports clean CSV", () => {
    const atoms = [
      { resi: 2, resn: "GLY", chain: "A", b: 40 },
      { resi: 1, resn: "ALA", chain: "A", b: 10 },
      { resi: 1, resn: "ALA", chain: "A", b: 20 },
    ];
    const rows = aggregateResidueFlexibility(atoms);
    expect(rows).toHaveLength(2);
    expect(rows[0].resi).toBe(1);
    expect(rows[0].meanB).toBeCloseTo(15, 5);
    expect(rows[0].atomCount).toBe(2);

    const csv = buildBfactorCsv(atoms);
    const lines = csv.split("\n");
    expect(lines[0]).toBe("chain,resi,resn,mean_b_A2,est_rmsf_nm,atom_count");
    expect(lines[1]).toContain("A,1,ALA,15.000,");
    expect(lines[2]).toContain("A,2,GLY,40.000,");
  });

  it("handles empty atom list safely without NaN or Infinity", () => {
    const stats = computeBfactorStats([], "pdb", "empty");
    expect(stats.count).toBe(0);
    expect(stats.min).toBe(0);
    expect(stats.max).toBe(0);
    expect(stats.mean).toBe(0);
    expect(stats.topFlexible).toEqual([]);
  });
});
