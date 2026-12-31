import React, { useState } from "react";
import { Palette } from "lucide-react";
import type { ThemeMode } from "../types/gromacs";
import {
  DEFAULT_FONT_SIZE,
  FONT_PRESETS,
  MAX_FONT_SIZE,
  MIN_FONT_SIZE,
  THEME_OPTIONS,
  clampFontSize,
  type AppearanceSettings,
} from "../utils/appearance";

interface ThemeMenuPopoverProps {
  appearance: AppearanceSettings;
  onSetTheme: (next: ThemeMode) => void;
  onChangeAppearance: (
    updater: (prev: AppearanceSettings) => AppearanceSettings
  ) => void;
}

export const ThemeMenuPopover: React.FC<ThemeMenuPopoverProps> = ({
  appearance,
  onSetTheme,
  onChangeAppearance,
}) => {
  const [open, setOpen] = useState(false);
  const currentThemeMeta =
    THEME_OPTIONS.find((item) => item.id === appearance.theme) ??
    THEME_OPTIONS[0];

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title="切换 9 套科研主题、字体预设与全站字号 (12–26px)"
        className="gmx-btn gmx-btn-sm"
      >
        <Palette className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />
        <span>{currentThemeMeta.label} ▾</span>
      </button>

      {open && (
        <>
          <div
            className="fixed inset-0 z-40"
            onClick={() => setOpen(false)}
          />
          <div
            className="absolute right-0 mt-1.5 w-72 rounded-xl p-2 z-50 space-y-2 max-h-[78vh] overflow-y-auto"
            style={{
              backgroundColor: "var(--bg-panel)",
              border: "1px solid var(--border-strong)",
              boxShadow: "var(--shadow-md)",
            }}
          >
            <div
              className="px-1.5 text-[11px] font-semibold"
              style={{ color: "var(--text-muted)" }}
            >
              界面配色方案 (9 套：3 浅 / 6 暗)
            </div>
            <div className="grid grid-cols-1 gap-0.5">
              {THEME_OPTIONS.map((opt) => {
                const active = appearance.theme === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onSetTheme(opt.id)}
                    className="w-full flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition hover:bg-[var(--bg-hover)]"
                    style={
                      active
                        ? {
                            backgroundColor: "var(--accent-soft)",
                            color: "var(--accent)",
                          }
                        : undefined
                    }
                  >
                    <span
                      className="w-3 h-3 rounded-full shrink-0 border"
                      style={{
                        backgroundColor: opt.swatch,
                        borderColor: "var(--border-strong)",
                      }}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold leading-tight flex items-center justify-between gap-1">
                        <span>{opt.label}</span>
                        <span
                          className="text-[10px] font-normal"
                          style={{ color: "var(--text-muted)" }}
                        >
                          {opt.polarity === "light" ? "浅" : "暗"}
                        </span>
                      </div>
                      <div
                        className="text-[10.5px] truncate"
                        style={{ color: "var(--text-muted)" }}
                      >
                        {opt.desc}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            <div
              className="pt-2 space-y-2"
              style={{ borderTop: "1px solid var(--border-subtle)" }}
            >
              <div>
                <label className="gmx-label">
                  字体预设 (Windows ClearType 原生渲染)
                </label>
                <select
                  value={appearance.fontPreset}
                  onChange={(e) =>
                    onChangeAppearance((prev) => ({
                      ...prev,
                      fontPreset: e.target.value,
                    }))
                  }
                  className="gmx-select"
                >
                  {FONT_PRESETS.map((fp) => (
                    <option key={fp.id} value={fp.id}>
                      {fp.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <div className="flex items-center justify-between text-[11px] mb-1">
                  <span style={{ color: "var(--text-secondary)" }}>
                    全站字号缩放
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      onChangeAppearance((prev) => ({
                        ...prev,
                        fontSize: DEFAULT_FONT_SIZE,
                      }))
                    }
                    className="font-mono hover:underline"
                    style={{ color: "var(--accent)" }}
                  >
                    {appearance.fontSize}px (复位)
                  </button>
                </div>
                <input
                  type="range"
                  min={MIN_FONT_SIZE}
                  max={MAX_FONT_SIZE}
                  step={1}
                  value={appearance.fontSize}
                  onChange={(e) =>
                    onChangeAppearance((prev) => ({
                      ...prev,
                      fontSize: clampFontSize(Number(e.target.value)),
                    }))
                  }
                  className="w-full"
                />
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
