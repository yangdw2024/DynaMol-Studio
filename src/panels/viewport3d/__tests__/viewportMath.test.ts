import { describe, expect, it } from "vitest";
import { AUTO_LOD_ATOM_THRESHOLD } from "../types";
import {
  buildColorSpec,
  buildFrameCacheKey,
  buildStyleSpec,
  clampFrameIndex,
  computePrefetchIndices,
  computeUnitCellGeometry,
  computeZCutPlane,
  joinViewportPath,
  resolveEffectiveRenderStyle,
  resolveThemeCanvasBg,
  resolveViewportBgHex,
} from "../viewportMath";

describe("resolveThemeCanvasBg", () => {
  it("maps all nine light/dark themes to their canonical hex", () => {
    expect(resolveThemeCanvasBg("light")).toBe("#f8fafc");
    expect(resolveThemeCanvasBg("ivory")).toBe("#faf7f2");
    expect(resolveThemeCanvasBg("cyan")).toBe("#eef6f8");
    expect(resolveThemeCanvasBg("nord")).toBe("#2e3440");
    expect(resolveThemeCanvasBg("graphite")).toBe("#14171d");
    expect(resolveThemeCanvasBg("emerald")).toBe("#121715");
    expect(resolveThemeCanvasBg("amber")).toBe("#161411");
    expect(resolveThemeCanvasBg("obsidian")).toBe("#050507");
    expect(resolveThemeCanvasBg("midnight")).toBe("#0c1324");
  });

  it("falls back to midnight for an unknown theme", () => {
    expect(resolveThemeCanvasBg("not-a-theme" as never)).toBe("#0c1324");
  });
});

describe("resolveViewportBgHex", () => {
  it("honors the explicit white/black/dark overrides regardless of theme", () => {
    expect(resolveViewportBgHex("white", "midnight")).toBe("#ffffff");
    expect(resolveViewportBgHex("black", "light")).toBe("#05070a");
    expect(resolveViewportBgHex("dark", "light")).toBe("#181c24");
  });

  it("delegates to the theme background for auto", () => {
    expect(resolveViewportBgHex("auto", "light")).toBe("#f8fafc");
    expect(resolveViewportBgHex("auto", "midnight")).toBe("#0c1324");
  });
});

describe("joinViewportPath", () => {
  it("keeps Windows drive paths verbatim", () => {
    expect(joinViewportPath("D:\\work", "C:\\Users\\a\\top.top")).toBe("C:\\Users\\a\\top.top");
    expect(joinViewportPath("D:/work", "C:/x/y.gro")).toBe("C:/x/y.gro");
  });

  it("keeps POSIX absolute paths verbatim", () => {
    expect(joinViewportPath("/home/user", "/etc/gmx/topol.top")).toBe("/etc/gmx/topol.top");
  });

  it("strips trailing slashes from the dir", () => {
    expect(joinViewportPath("/home/user/", "em.gro")).toBe("/home/user/em.gro");
    expect(joinViewportPath("D:\\work\\", "em.gro")).toBe("D:\\work/em.gro");
  });

  it("joins a relative file name", () => {
    expect(joinViewportPath("/home/user", "em.gro")).toBe("/home/user/em.gro");
  });

  it("returns the dir itself when the file is empty", () => {
    expect(joinViewportPath("/home/user", "")).toBe("/home/user");
  });
});

