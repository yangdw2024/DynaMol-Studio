import { AlertTriangle, CheckCircle2, ExternalLink, Flame, Play, Save, Sliders } from "lucide-react";
import type { HostHardwareAudit, Language } from "../../types/gromacs";
import { targetFilenameForKind } from "./umbrellaHelpers";

export interface PlumedSamplingSectionProps {
  lang: Language;
  kind: string;
  tempK: number;
  nsteps: number;
  dt: number;
  tauT: number;
  tcGrps: string;
  annealTemps: string;
  annealTimes: string;
  plumedCv: string;
  plumedAtoms: string;
  plumedBiasfactor: number;
  plumedHeight: number;
  plumedSigma: number;
  plumedMin: number;
  plumedMax: number;
  plumedBins: number;
  gmxBin: string;
  tprFile: string;
  deffnm: string;
  hwAudit: HostHardwareAudit | null;
  onTempKChange: (v: number) => void;
  onNstepsChange: (v: number) => void;
  onDtChange: (v: number) => void;
  onTauTChange: (v: number) => void;
  onTcGrpsChange: (v: string) => void;
  onAnnealTempsChange: (v: string) => void;
  onAnnealTimesChange: (v: string) => void;
  onPlumedCvChange: (v: string) => void;
  onPlumedAtomsChange: (v: string) => void;
  onPlumedBiasfactorChange: (v: number) => void;
  onPlumedHeightChange: (v: number) => void;
  onPlumedSigmaChange: (v: number) => void;
  onPlumedMinChange: (v: number) => void;
  onPlumedMaxChange: (v: number) => void;
  onPlumedBinsChange: (v: number) => void;
  onGmxBinChange: (v: string) => void;
  onTprFileChange: (v: string) => void;
  onDeffnmChange: (v: string) => void;
  onGenerate: (targetKind: string) => void;
  onWriteToWorkspace: () => void;
  onOpenInEditor?: () => void;
  onRunPlumedMdrun: () => void;
}

const SAMPLING_PRESET_BUTTONS = [
  { id: "em", label: "em.mdp" },
  { id: "nvt", label: "nvt.mdp" },
  { id: "npt", label: "npt.mdp" },
  { id: "md", label: "md.mdp" },
  { id: "anneal", label: "anneal.mdp" },
  { id: "plumed_metad", label: "PLUMED MetaD" },
  { id: "plumed_abf", label: "PLUMED DRR/ABF" },
];

