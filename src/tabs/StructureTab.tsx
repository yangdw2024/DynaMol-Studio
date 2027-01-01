import React, { useState } from "react";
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
import {
  STRUCTURE_TOOLS,
  buildStructureCommandSpec,
  defaultStdinForTool,
  joinWorkspacePath,
  parseDefinesList,
  resolveGroValidationTarget,
  tokenizeCliArgs,
  type ToolPreset,
} from "./structure/structureHelpers";
import { StructureToolboxSection } from "./structure/StructureToolboxSection";
import { ComplexPrepSection } from "./structure/ComplexPrepSection";
import { ItpMergerSection } from "./structure/ItpMergerSection";
import { TopologyAuditSection } from "./structure/TopologyAuditSection";
import { LogValidationSection } from "./structure/LogValidationSection";

export { joinWorkspacePath, tokenizeCliArgs };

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

  // Pure-Rust topology preflight audit state
  const [auditTop, setAuditTop] = useState("topol.top");
  const [auditStruct, setAuditStruct] = useState(outFile || inFile || "demo_md.gro");
  const [definesText, setDefinesText] = useState("POSRES");
  const [auditReport, setAuditReport] = useState<TopologyPreflightReport | null>(null);
  const [auditErrMsg, setAuditErrMsg] = useState<string | null>(null);

  const handleSelectTool = (tool: ToolPreset) => {
    setSelectedTool(tool);
    setInFile(tool.defaultIn);
    setOutFile(tool.defaultOut);
    setExtraArgs(tool.defaultArgs);
    setStdinText(defaultStdinForTool(tool.key));
  };

  const spec = buildStructureCommandSpec({
    gmxBin,
    tool: selectedTool,
    inFile,
    outFile,
    extraArgs,
    stdinText,
  });

  const handleRunCurrentTool = async () => {
    if (selectedTool.key !== "packmol" || spec.stdin) {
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
        { ...spec, stdin: inpContent.endsWith("\n") ? inpContent : `${inpContent}\n` },
      ]);
    } catch (err) {
      onLog("stderr", `读取 Packmol 输入脚本失败 (${fullInpPath}): ${err}`);
    }
  };

  const handleValidateGro = async () => {
    const target = resolveGroValidationTarget(inFile, outFile);
    const res = await validateGro(joinWorkspacePath(workDir, target));
    setValResult(res);
    onLog("system", `GRO 校验 [${res.status}]: ${res.summary}`);
  };

  const handleMergeItp = async () => {
    const fullTop = joinWorkspacePath(workDir, mergeTopFile.trim() || "topol.top");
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

  const handleRunAudit = async () => {
    setAuditErrMsg(null);
    try {
      const res = await auditTopologyPreflight({
        topPath: joinWorkspacePath(workDir, auditTop.trim() || "topol.top"),
        structurePath: auditStruct.trim() ? joinWorkspacePath(workDir, auditStruct.trim()) : null,
        defines: parseDefinesList(definesText),
      });
      setAuditReport(res);
      onLog(
        "system",
        `拓扑预检 [${res.passed ? "PASS" : "WARN"}]: 拓扑总原子=${res.total_topology_atoms}，净电荷=${res.net_charge_e.toFixed(4)} e`
      );
    } catch (err) {
      setAuditErrMsg(String(err));
      onLog("stderr", `拓扑预检失败: ${err}`);
    }
  };

  const handleValidateLog = async () => {
    const res = await validateLog(joinWorkspacePath(workDir, logFile));
    setValResult(res);
    onLog("system", `LOG 校验 [${res.status}]: ${res.summary}`);
  };

  return (
    <div className="gmx-panel p-4 md:p-5 space-y-4">
      <StructureToolboxSection
        workDir={workDir}
        gmxBin={gmxBin}
        selectedTool={selectedTool}
        inFile={inFile}
        outFile={outFile}
        extraArgs={extraArgs}
        stdinText={stdinText}
        spec={spec}
        onGmxBinChange={setGmxBin}
        onSelectTool={handleSelectTool}
        onInFileChange={setInFile}
        onOutFileChange={setOutFile}
        onExtraArgsChange={setExtraArgs}
        onStdinTextChange={setStdinText}
        onRunCurrentTool={handleRunCurrentTool}
        onLoadGroPreview={onLoadGroPreview}
        onValidateGro={handleValidateGro}
        onSeedDemoWorkspace={onSeedDemoWorkspace}
      />

      <ItpMergerSection
        workDir={workDir}
        mergeTopFile={mergeTopFile}
        mergeItpRel={mergeItpRel}
        mergeMolName={mergeMolName}
        mergeMolCount={mergeMolCount}
        onMergeTopFileChange={setMergeTopFile}
        onMergeItpRelChange={setMergeItpRel}
        onMergeMolNameChange={setMergeMolName}
        onMergeMolCountChange={setMergeMolCount}
        onMergeItp={handleMergeItp}
        onOpenEditorFile={onOpenEditorFile}
      />

      <ComplexPrepSection
        workDir={workDir}
        gmxBin={gmxBin}
        onExecuteCommands={onExecuteCommands}
        onLog={onLog}
      />

      <TopologyAuditSection
        workDir={workDir}
        auditTop={auditTop}
        auditStruct={auditStruct}
        definesText={definesText}
        report={auditReport}
        errMsg={auditErrMsg}
        onAuditTopChange={setAuditTop}
        onAuditStructChange={setAuditStruct}
        onDefinesTextChange={setDefinesText}
        onRunAudit={handleRunAudit}
      />

      <LogValidationSection
        workDir={workDir}
        logFile={logFile}
        valResult={valResult}
        onLogFileChange={setLogFile}
        onValidateLog={handleValidateLog}
      />
    </div>
  );
};
