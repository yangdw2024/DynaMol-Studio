import { useCallback, useEffect, useRef, useState } from "react";
import * as $3Dmol from "3dmol";
import type { Structure3DData } from "../types/gromacs";
import {
  closeXtcSession,
  getXtcFrameBinary,
  loadStructure3D,
  openXtcSession,
  parseGmxfPacket,
} from "../services/tauriBridge";
import { autoContrastTextColor } from "../utils/appearance";
import { SOLUTE_SEL, SOLVENT_SEL } from "./viewport3d/types";
import type {
  CanvasBg,
  ColorScheme,
  LabelScope,
  MeasureMode,
  MoleculeViewport3DProps,
  RenderStyle,
  ViewPreset,
} from "./viewport3d/types";
import {
  drawMeasurementsOnViewer,
  drawSoluteAtomLabels,
  extractPickedAtomCoord,
  pushPickedAtomForMeasure,
  syncMeasurementsWithLiveAtoms,
} from "./viewport3d/geometryMeasure";
import type { GeometryMeasurement, PickedAtomCoord } from "./viewport3d/geometryMeasure";
import {
  buildColorSpec,
  buildStyleSpec,
  computeUnitCellGeometry,
  computeZCutPlane,
  joinViewportPath,
  resolveEffectiveRenderStyle,
  resolveThemeCanvasBg,
  resolveViewportBgHex,
} from "./viewport3d/viewportMath";
import { TrajectoryPlayerBar } from "./viewport3d/TrajectoryPlayerBar";
import { ViewportOverlayHud } from "./viewport3d/ViewportOverlayHud";
import { ViewportToolbar } from "./viewport3d/ViewportToolbar";
import { useBfactorOverlay } from "./viewport3d/useBfactorOverlay";
import { useViewportStreaming } from "./viewport3d/useViewportStreaming";

/**
 * 3Dmol lifecycle + XTC/DMTJ binary streaming orchestrator. The style pipeline
 * covers ballstick, licorice, stick, cartoon, sphere, and line (viewportMath).
 */
