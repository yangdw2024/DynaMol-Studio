import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  DockviewReact,
  type DockviewApi,
  type DockviewReadyEvent,
  type IDockviewPanelProps,
} from "dockview-react";
import type {
  ExecutionTarget,
  Language,
  LogEntry,
  ThemeMode,
  WorkspaceOverview,
} from "./types/gromacs";
import { inspectWorkspace, seedDemoWorkspace } from "./services/tauriBridge";
import { ScriptTab } from "./tabs/ScriptTab";
import {
  useWorkspaceProfile,
  type WorkspaceProfile,
} from "./hooks/useWorkspaceProfile";
import {
  PANEL_CATALOG,
  applyPresetLayout,
  type PanelId,
  type PresetId,
} from "./layout/dockPresets";
import { StudioFooter } from "./layout/StudioFooter";
import { StudioHeader } from "./layout/StudioHeader";
import { StudioModals } from "./layout/StudioModals";
import { GroupHeaderActions } from "./layout/GroupHeaderActions";
import { CORE_PANEL_COMPONENTS } from "./layout/panelRegistry";
import {
  StudioContext,
  computeFloatingBounds,
  formatTargetBadge,
  useStudio,
  type StudioContextValue,
} from "./layout/studioContext";
import { useStudioJobs } from "./layout/useStudioJobs";
import {
  applyAppearanceSettings,
  loadAppearanceSettings,
} from "./utils/appearance";

const PANEL_COMPONENTS: Record<PanelId, React.FC<IDockviewPanelProps>> = {
  ...CORE_PANEL_COMPONENTS,
  script: () => {
    const s = useStudio();
    return (
      <div className="gmx-panel p-4">
        <ScriptTab
          lang={s.lang}
          workDir={s.workDir}
          target={s.target}
          dryRunCommands={s.dryRunCommands}
          onLog={s.appendLog}
          onRefreshWorkspace={s.refreshWorkspace}
          onExecuteCommands={s.handleExecuteCommands}
        />
      </div>
    );
  },
};

