import type * as echarts from "echarts";
import type { XvgData } from "../../types/gromacs";
import {
  CHART_PRESETS,
  PRINT_DIMENSIONS,
  PUBLICATION_FONT,
  type ChartPresetId,
  type PrintSizeId,
} from "../../utils/chartTheme";
import {
  buildNormalizedPlotSeries,
  computeLinearDriftSlope,
  normalizeSeriesPoints,
  resolveNormalizedYAxisLabel,
  type YNormalizationMode,
} from "./xvgSignalMath";
import { buildEnsembleEnvelopeSeries } from "./xvgEnsembleMath";

export interface LoadedXvg {
  fileName: string;
  data: XvgData;
}

export interface ZoomedSeriesStat {
  name: string;
  count: number;
  mean: number;
  sd: number;
  min: number;
  max: number;
  slope: number;
  color: string;
}

export interface PublicationChartOverrides {
  fontWeight: number;
  borderWidth: number;
}

export interface BuildXvgChartOptionParams {
  loaded: LoadedXvg[];
  chartPreset: ChartPresetId;
  activeColors: readonly string[];
  smooth: boolean;
  originBox: boolean;
  showGrid: boolean;
  reverseX: boolean;
  reverseY: boolean;
  zoomRange: [number, number];
  includeDataZoom: boolean;
  overrides: PublicationChartOverrides;
  maWindow?: number;
  normMode?: YNormalizationMode;
  showEnsemble?: boolean;
}

export interface OffscreenChartSize {
  widthPx: number;
  heightPx: number;
  pixelRatio: number;
  widthIn: number;
  heightIn: number;
}

export function joinPath(dir: string, file: string): string {
  if (!file) return dir;
  if (/^[a-zA-Z]:[\\/]/.test(file) || file.startsWith("/")) return file;
  return `${dir.replace(/[\\/]+$/, "")}/${file}`;
}

export function formatZoomRangeLabel(zoomRange: [number, number]): string {
  const start = Math.round(Math.min(Math.max(zoomRange[0], 0), 100));
  const end = Math.round(Math.min(Math.max(zoomRange[1], 0), 100));
  return `${start}%–${end}%`;
}

/**
 * Compute zoomed equilibrium statistics for each loaded series using an explicit
 * loop for min/max to avoid V8 call-stack overflow on large trajectory arrays.
 */
export function computeZoomedSeriesStats(
  loaded: readonly LoadedXvg[],
  zoomRange: [number, number],
  activeColors: readonly string[],
  normMode: YNormalizationMode = "raw"
): ZoomedSeriesStat[] {
  const rows: ZoomedSeriesStat[] = [];
  if (activeColors.length === 0) return rows;

  const startPct = Math.min(Math.max(zoomRange[0], 0), 100);
  const endPct = Math.min(Math.max(zoomRange[1], startPct), 100);
  let colorIdx = 0;

  for (const item of loaded) {
    for (const s of item.data.series) {
      const pts = normMode === "raw" ? s.points : normalizeSeriesPoints(s.points, normMode);
      if (pts.length === 0) continue;

      const startIdx = Math.floor((pts.length - 1) * (startPct / 100));
      const endIdx = Math.min(
        pts.length,
        Math.max(startIdx + 1, Math.ceil((pts.length - 1) * (endPct / 100)) + 1)
      );

      let count = 0;
      let sum = 0;
      let min = Infinity;
      let max = -Infinity;

      for (let i = startIdx; i < endIdx; i++) {
        const y = pts[i]?.[1];
        if (!Number.isFinite(y)) continue;
        count++;
        sum += y;
        if (y < min) min = y;
        if (y > max) max = y;
      }

      if (count === 0) continue;
      const mean = sum / count;

      let sqDiffSum = 0;
      for (let i = startIdx; i < endIdx; i++) {
        const y = pts[i]?.[1];
        if (!Number.isFinite(y)) continue;
        const d = y - mean;
        sqDiffSum += d * d;
      }
      const sd = Math.sqrt(sqDiffSum / count);
      const slope = computeLinearDriftSlope(pts, startIdx, endIdx);

      rows.push({
        name: loaded.length > 1 ? `${item.fileName} · ${s.label}` : s.label,
        count,
        mean,
        sd,
        min,
        max,
        slope,
        color: activeColors[colorIdx % activeColors.length],
      });
      colorIdx++;
    }
  }
  return rows;
}

