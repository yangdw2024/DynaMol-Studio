import { describe, expect, it } from "vitest";
import {
  buildXvgChartOption,
  computeZoomedSeriesStats,
  formatZoomRangeLabel,
  joinPath,
  resolveOffscreenChartSize,
  type LoadedXvg,
} from "../xvgPlotHelpers";

function makeLoaded(fileName: string, points: [number, number][], label = "RMSD"): LoadedXvg {
  return {
    fileName,
    data: {
      title: `${fileName} Title`,
      x_label: "Time (ps)",
      y_label: "RMSD (nm)",
      series: [{ label, points }],
    },
  };
}

describe("xvgPlotHelpers", () => {
  it("joins relative paths and preserves Windows/POSIX absolute paths", () => {
    expect(joinPath("D:\\work\\md\\", "rmsd.xvg")).toBe("D:\\work\\md/rmsd.xvg");
    expect(joinPath("/tmp/run///", "energy.xvg")).toBe("/tmp/run/energy.xvg");
    expect(joinPath("D:\\work", "C:\\abs\\rmsd.xvg")).toBe("C:\\abs\\rmsd.xvg");
    expect(joinPath("D:\\work", "/var/data/rmsd.xvg")).toBe("/var/data/rmsd.xvg");
    expect(joinPath("D:\\work", "")).toBe("D:\\work");
  });

  it("formats and clamps zoom range labels cleanly", () => {
    expect(formatZoomRangeLabel([0, 100])).toBe("0%–100%");
    expect(formatZoomRangeLabel([24.6, 80.2])).toBe("25%–80%");
    expect(formatZoomRangeLabel([-5, 130])).toBe("0%–100%");
  });

  it("computes zoomed series stats accurately while filtering non-finite values", () => {
    const loaded: LoadedXvg[] = [
      makeLoaded("rmsd.xvg", [
        [0, 1.0],
        [1, Number.NaN],
        [2, 2.0],
        [3, Number.POSITIVE_INFINITY],
        [4, 3.0],
      ]),
    ];

    const stats = computeZoomedSeriesStats(loaded, [0, 100], ["#0072B2", "#D55E00"]);
    expect(stats).toHaveLength(1);
    expect(stats[0].name).toBe("RMSD");
    expect(stats[0].count).toBe(3);
    expect(stats[0].mean).toBeCloseTo(2.0, 6);
    expect(stats[0].min).toBe(1.0);
    expect(stats[0].max).toBe(3.0);
    expect(stats[0].sd).toBeCloseTo(Math.sqrt(2 / 3), 6);
    expect(stats[0].color).toBe("#0072B2");
  });

  it("handles 150,000 trajectory points without stack overflow", () => {
    const pts: [number, number][] = new Array(150_000);
    for (let i = 0; i < pts.length; i++) {
      pts[i] = [i * 0.1, i === 75_000 ? -42.5 : i === 149_999 ? 999.25 : 1.5];
    }
    const stats = computeZoomedSeriesStats([makeLoaded("big.xvg", pts)], [0, 100], ["#111111"]);
    expect(stats).toHaveLength(1);
    expect(stats[0].count).toBe(150_000);
    expect(stats[0].min).toBe(-42.5);
    expect(stats[0].max).toBe(999.25);
  });

  it("prefixes series names with fileName when comparing multiple files and wraps palette colors", () => {
    const loaded: LoadedXvg[] = [
      makeLoaded("a.xvg", [
        [0, 1],
        [1, 3],
      ], "S1"),
      makeLoaded("b.xvg", [
        [0, 2],
        [1, 4],
      ], "S2"),
    ];
    const stats = computeZoomedSeriesStats(loaded, [0, 100], ["#AA0000"]);
    expect(stats.map((s) => s.name)).toEqual(["a.xvg · S1", "b.xvg · S2"]);
    expect(stats.map((s) => s.color)).toEqual(["#AA0000", "#AA0000"]);
  });

  it("builds publication ECharts options respecting presets, reverse axes, dataZoom, and overrides", () => {
    const opt = buildXvgChartOption({
      loaded: [makeLoaded("rmsd.xvg", [[0, 0.1], [10, 0.2]])],
      chartPreset: "transparent_ink",
      activeColors: ["#0072B2"],
      smooth: true,
      originBox: true,
      showGrid: true,
      reverseX: true,
      reverseY: true,
      zoomRange: [10, 90],
      includeDataZoom: false,
      overrides: { fontWeight: 700, borderWidth: 1.8 },
    });

    expect(opt.backgroundColor).toBeUndefined();
    expect(opt.animation).toBe(false);
    expect(opt.dataZoom).toBeUndefined();
    expect(opt.tooltip).toBeUndefined();
    expect((opt.grid as any).borderWidth).toBe(1.8);
    expect((opt.grid as any).show).toBe(true);
    expect((opt.xAxis as any).inverse).toBe(true);
    expect((opt.yAxis as any).inverse).toBe(true);
    expect((opt.xAxis as any).nameTextStyle.fontWeight).toBe(700);
    expect((opt.xAxis as any).splitLine.show).toBe(true);

    const interactiveOpt = buildXvgChartOption({
      loaded: [],
      chartPreset: "acs_bold",
      activeColors: ["#0072B2"],
      smooth: false,
      originBox: false,
      showGrid: false,
      reverseX: false,
      reverseY: false,
      zoomRange: [0, 100],
      includeDataZoom: true,
      overrides: { fontWeight: 700, borderWidth: 1.8 },
    });
    expect(interactiveOpt.backgroundColor).toBe("#ffffff");
    expect(Array.isArray(interactiveOpt.dataZoom)).toBe(true);
    expect((interactiveOpt.title as any).text).toContain("请选择工作区 .xvg 文件");
  });

  it("resolves offscreen PNG and SVG dimensions for screen_auto and 1:1 print sizes", () => {
    const svgAuto = resolveOffscreenChartSize("screen_auto", "svg");
    expect(svgAuto.widthPx).toBe(960);
    expect(svgAuto.heightPx).toBe(580);

    const pngSingle = resolveOffscreenChartSize("single_col_325", "png");
    expect(pngSingle.widthPx).toBe(Math.round(3.25 * 96));
    expect(pngSingle.heightPx).toBe(Math.round(2.45 * 96));
    expect(pngSingle.pixelRatio).toBeCloseTo(600 / 96, 6);
  });
});
