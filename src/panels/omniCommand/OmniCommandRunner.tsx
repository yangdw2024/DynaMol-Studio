import React from "react";
import { Code2, Copy, History, Info, Play, RotateCcw, Terminal } from "lucide-react";
import type { GmxCommandInfo } from "./gmxCommandCatalog";

interface OmniCommandRunnerProps {
  workDir: string;
  activeCmd: GmxCommandInfo;
  customCommandLine: string;
  history: string[];
  onCommandLineChange: (value: string) => void;
  onRunHelp: () => void;
  onRestoreSample: () => void;
  onCopyCommand: () => void;
  onRunCustom: () => void;
  onSelectHistory: (entry: string) => void;
}

export const OmniCommandRunner: React.FC<OmniCommandRunnerProps> = ({
  workDir,
  activeCmd,
  customCommandLine,
  history,
  onCommandLineChange,
  onRunHelp,
  onRestoreSample,
  onCopyCommand,
  onRunCustom,
  onSelectHistory,
}) => (
  <section className="flex-1 min-w-0 overflow-y-auto p-4 space-y-4">
    <div className="gmx-section space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Code2 className="w-4 h-4" style={{ color: "var(--accent)" }} />
          <h3 className="font-mono text-sm font-bold">gmx {activeCmd.name}</h3>
          <span
            className="text-[10.5px] px-2 py-0.5 rounded-full font-medium"
            style={{
              backgroundColor: "var(--accent-soft)",
              color: "var(--accent)",
            }}
          >
            {activeCmd.category}
          </span>
        </div>
        <button
          type="button"
          onClick={onRunHelp}
          className="gmx-btn gmx-btn-sm"
          title={`在终端运行 gmx help ${activeCmd.name}`}
        >
          <Info className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />
          运行 gmx help {activeCmd.name}
        </button>
      </div>
      <p className="text-xs leading-relaxed" style={{ color: "var(--text-secondary)" }}>
        {activeCmd.brief}
      </p>
    </div>

    <div className="gmx-section space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold flex items-center gap-1.5">
          <Terminal className="w-4 h-4" style={{ color: "var(--ok)" }} />
          <span>自由命令行编辑器（完全可手动直接编辑输入参数）</span>
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onRestoreSample}
            className="gmx-btn gmx-btn-sm"
            title="恢复为该命令的典型官方示例参数"
          >
            <RotateCcw className="w-3 h-3" />
            恢复示例
          </button>
          <button type="button" onClick={onCopyCommand} className="gmx-btn gmx-btn-sm">
            <Copy className="w-3 h-3" />
            复制
          </button>
        </div>
      </div>

      <textarea
        value={customCommandLine}
        onChange={(e) => onCommandLineChange(e.target.value)}
        placeholder="在此输入或粘贴任意 GROMACS 命令..."
        spellCheck={false}
        className="w-full h-28 p-3 font-mono text-xs leading-relaxed rounded-lg resize-y focus:outline-none"
        style={{
          backgroundColor: "var(--bg-code)",
          color: "var(--text-primary)",
          border: "1px solid var(--border-strong)",
        }}
      />

      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] font-mono" style={{ color: "var(--text-muted)" }}>
          工作目录: {workDir} · 支持带引号路径与管道 (如 echo &quot;1 0&quot; | gmx ...)
        </span>
        <button type="button" onClick={onRunCustom} className="gmx-btn gmx-btn-primary">
          <Play className="w-3.5 h-3.5 fill-current" />
          立即执行自定义命令
        </button>
      </div>
    </div>

    {history.length > 0 && (
      <div className="gmx-section space-y-2">
        <div
          className="text-xs font-semibold flex items-center gap-1.5"
          style={{ color: "var(--text-secondary)" }}
        >
          <History className="w-3.5 h-3.5" />
          <span>自定义命令历史记录 (点击快速填入)</span>
        </div>
        <div className="space-y-1">
          {history.map((h, i) => (
            <button
              key={i}
              type="button"
              onClick={() => onSelectHistory(h)}
              className="w-full text-left px-2.5 py-1.5 rounded font-mono text-[11px] truncate transition hover:bg-[var(--bg-hover)]"
              style={{
                backgroundColor: "var(--bg-panel)",
                border: "1px solid var(--border-subtle)",
                color: "var(--text-primary)",
              }}
            >
              $ {h}
            </button>
          ))}
        </div>
      </div>
    )}
  </section>
);