export const App: React.FC = () => {
  const [lang] = useState<Language>("zh");
  const [appearance, setAppearance] = useState(() => loadAppearanceSettings());
  const theme = appearance.theme;
  const setTheme = (next: ThemeMode) =>
    setAppearance((prev) => ({ ...prev, theme: next }));

  const [activePreset, setActivePreset] = useState<PresetId>("simulation");
  const { profile: workspaceProfile, isOpvEcosystem, toggleProfile } =
    useWorkspaceProfile();
  const [noticeExpanded, setNoticeExpanded] = useState(false);
  const [workDir, setWorkDir] = useState("./demo_run/full_e2e_test");
  const [overview, setOverview] = useState<WorkspaceOverview | null>(null);
  const [target, setTarget] = useState<ExecutionTarget>({ type: "Local" });

  const [activeStructureFile, setActiveStructureFile] = useState("md.gro");
  const [activeEditorFile, setActiveEditorFile] = useState("em.mdp");
  const [activeXvgRequest, setActiveXvgRequest] = useState<{
    file: string;
    nonce: number;
  } | null>(null);

  const [serverModalOpen, setServerModalOpen] = useState(false);
  const [folderModalOpen, setFolderModalOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [auditModal, setAuditModal] = useState<{
    open: boolean;
    maxwarn: number;
    onApproved: (() => void) | null;
  }>({ open: false, maxwarn: 0, onApproved: null });

  const dockApiRef = useRef<DockviewApi | null>(null);

  const [logs, setLogs] = useState<LogEntry[]>([
    {
      id: "init-1",
      timestamp: new Date().toLocaleTimeString(),
      stream: "system",
      text: "DynaMol-Studio 自由停靠工作台已就绪：支持任意拖拽分屏、双击全屏、独立浮窗与真 WebGL 3D / ECharts 分析。",
    },
  ]);

  useEffect(() => {
    applyAppearanceSettings(appearance);
  }, [appearance]);

  const appendLog = useCallback(
    (stream: "stdout" | "stderr" | "system", text: string) => {
      setLogs((prev) => [
        ...prev.slice(-400),
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          timestamp: new Date().toLocaleTimeString(),
          stream,
          text,
        },
      ]);
    },
    []
  );

  const refreshWorkspace = useCallback(async () => {
    try {
      const ov = await inspectWorkspace(workDir);
      setOverview(ov);
    } catch (err) {
      appendLog("stderr", `扫描工作区失败: ${err}`);
    }
  }, [workDir, appendLog]);

  useEffect(() => {
    refreshWorkspace();
  }, [refreshWorkspace]);

  // Keyboard Ctrl+K
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const openOrFocusPanel = useCallback(
    (id: PanelId, opts?: { floating?: boolean }) => {
      const api = dockApiRef.current;
      if (!api) return;

      if (api.hasMaximizedGroup?.()) {
        try {
          api.exitMaximizedGroup?.();
        } catch {}
      }

      const existing = api.getPanel(id);
      if (existing) {
        try {
          existing.group?.api.setActive();
          existing.api.setActive();
        } catch {}

        if (opts?.floating && existing.group?.api.location.type !== "floating") {
          api.addFloatingGroup(
            existing,
            computeFloatingBounds(window.innerWidth, window.innerHeight)
          );
        }
        return;
      }

      const refPanel =
        api.getPanel("md") ||
        api.getPanel("omni") ||
        api.getPanel("viewer3d") ||
        api.getPanel("editor") ||
        api.panels[0];

      const panel = api.addPanel({
        id,
        component: id,
        title: PANEL_CATALOG[id].title,
        position: refPanel ? { referencePanel: refPanel } : undefined,
      });

      if (opts?.floating) {
        api.addFloatingGroup(
          panel,
          computeFloatingBounds(window.innerWidth, window.innerHeight)
        );
      } else {
        try {
          panel.group?.api.setActive();
          panel.api.setActive();
        } catch {}
      }
    },
    []
  );

  const {
    job,
    isRunning,
    dryRunCommands,
    handleDryRun,
    handleExecuteCommands,
    handleStopActiveJob,
  } = useStudioJobs({
    workDir,
    target,
    appendLog,
    refreshWorkspace,
    openOrFocusPanel,
  });

  const openStructureIn3D = useCallback(
    (file: string) => {
      setActiveStructureFile(file);
      openOrFocusPanel("viewer3d");
    },
    [openOrFocusPanel]
  );

  const openXvgInCanvas = useCallback(
    (file: string) => {
      setActiveXvgRequest({ file, nonce: Date.now() });
      openOrFocusPanel("xvg");
    },
    [openOrFocusPanel]
  );

  const openFileInEditor = useCallback(
    (file: string) => {
      setActiveEditorFile(file);
      openOrFocusPanel("editor");
    },
    [openOrFocusPanel]
  );

  const handlePickFolder = useCallback(async () => {
    setFolderModalOpen(true);
  }, []);

  const handleSeedDemoWorkspace = useCallback(async () => {
    try {
      const demo = await seedDemoWorkspace(workDir);
      setWorkDir(demo.demo_dir);
      setActiveStructureFile(demo.structure_gro);
      setActiveEditorFile("md.mdp");
      const ov = await inspectWorkspace(demo.demo_dir);
      setOverview(ov);
      openOrFocusPanel("viewer3d");
      appendLog(
        "system",
        `已生成并载入内置 OPV PM6:CF 示例体系 (${demo.demo_dir} · 含 24 帧 3DF 压缩 .xtc / .gro / .top / .itp / .xvg / MM-PBSA)`
      );
    } catch (err) {
      appendLog("stderr", `生成内置示例体系失败: ${err}`);
    }
  }, [workDir, openOrFocusPanel, appendLog]);

  const requestMaxwarnAudit = useCallback(
    (maxwarn: number, onApproved: () => void) => {
      setAuditModal({ open: true, maxwarn, onApproved });
    },
    []
  );

  const targetBadge = formatTargetBadge(target);

  const handleReady = (e: DockviewReadyEvent) => {
    dockApiRef.current = e.api;
    applyPresetLayout(e.api, "simulation", workspaceProfile);
  };

  const switchPreset = (preset: PresetId) => {
    setActivePreset(preset);
    if (dockApiRef.current) {
      applyPresetLayout(dockApiRef.current, preset, workspaceProfile);
    }
  };

  const handleToggleProfile = () => {
    toggleProfile();
    if (dockApiRef.current && activePreset === "simulation") {
      const nextProfile: WorkspaceProfile = isOpvEcosystem
        ? "standard"
        : "opv_ecosystem";
      applyPresetLayout(dockApiRef.current, "simulation", nextProfile);
    }
  };

  const ctxValue: StudioContextValue = {
    lang,
    theme,
    workDir,
    overview,
    target,
    targetBadge,
    logs,
    activeJob: job,
    isRunning,
    activeStructureFile,
    activeEditorFile,
    activeXvgRequest,
    dryRunCommands,
    setActiveStructureFile,
    setActiveEditorFile,
    appendLog,
    clearLogs: () => setLogs([]),
    refreshWorkspace,
    handleSeedDemoWorkspace,
    handlePickFolder,
    handleDryRun,
    handleExecuteCommands,
    handleStopActiveJob,
    requestMaxwarnAudit,
    openOrFocusPanel,
    openStructureIn3D,
    openXvgInCanvas,
    openFileInEditor,
  };

  return (
    <StudioContext.Provider value={ctxValue}>
      <div
        className="h-screen w-screen flex flex-col overflow-hidden"
        style={{
          backgroundColor: "var(--bg-canvas)",
          color: "var(--text-primary)",
        }}
      >
        <StudioHeader
          workDir={workDir}
          activePreset={activePreset}
          isOpvEcosystem={isOpvEcosystem}
          targetBadge={targetBadge}
          appearance={appearance}
          onSetTheme={setTheme}
          onChangeAppearance={setAppearance}
          onPickFolder={handlePickFolder}
          onRefreshWorkspace={refreshWorkspace}
          onSeedDemoWorkspace={handleSeedDemoWorkspace}
          onSwitchPreset={switchPreset}
          onToggleProfile={handleToggleProfile}
          onOpenPanel={openOrFocusPanel}
          onOpenServerModal={() => setServerModalOpen(true)}
        />

        <main className="flex-1 min-h-0 w-full relative isolate z-0">
          <DockviewReact
            className="gmx-dockview w-full h-full"
            components={PANEL_COMPONENTS}
            rightHeaderActionsComponent={GroupHeaderActions}
            onReady={handleReady}
          />
        </main>

        <StudioFooter
          isRunning={isRunning}
          job={job}
          overview={overview}
          noticeExpanded={noticeExpanded}
          activePreset={activePreset}
          onToggleNotice={() => setNoticeExpanded((v) => !v)}
          onCloseNotice={() => setNoticeExpanded(false)}
          onOpenPanel={(id) => openOrFocusPanel(id)}
          onResetPreset={switchPreset}
        />

        <StudioModals
          lang={lang}
          theme={theme}
          workDir={workDir}
          target={target}
          serverModalOpen={serverModalOpen}
          paletteOpen={paletteOpen}
          folderModalOpen={folderModalOpen}
          auditModal={auditModal}
          onSetTarget={setTarget}
          onSetTheme={setTheme}
          onSetWorkDir={setWorkDir}
          onCloseServerModal={() => setServerModalOpen(false)}
          onClosePalette={() => setPaletteOpen(false)}
          onCloseFolderModal={() => setFolderModalOpen(false)}
          onResetAuditModal={() =>
            setAuditModal({ open: false, maxwarn: 0, onApproved: null })
          }
          onOpenPanel={openOrFocusPanel}
          onOpenServerModal={() => setServerModalOpen(true)}
          onOpenStructure3D={openStructureIn3D}
          onOpenXvg={openXvgInCanvas}
          onRefreshWorkspace={refreshWorkspace}
          onLog={appendLog}
        />
      </div>
    </StudioContext.Provider>
  );
};
