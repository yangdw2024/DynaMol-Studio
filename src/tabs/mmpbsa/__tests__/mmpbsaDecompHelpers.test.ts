import { describe, expect, it } from "vitest";
import {
  buildDecompCsv,
  buildDecompInSnippet,
  filterAndSortDecompRows,
  parseMmpbsaDecompText,
  summarizeDecompRows,
} from "../mmpbsaDecompHelpers";

const SAMPLE_DECOMP_DAT = `
COMPLEX:
Total Energy Decomposition:
Residue,Internal Avg.,Internal Std. Dev.,Internal Std. Err.,van der Waals Avg.,van der Waals Std. Dev.,van der Waals Std. Err.,Electrostatic Avg.,Electrostatic Std. Dev.,Electrostatic Std. Err.,Polar Solvation Avg.,Polar Solvation Std. Dev.,Polar Solvation Std. Err.,Non-Polar Solv. Avg.,Non-Polar Solv. Std. Dev.,Non-Polar Solv. Std. Err.,TOTAL Avg.,TOTAL Std. Dev.,TOTAL Std. Err.
R:A:ASP:42,0,0,0,-99.0,0.1,0.01,0,0,0,0,0,0,0,0,0,-99.0,0.1,0.01

DELTAS:
Total Energy Decomposition:
Residue,Internal Avg.,Internal Std. Dev.,Internal Std. Err.,van der Waals Avg.,van der Waals Std. Dev.,van der Waals Std. Err.,Electrostatic Avg.,Electrostatic Std. Dev.,Electrostatic Std. Err.,Polar Solvation Avg.,Polar Solvation Std. Dev.,Polar Solvation Std. Err.,Non-Polar Solv. Avg.,Non-Polar Solv. Std. Dev.,Non-Polar Solv. Std. Err.,TOTAL Avg.,TOTAL Std. Dev.,TOTAL Std. Err.
R:A:TRP:145,0.0,0.0,0.0,-3.20,0.40,0.04,-1.10,0.30,0.03,0.90,0.20,0.02,-0.45,0.05,0.01,-3.85,0.52,0.05
R:A:ASP:42,0.0,0.0,0.0,-0.40,0.10,0.01,-4.50,0.60,0.06,6.10,0.50,0.05,-0.10,0.02,0.01,1.10,0.44,0.04
L:B:LIG:1,0.0,0.0,0.0,-8.50,0.80,0.08,-2.00,0.50,0.05,4.10,0.40,0.04,-1.10,0.10,0.01,-7.50,0.95,0.10

Sidechain Energy Decomposition:
R:A:TRP:145,0,0,0,-2.0,0,0,0,0,0,0,0,0,0,0,0,-2.0,0,0
`;

describe("mmpbsaDecompHelpers", () => {
  it("parses only the DELTAS Total Energy Decomposition section and ignores Complex/Sidechain blocks", () => {
    const rows = parseMmpbsaDecompText(SAMPLE_DECOMP_DAT);
    expect(rows).toHaveLength(3);
    expect(rows[0].residue).toBe("R:A:TRP:145");
    expect(rows[0].role).toBe("Receptor");
    expect(rows[0].vdw).toBeCloseTo(-3.2, 4);
    expect(rows[0].total).toBeCloseTo(-3.85, 4);
    expect(rows[2].role).toBe("Ligand");
    expect(rows[2].total).toBeCloseTo(-7.5, 4);
  });

  it("supports compact 7-column CSV decomposition tables", () => {
    const compact = [
      "Residue,VDW,Elec,Polar,NonPolar,Total,SD",
      "R:A:TYR:88,-2.10,-0.50,0.80,-0.30,-2.10,0.25",
      "L:A:LIG:1,-5.00,-1.00,2.00,-0.50,-4.50,0.40",
    ].join("\n");
    const rows = parseMmpbsaDecompText(compact);
    expect(rows).toHaveLength(2);
    expect(rows[0].total).toBeCloseTo(-2.1, 4);
    expect(rows[1].sd).toBeCloseTo(0.4, 4);
  });

  it("summarizes favorable, unfavorable, hotspot count, sum, and maxAbsTotal accurately", () => {
    const rows = parseMmpbsaDecompText(SAMPLE_DECOMP_DAT);
    const s = summarizeDecompRows(rows, 1.0);
    expect(s.totalResidues).toBe(3);
    expect(s.favorableCount).toBe(2);
    expect(s.unfavorableCount).toBe(1);
    expect(s.hotspotCount).toBe(3);
    expect(s.sumTotal).toBeCloseTo(-10.25, 4);
    expect(s.maxAbsTotal).toBeCloseTo(7.5, 4);
  });

  it("filters by role and search query and sorts by all three modes with topN", () => {
    const rows = parseMmpbsaDecompText(SAMPLE_DECOMP_DAT);
    const recFav = filterAndSortDecompRows(rows, {
      role: "Receptor",
      sortMode: "most_favorable",
      search: "",
      topN: 10,
    });
    expect(recFav.map((r) => r.residue)).toEqual(["R:A:TRP:145", "R:A:ASP:42"]);

    const unfav = filterAndSortDecompRows(rows, {
      role: "all",
      sortMode: "most_unfavorable",
      search: "",
      topN: 1,
    });
    expect(unfav.map((r) => r.residue)).toEqual(["R:A:ASP:42"]);

    const searched = filterAndSortDecompRows(rows, {
      role: "all",
      sortMode: "abs_magnitude",
      search: "trp",
      topN: 10,
    });
    expect(searched.map((r) => r.residue)).toEqual(["R:A:TRP:145"]);
  });

  it("exports publication-ready CSV with escaped residue labels", () => {
    const rows = parseMmpbsaDecompText(SAMPLE_DECOMP_DAT);
    const csv = buildDecompCsv(rows);
    expect(csv).toContain("Residue,Role,VDW_kcal,Elec_kcal,Polar_kcal,NonPolar_kcal,Total_kcal,SD,SEM");
    expect(csv).toContain('"R:A:TRP:145",Receptor,-3.200,-1.100,0.900,-0.450,-3.850,0.520,0.050');
  });

  it("builds a clean &decomp namelist snippet and strips unsafe characters", () => {
    const snippet = buildDecompInSnippet('within 5"\nmalicious');
    expect(snippet).toContain("&decomp");
    expect(snippet).toContain("idecomp=2, dec_verbose=3,");
    expect(snippet).toContain('print_res="within 5 malicious",');
  });

  it("handles empty or malformed input gracefully without throwing", () => {
    expect(parseMmpbsaDecompText("")).toEqual([]);
    expect(parseMmpbsaDecompText("Residue,Total\n123,not_a_number")).toEqual([]);
  });
});
