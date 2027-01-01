import { describe, expect, it, vi } from "vitest";
import {
  buildGeometryMeasurement,
  computeAngleDeg,
  computeDihedralDeg,
  computeDistanceAngstrom,
  drawMeasurementsOnViewer,
  extractPickedAtomCoord,
  formatAtomShortLabel,
  formatMeasurementsTsv,
  pushPickedAtomForMeasure,
  requiredAtomsForMode,
  syncMeasurementsWithLiveAtoms,
} from "../geometryMeasure";
import type { PickedAtomCoord } from "../geometryMeasure";

function mkAtom(
  serial: number,
  x: number,
  y: number,
  z: number,
  resn = "PM6",
  resi = 1,
  atom = `C${serial}`
): PickedAtomCoord {
  return { serial, resn, resi, atom, elem: "C", x, y, z };
}

describe("geometryMeasure", () => {
  it("computes exact 3D Euclidean distance in Angstrom and handles zero/NaN safely", () => {
    const a = mkAtom(1, 0, 0, 0);
    const b = mkAtom(2, 3, 4, 0);
    expect(computeDistanceAngstrom(a, b)).toBeCloseTo(5.0, 6);
    expect(computeDistanceAngstrom(a, a)).toBe(0);
    expect(computeDistanceAngstrom(a, mkAtom(3, Number.NaN, 0, 0))).toBe(0);
  });

  it("computes exact bond angles (90, 180, 60 deg) and guards degenerate zero vectors", () => {
    const a = mkAtom(1, 1, 0, 0);
    const b = mkAtom(2, 0, 0, 0);
    const c90 = mkAtom(3, 0, 1, 0);
    const c180 = mkAtom(4, -2, 0, 0);
    const c60 = mkAtom(5, 0.5, Math.sqrt(3) / 2, 0);

    expect(computeAngleDeg(a, b, c90)).toBeCloseTo(90, 6);
    expect(computeAngleDeg(a, b, c180)).toBeCloseTo(180, 6);
    expect(computeAngleDeg(a, b, c60)).toBeCloseTo(60, 6);
    expect(computeAngleDeg(b, b, c90)).toBe(0);
  });

  it("computes signed IUPAC dihedral angles for cis (0), trans (180), +90, and -90 deg", () => {
    const a = mkAtom(1, 1, 0, 0);
    const b = mkAtom(2, 0, 0, 0);
    const c = mkAtom(3, 0, 0, 1);

    const dCis = mkAtom(4, 1, 0, 1);
    const dTrans = mkAtom(4, -1, 0, 1);
    const dPlus90 = mkAtom(4, 0, 1, 1);
    const dMinus90 = mkAtom(4, 0, -1, 1);

    expect(computeDihedralDeg(a, b, c, dCis)).toBeCloseTo(0, 6);
    expect(Math.abs(computeDihedralDeg(a, b, c, dTrans))).toBeCloseTo(180, 6);
    expect(computeDihedralDeg(a, b, c, dPlus90)).toBeCloseTo(90, 6);
    expect(computeDihedralDeg(a, b, c, dMinus90)).toBeCloseTo(-90, 6);
  });

  it("returns 0 for degenerate collinear dihedral atoms without producing NaN", () => {
    const a = mkAtom(1, 0, 0, -1);
    const b = mkAtom(2, 0, 0, 0);
    const c = mkAtom(3, 0, 0, 1);
    const d = mkAtom(4, 0, 0, 2);
    expect(computeDihedralDeg(a, b, c, d)).toBe(0);
    expect(computeDihedralDeg(a, b, b, d)).toBe(0);
  });

  it("formats atom labels and extracts finite coordinates from raw 3Dmol atoms", () => {
    const extracted = extractPickedAtomCoord({
      serial: 42,
      resn: "BTP",
      resi: 7,
      atom: "S1",
      elem: "S",
      x: 1.5,
      y: -2.25,
      z: 3.75,
    });
    expect(extracted).not.toBeNull();
    expect(formatAtomShortLabel(extracted!)).toBe("BTP7:S1");
    expect(extractPickedAtomCoord({ serial: 1, x: Number.NaN, y: 0, z: 0 })).toBeNull();
    expect(extractPickedAtomCoord(null)).toBeNull();
  });

  it("manages atom picking state transitions, rejects duplicate serials, and completes 2/3/4-atom measurements", () => {
    expect(requiredAtomsForMode("off")).toBe(0);
    expect(requiredAtomsForMode("distance")).toBe(2);
    expect(requiredAtomsForMode("angle")).toBe(3);
    expect(requiredAtomsForMode("dihedral")).toBe(4);

    const a1 = mkAtom(10, 0, 0, 0);
    const a2 = mkAtom(11, 0, 3.5, 0);

    const step1 = pushPickedAtomForMeasure("distance", [], a1, 1);
    expect(step1.completed).toBeNull();
    expect(step1.nextPending).toHaveLength(1);

    // Duplicate click on same serial should be ignored
    const dup = pushPickedAtomForMeasure("distance", step1.nextPending, a1, 1);
    expect(dup.completed).toBeNull();
    expect(dup.nextPending).toHaveLength(1);

    const step2 = pushPickedAtomForMeasure("distance", dup.nextPending, a2, 1);
    expect(step2.nextPending).toHaveLength(0);
    expect(step2.completed).not.toBeNull();
    expect(step2.completed!.value).toBeCloseTo(3.5, 6);
    expect(step2.completed!.formatted).toBe("3.50 Å (0.350 nm)");
    expect(step2.completed!.labelPos).toEqual([0, 1.75, 0]);
  });

  it("updates active measurements dynamically when live trajectory atom coordinates change", () => {
    const m = buildGeometryMeasurement("distance", [mkAtom(1, 0, 0, 0), mkAtom(2, 2, 0, 0)], "m-1");
    expect(m.value).toBeCloseTo(2.0, 6);

    const liveAtoms = [
      { serial: 1, x: 0, y: 0, z: 0 },
      { serial: 2, x: 0, y: 4.2, z: 0 },
    ];
    const synced = syncMeasurementsWithLiveAtoms([m], liveAtoms);
    expect(synced[0].value).toBeCloseTo(4.2, 6);
    expect(synced[0].formatted).toBe("4.20 Å (0.420 nm)");
  });

  it("exports measurements to a clean TSV table for scientific reporting", () => {
    const m1 = buildGeometryMeasurement(
      "distance",
      [mkAtom(1, 0, 0, 0, "PM6", 1, "S1"), mkAtom(2, 3.6, 0, 0, "BTP", 2, "N3")],
      "m-1"
    );
    const tsv = formatMeasurementsTsv([m1]);
    const lines = tsv.split("\n");
    expect(lines[0]).toBe("kind\tatoms\tvalue\tunit\tdisplay");
    expect(lines[1]).toContain("distance\tPM61:S1 - BTP2:N3\t3.6000\tÅ\t3.60 Å (0.360 nm)");
  });

  it("draws dashed segments, highlight spheres, and labels on a 3Dmol viewer instance", () => {
    const viewer = {
      addLine: vi.fn(),
      addSphere: vi.fn(),
      addLabel: vi.fn(),
    };
    const mAngle = buildGeometryMeasurement(
      "angle",
      [mkAtom(1, 1, 0, 0), mkAtom(2, 0, 0, 0), mkAtom(3, 0, 1, 0)],
      "m-ang"
    );
    const pending = [mkAtom(9, 2, 2, 2)];

    drawMeasurementsOnViewer(viewer, [mAngle], pending, "#0f172a");
    expect(viewer.addLine).toHaveBeenCalledTimes(2);
    expect(viewer.addSphere).toHaveBeenCalledTimes(4); // 1 pending + 3 measurement atoms
    expect(viewer.addLabel).toHaveBeenCalledTimes(1);
    expect(viewer.addLabel.mock.calls[0][0]).toBe("90.0°");
  });
});
