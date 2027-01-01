import type { CommandSpec } from "../../types/gromacs";

export type ComplexPrepPreset = "protein_ligand" | "membrane_protein" | "custom_group";

export interface ComplexPrepConfig {
  gmxBin: string;
  structureFile: string;
  ligandGroFile: string;
  indexOutFile: string;
  posreOutFile: string;
  preset: ComplexPrepPreset;
  ligandResname: string;
  lipidResname: string;
  customSelection: string;
  customGroupName: string;
  forceConstant: number;
  heavyAtomsOnly: boolean;
}

export const DEFAULT_COMPLEX_PREP_CONFIG: ComplexPrepConfig = {
  gmxBin: "gmx",
  structureFile: "solv_ions.gro",
  ligandGroFile: "ligand.gro",
  indexOutFile: "index.ndx",
  posreOutFile: "posre_lig.itp",
  preset: "protein_ligand",
  ligandResname: "LIG",
  lipidResname: "POPC",
  customSelection: "r LIG | r ZN",
  customGroupName: "BindingSite",
  forceConstant: 1000,
  heavyAtomsOnly: true,
};

export function sanitizeGmxToken(raw: string, fallback: string): string {
  const cleaned = raw.replace(/[\r\n\0;|&$`"'<>\\]/g, "").trim();
  const compact = cleaned.replace(/\s+/g, "_");
  return compact.length > 0 ? compact.slice(0, 48) : fallback;
}

export function sanitizeNdxExpression(raw: string, fallback: string): string {
  const cleaned = raw.replace(/[\r\n\0;$`"'<>\\]/g, "").trim();
  return cleaned.length > 0 ? cleaned.slice(0, 120) : fallback;
}

export function clampForceConstant(fc: number): number {
  if (!Number.isFinite(fc)) return 1000;
  return Math.max(10, Math.min(50000, Math.round(fc)));
}

export function buildMakeNdxStdin(cfg: ComplexPrepConfig): string {
  if (cfg.preset === "protein_ligand") {
    const lig = sanitizeGmxToken(cfg.ligandResname, "LIG");
    return [`r ${lig} & ! a H*`, `1 | r ${lig}`, "q"].join("\n") + "\n";
  }
  if (cfg.preset === "membrane_protein") {
    const lipid = sanitizeGmxToken(cfg.lipidResname, "POPC");
    return [`1 | r ${lipid}`, "q"].join("\n") + "\n";
  }
  const expr = sanitizeNdxExpression(cfg.customSelection, "r LIG");
  return [expr, "q"].join("\n") + "\n";
}

export function buildComplexIndexCommand(cfg: ComplexPrepConfig): CommandSpec {
  const gmx = sanitizeGmxToken(cfg.gmxBin, "gmx");
  const structFile = sanitizeNdxExpression(cfg.structureFile, "solv_ions.gro");
  const outFile = sanitizeNdxExpression(cfg.indexOutFile, "index.ndx");
  return {
    program: gmx,
    args: ["make_ndx", "-f", structFile, "-o", outFile],
    stdin: buildMakeNdxStdin(cfg),
    description: `Complex Index Builder (${cfg.preset}): ${outFile}`,
  };
}

export function buildLigandRestraintCommands(cfg: ComplexPrepConfig): CommandSpec[] {
  const gmx = sanitizeGmxToken(cfg.gmxBin, "gmx");
  const ligGro = sanitizeNdxExpression(cfg.ligandGroFile, "ligand.gro");
  const posreOut = sanitizeNdxExpression(cfg.posreOutFile, "posre_lig.itp");
  const fc = String(clampForceConstant(cfg.forceConstant));

  if (!cfg.heavyAtomsOnly) {
    return [
      {
        program: gmx,
        args: ["genrestr", "-f", ligGro, "-o", posreOut, "-fc", fc, fc, fc],
        stdin: "0\n",
        description: `Ligand Restraints (all atoms): ${posreOut}`,
      },
    ];
  }

  return [
    {
      program: gmx,
      args: ["make_ndx", "-f", ligGro, "-o", "index_lig_heavy.ndx"],
      stdin: "0 & ! a H*\nq\n",
      description: "Ligand Heavy-Atom Index (index_lig_heavy.ndx)",
    },
    {
      program: gmx,
      args: [
        "genrestr",
        "-f",
        ligGro,
        "-n",
        "index_lig_heavy.ndx",
        "-o",
        posreOut,
        "-fc",
        fc,
        fc,
        fc,
      ],
      stdin: "3\n",
      description: `Ligand Heavy-Atom Restraints: ${posreOut}`,
    },
  ];
}

export function buildPosreIncludeSnippet(
  posreOutFile: string,
  defineName = "POSRES_LIG"
): string {
  const file = sanitizeNdxExpression(posreOutFile, "posre_lig.itp");
  const macro = sanitizeGmxToken(defineName, "POSRES_LIG");
  return `#ifdef ${macro}\n#include "${file}"\n#endif\n`;
}

export function buildCouplingGroupsSummary(cfg: ComplexPrepConfig): {
  tcGrps: string;
  indexGroupHint: string;
} {
  if (cfg.preset === "protein_ligand") {
    const lig = sanitizeGmxToken(cfg.ligandResname, "LIG");
    return {
      tcGrps: `Protein_${lig} Water_and_ions`,
      indexGroupHint: `1 | r ${lig}（合并蛋白与配体作为单一控温组，避免小分子自由度过少导致温度震荡）`,
    };
  }
  if (cfg.preset === "membrane_protein") {
    const lipid = sanitizeGmxToken(cfg.lipidResname, "POPC");
    return {
      tcGrps: `Protein_${lipid} Water_and_ions`,
      indexGroupHint: `1 | r ${lipid}（蛋白+磷脂双层与溶剂离子分别控温，适配半各向同性膜体系）`,
    };
  }
  const grp = sanitizeGmxToken(cfg.customGroupName, "BindingSite");
  return {
    tcGrps: `${grp} Water_and_ions`,
    indexGroupHint: `自定义选区：${sanitizeNdxExpression(cfg.customSelection, "r LIG")}`,
  };
}
