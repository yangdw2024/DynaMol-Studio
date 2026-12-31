import {
  ChevronLeft,
  ChevronRight,
  Film,
  FolderOpen,
  Pause,
  Play,
} from "lucide-react";
import type { XtcTrajectorySummary } from "../../types/gromacs";
import { pickFile } from "../../services/tauriBridge";

export interface TrajectoryPlayerBarProps {
  workDir: string;
  activeXtcFile: string;
  availableXtcs: string[];
  xtcSession: XtcTrajectorySummary | null;
  isPlaying: boolean;
  frameIdx: number;
  currentTimePs: number;
  playSpeed: number;
  frameStride: number;
  unwrapPbc: boolean;
  onActiveXtcFileChange: (file: string) => void;
  onTogglePlay: () => void;
  onPrevFrame: () => void;
  onNextFrame: () => void;
  onScrub: (idx: number) => void;
  onPlaySpeedChange: (speed: number) => void;
  onFrameStrideChange: (stride: number) => void;
  onUnwrapChange: (unwrap: boolean) => void;
}

/** Bottom XTC/DMTJ binary trajectory streaming player bar. */
export function TrajectoryPlayerBar(props: TrajectoryPlayerBarProps) {
  const { xtcSession } = props;

  const handlePickExternalXtc = async () => {
    const picked = await pickFile({
      initialPath: props.workDir,
      filterName: "GROMACS XTC / DynaMol DMTJ Trajectory",
      extensions: ["xtc", "dmtj"],
    });
    if (picked) props.onActiveXtcFileChange(picked);
  };
  return (
    <div
      className="px-3 py-1.5 flex flex-wrap items-center gap-2 text-[11px] shrink-0"
      style={{
        borderTop: "1px solid var(--border-subtle)",
        backgroundColor: "var(--bg-panel)",
      }}
    >
      <Film className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--accent)" }} />
      <select
        value={props.activeXtcFile}
        onChange={(e) => props.onActiveXtcFileChange(e.target.value)}
        className="gmx-select h-6 w-[155px] font-mono text-[11px]"
        title="选择工作区 .xtc 或 DynaMol 变原子数 .dmtj 压缩轨迹（Rust 随机跳帧二进制流式解码）"
      >
        <option value="">静态结构 (无 .xtc/.dmtj)</option>
        {props.availableXtcs.map((f) => (
          <option key={f} value={f}>
            {f}
          </option>
        ))}
        {props.activeXtcFile && !props.availableXtcs.includes(props.activeXtcFile) && (
          <option value={props.activeXtcFile}>{props.activeXtcFile.split(/[/\\]/).pop()}</option>
        )}
      </select>
      <button
        type="button"
        onClick={() => void handlePickExternalXtc()}
        className="gmx-btn gmx-btn-sm px-1.5 h-6"
        title="加载外部 .xtc 二进制轨迹文件"
      >
        <FolderOpen className="w-3 h-3" />
      </button>

      {xtcSession && xtcSession.total_frames > 0 ? (
        <>
          <button
            type="button"
            onClick={props.onTogglePlay}
            className="gmx-btn gmx-btn-sm gmx-btn-primary h-6 px-2"
            title={props.isPlaying ? "暂停轨迹播放" : "流式播放 .xtc 轨迹"}
          >
            {props.isPlaying ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
            <span>{props.isPlaying ? "暂停" : "播放"}</span>
          </button>
          <button
            type="button"
            onClick={props.onPrevFrame}
            className="gmx-btn gmx-btn-sm px-1.5 h-6"
            title="上一帧"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={props.onNextFrame}
            className="gmx-btn gmx-btn-sm px-1.5 h-6"
            title="下一帧"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>

          <input
            type="range"
            min={0}
            max={Math.max(0, xtcSession.total_frames - 1)}
            value={props.frameIdx}
            onChange={(e) => props.onScrub(Number(e.target.value))}
            className="flex-1 min-w-[110px]"
          />

          <span className="font-mono shrink-0" style={{ color: "var(--text-primary)" }}>
            帧 {props.frameIdx + 1}/{xtcSession.total_frames} · {props.currentTimePs.toFixed(1)} ps
          </span>

          <select
            value={props.playSpeed}
            onChange={(e) => props.onPlaySpeedChange(Number(e.target.value))}
            className="gmx-select gmx-select-inline h-6 font-mono text-[11px]"
            title="播放倍速"
          >
            <option value={0.5}>0.5x</option>
            <option value={1}>1x</option>
            <option value={2}>2x</option>
            <option value={4}>4x</option>
          </select>

          <select
            value={props.frameStride}
            onChange={(e) => props.onFrameStrideChange(Number(e.target.value))}
            className="gmx-select gmx-select-inline h-6 font-mono text-[11px]"
            title="跳帧步长 (Stride)"
          >
            <option value={1}>步长 1</option>
            <option value={2}>步长 2</option>
            <option value={5}>步长 5</option>
            <option value={10}>步长 10</option>
          </select>

          <label
            className="inline-flex items-center gap-1 cursor-pointer select-none font-mono"
            style={{ color: props.unwrapPbc ? "var(--accent)" : "var(--text-secondary)" }}
            title="在 Rust 解码侧对分子内跨边界断裂键做实时最小镜像解缠"
          >
            <input
              type="checkbox"
              checked={props.unwrapPbc}
              onChange={(e) => props.onUnwrapChange(e.target.checked)}
            />
            PBC解缠
          </label>
        </>
      ) : (
        <span className="font-mono" style={{ color: "var(--text-muted)" }}>
          选择同原子数 .xtc 即可启用零内存膨胀二进制随机跳帧流式播放
        </span>
      )}
    </div>
  );
}