describe("computeUnitCellGeometry", () => {
  it("builds axis-aligned orthorhombic vectors from nm box dims (×10 to Å)", () => {
    const { vA, vB, vC } = computeUnitCellGeometry(null, [2.5, 3, 4]);
    expect(vA).toEqual([25, 0, 0]);
    expect(vB).toEqual([0, 30, 0]);
    expect(vC).toEqual([0, 0, 40]);
  });

  it("uses the 9-element triclinic box matrix when present", () => {
    const box9 = new Float32Array([10, 0, 0, 2, 9, 0, 1, 3, 8]);
    const { vA, vB, vC } = computeUnitCellGeometry(box9, [0, 0, 0]);
    expect(vA).toEqual([10, 0, 0]);
    expect(vB).toEqual([2, 9, 0]);
    expect(vC).toEqual([1, 3, 8]);
  });

  it("always emits exactly 12 unit-cell edges", () => {
    const { edges } = computeUnitCellGeometry(null, [2, 2, 2]);
    expect(edges).toHaveLength(12);
  });

  it("connects the 8 orthorhombic vertices in the canonical order", () => {
    const { edges } = computeUnitCellGeometry(null, [2.5, 3, 4]);
    expect(edges[0]).toEqual([
      [0, 0, 0],
      [25, 0, 0],
    ]);
    expect(edges[3]).toEqual([
      [0, 30, 0],
      [0, 0, 0],
    ]);
    expect(edges[11]).toEqual([
      [0, 30, 0],
      [0, 30, 40],
    ]);
  });

  it("propagates triclinic offsets into opposite-face edges", () => {
    const box9 = new Float32Array([10, 0, 0, 2, 9, 0, 1, 3, 8]);
    const { edges } = computeUnitCellGeometry(box9, [0, 0, 0]);
    // c111 = vA + vB + vC = [13, 12, 8]; c011 = vB + vC = [3, 12, 8]
    expect(edges[6]).toEqual([
      [13, 12, 8],
      [3, 12, 8],
    ]);
  });
});

describe("computeZCutPlane", () => {
  const vA: [number, number, number] = [30, 0, 0];
  const vB: [number, number, number] = [0, 30, 0];
  const vC: [number, number, number] = [0, 0, 40];

  it("computes the cut height at the midpoint of the clamped range", () => {
    const out = computeZCutPlane(vA, vB, vC, null, 1.0, 2.0, 0.5);
    expect(out.bx).toBe(30);
    expect(out.by).toBe(30);
    expect(out.zCutA).toBe(25);
  });

  it("maps ratio 0 to the lower bound and ratio 1 to the upper bound", () => {
    expect(computeZCutPlane(vA, vB, vC, null, 1.0, 2.0, 0).zCutA).toBe(10);
    expect(computeZCutPlane(vA, vB, vC, null, 1.0, 2.0, 1).zCutA).toBe(40);
  });

  it("extends the upper bound to the box Z height when data is shorter", () => {
    // data z_max (2.0 nm = 20 Å) is below the 40 Å box → clamp to 40.
    expect(computeZCutPlane(vA, vB, vC, null, 1.0, 2.0, 1).zCutA).toBe(40);
  });

  it("prefers live Å bounds over static nm data bounds", () => {
    const out = computeZCutPlane(vA, vB, vC, [15, 35], 1.0, 2.0, 0.5);
    // zMinA=15, zMaxA=max(35, 40)=40 → 15 + 12.5 = 27.5
    expect(out.zCutA).toBe(27.5);
  });

  it("clamps the cut-plane footprint to a minimum of 20 Å", () => {
    const out = computeZCutPlane([5, 0, 0], [0, 5, 0], [0, 0, 40], null, 1.0, 2.0, 0.5);
    expect(out.bx).toBe(20);
    expect(out.by).toBe(20);
  });
});

describe("resolveEffectiveRenderStyle", () => {
  it("keeps the user style below the auto-LOD threshold", () => {
    expect(resolveEffectiveRenderStyle("ballstick", 500, true)).toBe("ballstick");
  });

  it("keeps the user style at exactly the threshold (strict >)", () => {
    expect(resolveEffectiveRenderStyle("licorice", AUTO_LOD_ATOM_THRESHOLD, true)).toBe("licorice");
  });

  it("downgrades to line above the threshold while streaming", () => {
    expect(resolveEffectiveRenderStyle("sphere", AUTO_LOD_ATOM_THRESHOLD + 1, true)).toBe("line");
  });

  it("does not downgrade when not streaming even above the threshold", () => {
    expect(resolveEffectiveRenderStyle("cartoon", 50000, false)).toBe("cartoon");
  });
});

