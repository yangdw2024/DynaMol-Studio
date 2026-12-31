import { useCallback, useEffect, useRef, useState } from "react";
import type { CommandSpec, ExecutionTarget } from "../types/gromacs";
import {
  cancelJob,
  getJobStatus,
  hasNativeBackend,
  isTauriRuntime,
  submitJob,
  type JobSnapshot,
} from "../services/tauriBridge";
import type { PanelId } from "./dockPresets";
import {
  formatDryRunCommandLine,
  formatJobCancelMessage,
  isTerminalJobStatus,
} from "./studioContext";

interface UseStudioJobsArgs {
  workDir: string;
  target: ExecutionTarget;
  appendLog: (stream: "stdout" | "stderr" | "system", text: string) => void;
  refreshWorkspace: () => Promise<void>;
  openOrFocusPanel: (id: PanelId, opts?: { floating?: boolean }) => void;
}

export function useStudioJobs({
  workDir,
  target,
  appendLog,
  refreshWorkspace,
  openOrFocusPanel,
}: UseStudioJobsArgs) {
  const [nativeReady, setNativeReady] = useState<boolean>(() =>
    isTauriRuntime()
  );
  const [jobId, setJobId] = useState<string | null>(null);
  const [job, setJob] = useState<JobSnapshot | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [dryRunCommands, setDryRunCommands] = useState<CommandSpec[]>([]);
  const submitting = useRef(false);

  useEffect(() => {
    hasNativeBackend()
      .then(setNativeReady)
      .catch(() => setNativeReady(isTauriRuntime()));
  }, []);

  useEffect(() => {
    if (!jobId || !nativeReady) return;
    let alive = true;
    let seenSeq = 0;

    const poll = async () => {
      try {
        const snap = await getJobStatus(jobId);
        if (!alive) return;
        setJob(snap);
        for (const entry of snap.log_tail) {
          if (entry.sequence > seenSeq) {
            seenSeq = entry.sequence;
            appendLog(entry.stream, entry.text);
          }
        }
        if (isTerminalJobStatus(snap.status)) {
          setIsRunning(false);
          appendLog(
            snap.status === "succeeded" ? "system" : "stderr",
            `作业 ${snap.id.slice(0, 8)} 结束 [${snap.status}] exit=${snap.exit_code ?? "—"}`
          );
          refreshWorkspace();
          return;
        }
      } catch (err) {
        if (alive) {
          appendLog("stderr", `查询作业状态失败: ${err}`);
          setIsRunning(false);
        }
        return;
      }
      if (alive) setTimeout(poll, 450);
    };

    poll();
    return () => {
      alive = false;
    };
  }, [jobId, nativeReady, appendLog, refreshWorkspace]);

  const handleDryRun = useCallback(
    (cmds: CommandSpec[]) => {
      setDryRunCommands(cmds);
      openOrFocusPanel("terminal");
      appendLog(
        "system",
        `=== Dry-Run 预览 (${cmds.length} 步，已同步至「脚本与 SLURM」面板) ===`
      );
      cmds.forEach((c, idx) => {
        appendLog("stdout", formatDryRunCommandLine(c, idx));
      });
    },
    [appendLog, openOrFocusPanel]
  );

  const handleExecuteCommands = useCallback(
    async (cmds: CommandSpec[]) => {
      if (cmds.length === 0) return;
      openOrFocusPanel("terminal");
      const okBackend = await hasNativeBackend();
      if (!okBackend) {
        appendLog(
          "stderr",
          "当前为纯浏览器静态预览模式，无法直接拉起本机进程；请在 Tauri 桌面端或 gmx-studio-daemon 下执行计算。"
        );
        handleDryRun(cmds);
        return;
      }
      if (submitting.current || isRunning) {
        appendLog("stderr", "当前已有作业正在运行，请先等待完成或点击停止。");
        return;
      }
      submitting.current = true;
      try {
        setIsRunning(true);
        const id = await submitJob(target, workDir, cmds);
        setJobId(id);
        appendLog("system", `已提交后台作业 ${id.slice(0, 8)} (${cmds.length} 步)`);
      } catch (err) {
        setIsRunning(false);
        appendLog("stderr", `提交作业失败: ${err}`);
      } finally {
        submitting.current = false;
      }
    },
    [isRunning, target, workDir, appendLog, handleDryRun, openOrFocusPanel]
  );

  const handleStopActiveJob = useCallback(async () => {
    if (!jobId) return;
    try {
      await cancelJob(jobId);
      appendLog("system", formatJobCancelMessage(jobId, target));
    } catch (err) {
      appendLog("stderr", `终止失败: ${err}`);
    }
  }, [jobId, target, appendLog]);

  return {
    job,
    isRunning,
    dryRunCommands,
    handleDryRun,
    handleExecuteCommands,
    handleStopActiveJob,
  };
}
