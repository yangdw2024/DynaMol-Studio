import type { LogEntry } from "../../types/gromacs";

export type SubView = "live" | "monitor" | "jobs" | "diagnostics" | "manifest";
export type LogStreamFilter = "all" | "stdout" | "stderr" | "system";
export type DiagnosticSeverity = "fatal" | "error" | "warning";

export interface LogDiagnosticFinding {
  id: string;
  severity: DiagnosticSeverity;
  category: string;
  suggestion: string;
  line: string;
  timestamp: string;
}

export interface LogDiagnosticSummary {
  fatalCount: number;
  errorCount: number;
  warningCount: number;
  findings: LogDiagnosticFinding[];
}

export interface LiveThroughputInfo {
  nsPerDay: number | null;
  hourPerNs: number | null;
  latestStep: number | null;
  etaText: string | null;
}

export function formatElapsedDuration(totalSec: number): string {
  if (!Number.isFinite(totalSec) || totalSec <= 0) return "0s";
  const sec = Math.floor(totalSec);
  if (sec < 60) return `${sec}s`;
  const hours = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const remSec = sec % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return hours > 0 ? `${pad(hours)}:${pad(mins)}:${pad(remSec)}` : `${pad(mins)}:${pad(remSec)}`;
}

const ERROR_LIKE_RE =
  /\b(fatal error|lincs warning|too many lincs warnings|segmentation fault|out of memory|oom-killer|cannot allocate memory|cudaerrormemoryallocation|command failed|can not be settled)\b|(?:\berror:)/i;

export function isErrorLikeLog(entry: LogEntry): boolean {
  return entry.stream === "stderr" || ERROR_LIKE_RE.test(entry.text);
}

export function filterTerminalLogs(
  logs: LogEntry[],
  streamFilter: LogStreamFilter,
  query: string,
  errorsOnly: boolean
): LogEntry[] {
  const needle = query.trim().toLowerCase();
  return logs.filter((entry) => {
    if (streamFilter !== "all" && entry.stream !== streamFilter) return false;
    if (errorsOnly && !isErrorLikeLog(entry)) return false;
    if (needle.length > 0 && !`${entry.timestamp} ${entry.text}`.toLowerCase().includes(needle)) {
      return false;
    }
    return true;
  });
}

const PERF_TABLE_RE = /Performance:\s+([0-9]+(?:\.[0-9]+)?)\s+([0-9]+(?:\.[0-9]+)?)/i;
const NS_PER_DAY_RE = /([0-9]+(?:\.[0-9]+)?)\s*ns\/day/i;
const STEP_RE = /\bstep\s+([0-9]+)\b/i;
const ETA_RE =
  /(?:remaining wall clock time:\s*([0-9]+(?:\.[0-9]+)?\s*s|[0-9]+:[0-9]{2}(?::[0-9]{2})?)|will finish\s+([^,\n]+))/i;

export function extractLiveThroughput(
  logs: LogEntry[],
  fallbackStep: number | null = null
): LiveThroughputInfo {
  let nsPerDay: number | null = null;
  let hourPerNs: number | null = null;
  let latestStep: number | null =
    typeof fallbackStep === "number" && Number.isFinite(fallbackStep) ? fallbackStep : null;
  let etaText: string | null = null;

  for (let i = logs.length - 1; i >= 0; i -= 1) {
    const text = logs[i].text;
    if (nsPerDay === null) {
      const perfMatch = PERF_TABLE_RE.exec(text);
      if (perfMatch) {
        const parsedNs = Number.parseFloat(perfMatch[1]);
        const parsedHr = Number.parseFloat(perfMatch[2]);
        if (Number.isFinite(parsedNs) && parsedNs > 0) {
          nsPerDay = parsedNs;
        }
        if (Number.isFinite(parsedHr) && parsedHr > 0) {
          hourPerNs = parsedHr;
        }
      } else {
        const nsMatch = NS_PER_DAY_RE.exec(text);
        if (nsMatch) {
          const parsedNs = Number.parseFloat(nsMatch[1]);
          if (Number.isFinite(parsedNs) && parsedNs > 0) {
            nsPerDay = parsedNs;
            hourPerNs = Number((24 / parsedNs).toFixed(3));
          }
        }
      }
    }

    if (latestStep === null) {
      const stepMatch = STEP_RE.exec(text);
      if (stepMatch) {
        const parsedStep = Number.parseInt(stepMatch[1], 10);
        if (Number.isFinite(parsedStep)) {
          latestStep = parsedStep;
        }
      }
    }

    if (etaText === null) {
      const etaMatch = ETA_RE.exec(text);
      if (etaMatch) {
        etaText = (etaMatch[1] || etaMatch[2] || "").trim() || null;
      }
    }

    if (nsPerDay !== null && latestStep !== null && etaText !== null) {
      break;
    }
  }

  return { nsPerDay, hourPerNs, latestStep, etaText };
}

