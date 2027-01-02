import type { ThemeMode } from "../../types/gromacs";
import { buildBfactorColorSpec } from "./bfactorColoring";
import type { CanvasBg, ColorScheme, RenderStyle } from "./types";
import { AUTO_LOD_ATOM_THRESHOLD } from "./types";

/**
 * Pure, side-effect-free helpers for the 3D molecular viewport. Zero React /
 * 3Dmol imports — every function is deterministic and unit-testable in
 * isolation. All lengths here are in Angstrom (Å) unless noted otherwise.
 */

export type Vec3 = [number, number, number];
export type UnitCellEdge = [Vec3, Vec3];

export interface UnitCellGeometry {
  vA: Vec3;
  vB: Vec3;
  vC: Vec3;
  edges: UnitCellEdge[];
}

/** Resolve the default WebGL canvas background for a given app theme. */
export function resolveThemeCanvasBg(theme: ThemeMode): string {
  switch (theme) {
    case "light":
      return "#f8fafc";
    case "ivory":
      return "#faf7f2";
    case "cyan":
      return "#eef6f8";
    case "nord":
      return "#2e3440";
    case "graphite":
      return "#14171d";
    case "emerald":
      return "#121715";
    case "amber":
      return "#161411";
    case "obsidian":
      return "#050507";
    case "midnight":
    default:
      return "#0c1324";
  }
}

/** Resolve the actual viewport background hex, honoring explicit overrides. */
export function resolveViewportBgHex(canvasBg: CanvasBg, theme: ThemeMode): string {
  if (canvasBg === "white") return "#ffffff";
  if (canvasBg === "black") return "#05070a";
  if (canvasBg === "dark") return "#181c24";
  return resolveThemeCanvasBg(theme);
}

/** Join a workspace dir and a file name, honoring absolute/Win-drive/POSIX paths. */
export function joinViewportPath(dir: string, file: string): string {
  if (!file) return dir;
  if (/^[a-zA-Z]:[\\/]/.test(file) || file.startsWith("/")) return file;
  return `${dir.replace(/[\\/]+$/, "")}/${file}`;
}

/**
 * Compute the three cell vectors and all 12 edges of a triclinic/orthorhombic
 * unit cell. When no live box matrix is available it falls back to the
 * axis-aligned orthorhombic box derived from `boxDimsNm` (nm → Å).
 */
export function computeUnitCellGeometry(
  box9A: Float32Array | null,
  boxDimsNm: [number, number, number]
): UnitCellGeometry {
  const vA: Vec3 = box9A ? [box9A[0], box9A[1], box9A[2]] : [boxDimsNm[0] * 10, 0, 0];
  const vB: Vec3 = box9A ? [box9A[3], box9A[4], box9A[5]] : [0, boxDimsNm[1] * 10, 0];
  const vC: Vec3 = box9A ? [box9A[6], box9A[7], box9A[8]] : [0, 0, boxDimsNm[2] * 10];

  const add = (p: Vec3, q: Vec3): Vec3 => [p[0] + q[0], p[1] + q[1], p[2] + q[2]];
  const c000: Vec3 = [0, 0, 0];
  const c100 = vA;
  const c010 = vB;
  const c001 = vC;
  const c110 = add(vA, vB);
  const c101 = add(vA, vC);
  const c011 = add(vB, vC);
  const c111 = add(c110, vC);

  const edges: UnitCellEdge[] = [
    [c000, c100],
    [c100, c110],
    [c110, c010],
    [c010, c000],
    [c001, c101],
    [c101, c111],
    [c111, c011],
    [c011, c001],
    [c000, c001],
    [c100, c101],
    [c110, c111],
    [c010, c011],
  ];

  return { vA, vB, vC, edges };
}

/**
 * Compute the bounding box + absolute Z height of the SA solvent-evaporation
 * cut plane from live bounds (Å) or static data bounds (nm → Å).
 */
