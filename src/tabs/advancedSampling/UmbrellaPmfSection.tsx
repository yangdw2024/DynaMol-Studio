import { FileText, GitCommitHorizontal, Play, Save } from "lucide-react";
import type { Language } from "../../types/gromacs";
import { computeUmbrellaWindowCenters } from "./umbrellaHelpers";
import type { PullDimSpec, PullGeometry, UmbrellaConfig, WhamUnit } from "./umbrellaHelpers";

export interface UmbrellaPmfSectionProps {
  lang: Language;
  config: UmbrellaConfig;
  activeKind: string;
  onChange: (next: UmbrellaConfig) => void;
  onGenerateSmd: () => void;
  onGenerateUmbrella: () => void;
  onWriteWhamManifests: () => void;
  onRunWham: () => void;
}

export function UmbrellaPmfSection(props: UmbrellaPmfSectionProps) {
  const { config, onChange } = props;
  const centers = computeUmbrellaWindowCenters(
    config.windowStartNm,
    config.windowEndNm,
    config.windowSpacingNm
  );
  const patch = (partial: Partial<UmbrellaConfig>) => onChange({ ...config, ...partial });

  return (
    <div className="gmx-section space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-semibold flex items-center gap-2" style={{ color: "var(--text-primary)" }}>
          <GitCommitHorizontal className="w-4 h-4 shrink-0" style={{ color: "var(--accent)" }} />
          <span>
            {props.lang === "zh"
              ? "原生 GROMACS 伞形采样 / SMD 牵引 PMF & WHAM 自由能流水线"
              : "Native GROMACS Umbrella Sampling / SMD Pull-Code PMF & WHAM"}
          </span>
        </div>
        <span
          className="px-2 py-0.5 rounded font-mono text-[11px]"
          style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent)" }}
        >
          {centers.length} 个伞形窗口 ({centers[0]}..{centers[centers.length - 1]} nm)
        </span>
      </div>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(135px,1fr))] gap-2.5">
        <label className="space-y-1">
          <span className="gmx-label">参考组 (group1)</span>
          <input value={config.group1} onChange={(e) => patch({ group1: e.target.value })} className="gmx-input font-mono" />
        </label>
        <label className="space-y-1">
          <span className="gmx-label">牵引组 (group2)</span>
          <input value={config.group2} onChange={(e) => patch({ group2: e.target.value })} className="gmx-input font-mono" />
        </label>
        <label className="space-y-1">
          <span className="gmx-label">Pull Geometry</span>
          <select
            value={config.pullGeometry}
            onChange={(e) => patch({ pullGeometry: e.target.value as PullGeometry })}
            className="gmx-select font-mono"
          >
            <option value="distance">distance (质心距)</option>
            <option value="direction">direction (定向矢量)</option>
            <option value="direction-periodic">direction-periodic (跨周期)</option>
          </select>
        </label>
        {config.pullGeometry === "distance" ? (
          <label className="space-y-1">
            <span className="gmx-label">Pull Dim</span>
            <select
              value={config.pullDim}
              onChange={(e) => patch({ pullDim: e.target.value as PullDimSpec })}
              className="gmx-select font-mono"
            >
              <option value="N N Y">N N Y (Z 轴)</option>
              <option value="Y Y Y">Y Y Y (三维球对称)</option>
              <option value="Y N N">Y N N (X 轴)</option>
              <option value="N Y N">N Y N (Y 轴)</option>
            </select>
          </label>
        ) : (
          <label className="space-y-1">
            <span className="gmx-label">Pull Vec (x y z)</span>
            <input value={config.pullVec} onChange={(e) => patch({ pullVec: e.target.value })} className="gmx-input font-mono" />
          </label>
        )}
        <label className="space-y-1">
          <span className="gmx-label">力常数 k (kJ/mol/nm²)</span>
          <input type="number" step={100} value={config.pullK} onChange={(e) => patch({ pullK: Number(e.target.value) })} className="gmx-input font-mono" />
        </label>
        <label className="space-y-1">
          <span className="gmx-label">SMD 牵引速率 (nm/ps)</span>
          <input type="number" step={0.001} value={config.pullRateNmPerPs} onChange={(e) => patch({ pullRateNmPerPs: Number(e.target.value) })} className="gmx-input font-mono" />
        </label>
      </div>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(135px,1fr))] gap-2.5">
        <label className="space-y-1">
          <span className="gmx-label">窗口范围 [起, 止, 间距] (nm)</span>
          <div className="flex gap-1">
            <input type="number" step={0.1} value={config.windowStartNm} onChange={(e) => patch({ windowStartNm: Number(e.target.value) })} className="gmx-input font-mono" title="起始距离 (nm)" />
            <input type="number" step={0.1} value={config.windowEndNm} onChange={(e) => patch({ windowEndNm: Number(e.target.value) })} className="gmx-input font-mono" title="终止距离 (nm)" />
            <input type="number" step={0.05} value={config.windowSpacingNm} onChange={(e) => patch({ windowSpacingNm: Number(e.target.value) })} className="gmx-input font-mono" title="窗口间距 (nm)" />
          </div>
        </label>
        <label className="space-y-1">
          <span className="gmx-label">单窗采样步数 (nsteps)</span>
          <input type="number" step={500000} value={config.windowNsteps} onChange={(e) => patch({ windowNsteps: Number(e.target.value) })} className="gmx-input font-mono" />
        </label>
        <label className="space-y-1">
          <span className="gmx-label">WHAM 能量单位</span>
          <select value={config.whamUnit} onChange={(e) => patch({ whamUnit: e.target.value as WhamUnit })} className="gmx-select font-mono">
            <option value="kCal">kcal/mol (kCal)</option>
            <option value="kJ">kJ/mol (kJ)</option>
            <option value="kT">kT</option>
          </select>
        </label>
        <label className="space-y-1">
          <span className="gmx-label">WHAM Bins / Bootstrap</span>
          <div className="flex gap-1">
            <input type="number" min={20} value={config.whamBins} onChange={(e) => patch({ whamBins: Number(e.target.value) })} className="gmx-input font-mono" title="直方图分箱数" />
            <input type="number" min={0} step={50} value={config.whamBootstrap} onChange={(e) => patch({ whamBootstrap: Number(e.target.value) })} className="gmx-input font-mono" title="Bootstrap 误差重采样次数" />
          </div>
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <button
          type="button"
          onClick={props.onGenerateSmd}
          className="gmx-btn gmx-btn-sm font-mono"
          style={props.activeKind === "smd_pull" ? { backgroundColor: "var(--accent-soft)", borderColor: "var(--accent)", color: "var(--accent)" } : undefined}
        >
          <FileText className="w-3.5 h-3.5" />
          生成 SMD 牵引 (pull_smd.mdp)
        </button>
        <button
          type="button"
          onClick={props.onGenerateUmbrella}
          className="gmx-btn gmx-btn-sm font-mono"
          style={props.activeKind === "umbrella_window" ? { backgroundColor: "var(--accent-soft)", borderColor: "var(--accent)", color: "var(--accent)" } : undefined}
        >
          <FileText className="w-3.5 h-3.5" />
          生成伞形窗口 (umbrella_window.mdp)
        </button>
        <button type="button" onClick={props.onWriteWhamManifests} className="gmx-btn gmx-btn-sm">
          <Save className="w-3.5 h-3.5" style={{ color: "var(--ok)" }} />
          写入 WHAM 清单 ({centers.length} 窗)
        </button>
        <button type="button" onClick={props.onRunWham} className="gmx-btn gmx-btn-sm gmx-btn-primary">
          <Play className="w-3.5 h-3.5" />
          运行 gmx wham 重构 PMF
        </button>
      </div>
    </div>
  );
}
