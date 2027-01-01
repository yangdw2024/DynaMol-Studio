import { describe, expect, it } from "vitest";
import {
  buildXvgChartOption,
  computeZoomedSeriesStats,
  type LoadedXvg,
} from "../xvgPlotHelpers";
import {
  computeCenteredMovingAverage,
  computeLinearDriftSlope,
  formatSlopeBadge,
  normalizeSeriesPoints,
  resolveNormalizedYAxisLabel,
} from "../xvgSignalMath";

function makeLoaded(points: [number, number][], label = "RMSD", yLabel = "RMSD (nm)"): LoadedXvg[] {
  return [
    {
      fileName: "rmsd.xvg",
      data: {
        title: "Backbone RMSD",
        x_label: "Time (ps)",
        y_label: yLabel,
        series: [{ label, points }],
        warnings: [],
        source_format: "xvg",
      } as LoadedXvg["data"],
    },
  ];
}

describe("xvgSignalMath", () => {
  it("computes centered moving average with edge clamping and NaN skipping", () => {
    const pts: [number, number][] = [
      [0, 1],
      [1, 3],
      [2, 5],
      [3, Number.NaN],
      [4, 9],
    ];
    const ma = computeCenteredMovingAverage(pts, 3);
    expect(ma).toHaveLength(5);
    expect(ma[0][1]).toBeCloseTo(2, 6); // avg(1, 3)
    expect(ma[1][1]).toBeCloseTo(3, 6); // avg(1, 3, 5)
    expect(ma[2][1]).toBeCloseTo(4, 6); // avg(3, 5) skipping NaN
    expect(ma[4][1]).toBeCloseTo(9, 6); // avg(9) skipping NaN

    // window <= 1 returns unchanged copy
    const passthrough = computeCenteredMovingAverage(pts.slice(0, 3), 1);
    expect(passthrough).toEqual(pts.slice(0, 3));
  });

  it("normalizes series with minmax, zscore, and delta_t0 modes", () => {
    const pts: [number, number][] = [
      [0, 10],
      [1, 20],
      [2, 30],
    ];
    const mm = normalizeSeriesPoints(pts, "minmax");
    expect(mm.map((p) => p[1])).toEqual([0, 0.5, 1]);

    const dt0 = normalizeSeriesPoints(pts, "delta_t0");
    expect(dt0.map((p) => p[1])).toEqual([0, 10, 20]);

    const zs = normalizeSeriesPoints(pts, "zscore");
    expect(zs[1][1]).toBeCloseTo(0, 6);
    expect(zs[0][1]).toBeCloseTo(-Math.sqrt(1.5), 6);
    expect(zs[2][1]).toBeCloseTo(Math.sqrt(1.5), 6);
  });

  it("guards constant zero-variance series against NaN in minmax and zscore", () => {
    const flat: [number, number][] = [
      [0, 5],
      [1, 5],
      [2, 5],
    ];
    expect(normalizeSeriesPoints(flat, "minmax").map((p) => p[1])).toEqual([0, 0, 0]);
    expect(normalizeSeriesPoints(flat, "zscore").map((p) => p[1])).toEqual([0, 0, 0]);
  });

  it("computes exact OLS linear drift slope over zoomed window", () => {
    const ramp: [number, number][] = [
      [0, 10],
      [2, 14],
      [4, 18],
      [6, 22],
    ];
    expect(computeLinearDriftSlope(ramp, 0, ramp.length)).toBeCloseTo(2.0, 6);

    const flat: [number, number][] = [
      [0, 3],
      [1, 3],
      [2, 3],
    ];
    expect(computeLinearDriftSlope(flat, 0, flat.length)).toBeCloseTo(0, 8);
  });

  it("formats slope badges cleanly for zero, normal, and tiny magnitudes", () => {
    expect(formatSlopeBadge(0)).toBe("0.00");
    expect(formatSlopeBadge(0.125)).toBe("+0.125");
    expect(formatSlopeBadge(-0.00025)).toBe("-2.5e-4");
  });

  it("resolves normalized Y-axis labels per mode", () => {
    expect(resolveNormalizedYAxisLabel("RMSD (nm)", "raw")).toBe("RMSD (nm)");
    expect(resolveNormalizedYAxisLabel("RMSD (nm)", "minmax")).toBe("RMSD (nm) (Normalized 0–1)");
    expect(resolveNormalizedYAxisLabel("RMSD (nm)", "zscore")).toBe("RMSD (nm) (Z-Score)");
    expect(resolveNormalizedYAxisLabel("RMSD (nm)", "delta_t0")).toBe("Δ RMSD (nm) (t − t₀)");
  });

  it("emits dimmed raw trace + bold MA overlay and normalized axis in buildXvgChartOption", () => {
    const loaded = makeLoaded([
      [0, 0.1],
      [10, 0.2],
      [20, 0.3],
      [30, 0.4],
      [40, 0.5],
    ]);
    const opt = buildXvgChartOption({
      loaded,
      chartPreset: "acs_bold",
      activeColors: ["#2563eb"],
      smooth: false,
      originBox: true,
      showGrid: false,
      reverseX: false,
      reverseY: false,
      zoomRange: [0, 100],
      includeDataZoom: false,
      overrides: { fontWeight: 700, borderWidth: 1.8 },
      maWindow: 5,
      normMode: "minmax",
    });

    const series = opt.series as Array<{ name: string; lineStyle?: { opacity?: number } }>;
    expect(series).toHaveLength(2);
    expect(series[0].name).toBe("RMSD");
    expect(series[0].lineStyle?.opacity).toBeCloseTo(0.28, 2);
    expect(series[1].name).toBe("RMSD (MA-5)");
    expect((opt.yAxis as { name?: string }).name).toBe("RMSD (nm) (Normalized 0–1)");
  });

  it("computes zoomed series stats with drift slope and normalization mode", () => {
    const loaded = makeLoaded([
      [0, 10],
      [10, 20],
      [20, 30],
    ]);
    const rawStats = computeZoomedSeriesStats(loaded, [0, 100], ["#2563eb"], "raw");
    expect(rawStats).toHaveLength(1);
    expect(rawStats[0].slope).toBeCloseTo(1.0, 6);

    const mmStats = computeZoomedSeriesStats(loaded, [0, 100], ["#2563eb"], "minmax");
    expect(mmStats[0].min).toBeCloseTo(0, 6);
    expect(mmStats[0].max).toBeCloseTo(1, 6);
    expect(mmStats[0].slope).toBeCloseTo(0.05, 6);
  });
});
