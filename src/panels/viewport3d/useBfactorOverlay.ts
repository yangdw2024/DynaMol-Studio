import { useCallback, useRef, useState } from "react";
import { triggerTextDownload } from "../../utils/chartTheme";
import {
  applyRmsfToAtoms,
  buildBfactorCsv,
  computeBfactorStats,
  parseRmsfXvg,
} from "./bfactorColoring";
import type { BfactorStats, RmsfResiduePoint } from "./bfactorColoring";
import type { ColorScheme } from "./types";

interface UseBfactorOverlayArgs {
  atomsRef: { current: any[] };
  activeStructureFile: string;
  onColorSchemeChange: (scheme: ColorScheme) => void;
  onLog: (stream: "stdout" | "stderr" | "system", text: string) => void;
}

/**
 * Manages PDB native B-factor stats + optional GROMACS `rmsf.xvg` thermal overlay
 * mapped onto live 3Dmol atoms without re-parsing the GLModel.
 */
export function useBfactorOverlay({
  atomsRef,
  activeStructureFile,
  onColorSchemeChange,
  onLog,
}: UseBfactorOverlayArgs) {
  const [bfactorStats, setBfactorStats] = useState<BfactorStats | null>(null);
  const [bfactorVersion, setBfactorVersion] = useState(0);
  const originalBRef = useRef<number[]>([]);
  const rmsfOverlayRef = useRef<{ fileName: string; points: RmsfResiduePoint[] } | null>(null);

  const syncFromLoadedAtoms = useCallback((atoms: any[], structureName: string) => {
    originalBRef.current = atoms.map((a: any) =>
      typeof a?.b === "number" && Number.isFinite(a.b) ? a.b : 0
    );
    const activeOverlay = rmsfOverlayRef.current;
    if (activeOverlay && activeOverlay.points.length > 0) {
      const cov = applyRmsfToAtoms(atoms, activeOverlay.points);
      setBfactorStats(
        computeBfactorStats(
          atoms,
          "rmsf_xvg",
          activeOverlay.fileName,
          cov.matchedResidues,
          cov.totalResidues
        )
      );
    } else {
      setBfactorStats(
        computeBfactorStats(atoms, "pdb", structureName ? `PDB (${structureName})` : "PDB B-Factor")
      );
    }
    setBfactorVersion((v) => v + 1);
  }, []);

  const importRmsfXvg = useCallback(
    (fileName: string, rawText: string) => {
      const points = parseRmsfXvg(rawText);
      if (points.length === 0) {
        onLog("stderr", `无法从 ${fileName} 解析有效 RMSF 数据（需两列: 残基编号 RMSF/nm）`);
        return;
      }
      const atoms = atomsRef.current;
      for (let i = 0; i < atoms.length; i++) {
        atoms[i].b = originalBRef.current[i] ?? 0;
      }
      const cov = applyRmsfToAtoms(atoms, points);
      rmsfOverlayRef.current = { fileName, points };
      setBfactorStats(
        computeBfactorStats(atoms, "rmsf_xvg", fileName, cov.matchedResidues, cov.totalResidues)
      );
      setBfactorVersion((v) => v + 1);
      onColorSchemeChange("bfactor");
      onLog(
        "system",
        `已将 ${fileName} (${points.length} 条残基 RMSF) 映射至 3D 结构 (${cov.matchedResidues}/${cov.totalResidues} 残基匹配)`
      );
    },
    [atomsRef, onColorSchemeChange, onLog]
  );

  const resetRmsfOverlay = useCallback(() => {
    const atoms = atomsRef.current;
    for (let i = 0; i < atoms.length; i++) {
      atoms[i].b = originalBRef.current[i] ?? 0;
    }
    rmsfOverlayRef.current = null;
    setBfactorStats(
      computeBfactorStats(
        atoms,
        "pdb",
        activeStructureFile ? `PDB (${activeStructureFile})` : "PDB B-Factor"
      )
    );
    setBfactorVersion((v) => v + 1);
    onLog("system", "已还原为结构文件原始 PDB B-Factor 数值");
  }, [activeStructureFile, atomsRef, onLog]);

  const exportBfactorCsv = useCallback(() => {
    const atoms = atomsRef.current;
    if (atoms.length === 0) return;
    const csv = buildBfactorCsv(atoms);
    const stem = (activeStructureFile || "structure").replace(/\.[^.]+$/, "");
    triggerTextDownload(`${stem}_bfactor_rmsf.csv`, csv, "text/csv;charset=utf-8");
    onLog("system", `已导出残基柔性 B-Factor/RMSF 表 (${stem}_bfactor_rmsf.csv)`);
  }, [activeStructureFile, atomsRef, onLog]);

  return {
    bfactorStats,
    bfactorVersion,
    syncFromLoadedAtoms,
    importRmsfXvg,
    resetRmsfOverlay,
    exportBfactorCsv,
  };
}
