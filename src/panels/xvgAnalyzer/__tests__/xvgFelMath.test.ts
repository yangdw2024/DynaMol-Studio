import { describe, expect, it } from "vitest";
import {
  alignCollectiveVariables,
  buildFelMatrixCsv,
  buildGmxShamCommand,
  computeFreeEnergyLandscape,
  listFelSeriesOptions,
  type AlignedCvPair,
} from "../xvgFelMath";

describe("xvgFelMath", () => {
  it("aligns identical-grid and staggered-grid collective variable trajectories", () => {
    const a: [number, number][] = [[0, 0.1], [10, 0.2], [20, 0.3], [30, 0.4]];
    const bSame: [number, number][] = [[0, 1.5], [10, 1.6], [20, 1.7], [30, 1.8]];
    const pairedSame = alignCollectiveVariables(a, bSame);
    expect(pairedSame).toHaveLength(4);
    expect(pairedSame[2]).toEqual({ time: 20, cv1: 0.3, cv2: 1.7 });

    const bStaggered: [number, number][] = [[5, 1.0], [15, 2.0], [25, 3.0]];
    const pairedInterp = alignCollectiveVariables(a, bStaggered);
    expect(pairedInterp).toHaveLength(2);
    expect(pairedInterp[0].time).toBe(10);
    expect(pairedInterp[0].cv2).toBeCloseTo(1.5, 6);
    expect(pairedInterp[1].time).toBe(20);
    expect(pairedInterp[1].cv2).toBeCloseTo(2.5, 6);
  });

  it("computes exact Boltzmann DeltaG = -RT ln(P / P_max) in kJ/mol and kcal/mol", () => {
    const pairs: AlignedCvPair[] = [];
    // Basin A: 80 samples at (0.2, 1.5)
    for (let i = 0; i < 80; i++) {
      pairs.push({ time: i * 10, cv1: 0.2, cv2: 1.5 });
    }
    // Basin B: 20 samples at (0.8, 2.5) -> P_B / P_A = 0.25 -> DeltaG = -RT ln(0.25)
    for (let i = 0; i < 20; i++) {
      pairs.push({ time: 800 + i * 10, cv1: 0.8, cv2: 2.5 });
    }

    const felKj = computeFreeEnergyLandscape(pairs, {
      cv1Label: "RMSD (nm)",
      cv2Label: "Rg (nm)",
      temperatureK: 300,
      bins: 10,
      unit: "kJ/mol",
    });
    const expectedKj = -0.008314462618 * 300 * Math.log(0.25);
    expect(felKj.minima).toHaveLength(2);
    expect(felKj.minima[0].deltaG).toBeCloseTo(0, 6);
    expect(felKj.minima[0].populationPct).toBeCloseTo(80, 6);
    expect(felKj.minima[1].deltaG).toBeCloseTo(expectedKj, 3);
    expect(felKj.minima[1].populationPct).toBeCloseTo(20, 6);

    const felKcal = computeFreeEnergyLandscape(pairs, {
      cv1Label: "RMSD (nm)",
      cv2Label: "Rg (nm)",
      temperatureK: 300,
      bins: 10,
      unit: "kcal/mol",
    });
    const expectedKcal = -0.001987204259 * 300 * Math.log(0.25);
    expect(felKcal.minima[1].deltaG).toBeCloseTo(expectedKcal, 3);
  });

  it("identifies the nearest trajectory frame time for each energy minimum basin", () => {
    const pairs: AlignedCvPair[] = [
      { time: 100, cv1: 0.1, cv2: 1.0 },
      { time: 200, cv1: 0.12, cv2: 1.02 },
      { time: 300, cv1: 0.11, cv2: 1.01 },
      { time: 400, cv1: 0.9, cv2: 2.0 },
    ];
    const fel = computeFreeEnergyLandscape(pairs, {
      cv1Label: "PC1",
      cv2Label: "PC2",
      temperatureK: 300,
      bins: 8,
      unit: "kJ/mol",
    });
    expect(fel.minima[0].deltaG).toBe(0);
    expect([100, 200, 300]).toContain(fel.minima[0].nearestTime);
  });

  it("handles insufficient samples (<4) safely without NaN or throwing", () => {
    const fel = computeFreeEnergyLandscape(
      [{ time: 0, cv1: 0.1, cv2: 1.0 }],
      { cv1Label: "A", cv2Label: "B", temperatureK: 300, bins: 16, unit: "kJ/mol" }
    );
    expect(fel.sampleCount).toBe(1);
    expect(fel.cells).toHaveLength(0);
    expect(fel.minima).toHaveLength(0);
  });

  it("handles constant CV values without division by zero", () => {
    const pairs: AlignedCvPair[] = Array.from({ length: 10 }, (_, i) => ({
      time: i * 5,
      cv1: 0.5,
      cv2: 2.0,
    }));
    const fel = computeFreeEnergyLandscape(pairs, {
      cv1Label: "Const1",
      cv2Label: "Const2",
      temperatureK: 300,
      bins: 8,
      unit: "kJ/mol",
    });
    expect(fel.minima).toHaveLength(1);
    expect(fel.minima[0].deltaG).toBe(0);
    expect(Number.isFinite(fel.minima[0].cv1Center)).toBe(true);
  });

  it("exports populated FEL cells as RFC-4180 CSV and builds sanitized gmx sham command", () => {
    const pairs: AlignedCvPair[] = [
      { time: 0, cv1: 0.2, cv2: 1.2 },
      { time: 10, cv1: 0.2, cv2: 1.2 },
      { time: 20, cv1: 0.2, cv2: 1.2 },
      { time: 30, cv1: 0.8, cv2: 1.8 },
    ];
    const fel = computeFreeEnergyLandscape(pairs, {
      cv1Label: "RMSD, Backbone",
      cv2Label: "Rg",
      temperatureK: 310,
      bins: 8,
      unit: "kJ/mol",
    });
    const csv = buildFelMatrixCsv(fel);
    expect(csv).toContain("\"RMSD, Backbone\",Rg,Count,Probability,DeltaG (kJ/mol)");
    expect(csv.split("\n").length).toBe(4); // comment + header + 2 populated bins

    const cmd = buildGmxShamCommand("my_proj.xvg; rm -rf /", 310, 24);
    expect(cmd).toBe("gmx sham -f my_proj.xvgrm-rf -ls gibbs.xpm -notime -temp 310.0 -ngrid 24");
  });

  it("lists selectable collective variables across multiple loaded XVG files", () => {
    const opts = listFelSeriesOptions([
      {
        fileName: "rmsd.xvg",
        data: { title: "RMSD", x_label: "Time", y_label: "nm", series: [{ label: "Backbone", points: [[0, 0.1]] }] },
      },
      {
        fileName: "gyrate.xvg",
        data: { title: "Rg", x_label: "Time", y_label: "nm", series: [{ label: "Rg", points: [[0, 1.5]] }] },
      },
    ]);
    expect(opts).toHaveLength(2);
    expect(opts[0].label).toBe("rmsd.xvg · Backbone");
    expect(opts[1].label).toBe("gyrate.xvg · Rg");
  });
});
