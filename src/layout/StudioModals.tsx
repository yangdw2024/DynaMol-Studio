import React from "react";
import type {
  ExecutionTarget,
  Language,
  LogEntry,
  TabId,
  ThemeMode,
} from "../types/gromacs";
import { recordMaxwarnOverride } from "../services/tauriBridge";
import { ServerChannelModal } from "../components/ServerChannelModal";
import { MaxwarnAuditModal } from "../components/MaxwarnAuditModal";
import { CommandPalette } from "../components/CommandPalette";
import { WorkspaceFolderModal } from "../components/WorkspaceFolderModal";
import type { PanelId } from "./dockPresets";
import { getNextThemeId } from "./studioContext";

export interface AuditModalState {
  open: boolean;
  maxwarn: number;
  onApproved: (() => void) | null;
}

interface StudioModalsProps {
  lang: Language;
  theme: ThemeMode;
  workDir: string;
  target: ExecutionTarget;
  serverModalOpen: boolean;
  paletteOpen: boolean;
  folderModalOpen: boolean;
  auditModal: AuditModalState;
  onSetTarget: (next: ExecutionTarget) => void;
  onSetTheme: (next: ThemeMode) => void;
  onSetWorkDir: (next: string) => void;
  onCloseServerModal: () => void;
  onClosePalette: () => void;
  onCloseFolderModal: () => void;
  onResetAuditModal: () => void;
  onOpenPanel: (id: PanelId) => void;
  onOpenServerModal: () => void;
  onOpenStructure3D: (path: string) => void;
  onOpenXvg: (path: string) => void;
  onRefreshWorkspace: () => void;
  onLog: (stream: LogEntry["stream"], message: string) => void;
}

export const StudioModals: React.FC<StudioModalsProps> = ({
  lang,
  theme,
  workDir,
  target,
  serverModalOpen,
  paletteOpen,
  folderModalOpen,
  auditModal,
  onSetTarget,
  onSetTheme,
  onSetWorkDir,
  onCloseServerModal,
  onClosePalette,
  onCloseFolderModal,
  onResetAuditModal,
  onOpenPanel,
  onOpenServerModal,
  onOpenStructure3D,
  onOpenXvg,
  onRefreshWorkspace,
  onLog,
}) => {
  return (
    <>
      <ServerChannelModal
        open={serverModalOpen}
        lang={lang}
        workDir={workDir}
        target={target}
        onChangeTarget={(newT) => {
          onSetTarget(newT);
          onLog("system", `计算通道已切换至: ${newT.type}`);
        }}
        onOpenStructure3D={onOpenStructure3D}
        onOpenXvg={onOpenXvg}
        onRefreshWorkspace={onRefreshWorkspace}
        onLog={onLog}
        onClose={onCloseServerModal}
      />

      <MaxwarnAuditModal
        open={auditModal.open}
        lang={lang}
        requestedMaxwarn={auditModal.maxwarn}
        rawWarnings=""
        onClose={onResetAuditModal}
        onConfirm={async (reason) => {
          try {
            const manifestPath = await recordMaxwarnOverride({
              workDir,
              stepName: "md_pipeline",
              maxwarn: auditModal.maxwarn,
              reason,
              gromppOutput: "",
              command: "gmx grompp",
            });
            onLog(
              "system",
              `已记录 -maxwarn ${auditModal.maxwarn} 放行理由至 ${manifestPath}`
            );
            const cb = auditModal.onApproved;
            onResetAuditModal();
            cb?.();
          } catch (err) {
            onLog("stderr", `Manifest 写入失败: ${err}`);
          }
        }}
      />

      <CommandPalette
        open={paletteOpen}
        lang={lang}
        onClose={onClosePalette}
        onSelectTab={(tab: TabId) => {
          onOpenPanel(tab as PanelId);
        }}
        onOpenServerModal={onOpenServerModal}
        onToggleTheme={() => onSetTheme(getNextThemeId(theme))}
      />

      <WorkspaceFolderModal
        open={folderModalOpen}
        currentWorkDir={workDir}
        onSelectWorkDir={(newDir) => {
          onSetWorkDir(newDir);
          onLog("system", `已切换工作目录: ${newDir}`);
        }}
        onClose={onCloseFolderModal}
      />
    </>
  );
};
