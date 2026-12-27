import React, { useState } from "react";
import {
  Boxes,
  CheckCircle2,
  Eye,
  FileCheck2,
  GitMerge,
  Play,
  Sparkles,
  Terminal,
} from "lucide-react";
import type {
  CommandSpec,
  Language,
  TopologyPreflightReport,
  ValidationResult,
} from "../types/gromacs";
import {
  auditTopologyPreflight,
  integrateItpIntoTop,
  readFile,
  validateGro,
  validateLog,
} from "../services/tauriBridge";
import { FilePathInput } from "../components/FilePathInput";

interface StructureTabProps {
  lang: Language;
  workDir: string;
  onExecuteCommands: (cmds: CommandSpec[]) => void;
  onLoadGroPreview: (groPath: string) => void;
  onOpenEditorFile?: (file: string) => void;
  onRefreshWorkspace?: () => void;
  onSeedDemoWorkspace?: () => void;
  onLog: (stream: "stdout" | "stderr" | "system", text: string) => void;
}

interface ToolPreset {
  key: string;
  label: string;
  defaultIn: string;
  defaultOut: string;
  inFlag: string;
  outFlag: string;
  defaultArgs: string;
  needsOut: boolean;
}

const STRUCTURE_TOOLS: ToolPreset[] = [
  { key: "pdb2gmx", label: "拓扑生成", defaultIn: "protein.pdb", defaultOut: "processed.gro", inFlag: "-f", outFlag: "-o", defaultArgs: "-p topol.top -ff amber99sb-ildn -water tip3p -ignh", needsOut: true },
  { key: "editconf", label: "盒子与平移", defaultIn: "processed.gro", defaultOut: "newbox.gro", inFlag: "-f", outFlag: "-o", defaultArgs: "-c -d 1.2 -bt cubic", needsOut: true },
  { key: "solvate", label: "填充溶剂", defaultIn: "newbox.gro", defaultOut: "solv.gro", inFlag: "-cp", outFlag: "-o", defaultArgs: "-cs spc216.gro -p topol.top", needsOut: true },
  { key: "genion", label: "添加离子", defaultIn: "ions.tpr", defaultOut: "ions.gro", inFlag: "-s", outFlag: "-o", defaultArgs: "-p topol.top -pname NA -nname CL -conc 0.15 -neutral", needsOut: true },
  { key: "insert-molecules", label: "插入小分子", defaultIn: "newbox.gro", defaultOut: "inserted.gro", inFlag: "-f", outFlag: "-o", defaultArgs: "-ci ligand.gro -nmol 10", needsOut: true },
  { key: "genconf", label: "阵列复制", defaultIn: "unit.gro", defaultOut: "array.gro", inFlag: "-f", outFlag: "-o", defaultArgs: "-nbox 2 2 2", needsOut: true },
  { key: "make_ndx", label: "交互式索引", defaultIn: "em.gro", defaultOut: "index.ndx", inFlag: "-f", outFlag: "-o", defaultArgs: "", needsOut: true },
  { key: "select", label: "动态几何选区", defaultIn: "md.tpr", defaultOut: "sel.ndx", inFlag: "-s", outFlag: "-on", defaultArgs: "-select 'resname SOL and z > 4'", needsOut: true },
  { key: "genrestr", label: "位置限制", defaultIn: "em.gro", defaultOut: "posre_lig.itp", inFlag: "-f", outFlag: "-o", defaultArgs: "-fc 1000 1000 1000", needsOut: true },
  { key: "confrms", label: "构象叠合", defaultIn: "em.gro", defaultOut: "fit.pdb", inFlag: "-f1", outFlag: "-o", defaultArgs: "-f2 npt.gro", needsOut: true },
  { key: "check", label: "完整性检查", defaultIn: "md.xtc", defaultOut: "", inFlag: "-f", outFlag: "", defaultArgs: "", needsOut: false },
  { key: "dump", label: "底层结构转储", defaultIn: "em.tpr", defaultOut: "", inFlag: "-s", outFlag: "", defaultArgs: "", needsOut: false },
  { key: "packmol", label: "Packmol 建盒", defaultIn: "packmol.inp", defaultOut: "packed.pdb", inFlag: "<", outFlag: "", defaultArgs: "", needsOut: false },
];

