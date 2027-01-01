import React, { useMemo, useState } from "react";
import { BookOpen, Search } from "lucide-react";
import type { CommandSpec } from "../types/gromacs";
import { OFFICIAL_GROMACS_COMMANDS, type GmxCommandInfo } from "./omniCommand/gmxCommandCatalog";
import {
  appendCommandHistory,
  buildHelpCommandSpec,
  extractCommandCategories,
  filterGmxCommands,
  formatSampleCommandLine,
  parseCustomCommandBatch,
} from "./omniCommand/omniCommandHelpers";
import { OmniCatalogSidebar } from "./omniCommand/OmniCatalogSidebar";
import { OmniCommandRunner } from "./omniCommand/OmniCommandRunner";

export { OFFICIAL_GROMACS_COMMANDS };
export type { GmxCommandInfo };

interface GmxOmniCommandPanelProps {
  workDir: string;
  gmxBin: string;
  onExecuteCommands: (cmds: CommandSpec[]) => void;
  onLog: (stream: "stdout" | "stderr" | "system", text: string) => void;
  onRequestMaxwarnAudit?: (maxwarn: number, onApproved: () => void) => void;
}

export const GmxOmniCommandPanel: React.FC<GmxOmniCommandPanelProps> = ({
  workDir,
  gmxBin,
  onExecuteCommands,
  onLog,
  onRequestMaxwarnAudit,
}) => {
  const [search, setSearch] = useState("");
  const [selectedCategory, setSelectedCategory] = useState<string>("ALL");
  const [activeCmd, setActiveCmd] = useState<GmxCommandInfo>(OFFICIAL_GROMACS_COMMANDS[0]);
  const [customCommandLine, setCustomCommandLine] = useState<string>(
    formatSampleCommandLine(gmxBin, OFFICIAL_GROMACS_COMMANDS[0])
  );
  const [history, setHistory] = useState<string[]>([]);

  const categories = useMemo(
    () => extractCommandCategories(OFFICIAL_GROMACS_COMMANDS),
    []
  );

  const filteredCommands = useMemo(
    () => filterGmxCommands(OFFICIAL_GROMACS_COMMANDS, selectedCategory, search),
    [search, selectedCategory]
  );

  const handleSelectCommand = (cmd: GmxCommandInfo) => {
    setActiveCmd(cmd);
    setCustomCommandLine(formatSampleCommandLine(gmxBin, cmd));
  };

  const handleRunHelp = () => {
    onExecuteCommands([buildHelpCommandSpec(gmxBin, activeCmd.name)]);
    onLog("system", `已调用官方帮助文档: gmx help ${activeCmd.name}`);
  };

  const handleRunCustom = () => {
    const raw = customCommandLine.trim();
    if (!raw) return;

    const { specs, maxwarn } = parseCustomCommandBatch(raw, gmxBin);
    if (specs.length === 0) return;

    const doExecute = () => {
      onExecuteCommands(specs);
      onLog("system", `执行自由命令行 (${specs.length} 步): ${raw}`);
      setHistory((prev) => appendCommandHistory(prev, raw));
    };

    if (maxwarn > 0 && onRequestMaxwarnAudit) {
      onRequestMaxwarnAudit(maxwarn, doExecute);
    } else {
      doExecute();
    }
  };

  return (
    <div className="gmx-panel flex flex-col h-full">
      <div
        className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 shrink-0"
        style={{
          borderBottom: "1px solid var(--border-subtle)",
          backgroundColor: "var(--bg-subtle)",
        }}
      >
        <div className="flex items-center gap-2">
          <BookOpen className="w-4 h-4 shrink-0" style={{ color: "var(--accent)" }} />
          <div>
            <h2 className="text-xs font-semibold leading-tight">
              GROMACS 全量命令百科与自由执行终端
            </h2>
            <p className="text-[11px]" style={{ color: "var(--text-secondary)" }}>
              收录全部 90+ 项官方命令 · 支持检索帮助 · 任何命令自由修改并一键执行
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search
              className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
              style={{ color: "var(--text-muted)" }}
            />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索任何 GROMACS 命令或用途 (如 sasa, density, wham)..."
              className="gmx-input pl-8 h-7 text-xs w-64"
            />
          </div>
        </div>
      </div>

      <div
        className="px-3 py-1.5 flex items-center gap-1.5 overflow-x-auto shrink-0"
        style={{
          borderBottom: "1px solid var(--border-subtle)",
          backgroundColor: "var(--bg-panel)",
        }}
      >
        {categories.map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => setSelectedCategory(cat)}
            className="px-2.5 py-0.5 rounded-full text-[11px] whitespace-nowrap font-medium transition"
            style={{
              backgroundColor:
                selectedCategory === cat ? "var(--accent-soft)" : "transparent",
              color:
                selectedCategory === cat ? "var(--accent)" : "var(--text-secondary)",
              border: `1px solid ${
                selectedCategory === cat ? "var(--accent)" : "var(--border-subtle)"
              }`,
            }}
          >
            {cat === "ALL" ? "全部命令 (90+)" : cat}
          </button>
        ))}
      </div>

      <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
        <OmniCatalogSidebar
          commands={filteredCommands}
          activeCommandName={activeCmd.name}
          onSelectCommand={handleSelectCommand}
        />

        <OmniCommandRunner
          workDir={workDir}
          activeCmd={activeCmd}
          customCommandLine={customCommandLine}
          history={history}
          onCommandLineChange={setCustomCommandLine}
          onRunHelp={handleRunHelp}
          onRestoreSample={() =>
            setCustomCommandLine(formatSampleCommandLine(gmxBin, activeCmd))
          }
          onCopyCommand={() => {
            navigator.clipboard?.writeText(customCommandLine);
            onLog("system", "已复制自定义命令行到剪贴板");
          }}
          onRunCustom={handleRunCustom}
          onSelectHistory={setCustomCommandLine}
        />
      </div>
    </div>
  );
};
