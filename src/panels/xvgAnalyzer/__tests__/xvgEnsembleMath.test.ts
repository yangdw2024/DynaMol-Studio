import { describe, expect, it } from "vitest";
import type { LoadedXvg } from "../xvgPlotHelpers";
import {
  buildEnsembleCsv,
  buildEnsembleEnvelopeSeries,
  computeReplicateEnsemble,
  linearInterpolateAtX,
} from "../xvgEnsembleMath";

describe("xvgEnsembleMath", () => {
  it("linearly interpolates sorted points and returns null outside bounds", () => {
    const pts: [number, number][] = [
      [0, 10],
      [2, 20],
      [4, 40],
    ];
    expect(linearInterpolateAtX(pts, 0)).toBe(10);
    expect(linearInterpolateAtX(pts, 1)).toBeCloseTo(15, 6);
    expect(linearInterpolateAtX(pts, 3)).toBeCloseTo(30, 6);
    expect(linearInterpolateAtX(pts, -0.5)).toBeNull();
    expect(linearInterpolateAtX(pts, 4.5)).toBeNull();
  });

  it("returns empty summary when fewer than 2 replicates are provided", () => {
    const single = computeReplicateEnsemble([
      [
        [0, 1],
        [1, 2],
      ],
    ]);
    expect(single.replicateCount).toBe(1);
    expect(single.gridPoints).toBe(0);
    expect(single.overlapRange).toBeNull();
  });

  it("returns empty summary when replicates have disjoint X domains", () => {
    const disjoint = computeReplicateEnsemble([
      [
        [0, 1],
        [1, 2],
      ],
      [
        [5, 3],
        [6, 4],
      ],
    ]);
    expect(disjoint.gridPoints).toBe(0);
    expect(disjoint.overlapRange).toBeNull();
  });

  it("computes exact sample Mean and SD across uneven X grids on their overlap", () => {
    const rep1: [number, number][] = [
      [0, 2],
      [2, 4],
      [4, 6],
    ];
    const rep2: [number, number][] = [
      [1, 5],
      [3, 7],
    ];
    // On overlap [1, 3], rep1(x) = x + 2, rep2(x) = x + 4 -> mean = x + 3, sample SD = sqrt(2)
    const summary = computeReplicateEnsemble([rep1, rep2], 5);
    expect(summary.replicateCount).toBe(2);
    expect(summary.overlapRange).toEqual([1, 3]);
    expect(summary.points).toHaveLength(3); // min(cap=5, maxLen=3)
    expect(summary.points[0].mean).toBeCloseTo(4, 6);
    expect(summary.points[0].sd).toBeCloseTo(Math.SQRT2, 6);
    expect(summary.points[2].mean).toBeCloseTo(6, 6);
    expect(summary.meanSd).toBeCloseTo(Math.SQRT2, 6);
  });

  it("builds 3 ECharts envelope series (mean, +1σ, -1σ) from loaded XVG replicates", () => {
    const loaded: LoadedXvg[] = [
      {
        fileName: "rep1.xvg",
        data: {
          title: "RMSD",
          x_label: "Time (ns)",
          y_label: "RMSD (nm)",
          series: [{ label: "Backbone", points: [[0, 0.1], [1, 0.2], [2, 0.3]] }],
        },
      },
      {
        fileName: "rep2.xvg",
        data: {
          title: "RMSD",
          x_label: "Time (ns)",
          y_label: "RMSD (nm)",
          series: [{ label: "Backbone", points: [[0, 0.2], [1, 0.3], [2, 0.4]] }],
        },
      },
    ];
    const { series, summary } = buildEnsembleEnvelopeSeries({
      loaded,
      normMode: "raw",
      smooth: false,
      lineWidth: 2,
    });
    expect(summary.replicateCount).toBe(2);
    expect(series).toHaveLength(3);
    expect(series[2].name).toBe("Ensemble Mean (N=2)");
  });

  it("exports publication-ready CSV with x,mean,sd,lower_1sd,upper_1sd,n columns", () => {
    const summary = computeReplicateEnsemble(
      [
        [[0, 1], [1, 2]],
        [[0, 3], [1, 4]],
      ],
      2
    );
    const csv = buildEnsembleCsv(summary);
    const lines = csv.trim().split("\n");
    expect(lines[0]).toBe("x,mean,sd,lower_1sd,upper_1sd,n");
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain("0.000000,2.000000,1.414214");
  });
});
