import { describe, expect, it } from "vitest";
import {
  MCP_TOOLS_CATALOG,
  buildDiagnosticReportMarkdown,
  classifyDiffLineTone,
  formatTelemetrySummary,
  joinWorkspaceFile,
  pickDefaultLogFile,
  pickDefaultMdpFile,
} from "../mcpStudioHelpers";
import type { MdTelemetrySnapshot, WorkspaceOverview } from "../../../types/gromacs";

describe("mcpStudioHelpers", () => {
  it("exposes exact 22 unique documented MCP tools matching gmx-mcp", () => {
    expect(MCP_TOOLS_CATALOG).toHaveLength(22);
    const names = new Set(MCP_TOOLS_CATALOG.map((t) => t.name));
    expect(names.size).toBe(22);
    expect(names.has("list_gromacs_jobs")).toBe(true);
    expect(names.has("generate_scientific_report")).toBe(true);
    expect(names.has("audit_topology_and_qc_couplings")).toBe(true);
    expect(names.has("inspect_edr_energy")).toBe(true);
    expect(names.has("seed_demo_workspace")).toBe(true);
  });

  it("joins workspace paths respecting Windows and POSIX separators", () => {
    expect(joinWorkspaceFile("D:\\YDW\\run\\", "md.log")).toBe("D:\\YDW\\run\\md.log");
    expect(joinWorkspaceFile("/home/user/sim///", "npt.mdp")).toBe("/home/user/sim/npt.mdp");
  });

  it("picks default log and mdp files with deterministic fallbacks", () => {
    const partial = {
      log_files: ["em.log", "md.log"],
      mdp_files: ["equil.mdp", "prod.mdp"],
    } as unknown as WorkspaceOverview;
    expect(pickDefaultLogFile(partial)).toBe("md.log");
    expect(pickDefaultMdpFile(partial)).toBe("equil.mdp");

    const noMd = { log_files: ["nvt.log"], mdp_files: [] } as unknown as WorkspaceOverview;
    expect(pickDefaultLogFile(noMd)).toBe("nvt.log");
    expect(pickDefaultMdpFile(noMd)).toBe("npt.mdp");
    expect(pickDefaultLogFile(null)).toBe("md.log");
  });

  it("formats MD telemetry summary with and without alerts", () => {
    const snap = {
      file_path: "D:\\run\\md.log",
      file_size: 4096,
      read_from_offset: 0,
      next_offset: 4096,
      truncated: false,
      reset_detected: false,
      mode: "md",
      latest_step: 50000,
      latest_time_ps: 100.0,
      potential: null,
      kinetic: null,
      total_energy: null,
      temperature: 300.1,
      pressure: 1.02,
      density: 1012.4,
      volume: 125.6,
      fmax: null,
      performance_ns_per_day: 245.5,
      performance_hours_per_ns: null,
      eta_text: "00:12:00",
      lincs_warning_count: 2,
      has_non_finite: false,
      has_fatal_error: false,
      finished: false,
      converged: false,
      series: [],
      alerts: [
        {
          severity: "WARNING" as const,
          code: "LINCS",
          message: "2 LINCS warnings detected",
          recommendation: "Reduce timestep or check restraints",
        },
      ],
    } as MdTelemetrySnapshot;

    const withAlerts = formatTelemetrySummary(snap);
    expect(withAlerts).toContain("step=50000 time_ps=100");
    expect(withAlerts).toContain("- [WARNING] LINCS: 2 LINCS warnings detected");

    const emptyAlerts = formatTelemetrySummary({
      ...snap,
      latest_step: null,
      temperature: null,
      alerts: [],
    });
    expect(emptyAlerts).toContain("step=—");
    expect(emptyAlerts).toContain("Temp_K=—");
    expect(emptyAlerts).toContain("Alerts: none");
  });

  it("builds Markdown diagnostic report preferring aiResponse over pastedReply", () => {
    const md = buildDiagnosticReportMarkdown({
      timestampIso: "2026-12-31T20:00:00.000Z",
      targetBadge: "Linux SSH",
      isDesktopRuntime: true,
      readyPrompt: "### Context",
      aiResponse: "Use v-rescale thermostat.",
      pastedReply: "Fallback reply",
    });
    expect(md).toContain("# DynaMol-Studio AI 诊断报告");
    expect(md).toContain("Desktop Runtime");
    expect(md).toContain("Use v-rescale thermostat.");
    expect(md).not.toContain("Fallback reply");

    const fallbackMd = buildDiagnosticReportMarkdown({
      timestampIso: "2026-12-31T20:00:00.000Z",
      targetBadge: "Local",
      isDesktopRuntime: false,
      readyPrompt: "",
      aiResponse: "",
      pastedReply: "",
    });
    expect(fallbackMd).toContain("Browser Preview");
    expect(fallbackMd).toContain("（未生成）");
    expect(fallbackMd).toContain("（暂无）");
  });

  it("classifies unified diff line tones without misclassifying file headers", () => {
    expect(classifyDiffLineTone("+++ b/npt.mdp")).toBe("context");
    expect(classifyDiffLineTone("--- a/npt.mdp")).toBe("context");
    expect(classifyDiffLineTone("+tau-p = 2.0")).toBe("added");
    expect(classifyDiffLineTone("-tau-p = 0.5")).toBe("removed");
    expect(classifyDiffLineTone("@@ -12,4 +12,4 @@")).toBe("hunk");
    expect(classifyDiffLineTone(" ref-p = 1.0")).toBe("context");
  });
});
