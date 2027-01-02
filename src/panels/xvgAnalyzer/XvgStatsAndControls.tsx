import React from "react";
import { FileSpreadsheet } from "lucide-react";
import {
  CHART_PRESETS,
  PRINT_DIMENSIONS,
  SCIENTIFIC_PALETTES,
  type ChartPresetId,
  type PaletteId,
  type PrintSizeId,
} from "../../utils/chartTheme";
import type { ZoomedSeriesStat } from "./xvgPlotHelpers";
import type { EnsembleSummary } from "./xvgEnsembleMath";
import {
  MOVING_AVERAGE_WINDOWS,
  Y_NORMALIZATION_OPTIONS,
  formatSlopeBadge,
  type YNormalizationMode,
} from "./xvgSignalMath";

interface XvgStatsStripProps {
  stats: ZoomedSeriesStat[];
  rangeLabel: string;
  ensembleSummary?: EnsembleSummary | null;
}

export const XvgStatsStrip: React.FC<XvgStatsStripProps> = ({
  stats,
  rangeLabel,
  ensembleSummary = null,
}) => {
  if (stats.length === 0) return null;
  return (
    <div
      className="px-3 py-1.5 flex flex-wrap items-center gap-2 text-[11px] font-mono shrink-0"
      style={{
        borderBottom: "1px solid var(--border-subtle)",
        backgroundColor: "var(--bg-panel)",
      }}
    >
      <span style={{ color: "var(--text-muted)" }}>区间 [{rangeLabel}]:</span>
      {ensembleSummary && ensembleSummary.gridPoints >= 2 && (
        <span
          className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded font-semibold"
          style={{
            backgroundColor: "var(--accent-soft)",
            border: "1px solid var(--accent-border)",
            color: "var(--accent)",
          }}
        >
          <span>Ensemble (N={ensembleSummary.replicateCount}):</span>
          <span>
            {ensembleSummary.meanOfMeans.toFixed(4)} ± {ensembleSummary.meanSd.toFixed(4)}
          </span>
        </span>
      )}
      {stats.map((st) => (
        <span
          key={st.name}
          className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded"
          style={{
            backgroundColor: "var(--bg-subtle)",
            border: "1px solid var(--border-subtle)",
          }}
        >
          <span
            className="w-2 h-2 rounded-full shrink-0"
            style={{ backgroundColor: st.color }}
          />
          <strong style={{ color: "var(--text-primary)" }}>{st.name}:</strong>
          <span>
            {st.mean.toFixed(4)} ± {st.sd.toFixed(4)}
          </span>
          <span style={{ color: "var(--text-muted)" }} title="当前缩放区间线性漂移斜率 (dy/dx)">
            k={formatSlopeBadge(st.slope)}
          </span>
        </span>
      ))}
    </div>
  );
};

interface XvgControlsDrawerProps {
  chartPreset: ChartPresetId;
  paletteId: PaletteId;
  printSizeId: PrintSizeId;
  originBox: boolean;
  showGrid: boolean;
  smooth: boolean;
  reverseX: boolean;
  reverseY: boolean;
  maWindow: number;
  normMode: YNormalizationMode;
  showEnsemble: boolean;
  canShowEnsemble: boolean;
  showContactBar: boolean;
  showFel: boolean;
  statsCount: number;
  onChangeChartPreset: (value: ChartPresetId) => void;
  onChangePaletteId: (value: PaletteId) => void;
  onChangePrintSizeId: (value: PrintSizeId) => void;
  onChangeMaWindow: (value: number) => void;
  onChangeNormMode: (value: YNormalizationMode) => void;
  onToggleEnsemble: () => void;
  onToggleContactBar: () => void;
  onToggleFel: () => void;
  onExportEnsembleCsv: () => void;
  onToggleOriginBox: () => void;
  onToggleShowGrid: () => void;
  onToggleSmooth: () => void;
  onToggleReverseX: () => void;
  onToggleReverseY: () => void;
  onExportEcofigJson: () => void;
  onImportEcofigJson: () => void;
  onExportCsv: () => void;
  onExportLatex: () => void;
  onExportWord: () => void;
}

