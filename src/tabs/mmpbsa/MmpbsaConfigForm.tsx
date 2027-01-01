import React from "react";
import { Calculator, ExternalLink, FileCode2, Play, Save, Table2 } from "lucide-react";
import type { Language, MmpbsaConfig, MmpbsaFfPreset } from "../../types/gromacs";
import { FilePathInput } from "../../components/FilePathInput";
import { MMPBSA_FF_PRESETS, MMPBSA_IGB_OPTIONS } from "./mmpbsaHelpers";

interface MmpbsaConfigFormProps {
  lang: Language;
  workDir: string;
  mmpbsaExe: string;
  startPs: number;
  endPs: number;
  dtPs: number;
  cfg: MmpbsaConfig;
  tprFile: string;
  xtcFile: string;
  ndxFile: string;
  topFile: string;
  receptorGrp: number;
  ligandGrp: number;
  inFileName: string;
  outDatFile: string;
  ndxGroups: Array<[number, string]>;
  onMmpbsaExeChange: (v: string) => void;
  onStartPsChange: (v: number) => void;
  onEndPsChange: (v: number) => void;
  onDtPsChange: (v: number) => void;
  onCfgChange: (next: MmpbsaConfig) => void;
  onTprFileChange: (v: string) => void;
  onXtcFileChange: (v: string) => void;
  onNdxFileChange: (v: string) => void;
  onTopFileChange: (v: string) => void;
  onReceptorGrpChange: (v: number) => void;
  onLigandGrpChange: (v: number) => void;
  onInFileNameChange: (v: string) => void;
  onOutDatFileChange: (v: string) => void;
  onConvertFrames: () => void;
  onLoadNdxGroups: () => void;
  onGenerateIn: () => void;
  onWriteIn: () => void;
  onOpenInEditor?: () => void;
  onRunMmpbsa: () => void;
  onParseResults: () => void;
}

