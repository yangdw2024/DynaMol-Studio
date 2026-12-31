import React from "react";
import {
  Download,
  FolderOpen,
  LineChart,
  Plus,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import type { LoadedXvg } from "./xvgPlotHelpers";

interface XvgToolbarProps {
  xvgFiles: string[];
  loaded: LoadedXvg[];
  controlsOpen: boolean;
  onToggleFile: (fileName: string, currentlyActive: boolean) => void;
  onBrowseXvg: () => void;
  onToggleControls: () => void;
  onClearAll: () => void;
  onExportSvg: () => void;
  onExportPng: () => void;
}

export const XvgToolbar: React.FC<XvgToolbarProps> = ({
  xvgFiles,
  loaded,
  controlsOpen,
  onToggleFile,
  onBrowseXvg,
  onToggleControls,
  onClearAll,
  onExportSvg,
  onExportPng,
}) => {
  return (
    <div
      className="px-3 py-2 flex flex-wrap items-center gap-2 shrink-0"
      style={{
        borderBottom: "1px solid var(--border-subtle)",
        backgroundColor: "var(--bg-subtle)",
      }}
    >
      <div className="flex items-center gap-1.5">
        <LineChart className="w-4 h-4 shrink-0" style={{ color: "var(--ok)" }} />
        <span className="text-xs font-semibold whitespace-nowrap">XVG 出版级绘图</span>
      </div>

      <div className="flex flex-wrap items-center gap-1">
        {xvgFiles.map((f) => {
          const active = loaded.some((l) => l.fileName === f);
          return (
            <button
              key={f}
              type="button"
              onClick={() => onToggleFile(f, active)}
              className="gmx-btn gmx-btn-sm font-mono text-[11px] whitespace-nowrap"
              style={
                active
                  ? {
                      backgroundColor: "var(--accent-soft)",
                      borderColor: "var(--accent)",
                      color: "var(--accent)",
                    }
                  : undefined
              }
            >
              <Plus className="w-3 h-3" />
              {f}
            </button>
          );
        })}
      </div>

      <div className="ml-auto flex flex-wrap items-center gap-1.5">
        <button type="button" onClick={onBrowseXvg} className="gmx-btn gmx-btn-sm">
          <FolderOpen className="w-3.5 h-3.5" />
          打开 XVG
        </button>
        <button
          type="button"
          onClick={onToggleControls}
          className="gmx-btn gmx-btn-sm"
          style={
            controlsOpen
              ? {
                  borderColor: "var(--accent)",
                  color: "var(--accent)",
                  backgroundColor: "var(--accent-soft)",
                }
              : undefined
          }
          title="打开可拖拽调参浮窗（也可右键图表呼出）"
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
          调参浮窗
        </button>
        {loaded.length > 0 && (
          <button
            type="button"
            onClick={onClearAll}
            className="gmx-btn gmx-btn-sm"
            title="清空当前画布"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        )}
        <button
          type="button"
          onClick={onExportSvg}
          disabled={loaded.length === 0}
          className="gmx-btn gmx-btn-sm"
          title="导出科研可编辑矢量 SVG"
        >
          <Download className="w-3.5 h-3.5" />
          SVG
        </button>
        <button
          type="button"
          onClick={onExportPng}
          disabled={loaded.length === 0}
          className="gmx-btn gmx-btn-sm gmx-btn-primary"
        >
          <Download className="w-3.5 h-3.5" />
          600 DPI PNG
        </button>
      </div>
    </div>
  );
};
