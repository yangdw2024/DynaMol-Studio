import React, { useState } from "react";
import {
  Activity,
  Box,
  Columns,
  Cpu,
  ExternalLink,
  FolderOpen,
  Gauge,
  LineChart,
  Plus,
  RefreshCw,
  Server,
  Sparkles,
  Terminal,
} from "lucide-react";
import type { ThemeMode } from "../types/gromacs";
import type { AppearanceSettings } from "../utils/appearance";
import { PANEL_CATALOG, type PanelId, type PresetId } from "./dockPresets";
import { ThemeMenuPopover } from "./ThemeMenuPopover";

interface StudioHeaderProps {
  workDir: string;
  activePreset: PresetId;
  isOpvEcosystem: boolean;
  targetBadge: string;
  appearance: AppearanceSettings;
  onSetTheme: (next: ThemeMode) => void;
  onChangeAppearance: (
    updater: (prev: AppearanceSettings) => AppearanceSettings
  ) => void;
  onPickFolder: () => void;
  onRefreshWorkspace: () => void;
  onSeedDemoWorkspace: () => void;
  onSwitchPreset: (preset: PresetId) => void;
  onToggleProfile: () => void;
  onOpenPanel: (id: PanelId, opts?: { floating?: boolean }) => void;
  onOpenServerModal: () => void;
}

const PRESET_ITEMS = [
  { id: "simulation", label: "模拟工作流", icon: Activity },
  { id: "viewer3d", label: "3D 结构检视", icon: Box },
  { id: "analysis", label: "数据分析出图", icon: LineChart },
  { id: "split", label: "自由双屏", icon: Columns },
] as const;

