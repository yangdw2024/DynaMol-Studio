import { describe, expect, it } from "vitest";
import {
  STRUCTURE_TOOLS,
  buildStructureCommandSpec,
  defaultStdinForTool,
  formatCommandPreview,
  joinWorkspacePath,
  parseDefinesList,
  resolveGroValidationTarget,
  resolveValidationTone,
  tokenizeCliArgs,
} from "../structureHelpers";

describe("structureHelpers", () => {
  it("exposes all 13 unique structure and topology tool presets", () => {
    expect(STRUCTURE_TOOLS).toHaveLength(13);
    const keys = new Set(STRUCTURE_TOOLS.map((t) => t.key));
    expect(keys.size).toBe(13);
    expect(keys.has("pdb2gmx")).toBe(true);
    expect(keys.has("packmol")).toBe(true);
  });

  it("joins workspace paths safely across Windows, POSIX, and UNC inputs", () => {
    expect(joinWorkspacePath("D:\\work\\sim\\", "md.gro")).toBe("D:\\work\\sim/md.gro");
    expect(joinWorkspacePath("/home/user/sim/", "  ")).toBe("/home/user/sim");
    expect(joinWorkspacePath("D:\\work", "C:\\abs\\box.gro")).toBe("C:\\abs\\box.gro");
    expect(joinWorkspacePath("D:\\work", "/tmp/box.gro")).toBe("/tmp/box.gro");
    expect(joinWorkspacePath("D:\\work", "\\\\server\\share\\box.gro")).toBe(
      "\\\\server\\share\\box.gro"
    );
  });

  it("tokenizes CLI arguments respecting single/double quotes and escapes", () => {
    expect(
      tokenizeCliArgs(`-select 'resname SOL and z > 4' -name "PM6 \\"core\\""   -dt 10`)
    ).toEqual(["-select", "resname SOL and z > 4", "-name", 'PM6 "core"', "-dt", "10"]);
    expect(tokenizeCliArgs("   ")).toEqual([]);
  });

  it("provides sensible default stdin for interactive tools", () => {
    expect(defaultStdinForTool("genion")).toBe("SOL\n");
    expect(defaultStdinForTool("make_ndx")).toBe("q\n");
    expect(defaultStdinForTool("editconf")).toBe("");
  });

  it("builds standard gmx command specs with and without output flags", () => {
    const editconf = STRUCTURE_TOOLS.find((t) => t.key === "editconf")!;
    const spec = buildStructureCommandSpec({
      gmxBin: "gmx_mpi",
      tool: editconf,
      inFile: "processed.gro",
      outFile: "newbox.gro",
      extraArgs: "-c -d 1.2 -bt cubic",
      stdinText: "",
    });
    expect(spec.program).toBe("gmx_mpi");
    expect(spec.args).toEqual(["editconf", "-f", "processed.gro", "-o", "newbox.gro", "-c", "-d", "1.2", "-bt", "cubic"]);
    expect(spec.stdin).toBeNull();

    const check = STRUCTURE_TOOLS.find((t) => t.key === "check")!;
    const checkSpec = buildStructureCommandSpec({
      gmxBin: "gmx",
      tool: check,
      inFile: "md.xtc",
      outFile: "ignored.gro",
      extraArgs: "",
      stdinText: "0",
    });
    expect(checkSpec.args).toEqual(["check", "-f", "md.xtc"]);
    expect(checkSpec.stdin).toBe("0\n");
  });

  it("builds packmol command specs and formats previews cleanly", () => {
    const packmol = STRUCTURE_TOOLS.find((t) => t.key === "packmol")!;
    const spec = buildStructureCommandSpec({
      gmxBin: "gmx",
      tool: packmol,
      inFile: "packmol.inp",
      outFile: "packed.pdb",
      extraArgs: "",
      stdinText: "",
    });
    expect(spec.program).toBe("packmol");
    expect(spec.args).toEqual([]);
    expect(spec.stdin).toBeNull();
    expect(formatCommandPreview(spec, "packmol", "packmol.inp")).toBe("packmol < packmol.inp");

    const pipedSpec = { ...spec, stdin: "tolerance 2.0\n" };
    expect(formatCommandPreview(pipedSpec, "packmol", "packmol.inp")).toBe(
      'echo "tolerance 2.0" | packmol'
    );
  });

  it("parses preprocessor define lists stripping -D prefixes and separators", () => {
    expect(parseDefinesList("-DPOSRES, -DFLEXIBLE  POSRES_LIG , ")).toEqual([
      "POSRES",
      "FLEXIBLE",
      "POSRES_LIG",
    ]);
    expect(parseDefinesList("")).toEqual([]);
  });

  it("resolves GRO validation targets and status tones cleanly", () => {
    expect(resolveGroValidationTarget("em.gro", "out.pdb")).toBe("em.gro");
    expect(resolveGroValidationTarget("protein.pdb", "processed.gro")).toBe("processed.gro");
    expect(resolveGroValidationTarget("protein.pdb", "")).toBe("protein.pdb");
    expect(resolveValidationTone("PASS")).toEqual({ bg: "var(--ok-soft)", color: "var(--ok)" });
    expect(resolveValidationTone("WARNING")).toEqual({ bg: "var(--warn-soft)", color: "var(--warn)" });
    expect(resolveValidationTone("BLOCKED")).toEqual({ bg: "var(--danger-soft)", color: "var(--danger)" });
  });
});
