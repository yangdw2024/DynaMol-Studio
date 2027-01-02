import type { ThemeMode, WorkspaceOverview } from "../../types/gromacs";

/**
 * Public props contract for the 3D molecular viewport panel. Kept 100%
 * identical to the original monolithic `MoleculeViewport3D` interface so
 * `src/App.tsx` requires zero breaking changes.
 */
export interface MoleculeViewport3DProps {
  workDir: string;
  overview: WorkspaceOverview | null;
  activeStructureFile: string;
  theme: ThemeMode;
  onChangeFile: (file: string) => void;
  onSeedDemoWorkspace?: () => void;
  onLog: (stream: "stdout" | "stderr" | "system", text: string) => void;
}

export type RenderStyle =
  | "ballstick"
  | "licorice"
  | "stick"
  | "cartoon"
  | "sphere"
  | "line";

export type ColorScheme = "default" | "chain" | "residue" | "spectrum" | "bfactor";

export type CanvasBg = "auto" | "white" | "dark" | "black";

export type LabelScope = "off" | "heavy" | "all";

export type MeasureMode = "off" | "distance" | "angle" | "dihedral";

export type ViewPreset = "front" | "side" | "top" | "reset";

/** 3Dmol selection for every water model residue name supported by GROMACS. */
export const SOLVENT_SEL = { resn: ["SOL", "HOH", "WAT", "TIP3", "SPC"] };
/** 3Dmol selection for the dry solute (everything that is not solvent). */
export const SOLUTE_SEL = { not: SOLVENT_SEL };

/** Above this atom count the streaming player drops to line LOD for live frames. */
export const AUTO_LOD_ATOM_THRESHOLD = 12000;
/** Upper bound on the in-memory ring cache of decoded XTC/DMTJ binary frames. */
export const RING_CACHE_MAX_FRAMES = 24;
