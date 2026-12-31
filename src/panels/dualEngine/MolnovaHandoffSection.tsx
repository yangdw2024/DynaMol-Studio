import React from "react";
import { Box, Download, Play } from "lucide-react";
import type { DualEngineFormState } from "./dualEngineHelpers";

interface MolnovaHandoffSectionProps {
  form: DualEngineFormState;
  onPatch: (patch: Partial<DualEngineFormState>) => void;
  lastSceneJson: string;
  onMolnovaExport: (launchMode: "json_only" | "interactive" | "headless_png") => void;
}

export const MolnovaHandoffSection: React.FC<MolnovaHandoffSectionProps> = ({
  form,
  onPatch,
  lastSceneJson,
  onMolnovaExport,
}) => {
  return (
    <div className="gmx-section space-y-3">
      <div className="font-semibold flex items-center gap-1.5">
        <Box className="w-4 h-4" style={{ color: "var(--accent)" }} />
        <span>一键移交 MolNova 600 DPI 顶刊 3D 渲染 (molnova.scene.v1 · 超越 VMD + Tachyon)</span>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        <div>
          <label className="gmx-label">MolNova 可执行文件</label>
          <input
            value={form.molnovaBin}
            onChange={(e) => onPatch({ molnovaBin: e.target.value })}
            className="gmx-input font-mono"
          />
        </div>
        <div>
          <label className="gmx-label">给体残基名 (Okabe-Ito 蓝 Licorice)</label>
          <input
            value={form.donorRes}
            onChange={(e) => onPatch({ donorRes: e.target.value })}
            className="gmx-input font-mono"
          />
        </div>
        <div>
          <label className="gmx-label">受体残基名 (Okabe-Ito 朱红 CPK 0.85)</label>
          <input
            value={form.acceptorRes}
            onChange={(e) => onPatch({ acceptorRes: e.target.value })}
            className="gmx-input font-mono"
          />
        </div>
        <div>
          <label className="gmx-label">第三组分残基名 (可选 · 蓝绿)</label>
          <input
            value={form.guestRes}
            onChange={(e) => onPatch({ guestRes: e.target.value })}
            placeholder="HDO / PCBM"
            className="gmx-input font-mono"
          />
        </div>
        <div>
          <label className="gmx-label">导出背景</label>
          <select
            value={form.molnovaBg}
            onChange={(e) => onPatch({ molnovaBg: e.target.value as "transparent" | "#FFFFFF" })}
            className="gmx-select"
          >
            <option value="transparent">Alpha 透明底 (组图首选)</option>
            <option value="#FFFFFF">纯白底 (#FFFFFF)</option>
          </select>
        </div>
        <div>
          <label className="gmx-label">物理印刷分辨率 (DPI)</label>
          <input
            type="number"
            min={300}
            max={1200}
            step={100}
            value={form.molnovaDpi}
            onChange={(e) => onPatch({ molnovaDpi: Number(e.target.value) || 600 })}
            className="gmx-input font-mono"
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => onMolnovaExport("json_only")}
          className="gmx-btn gmx-btn-sm"
        >
          <Download className="w-3.5 h-3.5" />
          导出 molnova_scene.json
        </button>
        <button
          type="button"
          onClick={() => onMolnovaExport("interactive")}
          className="gmx-btn gmx-btn-sm gmx-btn-primary"
        >
          <Play className="w-3.5 h-3.5" />
          在 MolNova 中打开轨迹与形貌
        </button>
        <button
          type="button"
          onClick={() => onMolnovaExport("headless_png")}
          className="gmx-btn gmx-btn-sm"
        >
          无头直出 600 DPI 顶刊大图
        </button>
      </div>

      {lastSceneJson && (
        <pre
          className="p-2.5 rounded-lg font-mono text-[11px] overflow-x-auto max-h-48"
          style={{
            backgroundColor: "var(--bg-subtle)",
            border: "1px solid var(--border-subtle)",
          }}
        >
          {lastSceneJson}
        </pre>
      )}
    </div>
  );
};
