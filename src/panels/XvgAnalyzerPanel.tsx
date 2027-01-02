import React, { useEffect, useMemo, useRef, useState } from "react";
import * as echarts from "echarts";
import type { ThemeMode, WorkspaceOverview } from "../types/gromacs";
import { parseXvg, pickFile } from "../services/tauriBridge";
import { FloatingPlotCard } from "../components/FloatingPlotCard";
import {
  CHART_PRESETS, SCIENTIFIC_PALETTES, buildEcofigStyleJson, buildStatsCsv,
  buildStatsLatexTable, buildStatsWordThreeLineHtml, parseEcofigStyleJson, triggerTextDownload,
  type ChartPresetId, type PaletteId, type PrintSizeId,
} from "../utils/chartTheme";
import {
  TRANSPARENT_CHECKERBOARD_STYLE, buildXvgChartOption, computeZoomedSeriesStats,
  formatZoomRangeLabel, joinPath, pickJsonFileText, resolveOffscreenChartSize,
  triggerDataUrlDownload, withOffscreenChartContainer, type LoadedXvg,
} from "./xvgAnalyzer/xvgPlotHelpers";
import { XvgToolbar } from "./xvgAnalyzer/XvgToolbar";
import { XvgControlsDrawer, XvgStatsStrip } from "./xvgAnalyzer/XvgStatsAndControls";
import { XvgContactOccupancyBar } from "./xvgAnalyzer/XvgContactOccupancyBar";
import { XvgFelModalCard } from "./xvgAnalyzer/XvgFelModalCard";
import type { YNormalizationMode } from "./xvgAnalyzer/xvgSignalMath";
import { buildEnsembleCsv, buildEnsembleEnvelopeSeries } from "./xvgAnalyzer/xvgEnsembleMath";
import {
  buildContactOccupancyCsv, computeZoomedContactReports, inferContactPreset, type ContactMode,
} from "./xvgAnalyzer/xvgContactMath";

interface XvgAnalyzerPanelProps {
  workDir: string;
  overview: WorkspaceOverview | null;
  activeXvgRequest: { file: string; nonce: number } | null;
  theme: ThemeMode;
  onLog: (stream: "stdout" | "stderr" | "system", text: string) => void;
}

const PUBLICATION_CHART_OVERRIDES = {
  fontWeight: 700,
  borderWidth: 1.8,
} as const;

