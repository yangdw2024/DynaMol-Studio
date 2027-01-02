import { Activity, Copy, Download, RotateCcw, Ruler, Sparkles, Trash2, X } from "lucide-react";
import type { Structure3DData, XtcTrajectorySummary } from "../../types/gromacs";
import type { BfactorStats } from "./bfactorColoring";
import type { ColorScheme, MeasureMode } from "./types";
import {
  formatAtomShortLabel,
  formatMeasurementsTsv,
  requiredAtomsForMode,
} from "./geometryMeasure";
import type { GeometryMeasurement, PickedAtomCoord } from "./geometryMeasure";

export interface ViewportOverlayHudProps {
  loading: boolean;
  error: string | null;
  data: Structure3DData | null;
  pickedAtomInfo: string;
  enableZCut: boolean;
  zCutRatio: number;
  shownBox: [number, number, number];
  xtcSession: XtcTrajectorySummary | null;
  activeFrameAtoms: number | null;
  measureMode: MeasureMode;
  pendingAtoms: PickedAtomCoord[];
  measurements: GeometryMeasurement[];
  onRemoveMeasurement: (id: string) => void;
  onClearMeasurements: () => void;
  onCopyMeasurements?: (tsv: string) => void;
  onSeedDemoWorkspace?: () => void;
  onZCutRatioChange: (ratio: number) => void;
  colorScheme?: ColorScheme;
  bfactorStats?: BfactorStats | null;
  onResetRmsfOverlay?: () => void;
  onExportBfactorCsv?: () => void;
}

/**
 * Canvas overlay HUD: loading / error / empty-workspace states, picked-atom
 * badge, SA Z-cut plane slider overlay and the structure/box status chip.
 */
