import React from "react";
import type { GmxCommandInfo } from "./gmxCommandCatalog";

interface OmniCatalogSidebarProps {
  commands: GmxCommandInfo[];
  activeCommandName: string;
  onSelectCommand: (cmd: GmxCommandInfo) => void;
}

export const OmniCatalogSidebar: React.FC<OmniCatalogSidebarProps> = ({
  commands,
  activeCommandName,
  onSelectCommand,
}) => (
  <aside
    className="w-full md:w-72 shrink-0 overflow-y-auto p-2 space-y-1"
    style={{
      borderRight: "1px solid var(--border-subtle)",
      backgroundColor: "var(--bg-subtle)",
    }}
  >
    <div
      className="px-2 py-1 text-[10.5px] font-semibold tracking-wider flex items-center justify-between"
      style={{ color: "var(--text-muted)" }}
    >
      <span>命令列表 ({commands.length})</span>
      <span>点击查看与加载</span>
    </div>

    {commands.map((cmd) => {
      const active = activeCommandName === cmd.name;
      return (
        <button
          key={cmd.name}
          type="button"
          onClick={() => onSelectCommand(cmd)}
          className="w-full px-2.5 py-1.5 rounded-lg text-left transition flex flex-col gap-0.5"
          style={{
            backgroundColor: active ? "var(--bg-active)" : "var(--bg-panel)",
            border: `1px solid ${active ? "var(--accent)" : "var(--border-subtle)"}`,
          }}
        >
          <div className="flex items-center justify-between gap-1">
            <span
              className="font-mono text-xs font-bold"
              style={{ color: active ? "var(--accent)" : "var(--text-primary)" }}
            >
              gmx {cmd.name}
            </span>
            <span
              className="text-[10px] px-1 rounded font-medium"
              style={{
                backgroundColor: "var(--bg-subtle)",
                color: "var(--text-muted)",
              }}
            >
              {cmd.category.slice(0, 4)}
            </span>
          </div>
          <div
            className="text-[11px] line-clamp-1"
            style={{ color: "var(--text-secondary)" }}
          >
            {cmd.brief}
          </div>
        </button>
      );
    })}
  </aside>
);
