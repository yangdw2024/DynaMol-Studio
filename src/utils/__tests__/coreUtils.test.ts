import { describe, expect, it } from "vitest";
import { parseCommandLineToSpec, splitCommandLineArgs } from "../commandParser";
import {
  CHART_PRESETS,
  SCIENTIFIC_PALETTES,
  buildEcofigStyleJson,
  buildStatsCsv,
  buildStatsLatexTable,
  buildStatsWordThreeLineHtml,
  parseEcofigStyleJson,
} from "../chartTheme";
import {
  DEFAULT_FONT_SIZE,
  FONT_PRESETS,
  MAX_FONT_SIZE,
  MIN_FONT_SIZE,
  THEME_OPTIONS,
  autoContrastTextColor,
  clampFontSize,
  isLightTheme,
  sanitizeFontFamilyName,
} from "../appearance";
import { normalizeWorkspaceProfile } from "../../hooks/useWorkspaceProfile";
import { buildDaemonAuthHeaders, isTauriRuntime } from "../../services/bridge/transport";

describe("commandParser", () => {
  it("splits whitespace and preserves double-quoted and single-quoted args", () => {
    const args = splitCommandLineArgs('gmx grompp -f "my nvt.mdp" -o \'out file.tpr\' -maxwarn 0');
    expect(args).toEqual(["gmx", "grompp", "-f", "my nvt.mdp", "-o", "out file.tpr", "-maxwarn", "0"]);
  });

  it("returns empty array for blank input", () => {
    expect(splitCommandLineArgs("   \t  ")).toEqual([]);
  });

  it("parses echo piped stdin into CommandSpec and substitutes defaultGmxBin", () => {
    const spec = parseCommandLineToSpec(
      'echo "SOL" | gmx genion -s ions.tpr -o solv_ions.gro -neutral',
      "Add ions",
      "/usr/local/gromacs/bin/gmx"
    );
    expect(spec.program).toBe("/usr/local/gromacs/bin/gmx");
    expect(spec.args).toEqual(["genion", "-s", "ions.tpr", "-o", "solv_ions.gro", "-neutral"]);
    expect(spec.stdin).toBe("SOL\n");
    expect(spec.description).toBe("Add ions");
  });

  it("parses printf escaped newlines in piped stdin", () => {
    const spec = parseCommandLineToSpec('printf "1\\n0" | gmx trjconv -s md.tpr -f md.xtc -pbc mol');
    expect(spec.program).toBe("gmx");
    expect(spec.stdin).toBe("1\n0\n");
    expect(spec.args).toContain("-pbc");
  });

  it("strips leading shell prompt characters ($ or #)", () => {
    const spec = parseCommandLineToSpec("$ gmx mdrun -v -deffnm nvt", "NVT", "gmx_mpi");
    expect(spec.program).toBe("gmx_mpi");
    expect(spec.args).toEqual(["mdrun", "-v", "-deffnm", "nvt"]);
  });

  it("does not replace non-gmx executable names", () => {
    const spec = parseCommandLineToSpec("dynamol run --gro system.gro --top topol.top", "DynaMol", "gmx_mpi");
    expect(spec.program).toBe("dynamol");
    expect(spec.args[0]).toBe("run");
  });
});

