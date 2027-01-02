import React from "react";
import { Copy, Download, Link2, X } from "lucide-react";
import {
  buildGmxHbondCommand,
  type ContactMode,
  type ContactSeriesReport,
  type ContactStability,
} from "./xvgContactMath";

interface XvgContactOccupancyBarProps {
  reports: ContactSeriesReport[];
  mode: ContactMode;
  threshold: number;
  onChangeMode: (mode: ContactMode) => void;
  onChangeThreshold: (threshold: number) => void;
  onExportCsv: () => void;
  onCopyHbondCmd: (cmd: string) => void;
  onClose: () => void;
}

function stabilityBadgeMeta(stability: ContactStability): { label: string; color: string } {
  if (stability === "persistent") return { label: "持久 ≥75%", color: "var(--ok)" };
  if (stability === "moderate") return { label: "中等", color: "var(--warn)" };
  return { label: "瞬态", color: "var(--text-muted)" };
}

/**
 * Compact strip showing Hydrogen-Bond & Salt-Bridge contact occupancy (%),
 * continuous contact lifetimes, transition counts, and CSV / gmx hbond export.
 */
export const XvgContactOccupancyBar: React.FC<XvgContactOccupancyBarProps> = ({
  reports,
  mode,
  threshold,
  onChangeMode,
  onChangeThreshold,
  onExportCsv,
  onCopyHbondCmd,
  onClose,
}) => {
  return (
    <div
      className="px-3 py-2 flex flex-col gap-2 text-[11px] shrink-0"
      style={{
        borderBottom: "1px solid var(--border-subtle)",
        backgroundColor: "var(--bg-subtle)",
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1 font-semibold" style={{ color: "var(--accent)" }}>
          <Link2 className="w-3.5 h-3.5" />
          氢键 / 盐桥占有率与寿命分析
        </span>

        <select
          value={mode}
          onChange={(e) => {
            const next = e.target.value as ContactMode;
            onChangeMode(next);
            onChangeThreshold(next === "count_ge" ? 1 : 0.4);
          }}
          className="gmx-select gmx-select-inline h-6 text-[11px]"
          title="选择接触判定规则"
        >
          <option value="count_ge">氢键计数 (Y ≥ 阈值)</option>
          <option value="distance_le">盐桥 / 接触距离 (Y ≤ 阈值)</option>
        </select>

        <label className="inline-flex items-center gap-1 font-mono" style={{ color: "var(--text-secondary)" }}>
          <span>阈值:</span>
          <input
            type="number"
            step={mode === "count_ge" ? 1 : 0.05}
            min={0}
            value={threshold}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (Number.isFinite(v) && v >= 0) onChangeThreshold(v);
            }}
            className="gmx-input h-6 w-16 px-1.5 text-[11px] font-mono"
          />
          <span>{mode === "count_ge" ? "条" : "nm"}</span>
        </label>

        {mode === "distance_le" && (
          <div className="inline-flex items-center gap-1">
            <button
              type="button"
              onClick={() => onChangeThreshold(0.35)}
              className="gmx-btn gmx-btn-sm px-1.5 py-0.5 text-[10px]"
              title="典型氢键 D-A 截断 0.35 nm"
            >
              0.35 nm (氢键)
            </button>
            <button
              type="button"
              onClick={() => onChangeThreshold(0.4)}
              className="gmx-btn gmx-btn-sm px-1.5 py-0.5 text-[10px]"
              title="典型盐桥 N-O 截断 0.40 nm"
            >
              0.40 nm (盐桥)
            </button>
          </div>
        )}

        <div className="ml-auto flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onCopyHbondCmd(buildGmxHbondCommand())}
            className="gmx-btn gmx-btn-sm px-2 py-0.5 text-[10.5px]"
            title="复制标准 gmx hbond 命令行"
          >
            <Copy className="w-3 h-3" />
            复制 gmx hbond
          </button>
          <button
            type="button"
            disabled={reports.length === 0}
            onClick={onExportCsv}
            className="gmx-btn gmx-btn-sm px-2 py-0.5 text-[10.5px]"
          >
            <Download className="w-3 h-3" />
            导出占有率 CSV
          </button>
          <button
            type="button"
            onClick={onClose}
            className="gmx-btn gmx-btn-sm px-1.5 py-0.5"
            title="收起占有率分析条"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      </div>

      {reports.length > 0 ? (
        <div className="flex flex-wrap gap-1.5 font-mono">
          {reports.map((r) => {
            const badge = stabilityBadgeMeta(r.stability);
            return (
              <div
                key={r.name}
                className="inline-flex flex-wrap items-center gap-1.5 px-2 py-1 rounded text-[10.5px]"
                style={{
                  backgroundColor: "var(--bg-panel)",
                  border: "1px solid var(--border-subtle)",
                }}
              >
                <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: r.color }} />
                <strong style={{ color: "var(--text-primary)" }}>{r.name}</strong>
                <span style={{ color: badge.color }} className="font-semibold">
                  {r.occupancyPct.toFixed(1)}% ({badge.label})
                </span>
                <span style={{ color: "var(--text-secondary)" }}>
                  均寿命 {r.meanLifetime.toFixed(2)} / 最长 {r.maxLifetime.toFixed(2)} {r.xUnit}
                </span>
                <span style={{ color: "var(--text-muted)" }}>
                  切换 {r.transitions} 次
                </span>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="text-[11px]" style={{ color: "var(--text-muted)" }}>
          请先加载 `hbnum.xvg`、`mindist.xvg` 或任意接触距离曲线以计算占有率与寿命。
        </div>
      )}
    </div>
  );
};