export function buildXvgChartOption(
  params: BuildXvgChartOptionParams
): echarts.EChartsOption {
  const {
    loaded, chartPreset, activeColors, smooth, originBox, showGrid, reverseX, reverseY,
    zoomRange, includeDataZoom, overrides, maWindow = 0, normMode = "raw", showEnsemble = false,
  } = params;

  const preset = CHART_PRESETS[chartPreset];
  const { bg, textColor, axisColor, splitColor, fontWeight, titleWeight, spineWidth, lineWidth, fontScale } = preset;

  const series = buildNormalizedPlotSeries({ loaded, activeColors, smooth, lineWidth, maWindow, normMode });
  if (showEnsemble) {
    const env = buildEnsembleEnvelopeSeries({ loaded, normMode, smooth, lineWidth, ensembleColor: textColor });
    if (env.series.length > 0) series.push(...env.series);
  }

  const first = loaded[0]?.data;
  const axisCommon = {
    type: "value" as const,
    nameLocation: "middle" as const,
    nameTextStyle: {
      color: textColor,
      fontFamily: PUBLICATION_FONT,
      fontSize: Math.round(12 * fontScale),
      fontWeight: overrides.fontWeight,
    },
    axisLine: {
      show: true,
      onZero: false,
      lineStyle: { color: axisColor, width: spineWidth },
    },
    axisTick: {
      show: true,
      inside: true,
      length: 5.5,
      lineStyle: { color: axisColor, width: Math.max(1.2, spineWidth - 0.2) },
    },
    minorTick: {
      show: true,
      splitNumber: 2,
      length: 3.2,
      lineStyle: { color: axisColor, width: Math.max(1.0, spineWidth - 0.6) },
    },
    axisLabel: {
      color: textColor,
      fontFamily: PUBLICATION_FONT,
      fontSize: Math.round(11 * fontScale),
      fontWeight,
    },
    splitLine: {
      show: showGrid,
      lineStyle: { color: splitColor, type: "dotted" as const, width: 0.8 },
    },
    scale: true,
  };

  return {
    backgroundColor: bg === "transparent" ? undefined : bg,
    animation: includeDataZoom,
    animationDuration: includeDataZoom ? 200 : 0,
    textStyle: { fontFamily: PUBLICATION_FONT },
    title: {
      text:
        loaded.length === 1
          ? first?.title || loaded[0].fileName
          : loaded.length > 1
          ? `多曲线对比 (${loaded.map((l) => l.fileName).join(" + ")})`
          : "请选择工作区 .xvg 文件开始分析（右键图表打开出版级调参浮窗）",
      left: "center",
      top: 10,
      textStyle: {
        color: textColor,
        fontFamily: PUBLICATION_FONT,
        fontSize: Math.round(13.5 * fontScale),
        fontWeight: titleWeight,
      },
    },
    tooltip: includeDataZoom
      ? {
          trigger: "axis",
          axisPointer: { type: "cross" },
        }
      : undefined,
    legend: {
      top: 34,
      right: 28,
      borderWidth: 0,
      backgroundColor: "transparent",
      textStyle: {
        color: textColor,
        fontFamily: PUBLICATION_FONT,
        fontSize: 11,
        fontWeight: 600,
      },
    },
    grid: {
      show: originBox,
      borderColor: axisColor,
      borderWidth: overrides.borderWidth,
      left: 74,
      right: 26,
      top: 66,
      bottom: includeDataZoom ? 74 : 54,
    },
    xAxis: {
      ...axisCommon,
      inverse: reverseX,
      name: first?.x_label || "Time (ps)",
      nameGap: 28,
    },
    yAxis: {
      ...axisCommon,
      inverse: reverseY,
      name: resolveNormalizedYAxisLabel(first?.y_label, normMode),
      nameGap: 52,
    },
    dataZoom: includeDataZoom
      ? [
          { type: "inside", start: zoomRange[0], end: zoomRange[1] },
          {
            type: "slider",
            height: 18,
            bottom: 10,
            start: zoomRange[0],
            end: zoomRange[1],
            borderColor: splitColor,
          },
        ]
      : undefined,
    series,
  };
}

export function resolveOffscreenChartSize(
  printSizeId: PrintSizeId,
  mode: "png" | "svg"
): OffscreenChartSize {
  const dim = PRINT_DIMENSIONS[printSizeId];
  if (printSizeId === "screen_auto") {
    return {
      widthPx: mode === "svg" ? 960 : Math.round(dim.widthIn * 96),
      heightPx: mode === "svg" ? 580 : Math.round(dim.heightIn * 96),
      pixelRatio: 4,
      widthIn: dim.widthIn,
      heightIn: dim.heightIn,
    };
  }
  return {
    widthPx: Math.round(dim.widthIn * 96),
    heightPx: Math.round(dim.heightIn * 96),
    pixelRatio: dim.dpi / 96,
    widthIn: dim.widthIn,
    heightIn: dim.heightIn,
  };
}

export function withOffscreenChartContainer<T>(
  widthPx: number,
  heightPx: number,
  fn: (container: HTMLDivElement) => T
): T {
  const container = document.createElement("div");
  container.style.position = "fixed";
  container.style.left = "-9999px";
  container.style.top = "-9999px";
  container.style.width = `${widthPx}px`;
  container.style.height = `${heightPx}px`;
  document.body.appendChild(container);
  try {
    return fn(container);
  } finally {
    document.body.removeChild(container);
  }
}

export function triggerDataUrlDownload(url: string, filename: string): void {
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
}

export const TRANSPARENT_CHECKERBOARD_STYLE = {
  backgroundImage:
    "linear-gradient(45deg, #e2e8f0 25%, transparent 25%), linear-gradient(-45deg, #e2e8f0 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #e2e8f0 75%), linear-gradient(-45deg, transparent 75%, #e2e8f0 75%)",
  backgroundSize: "16px 16px",
  backgroundPosition: "0 0, 0 8px, 8px -8px, -8px 0px",
  backgroundColor: "#f8fafc",
} as const;

export function pickJsonFileText(
  onText: (text: string) => void,
  onError: (err: unknown) => void
): void {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".json,application/json";
  input.onchange = async () => {
    const f = input.files?.[0];
    if (!f) return;
    try {
      onText(await f.text());
    } catch (err) {
      onError(err);
    }
  };
  input.click();
}