describe("chartTheme & publication exports", () => {
  it("exposes all 5 chart presets and 8 scientific palettes", () => {
    expect(Object.keys(CHART_PRESETS)).toHaveLength(5);
    expect(Object.keys(SCIENTIFIC_PALETTES)).toHaveLength(8);
  });

  it("round-trips ecofig.style.v1 JSON accurately", () => {
    const json = buildEcofigStyleJson({
      presetId: "nature_minimal",
      paletteId: "jacs_acs",
      printSizeId: "full_width_650",
      originBox: true,
      showGrid: true,
      smooth: false,
    });
    const parsed = parseEcofigStyleJson(json);
    expect(parsed.presetId).toBe("nature_minimal");
    expect(parsed.paletteId).toBe("jacs_acs");
    expect(parsed.printSizeId).toBe("full_width_650");
    expect(parsed.originBox).toBe(true);
    expect(parsed.showGrid).toBe(true);
    expect(parsed.smooth).toBe(false);
  });

  it("rejects mismatched ecofig schema versions", () => {
    expect(() =>
      parseEcofigStyleJson(JSON.stringify({ schema: "ecofig.style.v99", preset: "acs-bold" }))
    ).toThrow(/ecofig\.style\.v1/);
  });

  it("escapes CSV cells containing commas and quotes", () => {
    const csv = buildStatsCsv(
      [{ name: 'RMSD, "Backbone"', count: 100, mean: 0.123456, sd: 0.01, min: 0.05, max: 0.25 }],
      "0-100 ns"
    );
    expect(csv).toContain('"RMSD, ""Backbone"""');
    expect(csv).toContain("0.123456");
  });

  it("escapes LaTeX special characters in publication table", () => {
    const tex = buildStatsLatexTable(
      [{ name: "PM6_Y6 % donor", count: 50, mean: 1.5, sd: 0.2, min: 1.1, max: 1.9 }],
      "10_ns"
    );
    expect(tex).toContain("\\toprule");
    expect(tex).toContain("PM6\\_Y6 \\% donor");
    expect(tex).toContain("\\bottomrule");
  });

  it("escapes HTML entities in Word three-line table", () => {
    const html = buildStatsWordThreeLineHtml(
      [{ name: "A<B>&C", count: 10, mean: 2.0, sd: 0.1, min: 1.8, max: 2.2 }],
      "0-5 ns"
    );
    expect(html).toContain("A&lt;B&gt;&amp;C");
    expect(html).toContain("border-top:1.5pt solid #000");
  });
});

describe("appearance utilities", () => {
  it("clamps font sizes strictly within [MIN_FONT_SIZE, MAX_FONT_SIZE]", () => {
    expect(clampFontSize(4)).toBe(MIN_FONT_SIZE);
    expect(clampFontSize(99)).toBe(MAX_FONT_SIZE);
    expect(clampFontSize(16.4)).toBe(16);
    expect(clampFontSize(Number.NaN)).toBe(DEFAULT_FONT_SIZE);
  });

  it("sanitizes unsafe CSS characters from font family names", () => {
    expect(sanitizeFontFamilyName('Arial"; } <script>')).toBe("Arial  script");
    expect(THEME_OPTIONS.length).toBe(9);
    expect(FONT_PRESETS.length).toBeGreaterThanOrEqual(8);
  });

  it("picks high-contrast foreground text color by luminance", () => {
    expect(autoContrastTextColor("#ffffff")).toBe("#0b1220");
    expect(autoContrastTextColor("#0f172a")).toBe("#ffffff");
    expect(autoContrastTextColor("bad")).toBe("#ffffff");
  });

  it("identifies light vs dark themes accurately", () => {
    expect(isLightTheme("light")).toBe(true);
    expect(isLightTheme("ivory")).toBe(true);
    expect(isLightTheme("cyan")).toBe(true);
    expect(isLightTheme("obsidian")).toBe(false);
    expect(isLightTheme("midnight")).toBe(false);
  });
});

describe("workspace profile & bridge transport", () => {
  it("normalizes unknown workspace profiles safely to standard", () => {
    expect(normalizeWorkspaceProfile("opv_ecosystem")).toBe("opv_ecosystem");
    expect(normalizeWorkspaceProfile("standard")).toBe("standard");
    expect(normalizeWorkspaceProfile("unknown")).toBe("standard");
    expect(normalizeWorkspaceProfile(null)).toBe("standard");
  });

  it("detects non-Tauri runtime cleanly in Vitest node environment", () => {
    expect(isTauriRuntime()).toBe(false);
    const headers = buildDaemonAuthHeaders({ "Content-Type": "application/json" });
    expect(headers["Content-Type"]).toBe("application/json");
  });
});