export const MoleculeViewport3D: React.FC<MoleculeViewport3DProps> = ({
  workDir,
  overview,
  activeStructureFile,
  theme,
  onChangeFile,
  onSeedDemoWorkspace,
  onLog,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewerRef = useRef<any>(null);
  const modelRef = useRef<any>(null);
  const atomsRef = useRef<any[]>([]);
  const sessionIdRef = useRef<string | null>(null);
  const frameCursorRef = useRef<number>(0);
  const activeFrameAtomsRef = useRef<number | null>(null);
  const liveBox9ARef = useRef<Float32Array | null>(null);
  const liveZBoundsARef = useRef<[number, number] | null>(null);

  const [data, setData] = useState<Structure3DData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [renderStyle, setRenderStyle] = useState<RenderStyle>("ballstick");
  const [colorScheme, setColorScheme] = useState<ColorScheme>("default");
  const [showSolvent, setShowSolvent] = useState(false);
  const [showBox, setShowBox] = useState(true);
  const [canvasBg, setCanvasBg] = useState<CanvasBg>("auto");
  const [enableZCut, setEnableZCut] = useState(false);
  const [zCutRatio, setZCutRatio] = useState(0.75);
  const [labelScope, setLabelScope] = useState<LabelScope>("off");
  const [pickedAtomInfo, setPickedAtomInfo] = useState("");
  const [measureMode, setMeasureMode] = useState<MeasureMode>("off");
  const [pendingAtoms, setPendingAtoms] = useState<PickedAtomCoord[]>([]);
  const [measurements, setMeasurements] = useState<GeometryMeasurement[]>([]);
  const measureModeRef = useRef<MeasureMode>("off");
  const pendingAtomsRef = useRef<PickedAtomCoord[]>([]);
  const measureSeqRef = useRef<number>(1);
  measureModeRef.current = measureMode;
  pendingAtomsRef.current = pendingAtoms;

  const availableFiles = [...(overview?.gro_files ?? []), ...(overview?.pdb_files ?? [])];
  const availableXtcs = [...(overview?.xtc_files ?? []), ...(overview?.dmtj_files ?? [])];

  const resolveBgHex = useCallback(() => resolveViewportBgHex(canvasBg, theme), [canvasBg, theme]);
  const bfactor = useBfactorOverlay({ atomsRef, activeStructureFile, onColorSchemeChange: setColorScheme, onLog });

  // Triclinic/orthorhombic unit-cell wireframe + SA Z-cut plane, no GLModel rebuild.
  const redrawShapesOnly = useCallback(
    (viewer: any, bgHex: string) => {
      if (!viewer || !data) return;
      try { viewer.removeAllShapes?.(); } catch { /* ignore */ }
      const { vA, vB, vC, edges } = computeUnitCellGeometry(liveBox9ARef.current, data.box_dims);
      if (showBox && vA[0] > 0.1 && vB[1] > 0.1 && vC[2] > 0.1) {
        const boxColor = bgHex === "#ffffff" || bgHex === "#f8fafc" ? "#64748b" : "#94a3b8";
        for (const [s, e] of edges) {
          viewer.addLine({
            start: { x: s[0], y: s[1], z: s[2] },
            end: { x: e[0], y: e[1], z: e[2] },
            color: boxColor, dashed: true, dashLength: 0.6, gapLength: 0.4, opacity: 0.65,
          });
        }
      }
      if (enableZCut) {
        const { bx, by, zCutA } = computeZCutPlane(vA, vB, vC, liveZBoundsARef.current, data.z_min, data.z_max, zCutRatio);
        viewer.addBox({ center: { x: bx / 2, y: by / 2, z: zCutA }, dimensions: { w: bx, h: by, d: 0.35 }, color: "#f43f5e", opacity: 0.35 });
      }
      drawMeasurementsOnViewer(viewer, measurements, pendingAtoms, bgHex);
    },
    [data, showBox, enableZCut, zCutRatio, measurements, pendingAtoms]
  );

  const applyModelStyles = useCallback(
    (viewer: any, playingFastLod: boolean) => {
      if (!viewer || !modelRef.current) return;
      const colorSpec = buildColorSpec(colorScheme, bfactor.bfactorStats);
      const effectiveStyle = resolveEffectiveRenderStyle(
        renderStyle,
        atomsRef.current.length,
        playingFastLod
      );
      viewer.setStyle(SOLUTE_SEL, buildStyleSpec(effectiveStyle, colorSpec));
      if (showSolvent) {
        viewer.setStyle(SOLVENT_SEL, { line: { color: "#38bdf8", opacity: 0.45 } });
      } else {
        viewer.setStyle(SOLVENT_SEL, {});
      }
      const activeN = activeFrameAtomsRef.current;
      if (activeN !== null && activeN < atomsRef.current.length) {
        const evaporatedSerials = atomsRef.current
          .slice(activeN)
          .map((a: any) => a.serial)
          .filter((s: any) => typeof s === "number");
        if (evaporatedSerials.length > 0) viewer.setStyle({ serial: evaporatedSerials }, {});
      }
    },
    [colorScheme, bfactor.bfactorStats, renderStyle, showSolvent]
  );

  const stream = useViewportStreaming({
    workDir,
    activeStructureFile,
    availableXtcs,
    onLog,
    openXtcSession,
    getXtcFrameBinary,
    parseGmxfPacket,
    viewerRef,
    modelRef,
    atomsRef,
    sessionIdRef,
    frameCursorRef,
    activeFrameAtomsRef,
    liveBox9ARef,
    liveZBoundsARef,
    applyModelStyles,
    redrawShapesOnly,
    resolveBgHex,
  });

  // Auto-pick a structure file if none selected or missing from the new workspace.
  useEffect(() => {
    if (
      availableFiles.length > 0 &&
      (!activeStructureFile || !availableFiles.includes(activeStructureFile))
    ) {
      const preferred =
        availableFiles.find((f) => f === "demo_md.gro") ||
        availableFiles.find((f) => f === "md.gro") ||
        availableFiles.find((f) => f === "npt.gro") ||
        availableFiles.find((f) => f === "em.gro") ||
        availableFiles[0];
      if (preferred && preferred !== activeStructureFile) onChangeFile(preferred);
    }
  }, [activeStructureFile, availableFiles.join(",")]);

  const reloadStructure = async (targetFile: string) => {
    if (!targetFile) return;
    setLoading(true);
    setError(null);
    try {
      const res = await loadStructure3D(joinViewportPath(workDir, targetFile), 4500);
      stream.resetLiveState();
      setData(res);
      onLog(
        "system",
        `3D 视口已加载 ${res.file_name} (总原子 ${res.total_atoms}，溶质 ${res.solute_atoms}，溶剂 ${res.solvent_atoms})`
      );
    } catch (err) {
      setError(String(err));
      onLog("stderr", `加载 3D 结构失败: ${err}`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setPickedAtomInfo("");
    setPendingAtoms([]);
    setMeasurements([]);
    setError(null);
    if (activeStructureFile) void reloadStructure(activeStructureFile);
    else setData(null);
  }, [workDir, activeStructureFile]);

  // Keep active geometry measurements synchronized with live trajectory frame coordinates.
  useEffect(() => {
    if (measurements.length === 0 || atomsRef.current.length === 0) return;
    setMeasurements((prev) => syncMeasurementsWithLiveAtoms(prev, atomsRef.current));
  }, [stream.frameIdx]);

  // Initialize the 3Dmol WebGL viewer + ResizeObserver once.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const viewer = ($3Dmol as any).createViewer(el, {
      backgroundColor: resolveThemeCanvasBg(theme),
      antialias: true,
    });
    viewerRef.current = viewer;
    const ro = new ResizeObserver(() => {
      try {
        viewer.resize();
        viewer.render();
      } catch {
        /* ignore during unmount */
      }
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      if (sessionIdRef.current) {
        void closeXtcSession(sessionIdRef.current);
        sessionIdRef.current = null;
      }
      try {
        viewer.clear();
      } catch {
        /* ignore */
      }
      viewerRef.current = null;
      modelRef.current = null;
      atomsRef.current = [];
    };
  }, []);

  // Build the static topology GLModel when structure topology or matched PDB changes.
  const activePdbString = stream.xtcSession?.matched_pdb_data || data?.pdb_data || "";

  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    const bgHex = resolveBgHex();
    viewer.setBackgroundColor(bgHex, 1.0);
    viewer.clear();
    modelRef.current = null;
    atomsRef.current = [];
    if (!activePdbString || !data) {
      viewer.render();
      return;
    }
    const model = viewer.addModel(activePdbString, "pdb", { keepH: true });
    modelRef.current = model;
    atomsRef.current = model.selectedAtoms({});
    bfactor.syncFromLoadedAtoms(atomsRef.current, activeStructureFile);
    applyModelStyles(viewer, false);
    redrawShapesOnly(viewer, bgHex);
    model.setClickable({}, true, (atom: any) => {
      if (!atom) return;
      setPickedAtomInfo(
        `${atom.resn}${atom.resi}:${atom.atom} (${atom.elem}) · (${(atom.x / 10).toFixed(3)}, ${(atom.y / 10).toFixed(3)}, ${(atom.z / 10).toFixed(3)}) nm`
      );
      const picked = extractPickedAtomCoord(atom);
      if (picked && measureModeRef.current !== "off") {
        const { nextPending, completed } = pushPickedAtomForMeasure(
          measureModeRef.current,
          pendingAtomsRef.current,
          picked,
          measureSeqRef.current
        );
        setPendingAtoms(nextPending);
        if (completed) {
          measureSeqRef.current += 1;
          setMeasurements((prev) => [...prev, completed]);
          onLog("system", `3D 几何测量 (${completed.kind}): ${completed.formatted}`);
        }
      }
    });
    viewer.zoomTo(showSolvent ? {} : SOLUTE_SEL);
    viewer.render();
  }, [activePdbString]);

  // Update styles, labels, background, box & Z-cut without resetting camera or reparsing PDB.
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || !modelRef.current || !data) return;
    const bgHex = resolveBgHex();
    viewer.setBackgroundColor(bgHex, 1.0);
    try { viewer.removeAllLabels?.(); } catch { /* ignore */ }
    applyModelStyles(viewer, stream.isPlaying);
    redrawShapesOnly(viewer, bgHex);
    if (!stream.isPlaying) {
      drawSoluteAtomLabels(viewer, modelRef.current, SOLUTE_SEL, labelScope, bgHex, autoContrastTextColor(bgHex));
    }
    viewer.render();
  }, [
    renderStyle, colorScheme, bfactor.bfactorVersion, showSolvent, showBox, canvasBg,
    enableZCut, zCutRatio, labelScope, theme, stream.isPlaying, applyModelStyles,
    redrawShapesOnly, resolveBgHex, data,
  ]);

  const applyViewPreset = (preset: ViewPreset) => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    viewer.zoomTo(showSolvent ? {} : SOLUTE_SEL);
    if (preset === "side") viewer.rotate(90, "y");
    else if (preset === "top") viewer.rotate(90, "x");
    viewer.render();
  };

  const shownBox = stream.liveBoxNm || data?.box_dims || [0, 0, 0];

  return (
    <div className="gmx-panel flex flex-col overflow-hidden">
      <ViewportToolbar
        workDir={workDir}
        overview={overview}
        data={data}
        activeStructureFile={activeStructureFile}
        activeXtcFile={stream.activeXtcFile}
        frameIdx={stream.frameIdx}
        viewerRef={viewerRef}
        onLog={onLog}
        availableFiles={availableFiles}
        loading={loading}
        renderStyle={renderStyle}
        labelScope={labelScope}
        colorScheme={colorScheme}
        showSolvent={showSolvent}
        showBox={showBox}
        enableZCut={enableZCut}
        canvasBg={canvasBg}
        measureMode={measureMode}
        onChangeFile={onChangeFile}
        onReload={() => void reloadStructure(activeStructureFile)}
        onSeedDemoWorkspace={onSeedDemoWorkspace}
        onRenderStyleChange={setRenderStyle}
        onLabelScopeChange={setLabelScope}
        onColorSchemeChange={setColorScheme}
        onToggleSolvent={() => setShowSolvent((v) => !v)}
        onToggleBox={() => setShowBox((v) => !v)}
        onToggleZCut={() => setEnableZCut((v) => !v)}
        onCanvasBgChange={setCanvasBg}
        onMeasureModeChange={(m) => { setMeasureMode(m); setPendingAtoms([]); }}
        onApplyViewPreset={applyViewPreset}
        onImportRmsfXvg={bfactor.importRmsfXvg}
      />
      <div className="relative flex-1 min-h-[240px] w-full overflow-hidden">
        <div ref={containerRef} className="w-full h-full relative" />
        <ViewportOverlayHud
          loading={loading}
          error={error}
          data={data}
          pickedAtomInfo={pickedAtomInfo}
          enableZCut={enableZCut}
          zCutRatio={zCutRatio}
          shownBox={shownBox}
          xtcSession={stream.xtcSession}
          activeFrameAtoms={stream.activeFrameAtoms}
          measureMode={measureMode}
          pendingAtoms={pendingAtoms}
          measurements={measurements}
          onRemoveMeasurement={(id) => setMeasurements((prev) => prev.filter((x) => x.id !== id))}
          onClearMeasurements={() => { setPendingAtoms([]); setMeasurements([]); }}
          onCopyMeasurements={(tsv) => {
            void navigator.clipboard?.writeText(tsv);
            onLog("system", `已复制 ${measurements.length} 条 3D 几何测量记录 (TSV)`);
          }}
          onSeedDemoWorkspace={onSeedDemoWorkspace}
          onZCutRatioChange={setZCutRatio}
          colorScheme={colorScheme}
          bfactorStats={bfactor.bfactorStats}
          onResetRmsfOverlay={bfactor.resetRmsfOverlay}
          onExportBfactorCsv={bfactor.exportBfactorCsv}
        />
      </div>
      <TrajectoryPlayerBar
        workDir={workDir}
        activeXtcFile={stream.activeXtcFile}
        availableXtcs={availableXtcs}
        xtcSession={stream.xtcSession}
        isPlaying={stream.isPlaying}
        frameIdx={stream.frameIdx}
        currentTimePs={stream.currentTimePs}
        playSpeed={stream.playSpeed}
        frameStride={stream.frameStride}
        unwrapPbc={stream.unwrapPbc}
        onActiveXtcFileChange={stream.onActiveXtcFileChange}
        onTogglePlay={stream.onTogglePlay}
        onPrevFrame={stream.onPrevFrame}
        onNextFrame={stream.onNextFrame}
        onScrub={stream.onScrub}
        onPlaySpeedChange={stream.onPlaySpeedChange}
        onFrameStrideChange={stream.onFrameStrideChange}
        onUnwrapChange={stream.onUnwrapChange}
      />
    </div>
  );
};
