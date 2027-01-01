import { describe, expect, it } from "vitest";
import type { LogEntry } from "../../../types/gromacs";
import {
  classifyJobStatusStyle,
  extractLiveThroughput,
  filterTerminalLogs,
  formatElapsedDuration,
  formatLogsForExport,
  isErrorLikeLog,
  summarizeLogDiagnostics,
} from "../terminalJobsHelpers";

const SAMPLE_LOGS: LogEntry[] = [
  { id: "1", timestamp: "10:00:01", stream: "system", text: "Launching gmx mdrun -deffnm md" },
  {
    id: "2",
    timestamp: "10:00:05",
    stream: "stdout",
    text: "step 12500, remaining wall clock time: 0:12:34",
  },
  {
    id: "3",
    timestamp: "10:00:10",
    stream: "stdout",
    text: "Performance:      142.850        0.168",
  },
  {
    id: "4",
    timestamp: "10:00:15",
    stream: "stderr",
    text: "WARNING 1 [file md.mdp]: Berendsen pressure coupling is deprecated",
  },
  {
    id: "5",
    timestamp: "10:00:20",
    stream: "stderr",
    text: "Fatal error: Too many LINCS warnings (1001)",
  },
];

describe("terminalJobsHelpers", () => {
  it("formats elapsed seconds into compact s / mm:ss / hh:mm:ss", () => {
    expect(formatElapsedDuration(-5)).toBe("0s");
    expect(formatElapsedDuration(Number.NaN)).toBe("0s");
    expect(formatElapsedDuration(42)).toBe("42s");
    expect(formatElapsedDuration(125)).toBe("02:05");
    expect(formatElapsedDuration(3661)).toBe("01:01:01");
  });

  it("detects error-like logs from stderr or error keywords on stdout", () => {
    expect(isErrorLikeLog(SAMPLE_LOGS[0])).toBe(false);
    expect(isErrorLikeLog(SAMPLE_LOGS[3])).toBe(true);
    expect(
      isErrorLikeLog({
        id: "x",
        timestamp: "10:01:00",
        stream: "stdout",
        text: "Fatal error: atom count mismatch",
      })
    ).toBe(true);
  });

  it("filters logs by stream, keyword query, and errorsOnly toggle", () => {
    expect(filterTerminalLogs(SAMPLE_LOGS, "all", "", false)).toHaveLength(5);
    expect(filterTerminalLogs(SAMPLE_LOGS, "stdout", "", false)).toHaveLength(2);
    expect(filterTerminalLogs(SAMPLE_LOGS, "all", "performance", false)).toHaveLength(1);
    expect(filterTerminalLogs(SAMPLE_LOGS, "all", "", true)).toHaveLength(2);
    expect(filterTerminalLogs(SAMPLE_LOGS, "stderr", "lincs", true)).toHaveLength(1);
  });

  it("extracts latest ns/day, hour/ns, step, and ETA from mdrun logs", () => {
    const info = extractLiveThroughput(SAMPLE_LOGS);
    expect(info.nsPerDay).toBeCloseTo(142.85, 3);
    expect(info.hourPerNs).toBeCloseTo(0.168, 3);
    expect(info.latestStep).toBe(12500);
    expect(info.etaText).toBe("0:12:34");
  });

  it("supports inline ns/day format and fallbackStep when log lacks step", () => {
    const info = extractLiveThroughput(
      [
        {
          id: "a",
          timestamp: "11:00:00",
          stream: "stdout",
          text: "Throughput steady at 96.0 ns/day, will finish Fri Jan 01 15:30:00",
        },
      ],
      8000
    );
    expect(info.nsPerDay).toBe(96);
    expect(info.hourPerNs).toBeCloseTo(0.25, 3);
    expect(info.latestStep).toBe(8000);
    expect(info.etaText).toBe("Fri Jan 01 15:30:00");
  });

  it("summarizes GROMACS fatal/LINCS/NaN/OOM/warning diagnostics without duplicates", () => {
    const extra: LogEntry[] = [
      ...SAMPLE_LOGS,
      {
        id: "6",
        timestamp: "10:00:25",
        stream: "stderr",
        text: "Step 12600: LINCS warning on bond 12-13",
      },
      {
        id: "7",
        timestamp: "10:00:26",
        stream: "stderr",
        text: "cudaErrorMemoryAllocation: out of memory on device 0",
      },
    ];
    const summary = summarizeLogDiagnostics(extra);
    expect(summary.fatalCount).toBe(2);
    expect(summary.errorCount).toBe(1);
    expect(summary.warningCount).toBe(1);
    const ids = summary.findings.map((f) => f.id);
    expect(ids).toContain("lincs-blowup");
    expect(ids).toContain("memory-oom");
    expect(ids).toContain("gmx-warning");
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("returns zero findings on clean simulation logs", () => {
    const clean = summarizeLogDiagnostics(SAMPLE_LOGS.slice(0, 3));
    expect(clean.fatalCount).toBe(0);
    expect(clean.errorCount).toBe(0);
    expect(clean.warningCount).toBe(0);
    expect(clean.findings).toEqual([]);
  });

  it("formats exported logs with stream tags and classifies job styles", () => {
    const exported = formatLogsForExport(SAMPLE_LOGS.slice(0, 2));
    expect(exported).toContain("[10:00:01] [SYSTEM] Launching gmx mdrun -deffnm md");
    expect(exported).toContain("[10:00:05] [STDOUT] step 12500");

    expect(classifyJobStatusStyle("succeeded").color).toBe("var(--ok)");
    expect(classifyJobStatusStyle("running").color).toBe("var(--accent)");
    expect(classifyJobStatusStyle("failed").color).toBe("var(--danger)");
  });
});
