import { describe, expect, it } from "vitest";
import {
  analyzeSeriesContact,
  buildContactOccupancyCsv,
  buildGmxHbondCommand,
  computeZoomedContactReports,
  inferContactPreset,
} from "../xvgContactMath";
import type { LoadedXvg } from "../xvgPlotHelpers";

function makeLoaded(fileName: string, title: string, yLabel: string, x: number[], y: number[]): LoadedXvg {
  const points: [number, number][] = x.map((xv, idx) => [xv, y[idx]]);
  return {
    fileName,
    data: {
      title,
      x_label: "Time (ns)",
      y_label: yLabel,
      series: [{ label: "Pair-1", points }],
    },
  };
}

describe("xvgContactMath", () => {
  it("auto-infers H-bond count vs salt-bridge / mindist distance thresholds", () => {
    expect(inferContactPreset([makeLoaded("hbnum.xvg", "Hydrogen Bonds", "Number", [], [])])).toEqual({
      mode: "count_ge",
      threshold: 1,
    });
    expect(inferContactPreset([makeLoaded("salt_bridge.xvg", "Salt Bridge", "nm", [], [])])).toEqual({
      mode: "distance_le",
      threshold: 0.4,
    });
    expect(inferContactPreset([makeLoaded("mindist.xvg", "Minimum Distance", "Distance (nm)", [], [])])).toEqual({
      mode: "distance_le",
      threshold: 0.35,
    });
  });

  it("computes exact occupancy, mean/max continuous lifetime & transitions for H-bond count", () => {
    // 10 frames, dt = 0.5 ns: active at indices [0,1,2] (3*0.5=1.5 ns) and [5,6,7,8] (4*0.5=2.0 ns)
    const xs = [0, 0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5, 4.0, 4.5];
    const ys = [2, 1, 3, 0, 0, 1, 2, 2, 1, 0];
    const rep = analyzeSeriesContact(xs, ys, "count_ge", 1, {
      name: "HB",
      color: "#2563eb",
      xUnit: "ns",
    });
    expect(rep.activeFrames).toBe(7);
    expect(rep.totalFrames).toBe(10);
    expect(rep.occupancyPct).toBeCloseTo(70, 5);
    expect(rep.meanActiveValue).toBeCloseTo((2 + 1 + 3 + 1 + 2 + 2 + 1) / 7, 5);
    expect(rep.meanLifetime).toBeCloseTo(1.75, 5);
    expect(rep.maxLifetime).toBeCloseTo(2.0, 5);
    expect(rep.transitions).toBe(3);
    expect(rep.stability).toBe("moderate");
  });

  it("computes salt-bridge distance cutoff occupancy (Y <= 0.40 nm) and persistent classification", () => {
    const xs = [0, 1, 2, 3, 4];
    const ys = [0.32, 0.38, 0.40, 0.35, 0.55];
    const rep = analyzeSeriesContact(xs, ys, "distance_le", 0.4, {
      name: "LYS12-GLU45",
      color: "#dc2626",
      xUnit: "ns",
    });
    expect(rep.activeFrames).toBe(4);
    expect(rep.occupancyPct).toBeCloseTo(80, 5);
    expect(rep.maxLifetime).toBeCloseTo(4.0, 5);
    expect(rep.transitions).toBe(1);
    expect(rep.stability).toBe("persistent");
  });

  it("respects zoomRange slicing in computeZoomedContactReports", () => {
    const loaded = [
      makeLoaded("hbnum.xvg", "H-Bonds", "Count", [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [0, 0, 0, 0, 0, 2, 2, 2, 2, 2]),
    ];
    const secondHalf = computeZoomedContactReports(loaded, [50, 100], ["#0072b2"], "count_ge", 1);
    expect(secondHalf).toHaveLength(1);
    expect(secondHalf[0].occupancyPct).toBeCloseTo(100, 5);
    expect(secondHalf[0].stability).toBe("persistent");
    expect(secondHalf[0].xUnit).toBe("ns");
  });

  it("handles empty, zero-occupancy, and NaN points safely", () => {
    const empty = analyzeSeriesContact([], [], "count_ge", 1, {
      name: "empty",
      color: "#000",
      xUnit: "ps",
    });
    expect(empty.occupancyPct).toBe(0);
    expect(empty.meanLifetime).toBe(0);
    expect(empty.stability).toBe("transient");

    const withNan = analyzeSeriesContact([0, 1, 2, 3], [0, Number.NaN, 0, 0], "count_ge", 1, {
      name: "zero",
      color: "#000",
      xUnit: "ps",
    });
    expect(withNan.totalFrames).toBe(3);
    expect(withNan.activeFrames).toBe(0);
    expect(withNan.occupancyPct).toBe(0);
  });

  it("exports properly formatted RFC-4180 CSV", () => {
    const rep = analyzeSeriesContact([0, 1, 2], [1, 2, 0], "count_ge", 1, {
      name: "Pair, A",
      color: "#111",
      xUnit: "ns",
    });
    const csv = buildContactOccupancyCsv([rep], "0%-100%");
    const lines = csv.split("\n");
    expect(lines[0]).toContain("Occupancy_Pct");
    expect(lines[1]).toContain("\"Pair, A\"");
    expect(lines[1]).toContain("66.67");
  });

  it("builds sanitized gmx hbond command string", () => {
    const cmd = buildGmxHbondCommand("Protein; rm -rf /", "LIG_1", 0.35, 30);
    expect(cmd).toContain("gmx hbond -f md.xtc -s md.tpr -n index.ndx -num hbnum.xvg");
    expect(cmd).toContain("-r 0.35 -a 30");
    expect(cmd).not.toContain(";");
  });
});
