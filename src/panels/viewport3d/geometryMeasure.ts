import type { MeasureMode } from "./types";

export type MeasureKind = Exclude<MeasureMode, "off">;

export interface PickedAtomCoord {
  serial: number;
  resn: string;
  resi: number;
  atom: string;
  elem: string;
  /** Coordinates in Ångström (3Dmol native unit). */
  x: number;
  y: number;
  z: number;
}

export interface GeometryMeasurement {
  id: string;
  kind: MeasureKind;
  atoms: PickedAtomCoord[];
  /** Primary numeric value: Å for distance, degrees for angle/dihedral. */
  value: number;
  unit: "Å" | "°";
  /** Formatted primary display string, e.g. "3.64 Å (0.364 nm)" or "109.5°". */
  formatted: string;
  /** 3D position in Å where the measurement label should be anchored. */
  labelPos: [number, number, number];
  /** 3D line segments in Å connecting picked atoms in order. */
  segments: Array<[[number, number, number], [number, number, number]]>;
}

export const MEASURE_MODE_OPTIONS: ReadonlyArray<{ value: MeasureMode; label: string }> = [
  { value: "off", label: "测量: 关" },
  { value: "distance", label: "测距 (2 原子)" },
  { value: "angle", label: "测键角 (3 原子)" },
  { value: "dihedral", label: "测二面角 (4 原子)" },
];

export function requiredAtomsForMode(mode: MeasureMode): number {
  if (mode === "distance") return 2;
  if (mode === "angle") return 3;
  if (mode === "dihedral") return 4;
  return 0;
}

export function formatAtomShortLabel(a: PickedAtomCoord): string {
  const res = `${a.resn || "UNK"}${a.resi ?? ""}`;
  const name = a.atom || a.elem || `#${a.serial}`;
  return `${res}:${name}`;
}

export function extractPickedAtomCoord(atom: any): PickedAtomCoord | null {
  if (!atom) return null;
  const x = Number(atom.x);
  const y = Number(atom.y);
  const z = Number(atom.z);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
  return {
    serial: typeof atom.serial === "number" ? atom.serial : -1,
    resn: String(atom.resn ?? ""),
    resi: Number.isFinite(Number(atom.resi)) ? Number(atom.resi) : 0,
    atom: String(atom.atom ?? ""),
    elem: String(atom.elem ?? ""),
    x,
    y,
    z,
  };
}

function vecSub(a: PickedAtomCoord, b: PickedAtomCoord): [number, number, number] {
  return [a.x - b.x, a.y - b.y, a.z - b.z];
}

function vecDot(u: [number, number, number], v: [number, number, number]): number {
  return u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
}

function vecCross(u: [number, number, number], v: [number, number, number]): [number, number, number] {
  return [
    u[1] * v[2] - u[2] * v[1],
    u[2] * v[0] - u[0] * v[2],
    u[0] * v[1] - u[1] * v[0],
  ];
}

function vecNorm(u: [number, number, number]): number {
  return Math.hypot(u[0], u[1], u[2]);
}

/** Euclidean distance between two atoms in Ångström. */
export function computeDistanceAngstrom(a: PickedAtomCoord, b: PickedAtomCoord): number {
  const d = vecNorm(vecSub(b, a));
  return Number.isFinite(d) ? d : 0;
}

/** Bond angle ∠(a-b-c) in degrees within [0, 180]. Returns 0 on degenerate zero-length vectors. */
export function computeAngleDeg(
  a: PickedAtomCoord,
  b: PickedAtomCoord,
  c: PickedAtomCoord
): number {
  const ba = vecSub(a, b);
  const bc = vecSub(c, b);
  const lenBa = vecNorm(ba);
  const lenBc = vecNorm(bc);
  if (lenBa < 1e-12 || lenBc < 1e-12) return 0;
  const cosTheta = Math.max(-1, Math.min(1, vecDot(ba, bc) / (lenBa * lenBc)));
  const deg = (Math.acos(cosTheta) * 180) / Math.PI;
  return Number.isFinite(deg) ? deg : 0;
}

/**
 * Signed IUPAC torsion/dihedral angle φ(a-b-c-d) in degrees within (-180, 180].
 * Uses the Praxeolitic atan2 formulation for numerical stability near 0° and ±180°.
 */