export function PlumedSamplingSection(props: PlumedSamplingSectionProps) {
  const isPlumedKind = props.kind.startsWith("plumed_");

  return (
    <div className="gmx-section space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-semibold flex items-center gap-2" style={{ color: "var(--text-primary)" }}>
          <Sliders className="w-4 h-4 shrink-0" style={{ color: "var(--accent)" }} />
          <span>
            {props.lang === "zh"
              ? "MDP 参数生成器 & PLUMED 增强采样闭环 (退火 / Well-Tempered MetaD / DRR-ABF)"
              : "MDP Generator & PLUMED Enhanced Sampling"}
          </span>
        </div>
        {props.hwAudit && (
          <span
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded font-mono text-[11px]"
            style={{
              backgroundColor: props.hwAudit.gmx_has_plumed ? "var(--ok-soft)" : "var(--warn-soft)",
              color: props.hwAudit.gmx_has_plumed ? "var(--ok)" : "var(--warn)",
            }}
          >
            {props.hwAudit.gmx_has_plumed ? (
              <>
                <CheckCircle2 className="w-3.5 h-3.5" />
                PLUMED Patch 已就绪
              </>
            ) : (
              <>
                <AlertTriangle className="w-3.5 h-3.5" />
                本机 GMX 未检出 PLUMED (可落盘或走 SSH/WSL)
              </>
            )}
          </span>
        )}
      </div>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(145px,1fr))] gap-2.5">
        <label className="space-y-1">
          <span className="gmx-label">Temperature (K)</span>
          <input type="number" value={props.tempK} onChange={(e) => props.onTempKChange(Number(e.target.value))} className="gmx-input font-mono" />
        </label>
        <label className="space-y-1">
          <span className="gmx-label">nsteps</span>
          <input type="number" value={props.nsteps} onChange={(e) => props.onNstepsChange(Number(e.target.value))} className="gmx-input font-mono" />
        </label>
        <label className="space-y-1">
          <span className="gmx-label">dt (ps)</span>
          <input type="number" step={0.001} value={props.dt} onChange={(e) => props.onDtChange(Number(e.target.value))} className="gmx-input font-mono" />
        </label>
        <label className="space-y-1">
          <span className="gmx-label">tau_t (ps)</span>
          <input type="number" step={0.05} value={props.tauT} onChange={(e) => props.onTauTChange(Number(e.target.value))} className="gmx-input font-mono" />
        </label>
        <label className="space-y-1">
          <span className="gmx-label">控温分组 (tc-grps)</span>
          <input value={props.tcGrps} onChange={(e) => props.onTcGrpsChange(e.target.value)} placeholder="System 或 Protein Non-Protein" className="gmx-input font-mono" />
        </label>
      </div>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-2.5">
        <label className="space-y-1">
          <span className="gmx-label">退火温度序列 (K)</span>
          <input value={props.annealTemps} onChange={(e) => props.onAnnealTempsChange(e.target.value)} className="gmx-input font-mono" />
        </label>
        <label className="space-y-1">
          <span className="gmx-label">退火时间节点 (ps)</span>
          <input value={props.annealTimes} onChange={(e) => props.onAnnealTimesChange(e.target.value)} className="gmx-input font-mono" />
        </label>
      </div>

      <div className="grid grid-cols-[repeat(auto-fit,minmax(135px,1fr))] gap-2.5 pt-2" style={{ borderTop: "1px solid var(--border-subtle)" }}>
        <label className="space-y-1">
          <span className="gmx-label">PLUMED 集体变量 (CV)</span>
          <select
            value={props.plumedCv}
            onChange={(e) => {
              const v = e.target.value;
              props.onPlumedCvChange(v);
              if (v === "TORSION" && props.plumedAtoms.split(",").length < 4) props.onPlumedAtomsChange("1,2,3,4");
              else if (v === "GYRATION" && !props.plumedAtoms.includes("-")) props.onPlumedAtomsChange("1-8");
            }}
            className="gmx-select font-mono"
          >
            <option value="DISTANCE">DISTANCE (双原子间距)</option>
            <option value="TORSION">TORSION (四原子二面角)</option>
            <option value="GYRATION">GYRATION (回转半径)</option>
            <option value="ANGLE">ANGLE (三原子键角)</option>
          </select>
        </label>
        <label className="space-y-1">
          <span className="gmx-label">ATOMS 原子序号</span>
          <input value={props.plumedAtoms} onChange={(e) => props.onPlumedAtomsChange(e.target.value)} placeholder="如 1,8 或 1-24" className="gmx-input font-mono" />
        </label>
        <label className="space-y-1">
          <span className="gmx-label">MetaD BiasFactor</span>
          <input type="number" step={1} value={props.plumedBiasfactor} onChange={(e) => props.onPlumedBiasfactorChange(Number(e.target.value))} className="gmx-input font-mono" />
        </label>
        <label className="space-y-1">
          <span className="gmx-label">MetaD Height / Sigma</span>
          <div className="flex gap-1">
            <input type="number" step={0.1} value={props.plumedHeight} onChange={(e) => props.onPlumedHeightChange(Number(e.target.value))} className="gmx-input font-mono" title="HEIGHT (kJ/mol)" />
            <input type="number" step={0.01} value={props.plumedSigma} onChange={(e) => props.onPlumedSigmaChange(Number(e.target.value))} className="gmx-input font-mono" title="SIGMA (nm / rad)" />
          </div>
        </label>
        <label className="space-y-1">
          <span className="gmx-label">ABF Grid [Min, Max, Bins]</span>
          <div className="flex gap-1">
            <input type="number" step={0.1} value={props.plumedMin} onChange={(e) => props.onPlumedMinChange(Number(e.target.value))} className="gmx-input font-mono" />
            <input type="number" step={0.1} value={props.plumedMax} onChange={(e) => props.onPlumedMaxChange(Number(e.target.value))} className="gmx-input font-mono" />
            <input type="number" min={10} value={props.plumedBins} onChange={(e) => props.onPlumedBinsChange(Number(e.target.value))} className="gmx-input font-mono" />
          </div>
        </label>
      </div>

      <div className="flex flex-wrap gap-2 pt-1">
        {SAMPLING_PRESET_BUTTONS.map((btn) => {
          const active = props.kind === btn.id;
          return (
            <button
              key={btn.id}
              type="button"
              onClick={() => props.onGenerate(btn.id)}
              className="gmx-btn gmx-btn-sm font-mono whitespace-nowrap"
              style={active ? { backgroundColor: "var(--accent-soft)", borderColor: "var(--accent)", color: "var(--accent)" } : undefined}
            >
              <Flame className="w-3 h-3" style={{ color: "var(--warn)" }} />
              {btn.label}
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <button type="button" onClick={props.onWriteToWorkspace} className="gmx-btn">
          <Save className="w-3.5 h-3.5" style={{ color: "var(--ok)" }} />
          写入工作区 ({targetFilenameForKind(props.kind)})
        </button>
        {props.onOpenInEditor && (
          <button type="button" onClick={props.onOpenInEditor} className="gmx-btn">
            <ExternalLink className="w-3.5 h-3.5" />
            在代码编辑器打开
          </button>
        )}
        {isPlumedKind && (
          <>
            <input value={props.gmxBin} onChange={(e) => props.onGmxBinChange(e.target.value)} className="gmx-input font-mono h-7 w-[110px]" title="GMX 可执行路径" />
            <input value={props.tprFile} onChange={(e) => props.onTprFileChange(e.target.value)} className="gmx-input font-mono h-7 w-[110px]" title="输入 .tpr" />
            <input value={props.deffnm} onChange={(e) => props.onDeffnmChange(e.target.value)} className="gmx-input font-mono h-7 w-[125px]" title="-deffnm 输出前缀" />
            <button type="button" onClick={props.onRunPlumedMdrun} className="gmx-btn gmx-btn-primary">
              <Play className="w-3.5 h-3.5" />
              运行 mdrun -plumed
            </button>
          </>
        )}
      </div>
    </div>
  );
}
