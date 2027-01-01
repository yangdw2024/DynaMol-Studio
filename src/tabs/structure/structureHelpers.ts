import type { CommandSpec, ValidationResult } from "../../types/gromacs";

export interface ToolPreset {
  key: string;
  label: string;
  defaultIn: string;
  defaultOut: string;
  inFlag: string;
  outFlag: string;
  defaultArgs: string;
  needsOut: boolean;
}

export const STRUCTURE_TOOLS: ToolPreset[] = [
  { key: "pdb2gmx", label: "拓扑生成", defaultIn: "protein.pdb", defaultOut: "processed.gro", inFlag: "-f", outFlag: "-o", defaultArgs: "-p topol.top -ff amber99sb-ildn -water tip3p -ignh", needsOut: true },
  { key: "editconf", label: "盒子与平移", defaultIn: "processed.gro", defaultOut: "newbox.gro", inFlag: "-f", outFlag: "-o", defaultArgs: "-c -d 1.2 -bt cubic", needsOut: true },
  { key: "solvate", label: "填充溶剂", defaultIn: "newbox.gro", defaultOut: "solv.gro", inFlag: "-cp", outFlag: "-o", defaultArgs: "-cs spc216.gro -p topol.top", needsOut: true },
  { key: "genion", label: "添加离子", defaultIn: "ions.tpr", defaultOut: "ions.gro", inFlag: "-s", outFlag: "-o", defaultArgs: "-p topol.top -pname NA -nname CL -conc 0.15 -neutral", needsOut: true },
  { key: "insert-molecules", label: "插入小分子", defaultIn: "newbox.gro", defaultOut: "inserted.gro", inFlag: "-f", outFlag: "-o", defaultArgs: "-ci ligand.gro -nmol 10", needsOut: true },
  { key: "genconf", label: "阵列复制", defaultIn: "unit.gro", defaultOut: "array.gro", inFlag: "-f", outFlag: "-o", defaultArgs: "-nbox 2 2 2", needsOut: true },
  { key: "make_ndx", label: "交互式索引", defaultIn: "em.gro", defaultOut: "index.ndx", inFlag: "-f", outFlag: "-o", defaultArgs: "", needsOut: true },
  { key: "select", label: "动态几何选区", defaultIn: "md.tpr", defaultOut: "sel.ndx", inFlag: "-s", outFlag: "-on", defaultArgs: "-select 'resname SOL and z > 4'", needsOut: true },
  { key: "genrestr", label: "位置限制", defaultIn: "em.gro", defaultOut: "posre_lig.itp", inFlag: "-f", outFlag: "-o", defaultArgs: "-fc 1000 1000 1000", needsOut: true },
  { key: "confrms", label: "构象叠合", defaultIn: "em.gro", defaultOut: "fit.pdb", inFlag: "-f1", outFlag: "-o", defaultArgs: "-f2 npt.gro", needsOut: true },
  { key: "check", label: "完整性检查", defaultIn: "md.xtc", defaultOut: "", inFlag: "-f", outFlag: "", defaultArgs: "", needsOut: false },
  { key: "dump", label: "底层结构转储", defaultIn: "em.tpr", defaultOut: "", inFlag: "-s", outFlag: "", defaultArgs: "", needsOut: false },
  { key: "packmol", label: "Packmol 建盒", defaultIn: "packmol.inp", defaultOut: "packed.pdb", inFlag: "<", outFlag: "", defaultArgs: "", needsOut: false },
];

export function joinWorkspacePath(base: string, target: string): string {
  const cleanTarget = target.trim();
  if (!cleanTarget) return base.replace(/[\\/]+$/, "");
  if (
    /^[a-zA-Z]:[\\/]/.test(cleanTarget) ||
    cleanTarget.startsWith("/") ||
    cleanTarget.startsWith("\\\\")
  ) {
    return cleanTarget;
  }
  const cleanBase = base.replace(/[\\/]+$/, "");
  return cleanBase ? `${cleanBase}/${cleanTarget}` : cleanTarget;
}

export function tokenizeCliArgs(raw: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (quote) {
      if (ch === "\\" && quote === '"' && i + 1 < raw.length && (raw[i + 1] === '"' || raw[i + 1] === "\\")) {
        current += raw[i + 1];
        i++;
      } else if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
    } else if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = "";
      }
    } else {
      current += ch;
    }
  }
  if (current.length > 0) {
    tokens.push(current);
  }
  return tokens;
}

export function defaultStdinForTool(toolKey: string): string {
  if (toolKey === "genion") return "SOL\n";
  if (toolKey === "make_ndx") return "q\n";
  return "";
}

export interface StructureSpecInput {
  gmxBin: string;
  tool: ToolPreset;
  inFile: string;
  outFile: string;
  extraArgs: string;
  stdinText: string;
}

export function buildStructureCommandSpec(input: StructureSpecInput): CommandSpec {
  const extraTokens = tokenizeCliArgs(input.extraArgs);
  const stdin = input.stdinText.trim() ? `${input.stdinText.trim()}\n` : null;
  if (input.tool.key === "packmol") {
    return {
      program: "packmol",
      args: extraTokens,
      stdin,
      description: `Packmol (${input.inFile.trim() || "packmol.inp"})`,
    };
  }
  const args: string[] = [input.tool.key];
  if (input.inFile.trim() && input.tool.inFlag) {
    args.push(input.tool.inFlag, input.inFile.trim());
  }
  if (input.tool.needsOut && input.outFile.trim() && input.tool.outFlag) {
    args.push(input.tool.outFlag, input.outFile.trim());
  }
  args.push(...extraTokens);
  return {
    program: input.gmxBin,
    args,
    stdin,
    description: `Structure Tool: gmx ${input.tool.key}`,
  };
}

export function formatCommandPreview(spec: CommandSpec, toolKey: string, inFile: string): string {
  const stdinPrefix = spec.stdin ? `echo "${spec.stdin.trim()}" | ` : "";
  const argPart = spec.args.length > 0 ? ` ${spec.args.join(" ")}` : "";
  const packmolRedir = toolKey === "packmol" && !spec.stdin ? ` < ${inFile.trim() || "packmol.inp"}` : "";
  return `${stdinPrefix}${spec.program}${argPart}${packmolRedir}`;
}

export function parseDefinesList(definesText: string): string[] {
  return definesText
    .split(/[\s,]+/)
    .map((s) => s.trim().replace(/^-D/, ""))
    .filter(Boolean);
}

export function resolveGroValidationTarget(inFile: string, outFile: string): string {
  return inFile.endsWith(".gro") ? inFile : outFile || inFile;
}

export function resolveValidationTone(status: ValidationResult["status"]): {
  bg: string;
  color: string;
} {
  if (status === "PASS") return { bg: "var(--ok-soft)", color: "var(--ok)" };
  if (status === "WARNING") return { bg: "var(--warn-soft)", color: "var(--warn)" };
  return { bg: "var(--danger-soft)", color: "var(--danger)" };
}