export function computeZCutPlane(
  vA: Vec3,
  vB: Vec3,
  vC: Vec3,
  liveZBoundsA: [number, number] | null,
  dataZMinNm: number,
  dataZMaxNm: number,
  zCutRatio: number
): { bx: number; by: number; zCutA: number } {
  const bx = Math.max(vA[0], 20);
  const by = Math.max(vB[1], 20);
  const zMinA = liveZBoundsA ? liveZBoundsA[0] : dataZMinNm * 10;
  const zMaxRaw = liveZBoundsA ? liveZBoundsA[1] : dataZMaxNm * 10;
  const zMaxA = Math.max(zMaxRaw, vC[2]);
  const zCutA = zMinA + (zMaxA - zMinA) * zCutRatio;
  return { bx, by, zCutA };
}

/**
 * Downgrade to line LOD during streaming when the atom count exceeds the
 * auto-LOD threshold, otherwise keep the user-selected style verbatim.
 */
export function resolveEffectiveRenderStyle(
  renderStyle: RenderStyle,
  atomCount: number,
  isStreaming: boolean
): RenderStyle {
  return isStreaming && atomCount > AUTO_LOD_ATOM_THRESHOLD ? "line" : renderStyle;
}

/** Build the 3Dmol color-scheme spec fragment for a given coloring mode. */
export function buildColorSpec(
  colorScheme: ColorScheme,
  bfactorRange?: { min: number; max: number } | null
): Record<string, unknown> {
  switch (colorScheme) {
    case "chain":
      return { colorscheme: "chain" };
    case "residue":
      return { colorscheme: "amino" };
    case "spectrum":
      return { color: "spectrum" };
    case "bfactor":
      return buildBfactorColorSpec(bfactorRange ?? null, "rwb");
    case "default":
    default:
      return { colorscheme: "Jmol" };
  }
}

/** Build the full solute style spec (radius/scale/linewidth) for a render style. */
export function buildStyleSpec(
  effectiveStyle: RenderStyle,
  colorSpec: Record<string, unknown>
): Record<string, unknown> {
  switch (effectiveStyle) {
    case "licorice":
      return {
        stick: { radius: 0.16, ...colorSpec },
        sphere: { radius: 0.16, ...colorSpec },
      };
    case "stick":
      return { stick: { radius: 0.18, ...colorSpec } };
    case "cartoon":
      return {
        cartoon: { ...colorSpec },
        stick: { radius: 0.12, ...colorSpec },
      };
    case "sphere":
      return { sphere: { scale: 0.85, ...colorSpec } };
    case "line":
      return { line: { linewidth: 2, ...colorSpec } };
    case "ballstick":
    default:
      return {
        stick: { radius: 0.14, ...colorSpec },
        sphere: { scale: 0.28, ...colorSpec },
      };
  }
}

/** Stable ring-cache key for a decoded XTC/DMTJ frame. */
export function buildFrameCacheKey(sessionId: string, idx: number, unwrap: boolean): string {
  return `${sessionId}:${idx}:${unwrap ? 1 : 0}`;
}

/** Clamp a target frame index into the valid `[0, totalFrames - 1]` range. */
export function clampFrameIndex(targetIdx: number, totalFrames: number): number {
  return Math.max(0, Math.min(totalFrames - 1, targetIdx));
}

/**
 * Compute the upcoming frame indices to prefetch ahead of the current cursor
 * with wraparound. Returns an empty list when there is nothing worth
 * prefetching (a single-frame or empty trajectory).
 */
export function computePrefetchIndices(
  clampedIdx: number,
  frameStride: number,
  totalFrames: number,
  lookahead = 3
): number[] {
  if (totalFrames <= 1) return [];
  const count = Math.max(0, lookahead);
  const indices: number[] = [];
  for (let k = 1; k <= count; k++) {
    indices.push((clampedIdx + k * frameStride) % totalFrames);
  }
  return indices;
}