export const XvgControlsDrawer: React.FC<XvgControlsDrawerProps> = ({
  chartPreset,
  paletteId,
  printSizeId,
  originBox,
  showGrid,
  smooth,
  reverseX,
  reverseY,
  maWindow,
  normMode,
  showEnsemble,
  canShowEnsemble,
  showContactBar,
  showFel,
  statsCount,
  onChangeChartPreset,
  onChangePaletteId,
  onChangePrintSizeId,
  onChangeMaWindow,
  onChangeNormMode,
  onToggleEnsemble,
  onToggleContactBar,
  onToggleFel,
  onExportEnsembleCsv,
  onToggleOriginBox,
  onToggleShowGrid,
  onToggleSmooth,
  onToggleReverseX,
  onToggleReverseY,
  onExportEcofigJson,
  onImportEcofigJson,
  onExportCsv,
  onExportLatex,
  onExportWord,
}) => {
  return (
    <div className="space-y-3 text-xs">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(145px,1fr))] gap-2.5">
        <div>
          <label className="gmx-label">出图主题预设 (解耦 UI)</label>
          <select
            value={chartPreset}
            onChange={(e) => onChangeChartPreset(e.target.value as ChartPresetId)}
            className="gmx-select"
          >
            {(Object.keys(CHART_PRESETS) as ChartPresetId[]).map((pid) => (
              <option key={pid} value={pid}>
                {CHART_PRESETS[pid].label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="gmx-label">文献配色方案</label>
          <select
            value={paletteId}
            onChange={(e) => onChangePaletteId(e.target.value as PaletteId)}
            className="gmx-select"
          >
            {(Object.keys(SCIENTIFIC_PALETTES) as PaletteId[]).map((pid) => (
              <option key={pid} value={pid}>
                {SCIENTIFIC_PALETTES[pid].label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="space-y-1.5">
        <div className="gmx-label">坐标轴与曲线样式</div>
        <div className="flex flex-wrap gap-1.5">
          {[
            { label: "四轴内刻度框", active: originBox, toggle: onToggleOriginBox },
            { label: "网格线", active: showGrid, toggle: onToggleShowGrid },
            { label: "曲线平滑", active: smooth, toggle: onToggleSmooth },
            { label: "X 轴反转", active: reverseX, toggle: onToggleReverseX },
            { label: "Y 轴反转", active: reverseY, toggle: onToggleReverseY },
          ].map((opt) => (
            <button
              key={opt.label}
              type="button"
              onClick={opt.toggle}
              className="gmx-btn gmx-btn-sm whitespace-nowrap"
              style={
                opt.active
                  ? {
                      borderColor: "var(--accent)",
                      color: "var(--accent)",
                      backgroundColor: "var(--accent-soft)",
                    }
                  : undefined
              }
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(145px,1fr))] gap-2.5">
        <div>
          <label className="gmx-label">滑动平均叠加 (MA 窗口)</label>
          <select
            value={maWindow}
            onChange={(e) => onChangeMaWindow(Number(e.target.value))}
            className="gmx-select"
          >
            {MOVING_AVERAGE_WINDOWS.map((w) => (
              <option key={w} value={w}>
                {w === 0 ? "关闭 (仅原始曲线)" : `${w} 点居中滑动平均`}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="gmx-label">Y 轴归一化 / 相对漂移</label>
          <select
            value={normMode}
            onChange={(e) => onChangeNormMode(e.target.value as YNormalizationMode)}
            className="gmx-select"
          >
            {Y_NORMALIZATION_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          disabled={!canShowEnsemble}
          onClick={onToggleEnsemble}
          className="gmx-btn gmx-btn-sm"
          style={
            showEnsemble && canShowEnsemble
              ? { borderColor: "var(--accent)", color: "var(--accent)", backgroundColor: "var(--accent-soft)" }
              : undefined
          }
          title="对已加载的 ≥2 条平行重复曲线对齐 X 轴并叠加均值 ± 1σ 包络"
        >
          平行重复均值 ± 1σ 包络
        </button>
        {canShowEnsemble && (
          <button type="button" onClick={onExportEnsembleCsv} className="gmx-btn gmx-btn-sm">
            导出 Ensemble CSV
          </button>
        )}
        <button
          type="button"
          onClick={onToggleContactBar}
          className="gmx-btn gmx-btn-sm"
          style={
            showContactBar
              ? { borderColor: "var(--accent)", color: "var(--accent)", backgroundColor: "var(--accent-soft)" }
              : undefined
          }
          title="分析 hbnum.xvg / mindist.xvg 的氢键与盐桥占有率、连续寿命与切换次数"
        >
          氢键 / 盐桥占有率分析
        </button>
        <button
          type="button"
          onClick={onToggleFel}
          className="gmx-btn gmx-btn-sm"
          style={
            showFel
              ? { borderColor: "var(--accent)", color: "var(--accent)", backgroundColor: "var(--accent-soft)" }
              : undefined
          }
          title="基于任意两条集合变量曲线构建 2D 玻尔兹曼自由能面 (FEL) 并定位极小值构象帧"
        >
          2D 自由能面 (FEL)
        </button>
      </div>

      <div className="space-y-1.5">
        <label className="gmx-label">1:1 物理印刷尺寸 (ecofig.style.v1)</label>
        <select
          value={printSizeId}
          onChange={(e) => onChangePrintSizeId(e.target.value as PrintSizeId)}
          className="gmx-select"
        >
          {(Object.keys(PRINT_DIMENSIONS) as PrintSizeId[]).map((sid) => (
            <option key={sid} value={sid}>
              {PRINT_DIMENSIONS[sid].label}
            </option>
          ))}
        </select>
        <div className="flex flex-wrap gap-1.5 pt-1">
          <button type="button" onClick={onExportEcofigJson} className="gmx-btn gmx-btn-sm">
            导出 ecofig.style.v1 JSON
          </button>
          <button type="button" onClick={onImportEcofigJson} className="gmx-btn gmx-btn-sm">
            导入样式 JSON
          </button>
        </div>
      </div>

      <div
        className="pt-2.5 space-y-2"
        style={{ borderTop: "1px solid var(--border-subtle)" }}
      >
        <div className="gmx-label">统计结果多格式导出 ({statsCount} 条曲线)</div>
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            disabled={statsCount === 0}
            onClick={onExportCsv}
            className="gmx-btn gmx-btn-sm"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            CSV
          </button>
          <button
            type="button"
            disabled={statsCount === 0}
            onClick={onExportLatex}
            className="gmx-btn gmx-btn-sm"
          >
            LaTeX
          </button>
          <button
            type="button"
            disabled={statsCount === 0}
            onClick={onExportWord}
            className="gmx-btn gmx-btn-sm"
          >
            Word 三线表
          </button>
        </div>
      </div>

      <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-muted)" }}>
        提示：右键图表区域可随时呼出此浮窗。默认使用 ACS 纯白粗体出图主题，与界面深浅色完全解耦；X/Y 反轴开关成对提供以适配 IR/倒序坐标。
      </p>
    </div>
  );
};
