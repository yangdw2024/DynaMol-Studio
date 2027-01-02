import { describe, expect, it } from "vitest";
import type { TelemetryPoint } from "../../../types/gromacs";
import {
  buildEquilibrationMarkdownReport,
  computeBlockSem,
  computeDriftPerNs,
  evaluateEquilibrationQc,
} from "../equilibrationQc";

function makeSteadyTrajectory(n = 16): TelemetryPoint[] {
  const pts: TelemetryPoint[] = [];
  for (let i = 0; i < n; i++) {
    const jitter = i % 2 === 0 ? 0.4 : -0.4;
    pts.push({
      step: i * 500,
      time_ps: i * 100,
      temperature: 300.0 + jitter,
      potential: -450000 + jitter * 120,
      kinetic: 95000 + jitter * 40,
      total_energy: -355000 + jitter * 160,
      pressure: 1.0 + jitter * 40,
      density: 1012.0 + jitter * 0.5,
      volume: 420.0 + jitter * 0.2,
    });
  }
  return pts;
}

describe("equilibrationQc", () => {
  it("classifies a steady equilibrated NPT trajectory as converged", () => {
    const report = evaluateEquilibrationQc(makeSteadyTrajectory(16), 300);
    expect(report.overallVerdict).toBe("converged");
    expect(report.evaluatedCount).toBe(5);
    expect(report.passCount).toBe(5);
    expect(report.failCount).toBe(0);
    expect(report.timeSpanPs).toBe(1500);
  });

  it("flags thermostat offset as fail and overall unconverged", () => {
    const pts = makeSteadyTrajectory(16).map((p) => ({ ...p, temperature: 318.5 }));
    const report = evaluateEquilibrationQc(pts, 300);
    expect(report.overallVerdict).toBe("unconverged");
    const tempRow = report.rows.find((r) => r.metric === "temperature");
    expect(tempRow?.status).toBe("fail");
    expect(tempRow?.reason).toContain("偏离目标温度");
  });

  it("flags drifting density and volume (>1.5% half-shift) as fail", () => {
    const pts = makeSteadyTrajectory(16).map((p, idx) => ({
      ...p,
      density: 950 + idx * 8,
      volume: 450 - idx * 3.5,
    }));
    const report = evaluateEquilibrationQc(pts, 300);
    expect(report.overallVerdict).toBe("unconverged");
    expect(report.rows.find((r) => r.metric === "density")?.status).toBe("fail");
    expect(report.rows.find((r) => r.metric === "volume")?.status).toBe("fail");
  });

  it("computes exact OLS drift slope per ns and 4-block SEM", () => {
    // 1000 ps = 1 ns -> y increases by 5.0 per ns
    const slope = computeDriftPerNs([0, 250, 500, 750, 1000], [10, 11.25, 12.5, 13.75, 15]);
    expect(slope).toBeCloseTo(5.0, 6);

    const semFlat = computeBlockSem([10, 10, 10, 10, 10, 10, 10, 10], 4);
    expect(semFlat).toBe(0);
    const semVary = computeBlockSem([10, 10, 12, 12, 14, 14, 16, 16], 4);
    expect(semVary).toBeGreaterThan(1.0);
  });

  it("returns insufficient verdict when fewer than 6 samples are present", () => {
    const report = evaluateEquilibrationQc(makeSteadyTrajectory(3), 300);
    expect(report.overallVerdict).toBe("insufficient");
    expect(report.evaluatedCount).toBe(0);
    expect(report.rows.every((r) => r.status === "insufficient")).toBe(true);
  });

  it("ignores null/NaN observable entries safely", () => {
    const pts = makeSteadyTrajectory(12).map((p, idx) => ({
      ...p,
      pressure: idx % 2 === 0 ? null : Number.NaN,
    }));
    const report = evaluateEquilibrationQc(pts, 300);
    expect(report.rows.find((r) => r.metric === "pressure")?.status).toBe("insufficient");
    expect(report.passCount).toBe(4);
    expect(report.overallVerdict).toBe("converged");
  });

  it("generates a structured Markdown QC report with all 5 observables", () => {
    const report = evaluateEquilibrationQc(makeSteadyTrajectory(16), 300);
    const md = buildEquilibrationMarkdownReport(report, "npt.log", 300);
    expect(md).toContain("# DynaMol-Studio Equilibration Convergence QC Report");
    expect(md).toContain("`npt.log`");
    expect(md).toContain("PASS (Converged)");
    expect(md).toContain("| Temperature |");
    expect(md).toContain("| Density |");
  });
});