export const MmpbsaConfigForm: React.FC<MmpbsaConfigFormProps> = ({
  lang,
  workDir,
  mmpbsaExe,
  startPs,
  endPs,
  dtPs,
  cfg,
  tprFile,
  xtcFile,
  ndxFile,
  topFile,
  receptorGrp,
  ligandGrp,
  inFileName,
  outDatFile,
  ndxGroups,
  onMmpbsaExeChange,
  onStartPsChange,
  onEndPsChange,
  onDtPsChange,
  onCfgChange,
  onTprFileChange,
  onXtcFileChange,
  onNdxFileChange,
  onTopFileChange,
  onReceptorGrpChange,
  onLigandGrpChange,
  onInFileNameChange,
  onOutDatFileChange,
  onConvertFrames,
  onLoadNdxGroups,
  onGenerateIn,
  onWriteIn,
  onOpenInEditor,
  onRunMmpbsa,
  onParseResults,
}) => (
  <div className="gmx-section space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="font-semibold flex items-center gap-2" style={{ color: "var(--text-primary)" }}>
        <Calculator className="w-4 h-4 shrink-0" style={{ color: "var(--accent)" }} />
        <span>
          {lang === "zh"
            ? "gmx_MMPBSA 结合自由能闭环工作台 (原生 TPR 拓扑 / 帧换算 / 落盘执行 / 结果解析)"
            : "gmx_MMPBSA Free Energy End-to-End Workbench"}
        </span>
      </div>
      <input
        value={mmpbsaExe}
        onChange={(e) => onMmpbsaExeChange(e.target.value)}
        className="gmx-input font-mono h-7 max-w-[210px] text-[11px]"
        title="gmx_MMPBSA 可执行程序名或路径"
      />
    </div>

    <div className="grid grid-cols-[repeat(auto-fit,minmax(145px,1fr))] gap-2.5">
      <label className="space-y-1">
        <span className="gmx-label">Start (ps)</span>
        <input type="number" value={startPs} onChange={(e) => onStartPsChange(Number(e.target.value))} className="gmx-input font-mono" />
      </label>
      <label className="space-y-1">
        <span className="gmx-label">End (ps)</span>
        <input type="number" value={endPs} onChange={(e) => onEndPsChange(Number(e.target.value))} className="gmx-input font-mono" />
      </label>
      <label className="space-y-1">
        <span className="gmx-label">traj dt (ps)</span>
        <input type="number" value={dtPs} onChange={(e) => onDtPsChange(Number(e.target.value))} className="gmx-input font-mono" />
      </label>
      <label className="space-y-1">
        <span className="gmx-label">帧抽样间隔 (interval)</span>
        <input
          type="number"
          min={1}
          value={cfg.interval}
          onChange={(e) => onCfgChange({ ...cfg, interval: Math.max(1, Number(e.target.value)) })}
          className="gmx-input font-mono"
        />
      </label>
      <label className="space-y-1">
        <span className="gmx-label">温度 (K)</span>
        <input
          type="number"
          step={0.05}
          value={cfg.temperature ?? 298.15}
          onChange={(e) => onCfgChange({ ...cfg, temperature: Number(e.target.value) })}
          className="gmx-input font-mono"
        />
      </label>
      <label className="space-y-1">
        <span className="gmx-label">力场拓扑转换模式</span>
        <select
          value={cfg.ff_preset || "gromacs_tpr_native"}
          onChange={(e) => onCfgChange({ ...cfg, ff_preset: e.target.value as MmpbsaFfPreset })}
          className="gmx-select font-mono"
        >
          {MMPBSA_FF_PRESETS.map((p) => (
            <option key={p.value} value={p.value}>{p.label}</option>
          ))}
        </select>
      </label>
    </div>

    <div className="flex flex-wrap items-center gap-4 pt-1" style={{ color: "var(--text-secondary)" }}>
      <label className="flex items-center gap-1.5 cursor-pointer">
        <input type="checkbox" checked={cfg.enable_gb} onChange={(e) => onCfgChange({ ...cfg, enable_gb: e.target.checked })} />
        GB (igb=
        <select
          value={cfg.igb}
          onChange={(e) => onCfgChange({ ...cfg, igb: Number(e.target.value) })}
          className="gmx-select gmx-select-inline h-6 font-mono text-[11px]"
        >
          {MMPBSA_IGB_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
        )
      </label>
      <label className="flex items-center gap-1.5 cursor-pointer">
        <input type="checkbox" checked={cfg.enable_pb} onChange={(e) => onCfgChange({ ...cfg, enable_pb: e.target.checked })} />
        PB (Poisson-Boltzmann)
      </label>
      <label className="flex items-center gap-1.5 cursor-pointer">
        <input type="checkbox" checked={cfg.enable_ie} onChange={(e) => onCfgChange({ ...cfg, enable_ie: e.target.checked })} />
        IE 相互作用熵
      </label>
      <label className="flex items-center gap-1.5 cursor-pointer">
        <input type="checkbox" checked={cfg.enable_decomp} onChange={(e) => onCfgChange({ ...cfg, enable_decomp: e.target.checked })} />
        残基能量分解
      </label>
    </div>

    <div className="gmx-grid-2 pt-2" style={{ borderTop: "1px solid var(--border-subtle)" }}>
      <FilePathInput label="编译拓扑 (-cs)" flagHint="-cs" value={tprFile} onChange={onTprFileChange} extensions={["tpr"]} workDir={workDir} />
      <FilePathInput label="PBC 修复后轨迹 (-ct)" flagHint="-ct" value={xtcFile} onChange={onXtcFileChange} extensions={["xtc", "trr"]} workDir={workDir} />
      <FilePathInput label="分组索引 (-ci)" flagHint="-ci" value={ndxFile} onChange={onNdxFileChange} extensions={["ndx"]} workDir={workDir} />
      <FilePathInput label="GROMACS 拓扑 (-cp，推荐)" flagHint="-cp" value={topFile} onChange={onTopFileChange} extensions={["top"]} workDir={workDir} />
    </div>

    <div className="grid grid-cols-[repeat(auto-fit,minmax(145px,1fr))] gap-2.5 items-end">
      <label className="space-y-1">
        <span className="gmx-label">Receptor 索引组编号</span>
        {ndxGroups.length > 0 ? (
          <select value={receptorGrp} onChange={(e) => onReceptorGrpChange(Number(e.target.value))} className="gmx-select font-mono">
            {ndxGroups.map(([idx, name]) => (
              <option key={idx} value={idx}>{idx}: {name}</option>
            ))}
          </select>
        ) : (
          <input type="number" min={0} value={receptorGrp} onChange={(e) => onReceptorGrpChange(Number(e.target.value))} className="gmx-input font-mono" />
        )}
      </label>
      <label className="space-y-1">
        <span className="gmx-label">Ligand 索引组编号</span>
        {ndxGroups.length > 0 ? (
          <select value={ligandGrp} onChange={(e) => onLigandGrpChange(Number(e.target.value))} className="gmx-select font-mono">
            {ndxGroups.map(([idx, name]) => (
              <option key={idx} value={idx}>{idx}: {name}</option>
            ))}
          </select>
        ) : (
          <input type="number" min={0} value={ligandGrp} onChange={(e) => onLigandGrpChange(Number(e.target.value))} className="gmx-input font-mono" />
        )}
      </label>
      <label className="space-y-1">
        <span className="gmx-label">输入参数文件名</span>
        <input value={inFileName} onChange={(e) => onInFileNameChange(e.target.value)} className="gmx-input font-mono" />
      </label>
      <label className="space-y-1">
        <span className="gmx-label">结果输出文件 (-o)</span>
        <input value={outDatFile} onChange={(e) => onOutDatFileChange(e.target.value)} className="gmx-input font-mono" />
      </label>
    </div>

    <div className="flex flex-wrap items-center gap-2 pt-1">
      <button type="button" onClick={onConvertFrames} className="gmx-btn">
        换算帧范围 ({cfg.startframe}~{cfg.endframe})
      </button>
      <button type="button" onClick={onLoadNdxGroups} className="gmx-btn">
        读取 .ndx 分组
      </button>
      <button type="button" onClick={onGenerateIn} className="gmx-btn">
        <FileCode2 className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />
        预览 mmpbsa.in
      </button>
      <button type="button" onClick={onWriteIn} className="gmx-btn">
        <Save className="w-3.5 h-3.5" style={{ color: "var(--ok)" }} />
        写入工作区
      </button>
      {onOpenInEditor && (
        <button type="button" onClick={onOpenInEditor} className="gmx-btn">
          <ExternalLink className="w-3.5 h-3.5" />
          在编辑器打开
        </button>
      )}
      <button type="button" onClick={onRunMmpbsa} className="gmx-btn gmx-btn-primary">
        <Play className="w-3.5 h-3.5" />
        一键执行 gmx_MMPBSA
      </button>
      <button type="button" onClick={onParseResults} className="gmx-btn">
        <Table2 className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />
        解析自由能结果 (.dat)
      </button>
    </div>
  </div>
);
