import type { CommandSpec } from "../../types/gromacs";
import { parseCommandLineToSpec } from "../../utils/commandParser";
import type { GmxCommandInfo } from "./gmxCommandCatalog";

export const MAX_COMMAND_HISTORY = 20;

export function extractCommandCategories(commands: readonly GmxCommandInfo[]): string[] {
  const seen = new Set<string>();
  for (const cmd of commands) {
    seen.add(cmd.category);
  }
  return ["ALL", ...Array.from(seen)];
}

export function filterGmxCommands(
  commands: readonly GmxCommandInfo[],
  selectedCategory: string,
  search: string
): GmxCommandInfo[] {
  const q = search.trim().toLowerCase();
  return commands.filter((cmd) => {
    const matchCat = selectedCategory === "ALL" || cmd.category === selectedCategory;
    const matchText =
      !q ||
      cmd.name.toLowerCase().includes(q) ||
      cmd.brief.toLowerCase().includes(q) ||
      cmd.category.toLowerCase().includes(q);
    return matchCat && matchText;
  });
}

export function formatSampleCommandLine(gmxBin: string, cmd: GmxCommandInfo): string {
  return `${gmxBin} ${cmd.name} ${cmd.sampleArgs}`;
}

export function buildHelpCommandSpec(gmxBin: string, cmdName: string): CommandSpec {
  return {
    program: gmxBin,
    args: ["help", cmdName],
    stdin: null,
    description: `gmx help ${cmdName}`,
  };
}

export interface ParsedCommandBatch {
  specs: CommandSpec[];
  maxwarn: number;
}

export function parseCustomCommandBatch(raw: string, gmxBin: string): ParsedCommandBatch {
  const lines = raw
    .trim()
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"));

  const specs = lines.map((line, idx) =>
    parseCommandLineToSpec(
      line,
      `Custom Command #${idx + 1}: ${line.slice(0, 30)}...`,
      gmxBin
    )
  );

  const maxwarn = specs.reduce((max, spec) => {
    const idx = spec.args.indexOf("-maxwarn");
    if (idx !== -1) {
      const val = Number(spec.args[idx + 1]) || 0;
      return Math.max(max, val);
    }
    return max;
  }, 0);

  return { specs, maxwarn };
}

export function appendCommandHistory(
  prev: readonly string[],
  entry: string,
  limit = MAX_COMMAND_HISTORY
): string[] {
  const trimmed = entry.trim();
  if (!trimmed) return [...prev];
  return [trimmed, ...prev.filter((item) => item !== trimmed)].slice(0, Math.max(1, limit));
}
