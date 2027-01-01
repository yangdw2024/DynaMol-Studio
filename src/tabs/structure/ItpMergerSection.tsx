import React from "react";
import { GitMerge } from "lucide-react";
import { FilePathInput } from "../../components/FilePathInput";

interface ItpMergerSectionProps {
  workDir: string;
  mergeTopFile: string;
  mergeItpRel: string;
  mergeMolName: string;
  mergeMolCount: number;
  onMergeTopFileChange: (v: string) => void;
  onMergeItpRelChange: (v: string) => void;
  onMergeMolNameChange: (v: string) => void;
  onMergeMolCountChange: (v: number) => void;
  onMergeItp: () => void;
  onOpenEditorFile?: (file: string) => void;
}

export const ItpMergerSection: React.FC<ItpMergerSectionProps> = ({
  workDir,
  mergeTopFile,
  mergeItpRel,
  mergeMolName,
  mergeMolCount,
  onMergeTopFileChange,
  onMergeItpRelChange,
  onMergeMolNameChange,
  onMergeMolCountChange,
  onMergeItp,
  onOpenEditorFile,
}) => (
  <div className="gmx-section space-y-3">
    <div className="font-semibold text-sm flex items-center gap-2">
      <GitMerge className="w-4 h-4" style={{ color: "var(--accent)" }} />
      <span>外部小分子 / OPV 聚合物 .itp 安全并入 .top (Sobtop / ACPYPE / OpenFF / CGenFF)</span>
    </div>
    <div className="text-[11px]" style={{ color: "var(--text-secondary)" }}>
      自动将 <code>#include &quot;...itp&quot;</code> 插入首个 <code>[ moleculetype ]</code> 指令之前，彻底杜绝手工粘贴位置错误引发的{" "}
      <code>Invalid order for directive atomtypes</code>，并同步更新末尾 <code>[ molecules ]</code> 数量。
    </div>
    <div className="grid grid-cols-[repeat(auto-fit,minmax(160px,1fr))] gap-2.5 items-end">
      <FilePathInput
        label="目标主拓扑 (.top)"
        value={mergeTopFile}
        onChange={onMergeTopFileChange}
        extensions={["top"]}
        workDir={workDir}
      />
      <label className="space-y-1">
        <span className="gmx-label">相对 ITP 路径</span>
        <input
          value={mergeItpRel}
          onChange={(e) => onMergeItpRelChange(e.target.value)}
          placeholder="如 ligands/y6_resp.itp"
          className="gmx-input font-mono"
        />
      </label>
      <label className="space-y-1">
        <span className="gmx-label">[ moleculetype ] 名称</span>
        <input
          value={mergeMolName}
          onChange={(e) => onMergeMolNameChange(e.target.value)}
          placeholder="如 Y6"
          className="gmx-input font-mono"
        />
      </label>
      <label className="space-y-1">
        <span className="gmx-label">[ molecules ] 分子数</span>
        <input
          type="number"
          min={1}
          value={mergeMolCount}
          onChange={(e) => onMergeMolCountChange(Math.max(1, Number(e.target.value)))}
          className="gmx-input font-mono"
        />
      </label>
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" onClick={onMergeItp} className="gmx-btn gmx-btn-primary">
        <GitMerge className="w-3.5 h-3.5" />
        安全合并 ITP 至主拓扑 (.bak 保护)
      </button>
      {onOpenEditorFile && (
        <button
          type="button"
          onClick={() => onOpenEditorFile(mergeTopFile.trim() || "topol.top")}
          className="gmx-btn"
        >
          在编辑器核查 {mergeTopFile || "topol.top"}
        </button>
      )}
    </div>
  </div>
);
