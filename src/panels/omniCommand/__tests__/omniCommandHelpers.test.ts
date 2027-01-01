import { describe, expect, it } from "vitest";
import { OFFICIAL_GROMACS_COMMANDS } from "../gmxCommandCatalog";
import {
  appendCommandHistory,
  buildHelpCommandSpec,
  extractCommandCategories,
  filterGmxCommands,
  formatSampleCommandLine,
  parseCustomCommandBatch,
} from "../omniCommandHelpers";

describe("omniCommandHelpers", () => {
  it("catalog has unique command names across 7 categories", () => {
    const names = OFFICIAL_GROMACS_COMMANDS.map((c) => c.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names.length).toBeGreaterThanOrEqual(65);

    const categories = extractCommandCategories(OFFICIAL_GROMACS_COMMANDS);
    expect(categories[0]).toBe("ALL");
    expect(categories.length).toBe(8);
  });

  it("filters commands by category and case-insensitive search text", () => {
    const byName = filterGmxCommands(OFFICIAL_GROMACS_COMMANDS, "ALL", "  WHAM ");
    expect(byName.map((c) => c.name)).toEqual(["wham"]);

    const byCategory = filterGmxCommands(
      OFFICIAL_GROMACS_COMMANDS,
      "模拟计算引擎",
      ""
    );
    expect(byCategory.length).toBeGreaterThanOrEqual(5);
    expect(byCategory.every((c) => c.category === "模拟计算引擎")).toBe(true);

    const mismatch = filterGmxCommands(
      OFFICIAL_GROMACS_COMMANDS,
      "模拟计算引擎",
      "wham"
    );
    expect(mismatch).toEqual([]);
  });

  it("formats sample command line and help CommandSpec", () => {
    const grompp = OFFICIAL_GROMACS_COMMANDS.find((c) => c.name === "grompp")!;
    expect(formatSampleCommandLine("gmx_mpi", grompp)).toBe(
      `gmx_mpi grompp ${grompp.sampleArgs}`
    );

    expect(buildHelpCommandSpec("gmx", "trjconv")).toEqual({
      program: "gmx",
      args: ["help", "trjconv"],
      stdin: null,
      description: "gmx help trjconv",
    });
  });

  it("parses multi-line custom batches while skipping blank lines and comments", () => {
    const raw = `
      # first step
      gmx grompp -f em.mdp -c ions.gro -p topol.top -o em.tpr -maxwarn 1

      # second step with pipe
      echo "1 0" | gmx trjconv -s md.tpr -f md.xtc -o out.xtc
    `;
    const batch = parseCustomCommandBatch(raw, "gmx");
    expect(batch.specs).toHaveLength(2);
    expect(batch.specs[0].program).toBe("gmx");
    expect(batch.specs[0].args[0]).toBe("grompp");
    expect(batch.specs[1].stdin).toContain("1 0");
    expect(batch.maxwarn).toBe(1);
  });

  it("extracts the highest -maxwarn value across steps and handles invalid values safely", () => {
    const batch = parseCustomCommandBatch(
      "gmx grompp -f a.mdp -maxwarn 2\ngmx grompp -f b.mdp -maxwarn 5\ngmx grompp -f c.mdp -maxwarn nope",
      "gmx"
    );
    expect(batch.maxwarn).toBe(5);

    const none = parseCustomCommandBatch("gmx energy -f md.edr -o e.xvg", "gmx");
    expect(none.maxwarn).toBe(0);
  });

  it("deduplicates command history in MRU order and enforces the limit", () => {
    const h1 = appendCommandHistory(["cmd2", "cmd1"], "cmd1", 3);
    expect(h1).toEqual(["cmd1", "cmd2"]);

    const h2 = appendCommandHistory(["c3", "c2", "c1"], "c4", 3);
    expect(h2).toEqual(["c4", "c3", "c2"]);

    const blank = appendCommandHistory(["c1"], "   ", 3);
    expect(blank).toEqual(["c1"]);
  });
});