export function computeDihedralDeg(
  a: PickedAtomCoord,
  b: PickedAtomCoord,
  c: PickedAtomCoord,
  d: PickedAtomCoord
): number {
  const b0 = vecSub(a, b); // vector b -> a
  const b1 = vecSub(c, b); // central bond b -> c
  const b2 = vecSub(d, c); // vector c -> d
  const b1Len = vecNorm(b1);
  if (b1Len < 1e-12) return 0;
  const b1Hat: [number, number, number] = [b1[0] / b1Len, b1[1] / b1Len, b1[2] / b1Len];

  const proj0 = vecDot(b0, b1Hat);
  const proj2 = vecDot(b2, b1Hat);
  const v: [number, number, number] = [
    b0[0] - proj0 * b1Hat[0],
    b0[1] - proj0 * b1Hat[1],
    b0[2] - proj0 * b1Hat[2],
  ];
  const w: [number, number, number] = [
    b2[0] - proj2 * b1Hat[0],
    b2[1] - proj2 * b1Hat[1],
    b2[2] - proj2 * b1Hat[2],
  ];
  if (vecNorm(v) < 1e-12 || vecNorm(w) < 1e-12) return 0;

  const x = vecDot(v, w);
  const y = vecDot(vecCross(b1Hat, v), w);
  const deg = (Math.atan2(y, x) * 180) / Math.PI;
  if (!Number.isFinite(deg)) return 0;
  return Object.is(deg, -0) ? 0 : deg;
}

export function buildGeometryMeasurement(
  kind: MeasureKind,
  atoms: PickedAtomCoord[],
  id: string
): GeometryMeasurement {
  const segments: Array<[[number, number, number], [number, number, number]]> = [];
  for (let i = 0; i + 1 < atoms.length; i += 1) {
    segments.push([
      [atoms[i].x, atoms[i].y, atoms[i].z],
      [atoms[i + 1].x, atoms[i + 1].y, atoms[i + 1].z],
    ]);
  }

  if (kind === "distance") {
    const d = computeDistanceAngstrom(atoms[0], atoms[1]);
    return {
      id,
      kind,
      atoms,
      value: d,
      unit: "Å",
      formatted: `${d.toFixed(2)} Å (${(d / 10).toFixed(3)} nm)`,
      labelPos: [
        (atoms[0].x + atoms[1].x) / 2,
        (atoms[0].y + atoms[1].y) / 2,
        (atoms[0].z + atoms[1].z) / 2,
      ],
      segments,
    };
  }

  if (kind === "angle") {
    const deg = computeAngleDeg(atoms[0], atoms[1], atoms[2]);
    return {
      id,
      kind,
      atoms,
      value: deg,
      unit: "°",
      formatted: `${deg.toFixed(1)}°`,
      labelPos: [atoms[1].x, atoms[1].y, atoms[1].z],
      segments,
    };
  }

  const phi = computeDihedralDeg(atoms[0], atoms[1], atoms[2], atoms[3]);
  return {
    id,
    kind,
    atoms,
    value: phi,
    unit: "°",
    formatted: `${phi.toFixed(1)}°`,
    labelPos: [
      (atoms[1].x + atoms[2].x) / 2,
      (atoms[1].y + atoms[2].y) / 2,
      (atoms[1].z + atoms[2].z) / 2,
    ],
    segments,
  };
}

/**
 * Pure state transition when a user clicks an atom while a measurement mode is active.
 * Ignores duplicate clicks on an already-pending atom serial to prevent degenerate 0-length vectors.
 */
export function pushPickedAtomForMeasure(
  mode: MeasureMode,
  pending: PickedAtomCoord[],
  picked: PickedAtomCoord,
  nextIdSeq: number
): { nextPending: PickedAtomCoord[]; completed: GeometryMeasurement | null } {
  const needed = requiredAtomsForMode(mode);
  if (needed === 0) return { nextPending: pending, completed: null };
  if (picked.serial >= 0 && pending.some((p) => p.serial === picked.serial)) {
    return { nextPending: pending, completed: null };
  }
  const updated = [...pending, picked];
  if (updated.length < needed) {
    return { nextPending: updated, completed: null };
  }
  const completed = buildGeometryMeasurement(
    mode as MeasureKind,
    updated.slice(0, needed),
    `m-${mode}-${nextIdSeq}`
  );
  return { nextPending: [], completed };
}

