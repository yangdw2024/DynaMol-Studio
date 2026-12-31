import { useCallback, useEffect, useRef, useState } from "react";
import type { MutableRefObject } from "react";
import type { ParsedGmxfFrame, XtcTrajectorySummary } from "../../types/gromacs";
import { closeXtcSession } from "../../services/tauriBridge";
import { RING_CACHE_MAX_FRAMES } from "./types";
import {
  buildFrameCacheKey,
  clampFrameIndex,
  computePrefetchIndices,
  joinViewportPath,
} from "./viewportMath";

export interface ViewportStreamingDeps {
  workDir: string;
  activeStructureFile: string;
  availableXtcs: string[];
  onLog: (stream: "stdout" | "stderr" | "system", text: string) => void;
  openXtcSession: (params: {
    xtcPath: string;
    topologyPath?: string | null;
    maxSolventAtoms?: number;
  }) => Promise<XtcTrajectorySummary>;
  getXtcFrameBinary: (params: {
    sessionId: string;
    frameIdx: number;
    unwrapPbc?: boolean;
  }) => Promise<ArrayBuffer>;
  parseGmxfPacket: (buf: ArrayBuffer) => ParsedGmxfFrame;
  viewerRef: MutableRefObject<any>;
  modelRef: MutableRefObject<any>;
  atomsRef: MutableRefObject<any[]>;
  sessionIdRef: MutableRefObject<string | null>;
  frameCursorRef: MutableRefObject<number>;
  activeFrameAtomsRef: MutableRefObject<number | null>;
  liveBox9ARef: MutableRefObject<Float32Array | null>;
  liveZBoundsARef: MutableRefObject<[number, number] | null>;
  applyModelStyles: (viewer: any, playingFastLod: boolean) => void;
  redrawShapesOnly: (viewer: any, bgHex: string) => void;
  resolveBgHex: () => string;
}

export interface ViewportStreamingApi {
  activeXtcFile: string;
  xtcSession: XtcTrajectorySummary | null;
  frameIdx: number;
  currentTimePs: number;
  isPlaying: boolean;
  playSpeed: number;
  frameStride: number;
  unwrapPbc: boolean;
  liveBoxNm: [number, number, number] | null;
  activeFrameAtoms: number | null;
  onActiveXtcFileChange: (file: string) => void;
  onTogglePlay: () => void;
  onPrevFrame: () => void;
  onNextFrame: () => void;
  onScrub: (idx: number) => void;
  onPlaySpeedChange: (speed: number) => void;
  onFrameStrideChange: (stride: number) => void;
  onUnwrapChange: (unwrap: boolean) => void;
  resetLiveState: () => void;
}

/**
 * Pure-Rust .xtc / DynaMol .dmtj binary frame streaming subsystem: session
 * lifecycle, single-flight seek coalescing, ring cache, PBC unwrap and playback.
 */