export function joinWorkspacePath(base: string, target: string): string {
  const cleanTarget = target.trim();
  if (!cleanTarget) return base.replace(/[\\/]+$/, "");
  if (
    /^[a-zA-Z]:[\\/]/.test(cleanTarget) ||
    cleanTarget.startsWith("/") ||
    cleanTarget.startsWith("\\\\")
  ) {
    return cleanTarget;
  }
  const cleanBase = base.replace(/[\\/]+$/, "");
  return cleanBase ? `${cleanBase}/${cleanTarget}` : cleanTarget;
}

function tokenizeCliArgs(raw: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (quote) {
      if (ch === "\\" && quote === '"' && i + 1 < raw.length && (raw[i + 1] === '"' || raw[i + 1] === "\\")) {
        current += raw[i + 1];
        i++;
      } else if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
    } else if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = "";
      }
    } else {
      current += ch;
    }
  }
  if (current.length > 0) {
    tokens.push(current);
  }
  return tokens;
}

export const StructureTab: React.FC<StructureTabProps> = ({
  workDir,
  onExecuteCommands,
  onLoadGroPreview,
  onOpenEditorFile,
  onRefreshWorkspace,
  onSeedDemoWorkspace,
  onLog,
}) => {
  const [gmxBin, setGmxBin] = useState("gmx");
  const [selectedTool, setSelectedTool] = useState<ToolPreset>(STRUCTURE_TOOLS[1]);
  const [inFile, setInFile] = useState(STRUCTURE_TOOLS[1].defaultIn);
  const [outFile, setOutFile] = useState(STRUCTURE_TOOLS[1].defaultOut);
  const [extraArgs, setExtraArgs] = useState(STRUCTURE_TOOLS[1].defaultArgs);
  const [stdinText, setStdinText] = useState("");
  const [logFile, setLogFile] = useState("md.log");
  const [valResult, setValResult] = useState<ValidationResult | null>(null);

  // Small-molecule / polymer .itp directive-safe topology merger state
  const [mergeTopFile, setMergeTopFile] = useState("topol.top");
  const [mergeItpRel, setMergeItpRel] = useState("chcl3.itp");
  const [mergeMolName, setMergeMolName] = useState("CHCl3");
  const [mergeMolCount, setMergeMolCount] = useState(4);

  const handleSelectTool = (tool: ToolPreset) => {
    setSelectedTool(tool);
    setInFile(tool.defaultIn);
    setOutFile(tool.defaultOut);
    setExtraArgs(tool.defaultArgs);
    setStdinText(tool.key === "genion" ? "SOL\n" : tool.key === "make_ndx" ? "q\n" : "");
  };

  const buildCurrentSpec = (): CommandSpec => {
    const extraTokens = tokenizeCliArgs(extraArgs);
    if (selectedTool.key === "packmol") {
      return {
        program: "packmol",
        args: extraTokens,
        stdin: stdinText.trim() ? `${stdinText.trim()}\n` : null,
        description: `Packmol (${inFile.trim() || "packmol.inp"})`,
      };
    }
    const args: string[] = [selectedTool.key];
    if (inFile.trim() && selectedTool.inFlag) args.push(selectedTool.inFlag, inFile.trim());
    if (selectedTool.needsOut && outFile.trim() && selectedTool.outFlag) {
      args.push(selectedTool.outFlag, outFile.trim());
    }
    args.push(...extraTokens);
    return {
      program: gmxBin,
      args,
      stdin: stdinText.trim() ? `${stdinText.trim()}\n` : null,
      description: `Structure Tool: gmx ${selectedTool.key}`,
    };
  };

  const spec = buildCurrentSpec();

  const handleRunCurrentTool = async () => {
    if (selectedTool.key !== "packmol") {
      onExecuteCommands([spec]);
      return;
    }
    if (spec.stdin) {
      onExecuteCommands([spec]);
      return;
    }
    const targetInp = inFile.trim();
    if (!targetInp) {
      onLog("stderr", "Packmol 执行失败：请指定输入脚本文件（如 packmol.inp）");
      return;
    }
    const fullInpPath = joinWorkspacePath(workDir, targetInp);
    try {
      const inpContent = await readFile(fullInpPath);
      if (!inpContent.trim()) {
        onLog("stderr", `Packmol 输入脚本为空: ${fullInpPath}`);
        return;
      }
      onExecuteCommands([
        {
          ...spec,
          stdin: inpContent.endsWith("\n") ? inpContent : `${inpContent}\n`,
        },
      ]);
    } catch (err) {
      onLog("stderr", `读取 Packmol 输入脚本失败 (${fullInpPath}): ${err}`);
    }
  };

  const handleMergeItp = async () => {
    const topClean = mergeTopFile.trim() || "topol.top";
    const fullTop = joinWorkspacePath(workDir, topClean);
    try {
      await integrateItpIntoTop({
        topPath: fullTop,
        itpRelPath: mergeItpRel.trim(),
        molName: mergeMolName.trim(),
        molCount: mergeMolCount,
      });
      onLog(
        "system",
        `已安全将 #include "${mergeItpRel.trim()}" 插入 [ moleculetype ] 之前，并同步 [ molecules ] ${mergeMolName.trim()} = ${mergeMolCount}（含自动 .bak 备份）`
      );
      onRefreshWorkspace?.();
    } catch (err) {
      onLog("stderr", `合并小分子 ITP 失败: ${err}`);
    }
  };

  return (
    <div className="gmx-panel p-4 md:p-5 space-y-4">
      <div className="gmx-section space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-semibold text-sm flex items-center gap-2">
            <Boxes className="w-4 h-4" style={{ color: "var(--accent)" }} />
            <span>结构、索引与拓扑工具箱 (13 项)</span>
          </div>
          <div className="flex items-center gap-2">
            {onSeedDemoWorkspace && (
              <button
                type="button"
                onClick={onSeedDemoWorkspace}
                className="gmx-btn gmx-btn-sm"
                title="一键在当前工作区下生成自包含 OPV PM6:CF 24 原子 + 24 帧真实 XTC 轨迹示例盒"
              >
                <Sparkles className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />
                生成内置 OPV 示例体系
              </button>
            )}
            <input
              value={gmxBin}
              onChange={(e) => setGmxBin(e.target.value)}
              className="gmx-input font-mono h-7 max-w-[260px] text-[11px]"
              title="GMX 路径"
            />
          </div>
        </div>

        <div className="gmx-grid-4">
          {STRUCTURE_TOOLS.map((t) => {
            const active = selectedTool.key === t.key;
            return (
              <button
                key={t.key}
                type="button"
                onClick={() => handleSelectTool(t)}
                className="px-3 py-2 rounded-lg text-left transition"
                style={{
                  backgroundColor: active ? "var(--bg-active)" : "var(--bg-panel)",
                  border: `1px solid ${active ? "var(--accent)" : "var(--border-subtle)"}`,
                  color: active ? "var(--accent)" : "var(--text-primary)",
                }}
              >
                <div className="font-mono font-semibold text-xs">{t.key}</div>
                <div className="text-[11px] truncate" style={{ color: "var(--text-secondary)" }}>
                  {t.label}
                </div>
              </button>
            );
          })}
        </div>

        <div className="gmx-grid-2 pt-2" style={{ borderTop: "1px solid var(--border-subtle)" }}>
          <FilePathInput label="输入文件" flagHint={selectedTool.inFlag} value={inFile} onChange={setInFile} extensions={["gro", "pdb", "tpr", "xtc", "inp"]} workDir={workDir} />
          {selectedTool.needsOut && (
            <FilePathInput label="输出文件" flagHint={selectedTool.outFlag} value={outFile} onChange={setOutFile} extensions={["gro", "pdb", "ndx", "itp"]} workDir={workDir} />
          )}
          <div>
            <label className="gmx-label">附加 CLI 参数</label>
            <input value={extraArgs} onChange={(e) => setExtraArgs(e.target.value)} className="gmx-input font-mono" />
          </div>
          <div>
            <label className="gmx-label">标准输入交互 (stdin，可选)</label>
            <input value={stdinText} onChange={(e) => setStdinText(e.target.value)} placeholder="留空不传" className="gmx-input font-mono" />
          </div>
        </div>

        <div
          className="rounded-lg px-3 py-2 font-mono text-[11.5px] flex items-center gap-2"
          style={{ backgroundColor: "var(--bg-code)", border: "1px solid var(--border-subtle)" }}
        >
          <Terminal className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--accent)" }} />
          <span className="break-all">
            {spec.stdin ? `echo "${spec.stdin.trim()}" | ` : ""}
            {spec.program}
            {spec.args.length > 0 ? ` ${spec.args.join(" ")}` : ""}
            {selectedTool.key === "packmol" && !spec.stdin ? ` < ${inFile.trim() || "packmol.inp"}` : ""}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={handleRunCurrentTool} className="gmx-btn gmx-btn-primary">
            <Play className="w-3.5 h-3.5" />
            运行 {selectedTool.key}
          </button>
          <button type="button" onClick={() => onLoadGroPreview(outFile || inFile)} className="gmx-btn">
            <Eye className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />
            在 3D 视口打开
          </button>
          <button
            type="button"
            onClick={async () => {
              const target = inFile.endsWith(".gro") ? inFile : outFile || inFile;
              const res = await validateGro(joinWorkspacePath(workDir, target));
              setValResult(res);
              onLog("system", `GRO 校验 [${res.status}]: ${res.summary}`);
            }}
            className="gmx-btn"
          >
            <FileCheck2 className="w-3.5 h-3.5" style={{ color: "var(--ok)" }} />
            校验 GRO 结构
          </button>
        </div>
      </div>

      {/* Directive-Safe External Ligand / Polymer .itp Merger */}
      <div className="gmx-section space-y-3">
        <div className="font-semibold text-sm flex items-center gap-2">
          <GitMerge className="w-4 h-4" style={{ color: "var(--accent)" }} />
          <span>外部小分子 / OPV 聚合物 .itp 安全并入 .top (Sobtop / ACPYPE / OpenFF / CGenFF)</span>
        </div>
        <div className="text-[11px]" style={{ color: "var(--text-secondary)" }}>
          自动将 <code>#include &quot;...itp&quot;</code> 插入首个 <code>[ moleculetype ]</code> 指令之前，彻底杜绝手工粘贴位置错误引发的{" "}
          <code>Invalid order for directive atomtypes</code>，并同步更新末尾 <code>[ molecules ]</code> 数量。
        </div>
        <div className="grid grid-cols-[repeat(auto-fit,minmax(160px,1fr))] gap-2.5 items-end">
          <FilePathInput label="目标主拓扑 (.top)" value={mergeTopFile} onChange={setMergeTopFile} extensions={["top"]} workDir={workDir} />
          <label className="space-y-1">
            <span className="gmx-label">相对 ITP 路径</span>
            <input
              value={mergeItpRel}
              onChange={(e) => setMergeItpRel(e.target.value)}
              placeholder="如 ligands/y6_resp.itp"
              className="gmx-input font-mono"
            />
          </label>
          <label className="space-y-1">
            <span className="gmx-label">[ moleculetype ] 名称</span>
            <input
              value={mergeMolName}
              onChange={(e) => setMergeMolName(e.target.value)}
              placeholder="如 Y6"
              className="gmx-input font-mono"
            />
          </label>
          <label className="space-y-1">
            <span className="gmx-label">[ molecules ] 分子数</span>
            <input
              type="number"
              min={1}
              value={mergeMolCount}
              onChange={(e) => setMergeMolCount(Math.max(1, Number(e.target.value)))}
              className="gmx-input font-mono"
            />
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={handleMergeItp} className="gmx-btn gmx-btn-primary">
            <GitMerge className="w-3.5 h-3.5" />
            安全合并 ITP 至主拓扑 (.bak 保护)
          </button>
          {onOpenEditorFile && (
            <button
              type="button"
              onClick={() => onOpenEditorFile(mergeTopFile.trim() || "topol.top")}
              className="gmx-btn"
            >
              在编辑器核查 {mergeTopFile || "topol.top"}
            </button>
          )}
        </div>
      </div>

      {/* Pure-Rust Topology Preflight & Net-Charge Audit */}
      <div className="gmx-section space-y-3">
        <div className="font-semibold text-sm flex items-center gap-2">
          <FileCheck2 className="w-4 h-4" style={{ color: "var(--accent)" }} />
          <span>纯 Rust 拓扑预检与净电荷/抗衡离子审计 (#include / #ifdef / [ atomtypes ] / .gro 原子数配平)</span>
        </div>
        <TopologyAuditCard workDir={workDir} defaultStructFile={outFile || inFile} onLog={onLog} />
      </div>

      {/* Scientific Log Audit */}
      <div className="gmx-section space-y-3">
        <div className="font-semibold text-sm flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4" style={{ color: "var(--ok)" }} />
          <span>模拟日志 (md.log / em.log) 科学收敛校验</span>
        </div>
        <div className="flex flex-wrap items-end gap-2.5">
          <div className="flex-1 min-w-[240px]">
            <FilePathInput label="GROMACS 日志文件 (.log)" value={logFile} onChange={setLogFile} extensions={["log"]} workDir={workDir} />
          </div>
          <button
            type="button"
            onClick={async () => {
              const res = await validateLog(joinWorkspacePath(workDir, logFile));
              setValResult(res);
              onLog("system", `LOG 校验 [${res.status}]: ${res.summary}`);
            }}
            className="gmx-btn gmx-btn-primary"
          >
            执行收敛与 LINCS 校验
          </button>
        </div>

        {valResult && (
          <div
            className="p-3 rounded-lg font-mono text-xs space-y-1"
            style={{
              backgroundColor:
                valResult.status === "PASS"
                  ? "var(--ok-soft)"
                  : valResult.status === "WARNING"
                  ? "var(--warn-soft)"
                  : "var(--danger-soft)",
              color:
                valResult.status === "PASS"
                  ? "var(--ok)"
                  : valResult.status === "WARNING"
                  ? "var(--warn)"
                  : "var(--danger)",
            }}
          >
            <div className="font-semibold">
              [{valResult.status}] {valResult.summary}
            </div>
            {valResult.issues.map((issue, idx) => (
              <div key={idx} className="text-[11px]">
                • [{issue.code}] {issue.message}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};

const TopologyAuditCard: React.FC<{
  workDir: string;
  defaultStructFile: string;
  onLog: (stream: "stdout" | "stderr" | "system", text: string) => void;
}> = ({ workDir, defaultStructFile, onLog }) => {
  const [auditTop, setAuditTop] = useState("topol.top");
  const [auditStruct, setAuditStruct] = useState(defaultStructFile || "demo_md.gro");
  const [definesText, setDefinesText] = useState("POSRES");
  const [report, setReport] = useState<TopologyPreflightReport | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const handleRunAudit = async () => {
    setErrMsg(null);
    try {
      const defines = definesText
        .split(/[\s,]+/)
        .map((s) => s.trim().replace(/^-D/, ""))
        .filter(Boolean);
      const res = await auditTopologyPreflight({
        topPath: joinWorkspacePath(workDir, auditTop.trim() || "topol.top"),
        structurePath: auditStruct.trim()
          ? joinWorkspacePath(workDir, auditStruct.trim())
          : null,
        defines,
      });
      setReport(res);
      onLog(
        "system",
        `拓扑预检 [${res.passed ? "PASS" : "WARN"}]: 拓扑总原子=${res.total_topology_atoms}，净电荷=${res.net_charge_e.toFixed(4)} e`
      );
    } catch (err) {
      setErrMsg(String(err));
      onLog("stderr", `拓扑预检失败: ${err}`);
    }
  };

  return (
    <div className="space-y-2.5 text-xs">
      <div className="grid grid-cols-[repeat(auto-fit,minmax(170px,1fr))] gap-2.5 items-end">
        <FilePathInput
          label="主拓扑 (.top)"
          value={auditTop}
          onChange={setAuditTop}
          extensions={["top"]}
          workDir={workDir}
        />
        <FilePathInput
          label="对照结构 (.gro / .pdb，可选)"
          value={auditStruct}
          onChange={setAuditStruct}
          extensions={["gro", "pdb"]}
          workDir={workDir}
        />
        <label className="space-y-1">
          <span className="gmx-label">预编译宏 (#define / -D)</span>
          <input
            value={definesText}
            onChange={(e) => setDefinesText(e.target.value)}
            placeholder="如 POSRES FLEXIBLE"
            className="gmx-input font-mono"
          />
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={handleRunAudit} className="gmx-btn gmx-btn-primary">
          <FileCheck2 className="w-3.5 h-3.5" />
          一键执行拓扑预编译与净电荷配平审计
        </button>
      </div>
      {errMsg && (
        <div
          className="p-2.5 rounded-lg font-mono text-[11px]"
          style={{ backgroundColor: "var(--danger-soft)", color: "var(--danger)" }}
        >
          {errMsg}
        </div>
      )}
      {report && (
        <div
          className="p-3 rounded-lg font-mono text-[11px] space-y-1.5"
          style={{
            backgroundColor: report.passed ? "var(--ok-soft)" : "var(--warn-soft)",
            border: `1px solid ${report.passed ? "var(--ok)" : "var(--warn)"}`,
          }}
        >
          <div className="font-semibold flex flex-wrap items-center gap-3">
            <span style={{ color: report.passed ? "var(--ok)" : "var(--warn)" }}>
              [{report.passed ? "PASS" : "CHECK"}] {report.top_file}
            </span>
            <span>
              拓扑展开原子: <strong>{report.total_topology_atoms}</strong>
              {report.structure_atoms !== null ? ` / 结构原子: ${report.structure_atoms}` : ""}
            </span>
            <span>
              净电荷: <strong>{report.net_charge_e >= 0 ? `+${report.net_charge_e.toFixed(4)}` : report.net_charge_e.toFixed(4)} e</strong>
            </span>
            <span>
              [ atomtypes ] 顺序: <strong>{report.directive_order_ok ? "合法" : "乱序风险"}</strong> ({report.defined_atomtypes_count} 类)
            </span>
          </div>
          {report.molecule_summaries.length > 0 && (
            <div style={{ color: "var(--text-secondary)" }}>
              组分明细:{" "}
              {report.molecule_summaries
                .map(
                  (m) =>
                    `${m.name} × ${m.count} (${m.subtotal_atoms} atoms, ${m.subtotal_charge_e >= 0 ? "+" : ""}${m.subtotal_charge_e.toFixed(3)} e)`
                )
                .join(" · ")}
            </div>
          )}
          {report.counter_ion_hint && (
            <div style={{ color: "var(--warn)" }}>⚡ {report.counter_ion_hint}</div>
          )}
          {report.warnings.map((w, i) => (
            <div key={i} style={{ color: "var(--danger)" }}>
              • {w}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
