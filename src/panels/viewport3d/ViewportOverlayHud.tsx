import { Sparkles } from "lucide-react";
import type { Structure3DData, XtcTrajectorySummary } from "../../types/gromacs";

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
  onSeedDemoWorkspace?: () => void;
  onZCutRatioChange: (ratio: number) => void;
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