export const StudioHeader: React.FC<StudioHeaderProps> = ({
  workDir,
  activePreset,
  isOpvEcosystem,
  targetBadge,
  appearance,
  onSetTheme,
  onChangeAppearance,
  onPickFolder,
  onRefreshWorkspace,
  onSeedDemoWorkspace,
  onSwitchPreset,
  onToggleProfile,
  onOpenPanel,
  onOpenServerModal,
}) => {
  const [panelMenuOpen, setPanelMenuOpen] = useState(false);

  return (
    <header
      className="h-11 shrink-0 px-3 flex items-center justify-between gap-2 select-none"
      style={{
        backgroundColor: "var(--bg-panel)",
        borderBottom: "1px solid var(--border-subtle)",
      }}
    >
      {/* Brand + Workspace Picker */}
      <div className="flex items-center gap-2 min-w-0">
        <div className="flex items-center gap-2 shrink-0">
          <div
            className="w-7 h-7 rounded-lg flex items-center justify-center font-bold text-xs tracking-tight"
            style={{
              backgroundColor: "var(--accent)",
              color: "var(--text-inverse)",
            }}
          >
            DM
          </div>
          <span className="font-semibold text-[13px] tracking-tight hidden sm:inline">
            DynaMol-Studio
          </span>
        </div>

        <div
          className="h-4 w-px mx-1 hidden sm:block"
          style={{ backgroundColor: "var(--border-strong)" }}
        />

        <button
          type="button"
          onClick={onPickFolder}
          title={`切换工作目录: ${workDir}`}
          className="gmx-btn gmx-btn-sm max-w-[260px] min-w-0 justify-start"
        >
          <FolderOpen
            className="w-3.5 h-3.5 shrink-0"
            style={{ color: "var(--accent)" }}
          />
          <span className="truncate font-mono text-[11px]">{workDir}</span>
        </button>
        <button
          type="button"
          onClick={onRefreshWorkspace}
          title="刷新工作区"
          className="gmx-btn gmx-btn-sm px-2 shrink-0"
        >
          <RefreshCw className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={onSeedDemoWorkspace}
          title="一键生成并打开内置 OPV PM6:CF 24 原子 + 24 帧真实 .xtc 示例工作区"
          className="gmx-btn gmx-btn-sm shrink-0 hidden sm:inline-flex"
        >
          <Sparkles
            className="w-3.5 h-3.5"
            style={{ color: "var(--accent)" }}
          />
          <span>示例体系</span>
        </button>
      </div>

      {/* Center: 4 One-Click Workspace Layout Presets */}
      <div
        className="hidden lg:flex items-center gap-1 p-0.5 rounded-lg shrink-0"
        style={{
          backgroundColor: "var(--bg-subtle)",
          border: "1px solid var(--border-subtle)",
        }}
      >
        {PRESET_ITEMS.map((p) => {
          const Icon = p.icon;
          const active = activePreset === p.id;
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => onSwitchPreset(p.id)}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11.5px] font-medium transition"
              style={{
                backgroundColor: active ? "var(--bg-panel)" : "transparent",
                color: active ? "var(--accent)" : "var(--text-secondary)",
                boxShadow: active ? "var(--shadow-sm)" : "none",
              }}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{p.label}</span>
            </button>
          );
        })}
      </div>

      {/* Right: Profile, Dual-Engine, GPU Tuner, Omni Commands, Add Panel, Floating 3D, Channel, Theme */}
      <div className="flex items-center gap-1.5 shrink-0 relative">
        <button
          type="button"
          onClick={onToggleProfile}
          title="切换工作区模式：通用 MD（默认 GROMACS/DynaMol 通用工作流）或 OPV 生态联动模式"
          className="gmx-btn gmx-btn-sm hidden xl:inline-flex"
        >
          <span>{isOpvEcosystem ? "模式: OPV 生态" : "模式: 通用 MD"}</span>
        </button>
        <button
          type="button"
          onClick={() => onOpenPanel("ecosystem")}
          title="打开 GROMACS + DynaMol 双引擎与 8 仓库生态联动中枢"
          className="gmx-btn gmx-btn-sm inline-flex"
        >
          <Cpu className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />
          双引擎联动
        </button>

        <button
          type="button"
          onClick={() => onOpenPanel("tuner")}
          title="打开 GPU 硬件预检 (sm_120)、MDP 隐形同步医生与单卡双并发调优器"
          className="gmx-btn gmx-btn-sm hidden md:inline-flex"
        >
          <Gauge className="w-3.5 h-3.5" style={{ color: "var(--ok)" }} />
          GPU 调优
        </button>

        <button
          type="button"
          onClick={() => onOpenPanel("omni")}
          title="打开 GROMACS 90+ 官方全命令库与自定义命令行控制台"
          className="gmx-btn gmx-btn-sm inline-flex"
        >
          <Terminal
            className="w-3.5 h-3.5"
            style={{ color: "var(--accent)" }}
          />
          全命令库 (90+)
        </button>

        <button
          type="button"
          onClick={() => onOpenPanel("viewer3d", { floating: true })}
          title="将 3D 分子视口弹出为独立自由浮窗"
          className="gmx-btn gmx-btn-sm hidden md:inline-flex"
        >
          <Box className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />
          浮窗 3D
        </button>

        <div className="relative">
          <button
            type="button"
            onClick={() => setPanelMenuOpen((v) => !v)}
            className="gmx-btn gmx-btn-sm"
          >
            <Plus className="w-3.5 h-3.5" />
            打开面板
          </button>

          {panelMenuOpen && (
            <>
              <div
                className="fixed inset-0 z-40"
                onClick={() => setPanelMenuOpen(false)}
              />
              <div
                className="absolute right-0 mt-1.5 w-60 rounded-xl p-1.5 z-50 space-y-0.5"
                style={{
                  backgroundColor: "var(--bg-panel)",
                  border: "1px solid var(--border-strong)",
                  boxShadow: "var(--shadow-md)",
                }}
              >
                <div
                  className="px-2 py-1 text-[10.5px] font-semibold"
                  style={{ color: "var(--text-muted)" }}
                >
                  打开或聚焦任意自由面板
                </div>
                {(Object.keys(PANEL_CATALOG) as PanelId[]).map((pid) => (
                  <div
                    key={pid}
                    className="flex items-center justify-between rounded-md hover:bg-[var(--bg-hover)] px-2 py-1 text-xs"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onOpenPanel(pid);
                        setPanelMenuOpen(false);
                      }}
                      className="flex-1 text-left"
                    >
                      {PANEL_CATALOG[pid].title}
                    </button>
                    <button
                      type="button"
                      title="以独立浮窗打开"
                      onClick={() => {
                        onOpenPanel(pid, { floating: true });
                        setPanelMenuOpen(false);
                      }}
                      className="p-1 rounded hover:bg-[var(--bg-active)]"
                      style={{ color: "var(--text-muted)" }}
                    >
                      <ExternalLink className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>

        <button
          type="button"
          onClick={onOpenServerModal}
          className="gmx-btn gmx-btn-sm"
          title="切换本地 / WSL2 / Linux SSH 计算通道"
        >
          <Server className="w-3.5 h-3.5" style={{ color: "var(--ok)" }} />
          <span className="hidden xl:inline">{targetBadge}</span>
        </button>

        <ThemeMenuPopover
          appearance={appearance}
          onSetTheme={onSetTheme}
          onChangeAppearance={onChangeAppearance}
        />
      </div>
    </header>
  );
};