/**
 * Recompute all active measurements against live 3Dmol atom coordinates after
 * trajectory frame scrubbing or playback so distances/angles/dihedrals track live motion.
 */
export function syncMeasurementsWithLiveAtoms(
  measurements: GeometryMeasurement[],
  liveAtoms: any[]
): GeometryMeasurement[] {
  if (measurements.length === 0 || !liveAtoms || liveAtoms.length === 0) return measurements;
  const bySerial = new Map<number, any>();
  for (const atom of liveAtoms) {
    if (atom && typeof atom.serial === "number") bySerial.set(atom.serial, atom);
  }
  return measurements.map((m) => {
    const refreshed = m.atoms.map((a) => {
      const live = bySerial.get(a.serial);
      if (!live) return a;
      const x = Number(live.x);
      const y = Number(live.y);
      const z = Number(live.z);
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return a;
      return { ...a, x, y, z };
    });
    return buildGeometryMeasurement(m.kind, refreshed, m.id);
  });
}

export function formatMeasurementsTsv(measurements: GeometryMeasurement[]): string {
  const header = "kind\tatoms\tvalue\tunit\tdisplay";
  const rows = measurements.map((m) => {
    const chain = m.atoms.map(formatAtomShortLabel).join(" - ");
    return `${m.kind}\t${chain}\t${m.value.toFixed(4)}\t${m.unit}\t${m.formatted}`;
  });
  return [header, ...rows].join("\n");
}

const MEASURE_COLORS: Record<MeasureKind, string> = {
  distance: "#f59e0b",
  angle: "#10b981",
  dihedral: "#a855f7",
};

/** Render 3D dashed measurement lines, pending-atom highlights, and value labels on 3Dmol. */
export function drawMeasurementsOnViewer(
  viewer: any,
  measurements: GeometryMeasurement[],
  pendingAtoms: PickedAtomCoord[],
  bgHex: string
): void {
  if (!viewer) return;
  for (const atom of pendingAtoms) {
    viewer.addSphere?.({
      center: { x: atom.x, y: atom.y, z: atom.z },
      radius: 0.42,
      color: "#38bdf8",
      opacity: 0.72,
    });
  }
  for (const m of measurements) {
    const color = MEASURE_COLORS[m.kind];
    for (const [s, e] of m.segments) {
      viewer.addLine?.({
        start: { x: s[0], y: s[1], z: s[2] },
        end: { x: e[0], y: e[1], z: e[2] },
        color,
        dashed: true,
        dashLength: 0.25,
        gapLength: 0.16,
        opacity: 0.95,
      });
    }
    for (const atom of m.atoms) {
      viewer.addSphere?.({
        center: { x: atom.x, y: atom.y, z: atom.z },
        radius: 0.34,
        color,
        opacity: 0.65,
      });
    }
    viewer.addLabel?.(m.kind === "distance" ? `${m.value.toFixed(2)} Å` : m.formatted, {
      position: { x: m.labelPos[0], y: m.labelPos[1], z: m.labelPos[2] },
      fontSize: 11,
      fontColor: color,
      backgroundColor: bgHex,
      backgroundOpacity: 0.82,
      borderColor: color,
      borderThickness: 1,
      inFront: true,
    });
  }
}

export function drawSoluteAtomLabels(
  viewer: any,
  model: any,
  soluteSel: Record<string, unknown>,
  labelScope: "off" | "heavy" | "all",
  bgHex: string,
  labelFg: string
): void {
  if (!viewer || !model || labelScope === "off") return;
  const targetAtoms = model
    .selectedAtoms(soluteSel)
    .filter((a: any) => (labelScope === "heavy" ? a.elem !== "H" : true));
  for (const atom of targetAtoms) {
    viewer.addLabel(atom.atom || atom.elem, {
      position: { x: atom.x, y: atom.y, z: atom.z },
      fontSize: 10,
      fontColor: labelFg,
      backgroundColor: bgHex,
      backgroundOpacity: 0.65,
      borderThickness: 0,
      inFront: true,
    });
  }
}