export function ViewportOverlayHud(props: ViewportOverlayHudProps) {
  const { data, shownBox } = props;

  return (
    <>
      {props.loading && (
        <div
          className="absolute inset-0 flex items-center justify-center text-xs font-medium backdrop-blur-[1px]"
          style={{ backgroundColor: "rgba(0,0,0,0.2)", color: "#fff" }}
        >
          正在解析结构并构建 WebGL 化学键...
        </div>
      )}

      {props.error && (
        <div
          className="absolute top-3 left-3 right-3 p-3 rounded-lg text-xs font-mono"
          style={{
            backgroundColor: "var(--danger-soft)",
            border: "1px solid var(--danger)",
            color: "var(--danger)",
          }}
        >
          {props.error}
        </div>
      )}

      {!props.loading && !props.error && !data && (
        <div
          className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-xs font-medium"
          style={{ color: "var(--text-secondary)" }}
        >
          <span>工作区暂无结构数据，请选择上方结构文件或生成示例盒</span>
          {props.onSeedDemoWorkspace && (
            <button
              type="button"
              onClick={props.onSeedDemoWorkspace}
              className="gmx-btn gmx-btn-sm"
            >
              <Sparkles className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />
              生成示例盒
            </button>
          )}
        </div>
      )}

      {props.enableZCut && data && (
        <div
          className="absolute top-2 left-2 right-2 px-3 py-1.5 flex items-center gap-3 text-[11.5px] rounded-lg"
          style={{
            backgroundColor: "var(--bg-panel)",
            border: "1px solid var(--border-subtle)",
          }}
        >
          <span className="font-medium shrink-0" style={{ color: "var(--danger)" }}>
            SA Z 蒸发切割面:
          </span>
          <input
            type="range"
            min={0.05}
            max={0.95}
            step={0.01}
            value={props.zCutRatio}
            onChange={(e) => props.onZCutRatioChange(Number(e.target.value))}
            className="flex-1 accent-rose-500"
          />
          <span className="font-mono shrink-0" style={{ color: "var(--text-primary)" }}>
            {(data.z_min + (Math.max(data.z_max, shownBox[2]) - data.z_min) * props.zCutRatio).toFixed(2)}{" "}
            nm ({Math.round(props.zCutRatio * 100)}%)
          </span>
        </div>
      )}

      {data && (props.measureMode !== "off" || props.measurements.length > 0) && (
        <div
          className="absolute right-2 w-[268px] max-h-[210px] overflow-y-auto px-2.5 py-2 rounded-lg text-[11px] flex flex-col gap-1.5"
          style={{
            top: props.enableZCut ? "3rem" : "0.5rem",
            backgroundColor: "var(--bg-panel)",
            border: "1px solid var(--border-subtle)",
            color: "var(--text-primary)",
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1 font-medium" style={{ color: "var(--accent)" }}>
              <Ruler className="w-3.5 h-3.5" />
              几何测量 ({props.measurements.length})
            </span>
            {props.measurements.length > 0 && (
              <div className="flex items-center gap-1">
                {props.onCopyMeasurements && (
                  <button
                    type="button"
                    onClick={() => props.onCopyMeasurements?.(formatMeasurementsTsv(props.measurements))}
                    title="复制全部测量值为 TSV"
                    className="gmx-btn gmx-btn-sm px-1.5 py-0.5 text-[10.5px]"
                  >
                    <Copy className="w-3 h-3" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={props.onClearMeasurements}
                  title="清空全部测量"
                  className="gmx-btn gmx-btn-sm px-1.5 py-0.5 text-[10.5px]"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            )}
          </div>
          {props.measureMode !== "off" && (
            <div className="text-[10.5px] font-mono" style={{ color: "var(--text-secondary)" }}>
              已选 {props.pendingAtoms.length}/{requiredAtomsForMode(props.measureMode)} 原子
              {props.pendingAtoms.length > 0
                ? `: ${props.pendingAtoms.map(formatAtomShortLabel).join(" → ")}`
                : "（点击 3D 原子拾取）"}
            </div>
          )}
          {props.measurements.map((m) => (
            <div
              key={m.id}
              className="flex items-center justify-between gap-1.5 px-1.5 py-1 rounded font-mono text-[10.5px]"
              style={{ backgroundColor: "var(--bg-subtle)" }}
            >
              <div className="min-w-0 truncate" title={m.atoms.map(formatAtomShortLabel).join(" - ")}>
                <span style={{ color: "var(--text-secondary)" }}>
                  {m.atoms.map(formatAtomShortLabel).join("-")}
                </span>
                <div className="font-semibold" style={{ color: "var(--text-primary)" }}>
                  {m.formatted}
                </div>
              </div>
              <button
                type="button"
                onClick={() => props.onRemoveMeasurement(m.id)}
                title="删除该测量"
                className="shrink-0 p-0.5 rounded hover:opacity-80"
                style={{ color: "var(--text-muted)" }}
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      )}

      {data && props.colorScheme === "bfactor" && props.bfactorStats && props.bfactorStats.count > 0 && (
        <div
          className="absolute left-2 w-[252px] px-2.5 py-2 rounded-lg text-[11px] flex flex-col gap-1.5"
          style={{
            top: props.enableZCut ? "3rem" : "0.5rem",
            backgroundColor: "var(--bg-panel)",
            border: "1px solid var(--border-subtle)",
            color: "var(--text-primary)",
          }}
        >
          <div className="flex items-center justify-between gap-1.5">
            <span className="flex items-center gap-1 font-medium truncate" style={{ color: "var(--accent)" }}>
              <Activity className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate" title={props.bfactorStats.sourceLabel}>
                {props.bfactorStats.source === "rmsf_xvg" ? "RMSF 热图" : "B-Factor 热图"}
              </span>
            </span>
            <div className="flex items-center gap-1 shrink-0">
              {props.bfactorStats.source === "rmsf_xvg" && props.onResetRmsfOverlay && (
                <button
                  type="button"
                  onClick={props.onResetRmsfOverlay}
                  title="还原为 PDB 原始 B-Factor"
                  className="gmx-btn gmx-btn-sm px-1.5 py-0.5 text-[10px]"
                >
                  <RotateCcw className="w-3 h-3" />
                </button>
              )}
              {props.onExportBfactorCsv && (
                <button
                  type="button"
                  onClick={props.onExportBfactorCsv}
                  title="导出残基 B-Factor / RMSF 表 (CSV)"
                  className="gmx-btn gmx-btn-sm px-1.5 py-0.5 text-[10px]"
                >
                  <Download className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>
          <div
            className="h-2 w-full rounded"
            style={{ background: "linear-gradient(90deg, #2563eb 0%, #f8fafc 50%, #dc2626 100%)" }}
          />
          <div className="flex items-center justify-between font-mono text-[10px]" style={{ color: "var(--text-secondary)" }}>
            <span>{props.bfactorStats.min.toFixed(1)}</span>
            <span>μ={props.bfactorStats.mean.toFixed(1)} Å²</span>
            <span>{props.bfactorStats.max.toFixed(1)}</span>
          </div>
          {props.bfactorStats.topFlexible.length > 0 && (
            <div className="flex flex-wrap gap-1 pt-0.5">
              {props.bfactorStats.topFlexible.slice(0, 3).map((r) => (
                <span
                  key={`${r.chain}:${r.resi}`}
                  className="px-1.5 py-0.5 rounded font-mono text-[10px]"
                  style={{ backgroundColor: "var(--bg-subtle)", color: "var(--text-primary)" }}
                  title={`估算 RMSF ≈ ${r.estRmsfNm.toFixed(3)} nm`}
                >
                  {r.resn}{r.resi}: {r.meanB.toFixed(1)}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {props.pickedAtomInfo && (
        <div
          className="absolute bottom-2 right-2 px-2 py-1 rounded text-[11px] font-mono"
          style={{
            backgroundColor: "var(--bg-panel)",
            color: "var(--accent)",
            border: "1px solid var(--border-subtle)",
          }}
        >
          {props.pickedAtomInfo}
        </div>
      )}

      <div
        className="absolute bottom-2 left-2 px-3 py-1.5 rounded-lg text-[11px] font-mono flex flex-wrap items-center gap-3"
        style={{
          backgroundColor: "var(--bg-subtle)",
          color: "var(--text-secondary)",
          border: "1px solid var(--border-subtle)",
        }}
      >
        {data ? (
          <>
            <span>
              总原子: <strong style={{ color: "var(--text-primary)" }}>{data.total_atoms}</strong>
            </span>
            <span>
              溶质: <strong style={{ color: "var(--accent)" }}>{data.solute_atoms}</strong>
            </span>
            <span>
              溶剂: <strong>{data.solvent_atoms}</strong>
            </span>
            {props.xtcSession && props.activeFrameAtoms !== null && (
              <span style={{ color: props.xtcSession.has_variable_atoms ? "var(--warn)" : "var(--ok)" }}>
                在盒原子: <strong>{props.activeFrameAtoms}/{props.xtcSession.streamed_atoms}</strong>
                {props.xtcSession.format === "dmtj" ? " (DMTJ 蒸发流)" : ""}
              </span>
            )}
            {shownBox[0] > 0 && (
              <span>
                Box:{" "}
                <strong style={{ color: "var(--text-primary)" }}>
                  {shownBox[0].toFixed(2)}×{shownBox[1].toFixed(2)}×{shownBox[2].toFixed(2)} nm
                </strong>
              </span>
            )}
            <span className="hidden sm:inline">
              组分: {data.residue_counts.slice(0, 5).map(([r, c]) => `${r}(${c})`).join(" · ")}
            </span>
          </>
        ) : (
          <span>左键旋转 · 滚轮缩放 · 右键平移 · 点击原子查看坐标</span>
        )}
      </div>
    </>
  );
}
