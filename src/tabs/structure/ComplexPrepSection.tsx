import React, { useMemo, useState } from "react";
import { Copy, Layers, Lock, Play } from "lucide-react";
import type { CommandSpec } from "../../types/gromacs";
import { FilePathInput } from "../../components/FilePathInput";
import {
  DEFAULT_COMPLEX_PREP_CONFIG,
  buildComplexIndexCommand,
  buildCouplingGroupsSummary,
  buildLigandRestraintCommands,
  buildMakeNdxStdin,
  buildPosreIncludeSnippet,
  type ComplexPrepConfig,
  type ComplexPrepPreset,
} from "./complexPrepHelpers";

interface ComplexPrepSectionProps {
  workDir: string;
  gmxBin: string;
  onExecuteCommands: (cmds: CommandSpec[]) => void;
  onLog: (stream: "stdout" | "stderr" | "system", text: string) => void;
}

const PRESET_TABS: Array<{ id: ComplexPrepPreset; label: string }> = [
  { id: "protein_ligand", label: "蛋白-配体复合物" },
  { id: "membrane_protein", label: "膜蛋白体系" },
  { id: "custom_group", label: "自定义残基/选区" },
];

export const ComplexPrepSection: React.FC<ComplexPrepSectionProps> = ({
  workDir,
  gmxBin,
  onExecuteCommands,
  onLog,
}) => {
  const [cfg, setCfg] = useState<ComplexPrepConfig>(DEFAULT_COMPLEX_PREP_CONFIG);

  const effectiveCfg = useMemo(() => ({ ...cfg, gmxBin: gmxBin || "gmx" }), [cfg, gmxBin]);
  const ndxStdin = useMemo(() => buildMakeNdxStdin(effectiveCfg), [effectiveCfg]);
  const coupling = useMemo(() => buildCouplingGroupsSummary(effectiveCfg), [effectiveCfg]);
  const posreSnippet = useMemo(
    () => buildPosreIncludeSnippet(effectiveCfg.posreOutFile),
    [effectiveCfg.posreOutFile]
  );

  const update = <K extends keyof ComplexPrepConfig>(key: K, val: ComplexPrepConfig[K]) =>
    setCfg((prev) => ({ ...prev, [key]: val }));

  const handleRunIndex = () => {
    const cmd = buildComplexIndexCommand(effectiveCfg);
    onLog("system", `执行复合物索引构建: ${cmd.program} ${cmd.args.join(" ")}`);
    onExecuteCommands([cmd]);
  };

  const handleRunRestraints = () => {
    const cmds = buildLigandRestraintCommands(effectiveCfg);
    onLog("system", `执行配体位置限制生成 (${cmds.length} 步): ${effectiveCfg.posreOutFile}`);
    onExecuteCommands(cmds);
  };

  const handleCopySnippet = async () => {
    try {
      await navigator.clipboard.writeText(posreSnippet);
      onLog("system", `已复制 #ifdef POSRES_LIG 片段，可粘贴至配体 .itp 末尾`);
    } catch {
      onLog("system", `请手动复制片段：\n${posreSnippet.trim()}`);
    }
  };

  return (
    <div className="gmx-section space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-semibold text-sm flex items-center gap-2">
          <Layers className="w-4 h-4" style={{ color: "var(--accent)" }} />
          <span>蛋白-配体复合物前处理与 index.ndx 分组向导</span>
        </div>
        <div className="flex items-center gap-1">
          {PRESET_TABS.map((tab) => {
            const active = cfg.preset === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => update("preset", tab.id)}
                className="gmx-btn gmx-btn-sm"
                style={
                  active
                    ? { backgroundColor: "var(--accent-soft)", borderColor: "var(--accent)", color: "var(--accent)" }
                    : undefined
                }
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(160px,1fr))] gap-2.5 items-end">
        <FilePathInput
          label="复合物结构 (.gro/.tpr)"
          value={cfg.structureFile}
          onChange={(v) => update("structureFile", v)}
          extensions={["gro", "tpr", "pdb"]}
          workDir={workDir}
        />
        <FilePathInput
          label="配体独立结构 (.gro)"
          value={cfg.ligandGroFile}
          onChange={(v) => update("ligandGroFile", v)}
          extensions={["gro", "pdb"]}
          workDir={workDir}
        />
        <label className="space-y-1">
          <span className="gmx-label">输出索引 (.ndx)</span>
          <input value={cfg.indexOutFile} onChange={(e) => update("indexOutFile", e.target.value)} className="gmx-input font-mono" />
        </label>
        {cfg.preset === "protein_ligand" && (
          <label className="space-y-1">
            <span className="gmx-label">配体残基名 (resname)</span>
            <input value={cfg.ligandResname} onChange={(e) => update("ligandResname", e.target.value)} className="gmx-input font-mono" />
          </label>
        )}
        {cfg.preset === "membrane_protein" && (
          <label className="space-y-1">
            <span className="gmx-label">磷脂残基名 (resname)</span>
            <input value={cfg.lipidResname} onChange={(e) => update("lipidResname", e.target.value)} className="gmx-input font-mono" />
          </label>
        )}
        {cfg.preset === "custom_group" && (
          <label className="space-y-1">
            <span className="gmx-label">make_ndx 选区语法</span>
            <input value={cfg.customSelection} onChange={(e) => update("customSelection", e.target.value)} className="gmx-input font-mono" />
          </label>
        )}
        <label className="space-y-1">
          <span className="gmx-label">位置限制力常数 (kJ/mol/nm²)</span>
          <input
            type="number"
            min={10}
            max={50000}
            step={100}
            value={cfg.forceConstant}
            onChange={(e) => update("forceConstant", Number(e.target.value))}
            className="gmx-input font-mono"
          />
        </label>
        <label className="flex items-center gap-2 text-[11.5px] pb-1.5 cursor-pointer" style={{ color: "var(--text-primary)" }}>
          <input
            type="checkbox"
            checked={cfg.heavyAtomsOnly}
            onChange={(e) => update("heavyAtomsOnly", e.target.checked)}
          />
          <span>仅限制配体重原子 (! a H*)</span>
        </label>
      </div>

      <div
        className="p-2.5 rounded-lg text-[11px] font-mono space-y-1"
        style={{ backgroundColor: "var(--bg-code)", border: "1px solid var(--border-subtle)" }}
      >
        <div style={{ color: "var(--accent)" }}>推荐 MDP tc-grps = {coupling.tcGrps}</div>
        <div style={{ color: "var(--text-muted)" }}>{coupling.indexGroupHint}</div>
        <div style={{ color: "var(--text-secondary)" }}>
          make_ndx stdin: {ndxStdin.trim().replace(/\n/g, "  →  ")}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={handleRunIndex} className="gmx-btn gmx-btn-primary">
          <Play className="w-3.5 h-3.5" />
          一键生成 {cfg.indexOutFile || "index.ndx"}
        </button>
        <button type="button" onClick={handleRunRestraints} className="gmx-btn">
          <Lock className="w-3.5 h-3.5" />
          生成配体限制 ({cfg.posreOutFile})
        </button>
        <button type="button" onClick={handleCopySnippet} className="gmx-btn">
          <Copy className="w-3.5 h-3.5" />
          复制 #ifdef POSRES_LIG 片段
        </button>
      </div>
    </div>
  );
};
