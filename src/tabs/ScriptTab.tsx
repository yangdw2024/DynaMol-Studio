import React, { useEffect, useState } from "react";
import {
  Copy,
  Download,
  FileCode2,
  FolderOpen,
  Play,
  RotateCcw,
  Save,
  Sparkles,
} from "lucide-react";
import type { CommandSpec, ExecutionTarget, Language } from "../types/gromacs";
import {
  getScriptTemplate,
  ScriptType,
  TEMPLATE_LIST,
} from "../services/scriptTemplates";
import { pickFile, probeEnvironment, readFile, writeFile } from "../services/tauriBridge";

interface ScriptTabProps {
  lang: Language;
  workDir?: string;
  target: ExecutionTarget;
  dryRunCommands: CommandSpec[];
  onExecuteCommands: (cmds: CommandSpec[]) => void;
  onRefreshWorkspace?: () => void;
  onLog: (stream: "stdout" | "stderr" | "system", text: string) => void;
}

export const ScriptTab: React.FC<ScriptTabProps> = ({
  lang,
  workDir = ".",
  target,
  dryRunCommands,
  onExecuteCommands,
  onRefreshWorkspace,
  onLog,
}) => {
  const [hostIsWindows, setHostIsWindows] = useState<boolean>(() =>
    typeof navigator !== "undefined" && /win/i.test(navigator.userAgent)
  );
  const defaultTypeForTarget = (t: ExecutionTarget, winHost: boolean): ScriptType =>
    t.type === "Local" && winHost ? "PowerShell (.ps1)" : "Shell 命令";

  const [scriptType, setScriptType] = useState<ScriptType>(() =>
    defaultTypeForTarget(target, typeof navigator !== "undefined" && /win/i.test(navigator.userAgent))
  );
  const [activeTemplate, setActiveTemplate] = useState<string>("full_md");
  const [scriptText, setScriptText] = useState<string>(() =>
    getScriptTemplate(
      defaultTypeForTarget(target, typeof navigator !== "undefined" && /win/i.test(navigator.userAgent)),
      "full_md",
      "gmx"
    )
  );

  useEffect(() => {
    probeEnvironment()
      .then((env) => {
        const isWin = env.os.toLowerCase().includes("windows");
        setHostIsWindows(isWin);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const nextType = defaultTypeForTarget(target, hostIsWindows);
    setScriptType(nextType);
    if (dryRunCommands.length === 0 && activeTemplate) {
      setScriptText(getScriptTemplate(nextType, activeTemplate, "gmx"));
    }
  }, [target.type, hostIsWindows]);

  useEffect(() => {
    if (dryRunCommands.length > 0) {
      const isPs = scriptType.includes("PowerShell");
      const isBat = scriptType.includes("Batch");
      const quoteArg = (arg: string) => {
        if (!/[\s"'|&<>()$`]/.test(arg)) return arg;
        if (isPs) return `'${arg.replace(/'/g, "''")}'`;
        if (isBat) return `"${arg.replace(/"/g, '""')}"`;
        return `'${arg.replace(/'/g, `'\\''`)}'`;
      };
      const lines = dryRunCommands.map((c) => {
        const envEntries: Array<[string, string]> = Array.isArray(c.env)
          ? c.env
          : c.env
          ? Object.entries(c.env as Record<string, string>)
          : [];
        const envPrefix = envEntries
          .map(([k, v]) =>
            isPs
              ? `$env:${k} = '${v.replace(/'/g, "''")}'\n`
              : isBat
              ? `set "${k}=${v}"\n`
              : `${k}='${v.replace(/'/g, `'\\''`)}' `
          )
          .join("");
        const progStr = quoteArg(c.program || "gmx");
        const argsStr = c.args.map(quoteArg).join(" ");
        const cleanStdin = c.stdin ? c.stdin.replace(/\r?\n$/, "") : "";
        const cmdLine = isPs
          ? `${cleanStdin ? `'${cleanStdin.replace(/'/g, "''")}' | ` : ""}& ${progStr} ${argsStr}`.trim()
          : isBat
          ? `${cleanStdin ? `echo ${cleanStdin}| ` : ""}${progStr} ${argsStr}`.trim()
          : `${cleanStdin ? `printf '%s\\n' '${cleanStdin.replace(/'/g, `'\\''`)}' | ` : ""}${envPrefix}${progStr} ${argsStr}`.trim();
        return isPs || isBat
          ? `${isBat ? `REM ${c.description}` : `# ${c.description}`}\n${envPrefix}${cmdLine}`
          : `# ${c.description}\n${cmdLine}`;
      });
      const hdr = isBat
        ? `@echo off\nREM 从工作流导出的 Dry-Run 批处理脚本 (${dryRunCommands.length} 步)\n\n`
        : `# 从工作流导出的 Dry-Run 批处理脚本 (${dryRunCommands.length} 步)\n\n`;
      setScriptText(hdr + lines.join("\n\n"));
    }
  }, [dryRunCommands, scriptType]);

  const loadTemplate = (key: string) => {
    setActiveTemplate(key);
    const content = getScriptTemplate(scriptType, key, "gmx");
    setScriptText(content);
    onLog("system", `已载入流程模板: ${key} (${scriptType})`);
  };

  const handleTypeChange = (newType: ScriptType) => {
    setScriptType(newType);
    if (activeTemplate) {
      setScriptText(getScriptTemplate(newType, activeTemplate, "gmx"));
    }
  };

  const currentExt = () =>
    scriptType.includes("PowerShell")
      ? "ps1"
      : scriptType.includes("Batch")
      ? "bat"
      : "sh";

  const normalizedContent = () => {
    const isBat = scriptType.includes("Batch");
    return isBat
      ? scriptText.replace(/\r?\n/g, "\r\n")
      : scriptText.replace(/\r\n/g, "\n");
  };

  const handleLoadFile = async () => {
    const path = await pickFile({
      initialPath: workDir,
      filterName: "脚本文件",
      extensions: ["sh", "ps1", "bat", "txt"],
    });
    if (!path) return;
    try {
      const text = await readFile(path);
      if (text) {
        setScriptText(text);
        onLog("system", `已从本地加载脚本: ${path}`);
      } else {
        onLog("system", `已选择脚本路径: ${path}（浏览器预览模式无法读取本地文件正文）`);
      }
    } catch (err) {
      onLog("stderr", `读取脚本失败 (${path}): ${err}`);
    }
  };

  const handleWriteToWorkspace = async () => {
    const ext = currentExt();
    const fname = `gmx_${activeTemplate || "workflow"}.${ext}`;
    const fullPath = `${workDir.replace(/[/\\]+$/, "")}/${fname}`;
    try {
      await writeFile(fullPath, normalizedContent());
      onLog("system", `脚本已写入工作区（含自动 .bak 备份保护）: ${fullPath}`);
      onRefreshWorkspace?.();
    } catch (err) {
      onLog("stderr", `写入工作区脚本失败: ${err}`);
    }
  };

  const handleSaveFile = () => {
    const ext = currentExt();
    const blob = new Blob([normalizedContent()], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `gmx_${activeTemplate || "workflow"}.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
    onLog("system", `脚本已导出为 gmx_${activeTemplate || "workflow"}.${ext}`);
  };

  const handleRunScript = async () => {
    const isPs = scriptType.includes("PowerShell");
    const isBat = scriptType.includes("Batch");
    if (target.type !== "Local" && (isPs || isBat)) {
      onLog("stderr", "WSL2 / Linux SSH 远程通道仅支持执行 Bash (.sh) 脚本，请先切换脚本类型为 Shell 命令。");
      return;
    }
    const ext = currentExt();
    const fname = `gmx_run_${activeTemplate || "custom"}.${ext}`;
    const fullPath = `${workDir.replace(/[/\\]+$/, "")}/${fname}`;
    try {
      await writeFile(fullPath, normalizedContent());
    } catch {
      /* fallback to inline script execution when running in read-only or remote mode */
    }
    const program = isPs ? "powershell" : isBat ? "cmd" : "bash";
    const args = isPs
      ? ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", scriptText]
      : isBat
      ? ["/C", fname]
      : ["-c", scriptText];

    onExecuteCommands([
      {
        program,
        args,
        stdin: null,
        description: `脚本流程执行 (${activeTemplate || "custom"} · ${scriptType})`,
      },
    ]);
  };

  return (
    <div className="space-y-3.5 text-xs">
      <div className="gmx-section flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="font-medium" style={{ color: "var(--text-secondary)" }}>
            {lang === "zh" ? "脚本类型:" : "Script Type:"}
          </span>
          <select
            value={scriptType}
            onChange={(e) => handleTypeChange(e.target.value as ScriptType)}
            className="gmx-select gmx-select-inline font-mono"
          >
            <option value="PowerShell (.ps1)">PowerShell (.ps1)</option>
            <option value="Shell 命令">Shell 命令 (Linux / WSL2)</option>
            <option value="Batch (.bat)">Batch (.bat)</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={handleLoadFile} className="gmx-btn gmx-btn-sm">
            <FolderOpen className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />
            <span>{lang === "zh" ? "加载脚本" : "Load"}</span>
          </button>

          <button type="button" onClick={handleWriteToWorkspace} className="gmx-btn gmx-btn-sm">
            <Save className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />
            <span>{lang === "zh" ? "写入工作区" : "Write to Workspace"}</span>
          </button>

          <button type="button" onClick={handleSaveFile} className="gmx-btn gmx-btn-sm">
            <Download className="w-3.5 h-3.5" style={{ color: "var(--ok)" }} />
            <span>{lang === "zh" ? "导出下载" : "Export"}</span>
          </button>

          <button
            type="button"
            onClick={() => setScriptText("")}
            className="gmx-btn gmx-btn-sm"
          >
            <RotateCcw className="w-3.5 h-3.5" style={{ color: "var(--text-muted)" }} />
            <span>{lang === "zh" ? "清空" : "Clear"}</span>
          </button>

          <button
            type="button"
            onClick={handleRunScript}
            className="gmx-btn gmx-btn-sm gmx-btn-primary"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{lang === "zh" ? "运行脚本" : "Run Script"}</span>
          </button>
        </div>
      </div>

      <div className="gmx-section space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-medium">
          <span className="flex items-center gap-1.5" style={{ color: "var(--accent)" }}>
            <Sparkles className="w-3.5 h-3.5" />
            {lang === "zh"
              ? "内置 14 套全平台真实科研流程模板 (PS1 / Bash / Bat 零占位回退)"
              : "14 Cross-Platform Scientific Workflow Templates"}
          </span>
          <span className="font-mono" style={{ color: "var(--text-muted)" }}>
            {target.type === "Local" ? "Local Host" : target.type}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {TEMPLATE_LIST.map((t) => {
            const active = activeTemplate === t.key;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => loadTemplate(t.key)}
                className="gmx-btn gmx-btn-sm whitespace-nowrap"
                style={
                  active
                    ? {
                        backgroundColor: "var(--accent-soft)",
                        borderColor: "var(--accent)",
                        color: "var(--accent)",
                      }
                    : undefined
                }
              >
                {lang === "zh" ? t.nameZh : t.nameEn}
              </button>
            );
          })}
        </div>
      </div>

      <div
        className="rounded-xl overflow-hidden flex flex-col"
        style={{
          backgroundColor: "var(--bg-code)",
          border: "1px solid var(--border-subtle)",
        }}
      >
        <div
          className="px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]"
          style={{
            backgroundColor: "var(--bg-subtle)",
            borderBottom: "1px solid var(--border-subtle)",
            color: "var(--text-secondary)",
          }}
        >
          <div className="flex items-center gap-2">
            <FileCode2 className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />
            <span className="font-semibold" style={{ color: "var(--text-primary)" }}>
              {lang === "zh" ? "脚本代码编辑与命令编排" : "Script Code & Pipeline Editor"}
            </span>
            <span
              className="text-[10px] font-mono px-2 py-0.5 rounded"
              style={{
                backgroundColor: "var(--bg-panel)",
                border: "1px solid var(--border-subtle)",
                color: "var(--text-secondary)",
              }}
            >
              {scriptType}
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              navigator.clipboard.writeText(scriptText);
              onLog("system", "脚本已复制到剪贴板");
            }}
            className="flex items-center gap-1 hover:underline transition"
            style={{ color: "var(--accent)" }}
          >
            <Copy className="w-3 h-3" />
            <span>{lang === "zh" ? "复制脚本" : "Copy"}</span>
          </button>
        </div>

        <textarea
          rows={16}
          value={scriptText}
          onChange={(e) => setScriptText(e.target.value)}
          spellCheck={false}
          className="w-full p-4 font-mono text-[12px] leading-relaxed focus:outline-none resize-y"
          style={{
            backgroundColor: "var(--bg-code)",
            color: "var(--text-primary)",
          }}
          placeholder="# 在上方点击模板快速填入，或直接编写自定义命令..."
        />
      </div>
    </div>
  );
};
