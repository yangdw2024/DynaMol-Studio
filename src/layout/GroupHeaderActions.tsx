import React, { useEffect, useState } from "react";
import type { IDockviewHeaderActionsProps } from "dockview-react";
import { ExternalLink, Maximize2, Minimize2 } from "lucide-react";
import { computeFloatingBounds } from "./studioContext";

// Dockview Custom Header Actions (Maximize + Pop-out Floating on EVERY group)
export const GroupHeaderActions: React.FC<IDockviewHeaderActionsProps> = (
  props
) => {
  const [maximized, setMaximized] = useState(props.group.api.isMaximized());

  useEffect(() => {
    const d = props.containerApi.onDidMaximizedGroupChange(() => {
      setMaximized(props.group.api.isMaximized());
    });
    return () => d.dispose();
  }, [props.containerApi, props.group]);

  const handlePopoutFloating = () => {
    const activePanel = props.group.activePanel;
    if (!activePanel) return;
    props.containerApi.addFloatingGroup(
      activePanel,
      computeFloatingBounds(window.innerWidth, window.innerHeight, {
        maxWidth: 920,
        maxHeight: 640,
        widthRatio: 0.65,
        heightRatio: 0.7,
        xRatio: 0.17,
        yRatio: 0.12,
      })
    );
  };

  const handleToggleMaximize = () => {
    if (props.group.api.location.type === "floating") {
      const g = props.group as typeof props.group & {
        _customMaximized?: boolean;
      };
      if (g._customMaximized) {
        g.api.setSize({ width: 780, height: 540 });
        g._customMaximized = false;
        setMaximized(false);
      } else {
        g.api.setSize({
          width: Math.round(window.innerWidth * 0.94),
          height: Math.round(window.innerHeight * 0.86),
        });
        g._customMaximized = true;
        setMaximized(true);
      }
      return;
    }

    if (
      props.containerApi.hasMaximizedGroup?.() ||
      props.group.api.isMaximized()
    ) {
      try {
        props.containerApi.exitMaximizedGroup?.();
      } catch {
        props.group.api.exitMaximized();
      }
    } else {
      props.group.api.maximize();
    }
  };

  return (
    <div className="flex items-center gap-0.5 px-1.5">
      <button
        type="button"
        onClick={handlePopoutFloating}
        title="弹出为独立自由浮窗"
        className="p-1 rounded hover:bg-[var(--bg-hover)] transition"
        style={{ color: "var(--text-secondary)" }}
      >
        <ExternalLink className="w-3.5 h-3.5" />
      </button>
      <button
        type="button"
        onClick={handleToggleMaximize}
        title={maximized ? "还原面板尺寸" : "一键全屏最大化"}
        className="p-1 rounded hover:bg-[var(--bg-hover)] transition"
        style={{ color: "var(--text-secondary)" }}
      >
        {maximized ? (
          <Minimize2 className="w-3.5 h-3.5" />
        ) : (
          <Maximize2 className="w-3.5 h-3.5" />
        )}
      </button>
    </div>
  );
};