export const XvgAnalyzerPanel: React.FC<XvgAnalyzerPanelProps> = ({
  workDir,
  overview,
  activeXvgRequest,
  theme,
  onLog,
}) => {
  const chartDivRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);
  const lastWorkDirRef = useRef<string>(workDir);

  const [loaded, setLoaded] = useState<LoadedXvg[]>([]);
  const [smooth, setSmooth] = useState(false);
  const [originBox, setOriginBox] = useState(true);
  const [showGrid, setShowGrid] = useState(false);
  const [reverseX, setReverseX] = useState(false);
  const [reverseY, setReverseY] = useState(false);
  const [maWindow, setMaWindow] = useState(0);
  const [normMode, setNormMode] = useState<YNormalizationMode>("raw");
  const [showEnsemble, setShowEnsemble] = useState(false);
  const [showContactBar, setShowContactBar] = useState(false);
  const [showFel, setShowFel] = useState(false);
  const [contactMode, setContactMode] = useState<ContactMode>("count_ge");
  const [contactThreshold, setContactThreshold] = useState<number>(1);
  const [chartPreset, setChartPreset] = useState<ChartPresetId>("acs_bold");
  const [paletteId, setPaletteId] = useState<PaletteId>("okabe_ito");
  const [printSizeId, setPrintSizeId] = useState<PrintSizeId>("screen_auto");
  const [zoomRange, setZoomRange] = useState<[number, number]>([0, 100]);
  const [controlsOpen, setControlsOpen] = useState(false);

  const activeColors = SCIENTIFIC_PALETTES[paletteId].colors;
  const preset = CHART_PRESETS[chartPreset];
  const xvgFiles = useMemo(
    () => [
      ...(overview?.xvg_files ?? []),
      ...(overview?.edr_files ?? []),
      ...(overview?.csv_files ?? []),
    ],
    [overview?.xvg_files, overview?.edr_files, overview?.csv_files]
  );

  // Explicitly clear stale curves when switching workspace directory (Playbook Section 4)
  useEffect(() => {
    if (lastWorkDirRef.current !== workDir) {
      lastWorkDirRef.current = workDir;
      setLoaded([]);
      setZoomRange([0, 100]);
    }
  }, [workDir]);

  const loadOneFile = async (fileName: string, append = true) => {
    if (!fileName) return;
    try {
      const fullPath = joinPath(workDir, fileName);
      const data = await parseXvg(fullPath, 4000);
      setLoaded((prev) => {
        const cleanName = fileName.split(/[/\\]/).pop() || fileName;
        const filtered = prev.filter((item) => item.fileName !== cleanName);
        return append
          ? [...filtered, { fileName: cleanName, data }]
          : [{ fileName: cleanName, data }];
      });
      onLog(
        "system",
        `XVG 分析画布已加载 ${fileName} (${data.series.length} 条曲线)`
      );
    } catch (err) {
      onLog("stderr", `读取 XVG 失败 (${fileName}): ${err}`);
    }
  };

  useEffect(() => {
    if (activeXvgRequest?.file) {
      loadOneFile(activeXvgRequest.file, true);
    }
  }, [activeXvgRequest?.nonce]);

  useEffect(() => {
    if (loaded.length === 0 && xvgFiles.length > 0) {
      loadOneFile(xvgFiles[0], false);
    }
  }, [xvgFiles.join(",")]);

  const stats = useMemo(
    () => computeZoomedSeriesStats(loaded, zoomRange, activeColors, normMode),
    [loaded, zoomRange, activeColors, normMode]
  );

  const ensembleSummary = useMemo(
    () => buildEnsembleEnvelopeSeries({ loaded, normMode, smooth, lineWidth: preset.lineWidth }).summary,
    [loaded, normMode, smooth, preset.lineWidth]
  );
  const canShowEnsemble = ensembleSummary.gridPoints >= 2;
  const contactReports = useMemo(
    () => (showContactBar ? computeZoomedContactReports(loaded, zoomRange, activeColors, contactMode, contactThreshold) : []),
    [showContactBar, loaded, zoomRange, activeColors, contactMode, contactThreshold]
  );

  useEffect(() => {
    const el = chartDivRef.current;
    if (!el) return;
    const chart = echarts.init(el, undefined, { renderer: "canvas" });
    chartRef.current = chart;

    chart.on("datazoom", (params: any) => {
      const batch = params.batch?.[0] ?? params;
      if (typeof batch.start === "number" && typeof batch.end === "number") {
        setZoomRange([batch.start, batch.end]);
      }
    });

    const ro = new ResizeObserver(() => {
      chart.resize();
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      chart.dispose();
      chartRef.current = null;
    };
  }, []);

  const buildCurrentOption = (includeDataZoom: boolean) =>
    buildXvgChartOption({
      loaded, chartPreset, activeColors, smooth, originBox, showGrid, reverseX, reverseY,
      zoomRange, includeDataZoom, overrides: PUBLICATION_CHART_OVERRIDES, maWindow, normMode, showEnsemble,
    });

  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    chart.setOption(buildCurrentOption(true), true);
  }, [loaded, smooth, originBox, showGrid, reverseX, reverseY, maWindow, normMode, showEnsemble, chartPreset, paletteId, theme]);

  const handleExportPng = () => {
    const chart = chartRef.current;
    if (!chart) return;
    const bgOut = preset.bg === "transparent" ? "rgba(0,0,0,0)" : preset.bg;
    if (printSizeId === "screen_auto") {
      const url = chart.getDataURL({
        type: "png",
        pixelRatio: 4,
        backgroundColor: bgOut,
      });
      triggerDataUrlDownload(url, `gromacs_publication_${chartPreset}_${Date.now()}.png`);
      onLog("system", `已导出 600 DPI PNG (${preset.label})`);
      return;
    }

    const size = resolveOffscreenChartSize(printSizeId, "png");
    withOffscreenChartContainer(size.widthPx, size.heightPx, (container) => {
      let offChart: echarts.ECharts | null = null;
      try {
        offChart = echarts.init(container, undefined, { renderer: "canvas" });
        offChart.setOption(buildCurrentOption(false), true);
        const url = offChart.getDataURL({
          type: "png",
          pixelRatio: size.pixelRatio,
          backgroundColor: bgOut,
        });
        triggerDataUrlDownload(
          url,
          `ecofig_${size.widthIn}x${size.heightIn}in_600dpi_${chartPreset}.png`
        );
        onLog(
          "system",
          `已按 1:1 物理尺寸 (${size.widthIn}×${size.heightIn} in @ 600 DPI) 导出 PNG`
        );
      } finally {
        offChart?.dispose();
      }
    });
  };

  const handleExportSvg = () => {
    if (loaded.length === 0) return;
    const size = resolveOffscreenChartSize(printSizeId, "svg");
    withOffscreenChartContainer(size.widthPx, size.heightPx, (container) => {
      let svgChart: echarts.ECharts | null = null;
      try {
        svgChart = echarts.init(container, undefined, { renderer: "svg" });
        svgChart.setOption(buildCurrentOption(false), true);
        const svgStr = svgChart.renderToSVGString();
        triggerTextDownload(
          `gromacs_publication_${chartPreset}_${Date.now()}.svg`,
          svgStr,
          "image/svg+xml;charset=utf-8"
        );
        onLog("system", `已导出可编辑矢量图 SVG (${preset.label})`);
      } finally {
        svgChart?.dispose();
      }
    });
  };

  const rangeLabel = formatZoomRangeLabel(zoomRange);

  const handleBrowseXvg = async () => {
    const picked = await pickFile({
      initialPath: workDir,
      filterName: "GROMACS XVG / EDR / DynaMol OPV CSV",
      extensions: ["xvg", "edr", "csv"],
    });
    if (picked) {
      await loadOneFile(picked, true);
    }
  };

  const handleExportEcofigJson = () => {
    const json = buildEcofigStyleJson({
      presetId: chartPreset,
      paletteId,
      printSizeId,
      originBox,
      showGrid,
      smooth,
    });
    triggerTextDownload("ecofig.style.v1.json", json, "application/json;charset=utf-8");
    onLog("system", "已导出 ecofig.style.v1 跨仓统一样式契约 JSON");
  };

  const handleImportEcofigJson = () => {
    pickJsonFileText(
      (text) => {
        const cfg = parseEcofigStyleJson(text);
        setChartPreset(cfg.presetId);
        setPaletteId(cfg.paletteId);
        setPrintSizeId(cfg.printSizeId);
        setOriginBox(cfg.originBox);
        setShowGrid(cfg.showGrid);
        setSmooth(cfg.smooth);
        onLog("system", `已导入 ecofig.style.v1 样式 (${cfg.presetId} / ${cfg.paletteId})`);
      },
      (err) => onLog("stderr", `解析 ecofig.style.v1 JSON 失败: ${err}`)
    );
  };

  const handleExportCsv = () => {
    triggerTextDownload(`gromacs_stats_${Date.now()}.csv`, buildStatsCsv(stats, rangeLabel), "text/csv;charset=utf-8");
    onLog("system", "已导出统计表格 CSV");
  };
  const handleExportLatex = () => {
    triggerTextDownload(`gromacs_stats_${Date.now()}.tex`, buildStatsLatexTable(stats, rangeLabel), "text/plain;charset=utf-8");
    onLog("system", "已导出 LaTeX 三线表 (.tex)");
  };
  const handleExportWord = () => {
    triggerTextDownload(`gromacs_stats_${Date.now()}.doc`, buildStatsWordThreeLineHtml(stats, rangeLabel), "application/msword;charset=utf-8");
    onLog("system", "已导出 Word 三线表 (.doc)");
  };
  const handleExportEnsembleCsv = () => {
    if (!canShowEnsemble) return;
    triggerTextDownload(`gromacs_ensemble_${Date.now()}.csv`, buildEnsembleCsv(ensembleSummary), "text/csv;charset=utf-8");
    onLog("system", `已导出平行重复 Ensemble Mean ± SD CSV (N=${ensembleSummary.replicateCount})`);
  };
  const handleToggleContactBar = () => {
    setShowContactBar((prev) => {
      if (!prev && loaded.length > 0) {
        const inferred = inferContactPreset(loaded);
        setContactMode(inferred.mode);
        setContactThreshold(inferred.threshold);
      }
      return !prev;
    });
  };
  const handleExportContactCsv = () => {
    if (contactReports.length === 0) return;
    triggerTextDownload(`gromacs_contact_occupancy_${Date.now()}.csv`, buildContactOccupancyCsv(contactReports, rangeLabel), "text/csv;charset=utf-8");
    onLog("system", `已导出氢键/盐桥占有率与寿命表 CSV (${contactReports.length} 条曲线)`);
  };

  return (
    <div className="gmx-panel flex flex-col overflow-hidden">
      <XvgToolbar
        xvgFiles={xvgFiles}
        loaded={loaded}
        controlsOpen={controlsOpen}
        onToggleFile={(f, active) => active ? setLoaded((prev) => prev.filter((item) => item.fileName !== f)) : void loadOneFile(f, true)}
        onBrowseXvg={handleBrowseXvg}
        onToggleControls={() => setControlsOpen((v) => !v)}
        onClearAll={() => setLoaded([])}
        onExportSvg={handleExportSvg}
        onExportPng={handleExportPng}
      />

      <XvgStatsStrip stats={stats} rangeLabel={rangeLabel} ensembleSummary={showEnsemble ? ensembleSummary : null} />
      {showContactBar && (
        <XvgContactOccupancyBar
          reports={contactReports} mode={contactMode} threshold={contactThreshold}
          onChangeMode={setContactMode} onChangeThreshold={setContactThreshold}
          onExportCsv={handleExportContactCsv}
          onCopyHbondCmd={(cmd) => { void navigator.clipboard?.writeText(cmd); onLog("system", "已复制 gmx hbond 命令行"); }}
          onClose={() => setShowContactBar(false)}
        />
      )}
      {showFel && (
        <XvgFelModalCard
          loaded={loaded}
          onExportCsv={(csv, fname) => { triggerTextDownload(fname, csv, "text/csv;charset=utf-8"); onLog("system", `已导出 2D FEL 自由能矩阵 CSV (${fname})`); }}
          onCopyShamCmd={(cmd) => { void navigator.clipboard?.writeText(cmd); onLog("system", "已复制 gmx sham 参考命令"); }}
          onClose={() => setShowFel(false)}
        />
      )}

      {/* Full-Bleed ECharts Canvas (right-click opens FloatingPlotCard) */}
      <div
        className="relative flex-1 min-h-[260px] w-full"
        onContextMenu={(e) => { e.preventDefault(); setControlsOpen(true); }}
        style={chartPreset === "transparent_ink" ? TRANSPARENT_CHECKERBOARD_STYLE : undefined}
      >
        <div ref={chartDivRef} className="w-full h-full" />
      </div>

      {/* Draggable & Resizable Publication Plot Controls */}
      <FloatingPlotCard id="xvg-plot-controls" title="出版级出图与统计导出调参" open={controlsOpen} onClose={() => setControlsOpen(false)} defaultWidth={370} defaultHeight={450}>
        <XvgControlsDrawer
          chartPreset={chartPreset} paletteId={paletteId} printSizeId={printSizeId}
          originBox={originBox} showGrid={showGrid} smooth={smooth} reverseX={reverseX} reverseY={reverseY}
          maWindow={maWindow} normMode={normMode} showEnsemble={showEnsemble} canShowEnsemble={canShowEnsemble}
          showContactBar={showContactBar} showFel={showFel} statsCount={stats.length}
          onChangeChartPreset={setChartPreset} onChangePaletteId={setPaletteId} onChangePrintSizeId={setPrintSizeId}
          onChangeMaWindow={setMaWindow} onChangeNormMode={setNormMode}
          onToggleEnsemble={() => setShowEnsemble((v) => !v)} onToggleContactBar={handleToggleContactBar} onToggleFel={() => setShowFel((v) => !v)}
          onExportEnsembleCsv={handleExportEnsembleCsv} onToggleOriginBox={() => setOriginBox((v) => !v)}
          onToggleShowGrid={() => setShowGrid((v) => !v)} onToggleSmooth={() => setSmooth((v) => !v)}
          onToggleReverseX={() => setReverseX((v) => !v)} onToggleReverseY={() => setReverseY((v) => !v)}
          onExportEcofigJson={handleExportEcofigJson} onImportEcofigJson={handleImportEcofigJson}
          onExportCsv={handleExportCsv} onExportLatex={handleExportLatex} onExportWord={handleExportWord}
        />
      </FloatingPlotCard>
    </div>
  );
};