describe("buildColorSpec", () => {
  it("maps each color scheme to its 3Dmol spec", () => {
    expect(buildColorSpec("default")).toEqual({ colorscheme: "Jmol" });
    expect(buildColorSpec("chain")).toEqual({ colorscheme: "chain" });
    expect(buildColorSpec("residue")).toEqual({ colorscheme: "amino" });
    expect(buildColorSpec("spectrum")).toEqual({ color: "spectrum" });
  });
});

describe("buildStyleSpec", () => {
  const cs = { colorscheme: "chain" };

  it("builds the licorice spec with 0.16Å stick and sphere radii", () => {
    expect(buildStyleSpec("licorice", cs)).toEqual({
      stick: { radius: 0.16, colorscheme: "chain" },
      sphere: { radius: 0.16, colorscheme: "chain" },
    });
  });

  it("builds the stick spec with a 0.18Å radius", () => {
    expect(buildStyleSpec("stick", cs)).toEqual({ stick: { radius: 0.18, colorscheme: "chain" } });
  });

  it("builds the cartoon spec with a thin 0.12Å stick", () => {
    expect(buildStyleSpec("cartoon", cs)).toEqual({
      cartoon: { colorscheme: "chain" },
      stick: { radius: 0.12, colorscheme: "chain" },
    });
  });

  it("builds the sphere spec with a 0.85 scale", () => {
    expect(buildStyleSpec("sphere", cs)).toEqual({ sphere: { scale: 0.85, colorscheme: "chain" } });
  });

  it("builds the line spec with linewidth 2", () => {
    expect(buildStyleSpec("line", cs)).toEqual({ line: { linewidth: 2, colorscheme: "chain" } });
  });

  it("builds the ballstick spec with 0.14Å stick and 0.28 sphere scale", () => {
    expect(buildStyleSpec("ballstick", cs)).toEqual({
      stick: { radius: 0.14, colorscheme: "chain" },
      sphere: { scale: 0.28, colorscheme: "chain" },
    });
  });
});

describe("buildFrameCacheKey", () => {
  it("encodes the unwrap flag as 1/0 in the key", () => {
    expect(buildFrameCacheKey("sess1", 7, true)).toBe("sess1:7:1");
    expect(buildFrameCacheKey("sess1", 7, false)).toBe("sess1:7:0");
  });
});

describe("clampFrameIndex", () => {
  it("returns in-range indices unchanged", () => {
    expect(clampFrameIndex(3, 10)).toBe(3);
  });

  it("clamps negative indices to 0", () => {
    expect(clampFrameIndex(-5, 10)).toBe(0);
  });

  it("clamps oversized indices to the last frame", () => {
    expect(clampFrameIndex(99, 10)).toBe(9);
  });

  it("handles single-frame and empty trajectories safely", () => {
    expect(clampFrameIndex(0, 1)).toBe(0);
    expect(clampFrameIndex(5, 0)).toBe(0);
  });
});

describe("computePrefetchIndices", () => {
  it("returns the next three frames at stride 1", () => {
    expect(computePrefetchIndices(0, 1, 10)).toEqual([1, 2, 3]);
  });

  it("wraps around the end of the trajectory", () => {
    expect(computePrefetchIndices(8, 1, 10)).toEqual([9, 0, 1]);
  });

  it("applies the frame stride to each lookahead step", () => {
    expect(computePrefetchIndices(0, 5, 10)).toEqual([5, 0, 5]);
  });

  it("honors a custom lookahead depth", () => {
    expect(computePrefetchIndices(0, 1, 10, 5)).toEqual([1, 2, 3, 4, 5]);
  });

  it("supports stride and small frame counts with wraparound", () => {
    expect(computePrefetchIndices(3, 2, 4, 2)).toEqual([1, 3]);
  });

  it("returns an empty list for single-frame or empty trajectories", () => {
    expect(computePrefetchIndices(0, 1, 1)).toEqual([]);
    expect(computePrefetchIndices(0, 1, 0)).toEqual([]);
  });
});