interface DiagnosticRule {
  id: string;
  severity: DiagnosticSeverity;
  category: string;
  pattern: RegExp;
  suggestion: string;
}

const DIAGNOSTIC_RULES: DiagnosticRule[] = [
  {
    id: "lincs-blowup",
    severity: "fatal",
    category: "LINCS / SETTLE 约束失稳",
    pattern: /(?:too many lincs warnings|lincs warning|can not be settled|settle)/i,
    suggestion:
      "建议减小时间步长 (dt=0.001 ps)、检查能量最小化 Fmax 是否收敛 (<1000 kJ/mol/nm)，或排查配体/残基拓扑原子重叠。",
  },
  {
    id: "numerical-nan",
    severity: "fatal",
    category: "数值发散 (NaN / Inf / 域分解异常)",
    pattern: /(?:\bnan\b|particles communicated to pme rank|domain decomposition|box was exploding)/i,
    suggestion:
      "体系原子受力发散或盒子失稳，建议回退检查初始 .gro 坐标、周期性边界条件与弱耦合预平衡。",
  },
  {
    id: "gmx-fatal",
    severity: "fatal",
    category: "GROMACS Fatal Error",
    pattern: /fatal error:/i,
    suggestion:
      "请核查上方 Fatal error 提示行；若涉及 .mdp 参数或拓扑不匹配，可先运行 MDP Doctor 与拓扑体检。",
  },
  {
    id: "memory-oom",
    severity: "error",
    category: "内存 / GPU 显存不足 (OOM)",
    pattern: /(?:out of memory|cudaerrormemoryallocation|cannot allocate memory|oom-killer)/i,
    suggestion:
      "建议降低并发任务数或 PME/GPU 负载，并检查本机或远端节点可用显存与内存。",
  },
  {
    id: "gmx-warning",
    severity: "warning",
    category: "GROMACS 告警 (-maxwarn 核查)",
    pattern: /(?:\bwarning\s+\d+|there (?:was|were) \d+ warning)/i,
    suggestion:
      "当前默认执行 -maxwarn 0 零告警防线；请确认告警物理意义后再决定是否修正参数或审计放行。",
  },
];

export function summarizeLogDiagnostics(
  logs: LogEntry[],
  maxFindings = 6
): LogDiagnosticSummary {
  const limit = Math.max(1, Math.min(20, Math.floor(maxFindings)));
  let fatalCount = 0;
  let errorCount = 0;
  let warningCount = 0;
  const seenRuleIds = new Set<string>();
  const findings: LogDiagnosticFinding[] = [];

  for (let i = logs.length - 1; i >= 0; i -= 1) {
    const entry = logs[i];
    for (const rule of DIAGNOSTIC_RULES) {
      if (!rule.pattern.test(entry.text)) continue;
      if (rule.severity === "fatal") fatalCount += 1;
      else if (rule.severity === "error") errorCount += 1;
      else warningCount += 1;

      if (!seenRuleIds.has(rule.id) && findings.length < limit) {
        seenRuleIds.add(rule.id);
        findings.push({
          id: rule.id,
          severity: rule.severity,
          category: rule.category,
          suggestion: rule.suggestion,
          line: entry.text.slice(0, 220),
          timestamp: entry.timestamp,
        });
      }
      break;
    }
  }

  return { fatalCount, errorCount, warningCount, findings };
}

export function formatLogsForExport(logs: LogEntry[]): string {
  return logs
    .map((l) => `[${l.timestamp}] [${l.stream.toUpperCase()}] ${l.text}`)
    .join("\n");
}

export function classifyJobStatusStyle(status: string): {
  backgroundColor: string;
  color: string;
} {
  if (status === "succeeded") {
    return { backgroundColor: "var(--ok-soft)", color: "var(--ok)" };
  }
  if (status === "running") {
    return { backgroundColor: "var(--accent-soft)", color: "var(--accent)" };
  }
  return { backgroundColor: "var(--danger-soft)", color: "var(--danger)" };
}
