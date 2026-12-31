import { createContext, useContext } from "react";
import type {
  CommandSpec,
  ExecutionTarget,
  Language,
  LogEntry,
  ThemeMode,
  WorkspaceOverview,
} from "../types/gromacs";
import type { JobSnapshot } from "../services/tauriBridge";
import type { PanelId } from "./dockPresets";
import { THEME_OPTIONS } from "../utils/appearance";

export interface StudioContextValue {
  lang: Language;
  theme: ThemeMode;
  workDir: string;
  overview: WorkspaceOverview | null;
  target: ExecutionTarget;
  targetBadge: string;
  logs: LogEntry[];
  activeJob: JobSnapshot | null;
  isRunning: boolean;
  activeStructureFile: string;
  activeEditorFile: string;
  activeXvgRequest: { file: string; nonce: number } | null;
  dryRunCommands: CommandSpec[];
  setActiveStructureFile: (f: string) => void;
  setActiveEditorFile: (f: string) => void;
  appendLog: (stream: "stdout" | "stderr" | "system", text: string) => void;
  clearLogs: () => void;
  refreshWorkspace: () => Promise<void>;
  handleSeedDemoWorkspace: () => Promise<void>;
  handlePickFolder: () => Promise<void>;
  handleDryRun: (cmds: CommandSpec[]) => void;
  handleExecuteCommands: (cmds: CommandSpec[]) => Promise<void>;
  handleStopActiveJob: () => Promise<void>;
  requestMaxwarnAudit: (maxwarn: number, onApproved: () => void) => void;
  openOrFocusPanel: (id: PanelId, opts?: { floating?: boolean }) => void;
  openStructureIn3D: (file: string) => void;
  openXvgInCanvas: (file: string) => void;
  openFileInEditor: (file: string) => void;
}

export const StudioContext = createContext<StudioContextValue | null>(null);

export function useStudio(): StudioContextValue {
  const ctx = useContext(StudioContext);
  if (!ctx) throw new Error("StudioContext missing");
  return ctx;
}

export function formatTargetBadge(target: ExecutionTarget): string {
  if (target.type === "Local") return "Local Windows";
  if (target.type === "Wsl2") return `WSL2 · ${target.distro}`;
  const sched =
    target.scheduler && target.scheduler !== "direct"
      ? ` (${target.scheduler})`
      : "";
  return `SSH · ${target.username}@${target.host}${sched}`;
}

export function formatDryRunCommandLine(cmd: CommandSpec, index: number): string {
  const stdinPrefix = cmd.stdin ? `echo "${cmd.stdin.trim()}" | ` : "";
  const argsPart = cmd.args.length > 0 ? ` ${cmd.args.join(" ")}` : "";
  return `[${index + 1}] ${stdinPrefix}${cmd.program}${argsPart}`;
}

export function isTerminalJobStatus(status: string): boolean {
  return (
    status === "succeeded" ||
    status === "failed" ||
    status === "cancelled" ||
    status === "connection_lost"
  );
}

export function formatJobCancelMessage(
  jobId: string,
  target: ExecutionTarget
): string {
  const shortId = jobId.slice(0, 8);
  if (
    target.type === "LinuxSsh" &&
    (!target.scheduler || target.scheduler === "direct")
  ) {
    return `已终止本地 SSH 代理 (${shortId})；请登录远端主机确认脱离会话子进程是否仍在运行。`;
  }
  if (target.type === "Wsl2") {
    return `已终止本地 WSL 代理 (${shortId})；请核查 WSL 会话内子进程状态。`;
  }
  return `已发送终止信号至作业 ${shortId}`;
}

export interface FloatingPanelBounds {
  width: number;
  height: number;
  x: number;
  y: number;
}

export function computeFloatingBounds(
  viewportWidth: number,
  viewportHeight: number,
  opts?: {
    maxWidth?: number;
    maxHeight?: number;
    widthRatio?: number;
    heightRatio?: number;
    xRatio?: number;
    yRatio?: number;
  }
): FloatingPanelBounds {
  const vw = Math.max(320, viewportWidth);
  const vh = Math.max(240, viewportHeight);
  const maxWidth = opts?.maxWidth ?? 940;
  const maxHeight = opts?.maxHeight ?? 680;
  const widthRatio = opts?.widthRatio ?? 0.7;
  const heightRatio = opts?.heightRatio ?? 0.75;
  const xRatio = opts?.xRatio ?? 0.15;
  const yRatio = opts?.yRatio ?? 0.12;
  return {
    width: Math.min(maxWidth, Math.round(vw * widthRatio)),
    height: Math.min(maxHeight, Math.round(vh * heightRatio)),
    x: Math.round(vw * xRatio),
    y: Math.round(vh * yRatio),
  };
}

export function getNextThemeId(current: ThemeMode): ThemeMode {
  const idx = THEME_OPTIONS.findIndex((item) => item.id === current);
  if (idx < 0) return THEME_OPTIONS[0].id;
  return THEME_OPTIONS[(idx + 1) % THEME_OPTIONS.length].id;
}
