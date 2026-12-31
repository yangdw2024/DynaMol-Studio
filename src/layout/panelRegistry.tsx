import React from "react";
import type { IDockviewPanelProps } from "dockview-react";
import { MdPipelineTab } from "../tabs/MdPipelineTab";
import { StructureTab } from "../tabs/StructureTab";
import { AdvancedSamplingTab } from "../tabs/AdvancedSamplingTab";
import { TrajectoryTab } from "../tabs/TrajectoryTab";
import { AnalysisPlottingTab } from "../tabs/AnalysisPlottingTab";
import { MmpbsaTab } from "../tabs/MmpbsaTab";
import { McpStudioTab } from "../tabs/McpStudioTab";
import { FileExplorerPanel } from "../panels/FileExplorerPanel";
import { MoleculeViewport3D } from "../panels/MoleculeViewport3D";
import { XvgAnalyzerPanel } from "../panels/XvgAnalyzerPanel";
import { CodeEditorPanel } from "../panels/CodeEditorPanel";
import { TerminalJobsPanel } from "../panels/TerminalJobsPanel";
import { GmxOmniCommandPanel } from "../panels/GmxOmniCommandPanel";
import { DualEngineEcosystemPanel } from "../panels/DualEngineEcosystemPanel";
import { HardwareTunerPanel } from "../panels/HardwareTunerPanel";
import type { PanelId } from "./dockPresets";
import { useStudio } from "./studioContext";

export const CORE_PANEL_COMPONENTS: Record<
  Exclude<PanelId, "script">,
  React.FC<IDockviewPanelProps>
