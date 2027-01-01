import { describe, expect, it } from "vitest";
import type { MdTelemetrySnapshot, TelemetryPoint, WorkspaceOverview } from "../../../types/gromacs";
import {
  buildLiveTrendChartOption,
  buildLocalLogPath,
  buildRemoteLogPath,
  deriveResumeDeffnm,
  extractMetricSeriesData,
  fmtVal,
  getAvailableTelemetryFiles,
  MAX_WINDOW_POINTS,
  mergeTelemetryWindow,
  pickDefaultTelemetryLog,
  summarizeMonitorHealth,
} from "../liveMonitorHelpers";

function makePoint(time_ps: number, temperature: number | null = 300): TelemetryPoint {
  return {
    time_ps,
    step: Math.round(time_ps * 500),
    potential: -12000,
    kinetic: 2500,
    total_energy: -9500,
    temperature,
    pressure: 1.0,
    density: 1015,
    volume: 125,
  };
}

function makeSnapshot(overrides: Partial<MdTelemetrySnapshot> = {}): MdTelemetrySnapshot {
  return {
    file_path: "md.log",
    file_size: 1024,
    read_from_offset: 0,
    next_offset: 512,
    truncated: false,
    reset_detected: false,
    mode: "NPT",
    latest_step: 1000,
    latest_time_ps: 2.0,
    potential: -12000,
    kinetic: 2500,
    total_energy: -9500,
    temperature: 300.1,
    pressure: 1.05,
    volume: 125.0,
    density: 1015.2,
    fmax: null,
    performance_ns_per_day: 85.4,
    performance_hours_per_ns: 0.28,
    eta_text: "00:12:00",
    lincs_warning_count: 0,
    has_non_finite: false,
    has_fatal_error: false,
    finished: false,
    converged: null,
    series: [],
    alerts: [],
    ...overrides,
  };
}

describe("liveMonitorHelpers", () => {
  it("formats finite, scientific, and missing numeric telemetry values", () => {
    expect(fmtVal(null)).toBe("—");
    expect(fmtVal(undefined)).toBe("—");
    expect(fmtVal(Number.NaN)).toBe("—");
    expect(fmtVal(300.456, 1)).toBe("300.5");
    expect(fmtVal(-125000, 1)).toBe("-1.25e+5");
  });

  it("prioritizes DynaMol telemetry.jsonl over md.log and falls back safely", () => {
    const overview: WorkspaceOverview = {
      workspace_dir: "/tmp/md",
      exists: true,
      pdb_files: [],
      gro_files: [],
      top_files: [],
      itp_files: [],
      mdp_files: [],
      tpr_files: [],
      xtc_files: [],
      edr_files: [],
      ndx_files: [],
      xvg_files: [],
      jsonl_files: ["outputs/telemetry.jsonl"],
      log_files: ["npt.log", "md.log"],
      next_sa_loop: 1,
      last_completed_sa_loop: null,
    };
    const files = getAvailableTelemetryFiles(overview);
    expect(files).toEqual(["outputs/telemetry.jsonl", "npt.log", "md.log"]);
    expect(pickDefaultTelemetryLog(files)).toBe("outputs/telemetry.jsonl");
    expect(pickDefaultTelemetryLog(["npt.log", "md.log"])).toBe("md.log");
    expect(getAvailableTelemetryFiles(null)).toEqual(["md.log"]);
  });

  it("joins local and remote log paths cleanly across separators", () => {
    expect(buildLocalLogPath("D:\\sim\\run1\\", "\\md.log")).toBe("D:\\sim\\run1\\md.log");
    expect(buildLocalLogPath("/work/run1///", "/outputs/telemetry.jsonl")).toBe(
      "/work/run1/outputs/telemetry.jsonl"
    );
    expect(buildRemoteLogPath("/scratch/opv///", "/md.log")).toBe("/scratch/opv/md.log");
  });

  it("merges sliding telemetry windows and enforces MAX_WINDOW_POINTS cap", () => {
    const initial = Array.from({ length: 200 }, (_, i) => makePoint(i));
    const incoming = Array.from({ length: 80 }, (_, i) => makePoint(200 + i));
    const merged = mergeTelemetryWindow(initial, incoming, false);
    expect(merged.length).toBe(MAX_WINDOW_POINTS);
    expect(merged[0].time_ps).toBe(40);
    expect(merged[merged.length - 1].time_ps).toBe(279);

    expect(mergeTelemetryWindow(initial, [], false)).toBe(initial);
    const reset = mergeTelemetryWindow(initial, [makePoint(0.5)], true);
    expect(reset).toHaveLength(1);
    expect(reset[0].time_ps).toBe(0.5);
  });

  it("classifies CRITICAL, WARNING, finished, and healthy monitor states", () => {
    const crit = summarizeMonitorHealth(
      makeSnapshot({
        alerts: [{ severity: "CRITICAL", code: "NAN", message: "NaN energy", recommendation: "Stop" }],
      })
    );
    expect(crit.healthLabel).toBe("CRITICAL");
    expect(crit.healthColor).toBe("var(--danger)");
    expect(crit.criticalAlerts).toHaveLength(1);

    const warn = summarizeMonitorHealth(
      makeSnapshot({
        alerts: [{ severity: "WARNING", code: "LINCS", message: "LINCS warning", recommendation: "Check" }],
      })
    );
    expect(warn.healthLabel).toBe("WARNING");
    expect(warn.healthColor).toBe("var(--warn)");

    const done = summarizeMonitorHealth(makeSnapshot({ finished: true }));
    expect(done.healthLabel).toBe("已完成(待验证)");
    expect(done.healthColor).toBe("var(--ok)");

    const ok = summarizeMonitorHealth(makeSnapshot());
    expect(ok.healthLabel).toBe("健康");
  });

  it("filters non-finite metric points without shifting timestamps", () => {
    const pts = [makePoint(0, 300), makePoint(1, null), makePoint(2, Number.POSITIVE_INFINITY), makePoint(3, 305)];
    expect(extractMetricSeriesData(pts, "temperature")).toEqual([
      [0, 300],
      [3, 305],
    ]);
  });

  it("builds ECharts trend options for ACS white background and hides symbols above 40 points", () => {
    const dense = Array.from({ length: 50 }, (_, i) => makePoint(i, 300 + i * 0.1));
    const opt = buildLiveTrendChartOption({
      points: dense,
      metric: "temperature",
      chartWhiteBg: true,
      textColor: "#0f172a",
      splitColor: "#cbd5e1",
    });
    expect(opt.backgroundColor).toBe("#ffffff");
    expect(opt.yAxis.name).toBe("K");
    expect(opt.series[0].showSymbol).toBe(false);
    expect(opt.series[0].data).toHaveLength(50);
  });

  it("derives resume deffnm cleanly from log filenames", () => {
    expect(deriveResumeDeffnm("npt_eq.log")).toBe("npt_eq");
    expect(deriveResumeDeffnm("MD_PROD.LOG")).toBe("MD_PROD");
    expect(deriveResumeDeffnm("   ")).toBe("md");
  });
});
