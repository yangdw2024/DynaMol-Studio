import React from "react";
import { Boxes, Eye, FileCheck2, Play, Sparkles, Terminal } from "lucide-react";
import type { CommandSpec } from "../../types/gromacs";
import { FilePathInput } from "../../components/FilePathInput";
import {
  STRUCTURE_TOOLS,
  formatCommandPreview,
  type ToolPreset,
} from "./structureHelpers";

interface StructureToolboxSectionProps {
  workDir: string;
  gmxBin: string;
  selectedTool: ToolPreset;
  inFile: string;
  outFile: string;
  extraArgs: string;
  stdinText: string;
  spec: CommandSpec;
  onGmxBinChange: (v: string) => void;
  onSelectTool: (tool: ToolPreset) => void;
  onInFileChange: (v: string) => void;
  onOutFileChange: (v: string) => void;
  onExtraArgsChange: (v: string) => void;
  onStdinTextChange: (v: string) => void;
  onRunCurrentTool: () => void;
  onLoadGroPreview: (groPath: string) => void;
  onValidateGro: () => void;
  onSeedDemoWorkspace?: () => void;
}

export const StructureToolboxSection: React.FC<StructureToolboxSectionProps> = ({
  workDir,
  gmxBin,
  selectedTool,
  inFile,
  outFile,
  extraArgs,
  stdinText,
  spec,
  onGmxBinChange,
  onSelectTool,
  onInFileChange,
  onOutFileChange,
  onExtraArgsChange,
  onStdinTextChange,
  onRunCurrentTool,
  onLoadGroPreview,
  onValidateGro,
  onSeedDemoWorkspace,
}) => (
  <div className="gmx-section space-y-3.5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="font-semibold text-sm flex items-center gap-2">
        <Boxes className="w-4 h-4" style={{ color: "var(--accent)" }} />
        <span>结构、索引与拓扑工具箱 (13 项)</span>
      </div>
      <div className="flex items-center gap-2">
        {onSeedDemoWorkspace && (
          <button
            type="button"
            onClick={onSeedDemoWorkspace}
            className="gmx-btn gmx-btn-sm"
            title="一键在当前工作区下生成自包含 OPV PM6:CF 24 原子 + 24 帧真实 XTC 轨迹示例盒"
          >
            <Sparkles className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />
            生成内置 OPV 示例体系
          </button>
        )}
        <input
          value={gmxBin}
          onChange={(e) => onGmxBinChange(e.target.value)}
          className="gmx-input font-mono h-7 max-w-[260px] text-[11px]"
          title="GMX 路径"
        />
      </div>
    </div>

    <div className="gmx-grid-4">
      {STRUCTURE_TOOLS.map((t) => {
        const active = selectedTool.key === t.key;
        return (
          <button
            key={t.key}
            type="button"
            onClick={() => onSelectTool(t)}
            className="px-3 py-2 rounded-lg text-left transition"
            style={{
              backgroundColor: active ? "var(--bg-active)" : "var(--bg-panel)",
              border: `1px solid ${active ? "var(--accent)" : "var(--border-subtle)"}`,
              color: active ? "var(--accent)" : "var(--text-primary)",
            }}
          >
            <div className="font-mono font-semibold text-xs">{t.key}</div>
            <div className="text-[11px] truncate" style={{ color: "var(--text-secondary)" }}>
              {t.label}
            </div>
          </button>
        );
      })}
    </div>

    <div className="gmx-grid-2 pt-2" style={{ borderTop: "1px solid var(--border-subtle)" }}>
      <FilePathInput
        label="输入文件"
        flagHint={selectedTool.inFlag}
        value={inFile}
        onChange={onInFileChange}
        extensions={["gro", "pdb", "tpr", "xtc", "inp"]}
        workDir={workDir}
      />
      {selectedTool.needsOut && (
        <FilePathInput
          label="输出文件"
          flagHint={selectedTool.outFlag}
          value={outFile}
          onChange={onOutFileChange}
          extensions={["gro", "pdb", "ndx", "itp"]}
          workDir={workDir}
        />
      )}
      <div>
        <label className="gmx-label">附加 CLI 参数</label>
        <input
          value={extraArgs}
          onChange={(e) => onExtraArgsChange(e.target.value)}
          className="gmx-input font-mono"
        />
      </div>
      <div>
        <label className="gmx-label">标准输入交互 (stdin，可选)</label>
        <input
          value={stdinText}
          onChange={(e) => onStdinTextChange(e.target.value)}
          placeholder="留空不传"
          className="gmx-input font-mono"
        />
      </div>
    </div>

    <div
      className="rounded-lg px-3 py-2 font-mono text-[11.5px] flex items-center gap-2"
      style={{ backgroundColor: "var(--bg-code)", border: "1px solid var(--border-subtle)" }}
    >
      <Terminal className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--accent)" }} />
      <span className="break-all">{formatCommandPreview(spec, selectedTool.key, inFile)}</span>
    </div>

    <div className="flex flex-wrap items-center gap-2">
      <button type="button" onClick={onRunCurrentTool} className="gmx-btn gmx-btn-primary">
        <Play className="w-3.5 h-3.5" />
        运行 {selectedTool.key}
      </button>
      <button type="button" onClick={() => onLoadGroPreview(outFile || inFile)} className="gmx-btn">
        <Eye className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />
        在 3D 视口打开
      </button>
      <button type="button" onClick={onValidateGro} className="gmx-btn">
        <FileCheck2 className="w-3.5 h-3.5" style={{ color: "var(--ok)" }} />
        校验 GRO 结构
      </button>
    </div>
  </div>
);