> = {
  explorer: () => {
    const s = useStudio();
    return (
      <FileExplorerPanel
        workDir={s.workDir}
        overview={s.overview}
        onPickFolder={s.handlePickFolder}
        onRefresh={s.refreshWorkspace}
        onOpenStructure3D={s.openStructureIn3D}
        onOpenXvg={s.openXvgInCanvas}
        onOpenTextFile={s.openFileInEditor}
      />
    );
  },
  md: () => {
    const s = useStudio();
    return (
      <MdPipelineTab
        lang={s.lang}
        workDir={s.workDir}
        overview={s.overview}
        onDryRunResult={s.handleDryRun}
        onExecuteCommands={s.handleExecuteCommands}
        onRequestMaxwarnAudit={s.requestMaxwarnAudit}
        onLog={s.appendLog}
        onRefreshPreview={s.refreshWorkspace}
        onOpenEditorFile={s.openFileInEditor}
      />
    );
  },
  ecosystem: () => {
    const s = useStudio();
    return (
      <DualEngineEcosystemPanel
        workDir={s.workDir}
        overview={s.overview}
        targetBadge={s.targetBadge}
        onDryRun={s.handleDryRun}
        onExecuteCommands={s.handleExecuteCommands}
        onOpenXvg={s.openXvgInCanvas}
        onRefreshWorkspace={s.refreshWorkspace}
        onLog={s.appendLog}
      />
    );
  },
  tuner: () => {
    const s = useStudio();
    return (
      <HardwareTunerPanel
        workDir={s.workDir}
        overview={s.overview}
        onDryRun={s.handleDryRun}
        onExecuteCommands={s.handleExecuteCommands}
        onOpenEditorFile={s.openFileInEditor}
        onRefreshWorkspace={s.refreshWorkspace}
        onLog={s.appendLog}
      />
    );
  },
  viewer3d: () => {
    const s = useStudio();
    return (
      <MoleculeViewport3D
        workDir={s.workDir}
        overview={s.overview}
        activeStructureFile={s.activeStructureFile}
        theme={s.theme}
        onChangeFile={s.setActiveStructureFile}
        onSeedDemoWorkspace={s.handleSeedDemoWorkspace}
        onLog={s.appendLog}
      />
    );
  },
  xvg: () => {
    const s = useStudio();
    return (
      <XvgAnalyzerPanel
        workDir={s.workDir}
        overview={s.overview}
        activeXvgRequest={s.activeXvgRequest}
        theme={s.theme}
        onLog={s.appendLog}
      />
    );
  },
  editor: () => {
    const s = useStudio();
    return (
      <CodeEditorPanel
        workDir={s.workDir}
        activeFile={s.activeEditorFile}
        onChangeFile={s.setActiveEditorFile}
        onLog={s.appendLog}
        onRefreshWorkspace={s.refreshWorkspace}
      />
    );
  },
  omni: () => {
    const s = useStudio();
    return (
      <GmxOmniCommandPanel
        workDir={s.workDir}
        gmxBin="gmx"
        onExecuteCommands={s.handleExecuteCommands}
        onLog={s.appendLog}
        onRequestMaxwarnAudit={s.requestMaxwarnAudit}
      />
    );
  },
  structure: () => {
    const s = useStudio();
    return (
      <StructureTab
        lang={s.lang}
        workDir={s.workDir}
        onExecuteCommands={s.handleExecuteCommands}
        onLoadGroPreview={s.openStructureIn3D}
        onOpenEditorFile={s.openFileInEditor}
        onRefreshWorkspace={s.refreshWorkspace}
        onSeedDemoWorkspace={s.handleSeedDemoWorkspace}
        onLog={s.appendLog}
      />
    );
  },
  trajectory: () => {
    const s = useStudio();
    return (
      <TrajectoryTab
        lang={s.lang}
        workDir={s.workDir}
        onExecuteCommands={s.handleExecuteCommands}
        onOpenViewer3D={() => s.openOrFocusPanel("viewer3d")}
        onLog={s.appendLog}
      />
    );
  },
  analysis: () => {
    const s = useStudio();
    return (
      <AnalysisPlottingTab
        lang={s.lang}
        workDir={s.workDir}
        onExecuteCommands={s.handleExecuteCommands}
        onLog={s.appendLog}
        onOpenXvgCanvas={s.openXvgInCanvas}
      />
    );
  },
  sampling: () => {
    const s = useStudio();
    return (
      <div className="gmx-panel p-4">
        <AdvancedSamplingTab
          lang={s.lang}
          workDir={s.workDir}
          overview={s.overview}
          onExecuteCommands={s.handleExecuteCommands}
          onOpenEditorFile={s.openFileInEditor}
          onRefreshWorkspace={s.refreshWorkspace}
          onLog={s.appendLog}
        />
      </div>
    );
  },
  mmpbsa: () => {
    const s = useStudio();
    return (
      <div className="gmx-panel p-4">
        <MmpbsaTab
          lang={s.lang}
          workDir={s.workDir}
          overview={s.overview}
          onExecuteCommands={s.handleExecuteCommands}
          onOpenEditorFile={s.openFileInEditor}
          onRefreshWorkspace={s.refreshWorkspace}
          onLog={s.appendLog}
        />
      </div>
    );
  },
  mcp: () => {
    const s = useStudio();
    return (
      <div className="gmx-panel p-4">
        <McpStudioTab
          lang={s.lang}
          workDir={s.workDir}
          overview={s.overview}
          targetBadge={s.targetBadge}
          onExecuteCommands={s.handleExecuteCommands}
          onAppendLog={s.appendLog}
        />
      </div>
    );
  },
  terminal: () => {
    const s = useStudio();
    return (
      <TerminalJobsPanel
        workDir={s.workDir}
        overview={s.overview}
        target={s.target}
        theme={s.theme}
        targetBadge={s.targetBadge}
        logs={s.logs}
        activeJob={s.activeJob}
        isRunning={s.isRunning}
        onAppendLog={s.appendLog}
        onExecuteCommands={s.handleExecuteCommands}
        onClearLogs={s.clearLogs}
        onStopActiveJob={s.handleStopActiveJob}
      />
    );
  },
};