export function useViewportStreaming(deps: ViewportStreamingDeps): ViewportStreamingApi {
  const {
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
  } = deps;

  const [activeXtcFile, setActiveXtcFile] = useState("");
  const [xtcSession, setXtcSession] = useState<XtcTrajectorySummary | null>(null);
  const [frameIdx, setFrameIdx] = useState(0);
  const [currentTimePs, setCurrentTimePs] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playSpeed, setPlaySpeed] = useState(1);
  const [frameStride, setFrameStride] = useState(1);
  const [unwrapPbc, setUnwrapPbc] = useState(true);
  const [liveBoxNm, setLiveBoxNm] = useState<[number, number, number] | null>(null);
  const [activeFrameAtoms, setActiveFrameAtoms] = useState<number | null>(null);

  const frameCacheRef = useRef<Map<string, ParsedGmxfFrame>>(new Map());
  const inFlightRef = useRef<boolean>(false);
  const pendingSeekRef = useRef<number | null>(null);

  // Auto-pick an .xtc trajectory in the workspace if present.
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

  // Hot-patch atom coordinates directly in the WebGL model (zero PDB re-parse).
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
    [
      viewerRef,
      modelRef,
      atomsRef,
      liveBox9ARef,
      liveZBoundsARef,
      frameCursorRef,
      activeFrameAtomsRef,
      applyModelStyles,
      redrawShapesOnly,
      resolveBgHex,
    ]
  );

  const fetchAndCacheFrame = useCallback(
    async (sid: string, idx: number, unwrap: boolean): Promise<ParsedGmxfFrame> => {
      const key = buildFrameCacheKey(sid, idx, unwrap);
      const hit = frameCacheRef.current.get(key);
      if (hit) return hit;
      const buf = await getXtcFrameBinary({ sessionId: sid, frameIdx: idx, unwrapPbc: unwrap });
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

  // Single-flight seek coalescer so fast slider dragging never queues hundreds of IPC calls.
  const seekToFrame = useCallback(
    async (targetIdx: number, playingFlag = false) => {
      const sess = xtcSession;
      if (!sess || sess.total_frames === 0) return;
      const clamped = clampFrameIndex(targetIdx, sess.total_frames);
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
          if (sessionIdRef.current === sess.session_id) applyParsedFrame(frame, playingFlag);
          nextTarget = pendingSeekRef.current;
        }
        if (playingFlag && sess.total_frames > 1) {
          for (const ahead of computePrefetchIndices(clamped, frameStride, sess.total_frames)) {
            const aheadKey = buildFrameCacheKey(sess.session_id, ahead, unwrapPbc);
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
    [xtcSession, unwrapPbc, frameStride, fetchAndCacheFrame, applyParsedFrame, sessionIdRef, onLog]
  );

  // Open / switch the .xtc binary streaming session on file changes.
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
        const summary = await openXtcSession({
          xtcPath: joinViewportPath(workDir, activeXtcFile),
          topologyPath: joinViewportPath(workDir, activeStructureFile),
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

  // Re-fetch the current frame when unwrapPbc toggles.
  useEffect(() => {
    if (xtcSession && !isPlaying) void seekToFrame(frameIdx, false);
  }, [unwrapPbc]);

  // Playback timer loop driven by requestAnimationFrame + target FPS budget.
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

  const onActiveXtcFileChange = useCallback(
    (file: string) => {
      activeFrameAtomsRef.current = null;
      setActiveFrameAtoms(null);
      setActiveXtcFile(file);
    },
    [activeFrameAtomsRef]
  );

  const onPrevFrame = useCallback(() => {
    setIsPlaying(false);
    void seekToFrame(Math.max(0, frameIdx - frameStride), false);
  }, [frameIdx, frameStride, seekToFrame]);

  const onNextFrame = useCallback(() => {
    setIsPlaying(false);
    const total = xtcSession?.total_frames ?? 1;
    void seekToFrame(Math.min(total - 1, frameIdx + frameStride), false);
  }, [xtcSession, frameIdx, frameStride, seekToFrame]);

  const onScrub = useCallback(
    (idx: number) => {
      frameCursorRef.current = idx;
      setFrameIdx(idx);
      void seekToFrame(idx, isPlaying);
    },
    [frameCursorRef, isPlaying, seekToFrame]
  );

  const resetLiveState = useCallback(() => {
    liveBox9ARef.current = null;
    liveZBoundsARef.current = null;
    activeFrameAtomsRef.current = null;
    setActiveFrameAtoms(null);
    setLiveBoxNm(null);
  }, [liveBox9ARef, liveZBoundsARef, activeFrameAtomsRef]);

  return {
    activeXtcFile,
    xtcSession,
    frameIdx,
    currentTimePs,
    isPlaying,
    playSpeed,
    frameStride,
    unwrapPbc,
    liveBoxNm,
    activeFrameAtoms,
    onActiveXtcFileChange,
    onTogglePlay: () => setIsPlaying((p) => !p),
    onPrevFrame,
    onNextFrame,
    onScrub,
    onPlaySpeedChange: setPlaySpeed,
    onFrameStrideChange: setFrameStride,
    onUnwrapChange: setUnwrapPbc,
    resetLiveState,
  };
}
