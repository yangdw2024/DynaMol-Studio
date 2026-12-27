import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Box,
  Camera,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  Film,
  FolderOpen,
  Layers,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Sparkles,
} from "lucide-react";
import * as $3Dmol from "3dmol";
import type {
  ParsedGmxfFrame,
  Structure3DData,
  ThemeMode,
  WorkspaceOverview,
  XtcTrajectorySummary,
} from "../types/gromacs";
import {
  closeXtcSession,
  exportMolnovaScene,
  getXtcFrameBinary,
  loadStructure3D,
  openXtcSession,
  parseGmxfPacket,
  pickFile,
} from "../services/tauriBridge";
import { autoContrastTextColor } from "../utils/appearance";
import { triggerTextDownload } from "../utils/chartTheme";

interface MoleculeViewport3DProps {
  workDir: string;
  overview: WorkspaceOverview | null;
  activeStructureFile: string;
  theme: ThemeMode;
  onChangeFile: (file: string) => void;
  onSeedDemoWorkspace?: () => void;
  onLog: (stream: "stdout" | "stderr" | "system", text: string) => void;
}

type RenderStyle = "ballstick" | "licorice" | "stick" | "cartoon" | "sphere" | "line";
type ColorScheme = "default" | "chain" | "residue" | "spectrum";
type CanvasBg = "auto" | "white" | "dark" | "black";
type LabelScope = "off" | "heavy" | "all";

const SOLVENT_SEL = { resn: ["SOL", "HOH", "WAT", "TIP3", "SPC"] };
const SOLUTE_SEL = { not: SOLVENT_SEL };
const AUTO_LOD_ATOM_THRESHOLD = 12000;
const RING_CACHE_MAX_FRAMES = 24;

function resolveThemeCanvasBg(theme: ThemeMode): string {
  switch (theme) {
    case "light":
      return "#f8fafc";
    case "ivory":
      return "#faf7f2";
    case "cyan":
      return "#eef6f8";
    case "nord":
      return "#2e3440";
    case "graphite":
      return "#14171d";
    case "emerald":
      return "#121715";
    case "amber":
      return "#161411";
    case "obsidian":
      return "#050507";
    case "midnight":
    default:
      return "#0c1324";
  }
}

