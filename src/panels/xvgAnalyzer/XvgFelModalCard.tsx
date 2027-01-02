import React, { useEffect, useMemo, useRef, useState } from "react";
import * as echarts from "echarts";
import { Copy, Download, Flame, X } from "lucide-react";
import type { LoadedXvg } from "./xvgPlotHelpers";
import {
  alignCollectiveVariables,
  buildFelMatrixCsv,
  buildGmxShamCommand,
  computeFreeEnergyLandscape,
  listFelSeriesOptions,
  type FelEnergyUnit,
} from "./xvgFelMath";

interface XvgFelModalCardProps {
  loaded: LoadedXvg[];
  onExportCsv: (csvText: string, fileName: string) => void;
  onCopyShamCmd: (cmd: string) => void;
  onClose: () => void;
}

/** Interactive 2D Free Energy Landscape (Boltzmann FEL) heatmap & energy minima basin analyzer. */
export const XvgFelModalCard: React.FC<XvgFelModalCardProps> = ({
  loaded,
  onExportCsv,
  onCopyShamCmd,
  onClose,
}) => {
  const options = useMemo(() => listFelSeriesOptions(loaded), [loaded]);
  const [cv1Id, setCv1Id] = useState<string>(options[0]?.id ?? "");
  const [cv2Id, setCv2Id] = useState<string>(options[1]?.id ?? options[0]?.id ?? "");
  const [tempK, setTempK] = useState<number>(300);
  const [bins, setBins] = useState<number>(24);
  const [unit, setUnit] = useState<FelEnergyUnit>("kJ/mol");

  const chartHostRef = useRef<HTMLDivElement | null>(null);
  const chartInstRef = useRef<echarts.ECharts | null>(null);

  useEffect(() => {
    if (options.length === 0) return;
    if (!options.some((o) => o.id === cv1Id)) setCv1Id(options[0].id);
    if (!options.some((o) => o.id === cv2Id)) setCv2Id((options[1] ?? options[0]).id);
  }, [options, cv1Id, cv2Id]);

  const seriesA = options.find((o) => o.id === cv1Id) ?? options[0];
  const seriesB = options.find((o) => o.id === cv2Id) ?? options[1] ?? options[0];

  const fel = useMemo(() => {
    if (!seriesA || !seriesB) return null;
    const pairs = alignCollectiveVariables(seriesA.points, seriesB.points);
    return computeFreeEnergyLandscape(pairs, {
      cv1Label: seriesA.label,
      cv2Label: seriesB.label,
      temperatureK: tempK,
      bins,
      unit,
      maxMinima: 3,
    });
  }, [seriesA, seriesB, tempK, bins, unit]);

  useEffect(() => {
    const el = chartHostRef.current;
    if (!el) return;
    const chart = echarts.init(el, undefined, { renderer: "canvas" });
    chartInstRef.current = chart;
    const ro = new ResizeObserver(() => chart.resize());
    ro.observe(el);
    return () => {
      ro.disconnect();
      chart.dispose();
      chartInstRef.current = null;
    };
  }, []);

  useEffect(() => {
    const chart = chartInstRef.current;
    if (!chart || !fel || fel.cells.length === 0) return;

    const heatData: [number, number, number][] = [];
    for (let i = 0; i < fel.cells.length; i++) {
      const c = fel.cells[i];
      if (c.deltaG !== null) {
        heatData.push([c.ix, c.iy, Number(c.deltaG.toFixed(3))]);
      }
    }
    const maxG = fel.maxDeltaG > 0.1 ? fel.maxDeltaG : 1;

    chart.setOption(
      {
        animation: false,
        backgroundColor: "#ffffff",
        tooltip: {
          position: "top",
          formatter: (p: any) => {
            const [ix, iy, dg] = p.value as [number, number, number];
            const xVal = fel.cv1Centers[ix]?.toFixed(3) ?? "—";
            const yVal = fel.cv2Centers[iy]?.toFixed(3) ?? "—";
            return `<b>ΔG = ${dg.toFixed(2)} ${fel.unit}</b><br/>CV1: ${xVal}<br/>CV2: ${yVal}`;
          },
        },
        grid: { top: 14, right: 56, bottom: 34, left: 48 },
        xAxis: {
          type: "category",
          data: fel.cv1Centers.map((v) => v.toFixed(2)),
          name: fel.cv1Label,
          nameLocation: "middle",
          nameGap: 20,
          axisLabel: { fontSize: 10, color: "#0f172a" },
          nameTextStyle: { fontSize: 10.5, fontWeight: 700, color: "#0f172a" },
        },
        yAxis: {
          type: "category",
          data: fel.cv2Centers.map((v) => v.toFixed(2)),
          name: fel.cv2Label,
          nameLocation: "middle",
          nameGap: 34,
          axisLabel: { fontSize: 10, color: "#0f172a" },
          nameTextStyle: { fontSize: 10.5, fontWeight: 700, color: "#0f172a" },
        },
        visualMap: {
          min: 0,
          max: Number(maxG.toFixed(2)),
          calculable: false,
          orient: "vertical",
          right: 4,
          top: "center",
          itemWidth: 12,
          itemHeight: 130,
          text: [fel.unit, "0"],
          textStyle: { fontSize: 9.5, color: "#0f172a" },
          inRange: {
            color: ["#1e1b4b", "#2563eb", "#06b6d4", "#22c55e", "#facc15", "#f97316", "#f8fafc"],
          },
        },
        series: [
          {
            type: "heatmap",
            data: heatData,
            emphasis: { itemStyle: { borderColor: "#0f172a", borderWidth: 1 } },
          },
        ],
      },
      true
    );
  }, [fel]);

  const shamCmd = buildGmxShamCommand("cv1_cv2_combined.xvg", tempK, bins);

  return (
    <div
      className="px-3 py-2 text-[11px] shrink-0 space-y-2"
      style={{
        borderBottom: "1px solid var(--border-subtle)",
        backgroundColor: "var(--bg-subtle)",
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 font-semibold" style={{ color: "var(--text-primary)" }}>
            <Flame className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />
            2D 自由能面 (FEL · ΔG = −RT ln P/Pₘₐₓ)
          </span>
          <select
            value={cv1Id}
            onChange={(e) => setCv1Id(e.target.value)}
            className="gmx-select h-[24px] w-auto py-0 text-[10.5px]"
            title="选择 X 轴集合变量 (CV1)"
          >
            {options.map((o) => (
              <option key={`cv1-${o.id}`} value={o.id}>
                CV1: {o.label}
              </option>
            ))}
          </select>
          <select
            value={cv2Id}
            onChange={(e) => setCv2Id(e.target.value)}
            className="gmx-select h-[24px] w-auto py-0 text-[10.5px]"
            title="选择 Y 轴集合变量 (CV2)"
          >
            {options.map((o) => (
              <option key={`cv2-${o.id}`} value={o.id}>
                CV2: {o.label}
              </option>
            ))}
          </select>
          <label className="inline-flex items-center gap-1 text-[10.5px]" style={{ color: "var(--text-secondary)" }}>
            <span>T(K):</span>
            <input
              type="number"
              value={tempK}
              onChange={(e) => setTempK(Number(e.target.value) || 300)}
              style={{ width: 56 }}
              className="gmx-input h-[24px] text-[10.5px] font-mono px-1"
            />
          </label>
          <select
            value={bins}
            onChange={(e) => setBins(Number(e.target.value))}
            className="gmx-select h-[24px] w-auto py-0 text-[10.5px] font-mono"
            title="2D 网格分辨率"
          >
            <option value={16}>16×16</option>
            <option value={24}>24×24</option>
            <option value={32}>32×32</option>
          </select>
          <select
            value={unit}
            onChange={(e) => setUnit(e.target.value as FelEnergyUnit)}
            className="gmx-select h-[24px] w-auto py-0 text-[10.5px] font-mono"
          >
            <option value="kJ/mol">kJ/mol</option>
            <option value="kcal/mol">kcal/mol</option>
          </select>
        </div>

        <div className="flex items-center gap-1.5">
          <button type="button" onClick={() => onCopyShamCmd(shamCmd)} className="gmx-btn gmx-btn-sm h-[24px] text-[10.5px]">
            <Copy className="w-3 h-3" />
            复制 gmx sham
          </button>
          <button
            type="button"
            disabled={!fel || fel.sampleCount < 4}
            onClick={() => fel && onExportCsv(buildFelMatrixCsv(fel), `dynamol_fel_${Date.now()}.csv`)}
            className="gmx-btn gmx-btn-sm h-[24px] text-[10.5px]"
          >
            <Download className="w-3 h-3" />
            导出 FEL CSV
          </button>
          <button type="button" onClick={onClose} className="gmx-btn gmx-btn-sm h-[24px] px-1.5" title="关闭 FEL 面板">
            <X className="w-3 h-3" />
          </button>
        </div>
      </div>

      {options.length < 2 || !fel || fel.sampleCount < 4 ? (
        <div className="text-[11px] py-2" style={{ color: "var(--text-muted)" }}>
          请至少加载 2 条重叠时间轴的集合变量曲线（例如 rmsd.xvg + gyrate.xvg，或包含 PC1/PC2 的多列 proj.xvg）以构建 2D 玻尔兹曼自由能面。
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-[1.5fr_1fr] gap-2.5 items-stretch">
          <div
            ref={chartHostRef}
            className="w-full h-[210px] rounded border overflow-hidden"
            style={{ borderColor: "var(--border-subtle)" }}
          />
          <div
            className="rounded p-2 space-y-1.5 font-mono text-[10.5px]"
            style={{ backgroundColor: "var(--bg-panel)", border: "1px solid var(--border-subtle)" }}
          >
            <div className="font-semibold" style={{ color: "var(--text-primary)" }}>
              能量极小值构象盆地 (N={fel.sampleCount} 帧)
            </div>
            {fel.minima.map((m) => (
              <div
                key={m.rank}
                className="px-2 py-1 rounded flex flex-col gap-0.5"
                style={{ backgroundColor: "var(--bg-subtle)", border: "1px solid var(--border-subtle)" }}
              >
                <div className="flex items-center justify-between">
                  <span style={{ color: m.rank === 1 ? "var(--ok)" : "var(--accent)" }}>
                    #{m.rank} {m.rank === 1 ? "全局极小值" : "亚稳盆地"}
                  </span>
                  <span>
                    ΔG = {m.deltaG.toFixed(2)} {fel.unit} ({m.populationPct.toFixed(1)}%)
                  </span>
                </div>
                <div style={{ color: "var(--text-secondary)" }}>
                  CV1={m.cv1Center.toFixed(3)}, CV2={m.cv2Center.toFixed(3)} · 最近帧 t={m.nearestTime.toFixed(1)}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