function joinPath(dir: string, file: string): string {
  if (!file) return dir;
  if (/^[a-zA-Z]:[\\/]/.test(file) || file.startsWith("/")) return file;
  return `${dir.replace(/[\\/]+$/, "")}/${file}`;
}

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
  const [pickedAtomInfo, setPickedAtomInfo] = useState<string>("");

  // Pure-Rust .xtc binary trajectory streaming player state
  const [activeXtcFile, setActiveXtcFile] = useState<string>("");
  const [xtcSession, setXtcSession] = useState<XtcTrajectorySummary | null>(null);
  const [frameIdx, setFrameIdx] = useState<number>(0);
  const [currentTimePs, setCurrentTimePs] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [playSpeed, setPlaySpeed] = useState<number>(1);
  const [frameStride, setFrameStride] = useState<number>(1);
  const [unwrapPbc, setUnwrapPbc] = useState<boolean>(true);
  const [liveBoxNm, setLiveBoxNm] = useState<[number, number, number] | null>(null);
  const [activeFrameAtoms, setActiveFrameAtoms] = useState<number | null>(null);

  const sessionIdRef = useRef<string | null>(null);
  const frameCursorRef = useRef<number>(0);
  const activeFrameAtomsRef = useRef<number | null>(null);
  const frameCacheRef = useRef<Map<string, ParsedGmxfFrame>>(new Map());
  const inFlightRef = useRef<boolean>(false);
  const pendingSeekRef = useRef<number | null>(null);
  const liveBox9ARef = useRef<Float32Array | null>(null);
  const liveZBoundsARef = useRef<[number, number] | null>(null);

  const availableFiles = [
    ...(overview?.gro_files ?? []),
    ...(overview?.pdb_files ?? []),
  ];
  const availableXtcs = [
    ...(overview?.xtc_files ?? []),
    ...(overview?.dmtj_files ?? []),
  ];

  const resolveBgHex = useCallback(() => {
    if (canvasBg === "white") return "#ffffff";
    if (canvasBg === "black") return "#05070a";
    if (canvasBg === "dark") return "#181c24";
    return resolveThemeCanvasBg(theme);
  }, [canvasBg, theme]);

  // Draw triclinic/orthorhombic 8-vertex unit-cell wireframe + SA Z-Cut plane without rebuilding GLModel
  const redrawShapesOnly = useCallback(
    (viewer: any, bgHex: string) => {
      if (!viewer || !data) return;
      try {
        viewer.removeAllShapes?.();
      } catch {
        /* ignore */
      }

      const box9 = liveBox9ARef.current;
      const vA: [number, number, number] = box9
        ? [box9[0], box9[1], box9[2]]
        : [data.box_dims[0] * 10, 0, 0];
      const vB: [number, number, number] = box9
        ? [box9[3], box9[4], box9[5]]
        : [0, data.box_dims[1] * 10, 0];
      const vC: [number, number, number] = box9
        ? [box9[6], box9[7], box9[8]]
        : [0, 0, data.box_dims[2] * 10];

      if (showBox && vA[0] > 0.1 && vB[1] > 0.1 && vC[2] > 0.1) {
        const add = (
          p: [number, number, number],
          q: [number, number, number]
        ): [number, number, number] => [p[0] + q[0], p[1] + q[1], p[2] + q[2]];
        const c000: [number, number, number] = [0, 0, 0];
        const c100 = vA;
        const c010 = vB;
        const c001 = vC;
        const c110 = add(vA, vB);
        const c101 = add(vA, vC);
        const c011 = add(vB, vC);
        const c111 = add(c110, vC);

        const boxColor = bgHex === "#ffffff" || bgHex === "#f8fafc" ? "#64748b" : "#94a3b8";
        const edges: Array<[[number, number, number], [number, number, number]]> = [
          [c000, c100],
          [c100, c110],
          [c110, c010],
          [c010, c000],
          [c001, c101],
          [c101, c111],
          [c111, c011],
          [c011, c001],
          [c000, c001],
          [c100, c101],
          [c110, c111],
          [c010, c011],
        ];
        for (const [s, e] of edges) {
          viewer.addLine({
            start: { x: s[0], y: s[1], z: s[2] },
            end: { x: e[0], y: e[1], z: e[2] },
            color: boxColor,
            dashed: true,
            dashLength: 0.6,
            gapLength: 0.4,
            opacity: 0.65,
          });
        }
      }

      if (enableZCut) {
        const bx = Math.max(vA[0], 20);
        const by = Math.max(vB[1], 20);
        const zMinA = liveZBoundsARef.current ? liveZBoundsARef.current[0] : data.z_min * 10;
        const zMaxRaw = liveZBoundsARef.current ? liveZBoundsARef.current[1] : data.z_max * 10;
        const zMaxA = Math.max(zMaxRaw, vC[2]);
        const zCutA = zMinA + (zMaxA - zMinA) * zCutRatio;
        viewer.addBox({
          center: { x: bx / 2, y: by / 2, z: zCutA },
          dimensions: { w: bx, h: by, d: 0.35 },
          color: "#f43f5e",
          opacity: 0.35,
        });
      }
    },
    [data, showBox, enableZCut, zCutRatio]
  );

  const applyModelStyles = useCallback(
    (viewer: any, playingFastLod: boolean) => {
      if (!viewer || !modelRef.current) return;
      const colorSpec =
        colorScheme === "chain"
          ? { colorscheme: "chain" }
          : colorScheme === "residue"
          ? { colorscheme: "amino" }
          : colorScheme === "spectrum"
          ? { color: "spectrum" }
          : { colorscheme: "Jmol" };

      const effectiveStyle: RenderStyle =
        playingFastLod && atomsRef.current.length > AUTO_LOD_ATOM_THRESHOLD
          ? "line"
          : renderStyle;

      let soluteStyle: Record<string, any>;
      switch (effectiveStyle) {
        case "licorice":
          soluteStyle = {
            stick: { radius: 0.16, ...colorSpec },
            sphere: { radius: 0.16, ...colorSpec },
          };
          break;
        case "stick":
          soluteStyle = { stick: { radius: 0.18, ...colorSpec } };
          break;
        case "cartoon":
          soluteStyle = {
            cartoon: { ...colorSpec },
            stick: { radius: 0.12, ...colorSpec },
          };
          break;
        case "sphere":
          soluteStyle = { sphere: { scale: 0.85, ...colorSpec } };
          break;
        case "line":
          soluteStyle = { line: { linewidth: 2, ...colorSpec } };
          break;
        case "ballstick":
        default:
          soluteStyle = {
            stick: { radius: 0.14, ...colorSpec },
            sphere: { scale: 0.28, ...colorSpec },
          };
          break;
      }

      viewer.setStyle(SOLUTE_SEL, soluteStyle);
      if (showSolvent) {
        viewer.setStyle(SOLVENT_SEL, {
          line: { color: "#38bdf8", opacity: 0.45 },
        });
      } else {
        viewer.setStyle(SOLVENT_SEL, {});
      }
      const activeN = activeFrameAtomsRef.current;
      if (activeN !== null && activeN < atomsRef.current.length) {
        const evaporatedSerials = atomsRef.current
          .slice(activeN)
          .map((a: any) => a.serial)
          .filter((s: any) => typeof s === "number");
        if (evaporatedSerials.length > 0) {
          viewer.setStyle({ serial: evaporatedSerials }, {});
        }
      }
    },
    [colorScheme, renderStyle, showSolvent]
  );

  // Auto-pick a structure file if none selected or missing from new workspace
  useEffect(() => {
    if (availableFiles.length > 0 && (!activeStructureFile || !availableFiles.includes(activeStructureFile))) {
      const preferred =
        availableFiles.find((f) => f === "demo_md.gro") ||
        availableFiles.find((f) => f === "md.gro") ||
        availableFiles.find((f) => f === "npt.gro") ||
        availableFiles.find((f) => f === "em.gro") ||
        availableFiles[0];
      if (preferred && preferred !== activeStructureFile) {
        onChangeFile(preferred);
      }
    }
  }, [activeStructureFile, availableFiles.join(",")]);

  // Auto-pick an .xtc trajectory in the workspace if present
  useEffect(() => {
    if (availableXtcs.length === 0) {
      if (activeXtcFile && !activeXtcFile.includes("/") && !activeXtcFile.includes("\\")) {
        setActiveXtcFile("");
      }
      return;
    }
    if (!activeXtcFile || !availableXtcs.includes(activeXtcFile)) {
      const preferred =
        availableXtcs.find((f) => f === "demo_md.xtc") ||
        availableXtcs.find((f) => f === "md_center.xtc") ||
        availableXtcs.find((f) => f === "md.xtc") ||
        availableXtcs[0];
      setActiveXtcFile(preferred);
    }
  }, [workDir, availableXtcs.join(",")]);

  const reloadStructure = async (targetFile: string) => {
    if (!targetFile) return;
    setLoading(true);
    setError(null);
    try {
      const fullPath = joinPath(workDir, targetFile);
      const res = await loadStructure3D(fullPath, 4500);
      liveBox9ARef.current = null;
      liveZBoundsARef.current = null;
      activeFrameAtomsRef.current = null;
      setActiveFrameAtoms(null);
      setLiveBoxNm(null);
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
    setError(null);
    setIsPlaying(false);
    if (activeStructureFile) {
      void reloadStructure(activeStructureFile);
    } else {
      setData(null);
    }
  }, [workDir, activeStructureFile]);

  // Initialize 3Dmol WebGL viewer + ResizeObserver once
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

  // Build static topology GLModel ONLY when structure topology or dry-solute match PDB changes
  const activePdbString = xtcSession?.matched_pdb_data || data?.pdb_data || "";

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

    applyModelStyles(viewer, false);
    redrawShapesOnly(viewer, bgHex);

    model.setClickable({}, true, (atom: any) => {
      if (!atom) return;
      setPickedAtomInfo(
        `${atom.resn}${atom.resi}:${atom.atom} (${atom.elem}) · (${(atom.x / 10).toFixed(3)}, ${(atom.y / 10).toFixed(3)}, ${(atom.z / 10).toFixed(3)}) nm`
      );
    });

    viewer.zoomTo(showSolvent ? {} : SOLUTE_SEL);
    viewer.render();
  }, [activePdbString]);

  // Update visual styles, labels, background, box & Z-cut WITHOUT resetting camera zoom or reparsing PDB
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || !modelRef.current || !data) return;
    const bgHex = resolveBgHex();
    viewer.setBackgroundColor(bgHex, 1.0);
    applyModelStyles(viewer, isPlaying);
    redrawShapesOnly(viewer, bgHex);

    try {
      viewer.removeAllLabels?.();
    } catch {
      /* ignore */
    }
    if (labelScope !== "off" && !isPlaying) {
      const targetAtoms = modelRef.current
        .selectedAtoms(SOLUTE_SEL)
        .filter((a: any) => (labelScope === "heavy" ? a.elem !== "H" : true));
      const labelFg = autoContrastTextColor(bgHex);
      for (const atom of targetAtoms) {
        viewer.addLabel(atom.atom || atom.elem, {
          position: { x: atom.x, y: atom.y, z: atom.z },
          fontSize: 10,
          fontColor: labelFg,
          backgroundColor: bgHex,
          backgroundOpacity: 0.65,
          borderThickness: 0,
          inFront: true,
        });
      }
    }
    viewer.render();
  }, [
    renderStyle,
    colorScheme,
    showSolvent,
    showBox,
    canvasBg,
    enableZCut,
    zCutRatio,
    labelScope,
    theme,
    isPlaying,
    applyModelStyles,
    redrawShapesOnly,
    resolveBgHex,
    data,
  ]);

  // Hot-patch atom coordinates directly in WebGL model (zero PDB parsing, zero bond-graph rebuild)
  const applyParsedFrame = useCallback(
    (frame: ParsedGmxfFrame, playingFlag: boolean) => {
      const viewer = viewerRef.current;
      const model = modelRef.current;
      const atoms = atomsRef.current;
      if (!viewer || !model || atoms.length === 0) return;

      const coords = frame.coordsAngstrom;
      const count = Math.min(atoms.length, frame.atomCount);
      for (let i = 0; i < count; i++) {
        const a = atoms[i];
        const base = i * 3;
        a.x = coords[base];
        a.y = coords[base + 1];
        a.z = coords[base + 2];
      }

      liveBox9ARef.current = frame.box9Angstrom;
      liveZBoundsARef.current = [frame.zMinAngstrom, frame.zMaxAngstrom];
      frameCursorRef.current = frame.frameIdx;
      activeFrameAtomsRef.current = count;
      setActiveFrameAtoms(count);
      setFrameIdx(frame.frameIdx);
      setCurrentTimePs(frame.timePs);
      setLiveBoxNm([
        frame.box9Angstrom[0] / 10,
        frame.box9Angstrom[4] / 10,
        frame.box9Angstrom[8] / 10,
      ]);

      applyModelStyles(viewer, playingFlag);
      redrawShapesOnly(viewer, resolveBgHex());
      viewer.render();
    },
    [applyModelStyles, redrawShapesOnly, resolveBgHex]
  );

  const cacheKey = (sid: string, idx: number, unwrap: boolean) =>
    `${sid}:${idx}:${unwrap ? 1 : 0}`;

  const fetchAndCacheFrame = useCallback(
    async (sid: string, idx: number, unwrap: boolean): Promise<ParsedGmxfFrame> => {
      const key = cacheKey(sid, idx, unwrap);
      const hit = frameCacheRef.current.get(key);
      if (hit) return hit;

      const buf = await getXtcFrameBinary({
        sessionId: sid,
        frameIdx: idx,
        unwrapPbc: unwrap,
      });
      const parsed = parseGmxfPacket(buf);
      if (frameCacheRef.current.size >= RING_CACHE_MAX_FRAMES) {
        const oldest = frameCacheRef.current.keys().next().value;
        if (oldest !== undefined) frameCacheRef.current.delete(oldest);
      }
      frameCacheRef.current.set(key, parsed);
      return parsed;
    },
    []
  );

  // Single-flight seek coalescer so fast slider dragging never queues hundreds of IPC calls
  const seekToFrame = useCallback(
    async (targetIdx: number, playingFlag = false) => {
      const sess = xtcSession;
      if (!sess || sess.total_frames === 0) return;
      const clamped = Math.max(0, Math.min(sess.total_frames - 1, targetIdx));

      if (inFlightRef.current) {
        pendingSeekRef.current = clamped;
        return;
      }
      inFlightRef.current = true;
      try {
        let nextTarget: number | null = clamped;
        while (nextTarget !== null) {
          const curIdx: number = nextTarget;
          pendingSeekRef.current = null;
          const frame = await fetchAndCacheFrame(sess.session_id, curIdx, unwrapPbc);
          if (sessionIdRef.current === sess.session_id) {
            applyParsedFrame(frame, playingFlag);
          }
          nextTarget = pendingSeekRef.current;
        }
        // Background ring prefetch of upcoming 3 frames
        if (playingFlag && sess.total_frames > 1) {
          for (let k = 1; k <= 3; k++) {
            const ahead = (clamped + k * frameStride) % sess.total_frames;
            const aheadKey = cacheKey(sess.session_id, ahead, unwrapPbc);
            if (!frameCacheRef.current.has(aheadKey)) {
              void fetchAndCacheFrame(sess.session_id, ahead, unwrapPbc).catch(() => {});
            }
          }
        }
      } catch (err) {
        setIsPlaying(false);
        onLog("stderr", `读取 XTC 轨迹帧 #${clamped} 失败: ${err}`);
      } finally {
        inFlightRef.current = false;
      }
    },
    [xtcSession, unwrapPbc, frameStride, fetchAndCacheFrame, applyParsedFrame, onLog]
  );

  // Open / switch .xtc binary streaming session when activeXtcFile or activeStructureFile changes
  useEffect(() => {
    let cancelled = false;
    const attach = async () => {
      setIsPlaying(false);
      frameCacheRef.current.clear();
      activeFrameAtomsRef.current = null;
      setActiveFrameAtoms(null);
      if (sessionIdRef.current) {
        void closeXtcSession(sessionIdRef.current);
        sessionIdRef.current = null;
      }
      if (!activeXtcFile || !activeStructureFile) {
        setXtcSession(null);
        if (viewerRef.current && modelRef.current) {
          applyModelStyles(viewerRef.current, false);
          viewerRef.current.render();
        }
        return;
      }
      try {
        const xtcPath = joinPath(workDir, activeXtcFile);
        const topoPath = joinPath(workDir, activeStructureFile);
        const summary = await openXtcSession({
          xtcPath,
          topologyPath: topoPath,
          maxSolventAtoms: 4500,
        });
        if (cancelled) {
          void closeXtcSession(summary.session_id);
          return;
        }
        sessionIdRef.current = summary.session_id;
        setXtcSession(summary);
        frameCursorRef.current = 0;
        setFrameIdx(0);
        setCurrentTimePs(summary.start_time_ps);
        setUnwrapPbc(!/(?:_whole|_center|_nojump|_fit)\.xtc$/i.test(summary.file_name));
        onLog(
          "system",
          `XTC 二进制流式会话已就绪: ${summary.file_name} (${summary.total_frames} 帧, ${summary.start_time_ps.toFixed(1)}~${summary.end_time_ps.toFixed(1)} ps, 模式=${summary.match_mode})`
        );
      } catch (err) {
        if (!cancelled) {
          setXtcSession(null);
          onLog("stderr", `挂载 XTC 轨迹跳过 (${activeXtcFile}): ${err}`);
        }
      }
    };
    void attach();
    return () => {
      cancelled = true;
    };
  }, [workDir, activeXtcFile, activeStructureFile]);

  // Re-fetch current frame when unwrapPbc toggles
  useEffect(() => {
    if (xtcSession && !isPlaying) {
      void seekToFrame(frameIdx, false);
    }
  }, [unwrapPbc]);

  // Playback timer loop driven by requestAnimationFrame + target FPS budget
  useEffect(() => {
    if (!isPlaying || !xtcSession || xtcSession.total_frames <= 1) return;
    let rafId = 0;
    let lastTick = performance.now();

    const tick = (now: number) => {
      const intervalMs = Math.max(16, 85 / playSpeed);
      if (now - lastTick >= intervalMs && !inFlightRef.current) {
        lastTick = now;
        const nextCursor = (frameCursorRef.current + frameStride) % xtcSession.total_frames;
        frameCursorRef.current = nextCursor;
        void seekToFrame(nextCursor, true);
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, xtcSession, playSpeed, frameStride, seekToFrame]);

  const applyViewPreset = (preset: "front" | "side" | "top" | "reset") => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    viewer.zoomTo(showSolvent ? {} : SOLUTE_SEL);
    if (preset === "side") {
      viewer.rotate(90, "y");
    } else if (preset === "top") {
      viewer.rotate(90, "x");
    }
    viewer.render();
  };

  const handleExportPng = () => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    try {
      const uri = viewer.pngURI();
      const a = document.createElement("a");
      a.href = uri;
      a.download = `${(activeStructureFile || "structure").replace(/\.[^.]+$/, "")}_f${frameIdx}_3d.png`;
      a.click();
      onLog("system", "已导出 3D 分子高清 PNG 截图");
    } catch (err) {
      onLog("stderr", `PNG 导出失败: ${err}`);
    }
  };

  const handlePickExternal = async () => {
    const picked = await pickFile({
      initialPath: workDir,
      filterName: "Structure Files",
      extensions: ["gro", "pdb"],
    });
    if (picked) {
      onChangeFile(picked);
    }
  };

  const handlePickExternalXtc = async () => {
    const picked = await pickFile({
      initialPath: workDir,
      filterName: "GROMACS XTC / DynaMol DMTJ Trajectory",
      extensions: ["xtc", "dmtj"],
    });
    if (picked) {
      setActiveXtcFile(picked);
    }
  };

  const shownBox = liveBoxNm || data?.box_dims || [0, 0, 0];

  return (
    <div className="gmx-panel flex flex-col overflow-hidden">
      {/* Top Professional 3D Toolbar */}
      <div
        className="px-3 py-2 flex flex-wrap items-center gap-2 shrink-0"
        style={{
          borderBottom: "1px solid var(--border-subtle)",
          backgroundColor: "var(--bg-subtle)",
        }}
      >
        <div className="flex items-center gap-1.5">
          <Box className="w-4 h-4 shrink-0" style={{ color: "var(--accent)" }} />
          <select
            value={activeStructureFile}
            onChange={(e) => onChangeFile(e.target.value)}
            className="gmx-select h-7 w-[155px] font-mono text-[11.5px]"
          >
            {availableFiles.length === 0 && (
              <option value={activeStructureFile || "md.gro"}>
                {activeStructureFile || "未选择结构"}
              </option>
            )}
            {availableFiles.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={handlePickExternal}
            title="打开任意外部 .gro / .pdb 文件"
            className="gmx-btn gmx-btn-sm px-2"
          >
            <FolderOpen className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => void reloadStructure(activeStructureFile)}
            title="重新读取结构"
            className="gmx-btn gmx-btn-sm px-2"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
          {onSeedDemoWorkspace && (
            <button
              type="button"
              onClick={onSeedDemoWorkspace}
              title="一键生成并打开内置 24 原子 + 24 帧真实 .xtc OPV 示例盒"
              className="gmx-btn gmx-btn-sm"
            >
              <Sparkles className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />
              示例盒
            </button>
          )}
        </div>

        <div className="h-4 w-px" style={{ backgroundColor: "var(--border-strong)" }} />

        <select
          value={renderStyle}
          onChange={(e) => setRenderStyle(e.target.value as RenderStyle)}
          className="gmx-select gmx-select-inline h-7 text-[11.5px]"
          title="渲染样式"
        >
          <option value="ballstick">球棍 (Ball & Stick)</option>
          <option value="licorice">甘草棒 (Licorice 0.16Å)</option>
          <option value="stick">棍状 (Stick)</option>
          <option value="cartoon">飘带 (Cartoon)</option>
          <option value="sphere">范德华球 (Sphere)</option>
          <option value="line">线框 (Line)</option>
        </select>

        <select
          value={labelScope}
          onChange={(e) => setLabelScope(e.target.value as LabelScope)}
          className="gmx-select gmx-select-inline h-7 text-[11.5px]"
          title="原子标签（与着色独立开关，默认关闭）"
        >
          <option value="off">标签: 关</option>
          <option value="heavy">标签: 非氢</option>
          <option value="all">标签: 全部</option>
        </select>

        <select
          value={colorScheme}
          onChange={(e) => setColorScheme(e.target.value as ColorScheme)}
          className="gmx-select gmx-select-inline h-7 text-[11.5px]"
          title="着色方案"
        >
          <option value="default">元素着色 (CPK)</option>
          <option value="chain">按链着色</option>
          <option value="residue">按残基着色</option>
          <option value="spectrum">彩虹渐变</option>
        </select>

        <button
          type="button"
          onClick={() => setShowSolvent((v) => !v)}
          className="gmx-btn gmx-btn-sm"
          style={
            showSolvent
              ? { borderColor: "var(--accent-border)", color: "var(--accent)" }
              : undefined
          }
        >
          {showSolvent ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
          {showSolvent ? "隐藏水分子" : "显示水分子"}
        </button>

        <button
          type="button"
          onClick={() => setShowBox((v) => !v)}
          className="gmx-btn gmx-btn-sm"
          style={
            showBox
              ? { borderColor: "var(--accent-border)", color: "var(--accent)" }
              : undefined
          }
        >
          晶胞框
        </button>

        <button
          type="button"
          onClick={() => setEnableZCut((v) => !v)}
          className="gmx-btn gmx-btn-sm"
          style={
            enableZCut
              ? { borderColor: "var(--danger)", color: "var(--danger)" }
              : undefined
          }
        >
          <Layers className="w-3.5 h-3.5" />
          SA Z-切片
        </button>

        <select
          value={canvasBg}
          onChange={(e) => setCanvasBg(e.target.value as CanvasBg)}
          className="gmx-select gmx-select-inline h-7 text-[11.5px]"
          title="画布背景"
        >
          <option value="auto">背景: 跟随主题</option>
          <option value="white">背景: 论文纯白</option>
          <option value="dark">背景: 深灰</option>
          <option value="black">背景: 纯黑</option>
        </select>

        <div className="ml-auto flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={() => applyViewPreset("front")}
            className="gmx-btn gmx-btn-sm px-2"
            title="正视图"
          >
            正
          </button>
          <button
            type="button"
            onClick={() => applyViewPreset("side")}
            className="gmx-btn gmx-btn-sm px-2"
            title="侧视图"
          >
            侧
          </button>
          <button
            type="button"
            onClick={() => applyViewPreset("top")}
            className="gmx-btn gmx-btn-sm px-2"
            title="顶视图"
          >
            顶
          </button>
          <button
            type="button"
            onClick={() => applyViewPreset("reset")}
            className="gmx-btn gmx-btn-sm"
            title="重置居中视角"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            复位
          </button>
          <button
            type="button"
            onClick={async () => {
              try {
                const res = await exportMolnovaScene(workDir, {
                  title: data?.title || "OPV Active Layer",
                  structure_file: activeStructureFile || "md.gro",
                  trajectory_file:
                    activeXtcFile ||
                    overview?.dmtj_files?.[0] ||
                    overview?.xtc_files?.[0] ||
                    null,
                  topology_file: overview?.top_files?.[0] || null,
                  donor_resname: "PM6",
                  acceptor_resname: "BTP",
                  guest_resname: null,
                  background: "transparent",
                  dpi: 600,
                });
                triggerTextDownload(
                  "molnova_scene.json",
                  JSON.stringify(res.scene, null, 2),
                  "application/json;charset=utf-8"
                );
                onLog("system", `已导出 MolNova 600 DPI 顶刊渲染清单 (${res.scene_path})`);
              } catch (err) {
                onLog("stderr", `导出 molnova.scene.v1 失败: ${err}`);
              }
            }}
            className="gmx-btn gmx-btn-sm"
            title="导出 molnova.scene.v1 移交 MolNova 进行 600 DPI AO 顶刊渲染"
          >
            MolNova 600 DPI
          </button>
          <button
            type="button"
            onClick={handleExportPng}
            className="gmx-btn gmx-btn-sm gmx-btn-primary"
          >
            <Camera className="w-3.5 h-3.5" />
            导出 PNG
          </button>
        </div>
      </div>

      {/* Optional SA Z-Cut Slider Bar */}
      {enableZCut && data && (
        <div
          className="px-3 py-1.5 flex items-center gap-3 text-[11.5px] shrink-0"
          style={{
            borderBottom: "1px solid var(--border-subtle)",
            backgroundColor: "var(--bg-panel)",
          }}
        >
          <span className="font-medium shrink-0" style={{ color: "var(--danger)" }}>
            SA Z 蒸发切割面:
          </span>
          <input
            type="range"
            min={0.05}
            max={0.95}
            step={0.01}
            value={zCutRatio}
            onChange={(e) => setZCutRatio(Number(e.target.value))}
            className="flex-1 accent-rose-500"
          />
          <span className="font-mono shrink-0" style={{ color: "var(--text-primary)" }}>
            {(
              data.z_min +
              (Math.max(data.z_max, shownBox[2]) - data.z_min) * zCutRatio
            ).toFixed(2)}{" "}
            nm ({Math.round(zCutRatio * 100)}%)
          </span>
        </div>
      )}

      {/* Full-Bleed WebGL Canvas */}
      <div className="relative flex-1 min-h-[240px] w-full overflow-hidden">
        <div ref={containerRef} className="w-full h-full relative" />

        {loading && (
          <div
            className="absolute inset-0 flex items-center justify-center text-xs font-medium backdrop-blur-[1px]"
            style={{ backgroundColor: "rgba(0,0,0,0.2)", color: "#fff" }}
          >
            正在解析结构并构建 WebGL 化学键...
          </div>
        )}

        {error && (
          <div
            className="absolute top-3 left-3 right-3 p-3 rounded-lg text-xs font-mono"
            style={{
              backgroundColor: "var(--danger-soft)",
              border: "1px solid var(--danger)",
              color: "var(--danger)",
            }}
          >
            {error}
          </div>
        )}
      </div>

      {/* Pure-Rust Binary .xtc Streaming Trajectory Timeline Player Bar */}
      <div
        className="px-3 py-1.5 flex flex-wrap items-center gap-2 text-[11px] shrink-0"
        style={{
          borderTop: "1px solid var(--border-subtle)",
          backgroundColor: "var(--bg-panel)",
        }}
      >
        <Film className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--accent)" }} />
        <select
          value={activeXtcFile}
          onChange={(e) => {
            activeFrameAtomsRef.current = null;
            setActiveFrameAtoms(null);
            setActiveXtcFile(e.target.value);
          }}
          className="gmx-select h-6 w-[155px] font-mono text-[11px]"
          title="选择工作区 .xtc 或 DynaMol 变原子数 .dmtj 压缩轨迹（Rust 随机跳帧二进制流式解码）"
        >
          <option value="">静态结构 (无 .xtc/.dmtj)</option>
          {availableXtcs.map((f) => (
            <option key={f} value={f}>
              {f}
            </option>
          ))}
          {activeXtcFile && !availableXtcs.includes(activeXtcFile) && (
            <option value={activeXtcFile}>{activeXtcFile.split(/[/\\]/).pop()}</option>
          )}
        </select>
        <button
          type="button"
          onClick={handlePickExternalXtc}
          className="gmx-btn gmx-btn-sm px-1.5 h-6"
          title="加载外部 .xtc 二进制轨迹文件"
        >
          <FolderOpen className="w-3 h-3" />
        </button>

        {xtcSession && xtcSession.total_frames > 0 ? (
          <>
            <button
              type="button"
              onClick={() => setIsPlaying((p) => !p)}
              className="gmx-btn gmx-btn-sm gmx-btn-primary h-6 px-2"
              title={isPlaying ? "暂停轨迹播放" : "流式播放 .xtc 轨迹"}
            >
              {isPlaying ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
              <span>{isPlaying ? "暂停" : "播放"}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setIsPlaying(false);
                void seekToFrame(Math.max(0, frameIdx - frameStride), false);
              }}
              className="gmx-btn gmx-btn-sm px-1.5 h-6"
              title="上一帧"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                setIsPlaying(false);
                void seekToFrame(
                  Math.min(xtcSession.total_frames - 1, frameIdx + frameStride),
                  false
                );
              }}
              className="gmx-btn gmx-btn-sm px-1.5 h-6"
              title="下一帧"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>

            <input
              type="range"
              min={0}
              max={Math.max(0, xtcSession.total_frames - 1)}
              value={frameIdx}
              onChange={(e) => {
                const idx = Number(e.target.value);
                frameCursorRef.current = idx;
                setFrameIdx(idx);
                void seekToFrame(idx, isPlaying);
              }}
              className="flex-1 min-w-[110px]"
            />

            <span className="font-mono shrink-0" style={{ color: "var(--text-primary)" }}>
              帧 {frameIdx + 1}/{xtcSession.total_frames} · {currentTimePs.toFixed(1)} ps
            </span>

            <select
              value={playSpeed}
              onChange={(e) => setPlaySpeed(Number(e.target.value))}
              className="gmx-select gmx-select-inline h-6 font-mono text-[11px]"
              title="播放倍速"
            >
              <option value={0.5}>0.5x</option>
              <option value={1}>1x</option>
              <option value={2}>2x</option>
              <option value={4}>4x</option>
            </select>

            <select
              value={frameStride}
              onChange={(e) => setFrameStride(Number(e.target.value))}
              className="gmx-select gmx-select-inline h-6 font-mono text-[11px]"
              title="跳帧步长 (Stride)"
            >
              <option value={1}>步长 1</option>
              <option value={2}>步长 2</option>
              <option value={5}>步长 5</option>
              <option value={10}>步长 10</option>
            </select>

            <label
              className="inline-flex items-center gap-1 cursor-pointer select-none font-mono"
              style={{ color: unwrapPbc ? "var(--accent)" : "var(--text-secondary)" }}
              title="在 Rust 解码侧对分子内跨边界断裂键做实时最小镜像解缠"
            >
              <input
                type="checkbox"
                checked={unwrapPbc}
                onChange={(e) => setUnwrapPbc(e.target.checked)}
              />
              PBC解缠
            </label>
          </>
        ) : (
          <span className="font-mono" style={{ color: "var(--text-muted)" }}>
            选择同原子数 .xtc 即可启用零内存膨胀二进制随机跳帧流式播放
          </span>
        )}
      </div>

      {/* Bottom Scientific Status Bar */}
      <div
        className="px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono shrink-0"
        style={{
          borderTop: "1px solid var(--border-subtle)",
          backgroundColor: "var(--bg-subtle)",
          color: "var(--text-secondary)",
        }}
      >
        <div className="flex flex-wrap items-center gap-3">
          {data ? (
            <>
              <span>
                总原子: <strong style={{ color: "var(--text-primary)" }}>{data.total_atoms}</strong>
              </span>
              <span>
                溶质: <strong style={{ color: "var(--accent)" }}>{data.solute_atoms}</strong>
              </span>
              <span>
                溶剂: <strong>{data.solvent_atoms}</strong>
              </span>
              {xtcSession && activeFrameAtoms !== null && (
                <span style={{ color: xtcSession.has_variable_atoms ? "var(--warn)" : "var(--ok)" }}>
                  在盒原子: <strong>{activeFrameAtoms}/{xtcSession.streamed_atoms}</strong>
                  {xtcSession.format === "dmtj" ? " (DMTJ 蒸发流)" : ""}
                </span>
              )}
              {shownBox[0] > 0 && (
                <span>
                  Box:{" "}
                  <strong style={{ color: "var(--text-primary)" }}>
                    {shownBox[0].toFixed(2)}×{shownBox[1].toFixed(2)}×{shownBox[2].toFixed(2)} nm
                  </strong>
                </span>
              )}
              <span className="hidden sm:inline">
                组分:{" "}
                {data.residue_counts
                  .slice(0, 5)
                  .map(([r, c]) => `${r}(${c})`)
                  .join(" · ")}
              </span>
            </>
          ) : (
            <span>左键旋转 · 滚轮缩放 · 右键平移 · 点击原子查看坐标</span>
          )}
        </div>
        {pickedAtomInfo && (
          <span style={{ color: "var(--accent)" }}>{pickedAtomInfo}</span>
        )}
      </div>
    </div>
  );
};
