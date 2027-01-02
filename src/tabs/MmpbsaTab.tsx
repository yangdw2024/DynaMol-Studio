import React, { useEffect, useState } from "react";
import type {
  CommandSpec,
  Language,
  MmpbsaConfig,
  MmpbsaResultSummary,
  WorkspaceOverview,
} from "../types/gromacs";
import {
  buildMmpbsaIn, buildMmpbsaRunCommand, convertMmpbsaFrames,
  parseMmpbsaResults, parseNdxGroups, readFile, writeFile,
} from "../services/tauriBridge";
import {
  DEFAULT_MMPBSA_CONFIG, joinMmpbsaPath, resolveWorkspaceDefaults, validateMmpbsaRunInputs,
} from "./mmpbsa/mmpbsaHelpers";
import { parseMmpbsaDecompText, summarizeDecompRows, type ResidueDecompRow } from "./mmpbsa/mmpbsaDecompHelpers";
import { MmpbsaConfigForm } from "./mmpbsa/MmpbsaConfigForm";
import { MmpbsaResultsPanel } from "./mmpbsa/MmpbsaResultsPanel";
import { MmpbsaDecompPanel } from "./mmpbsa/MmpbsaDecompPanel";

interface MmpbsaTabProps {
  lang: Language;
  workDir?: string;
  overview?: WorkspaceOverview | null;
  onExecuteCommands?: (cmds: CommandSpec[]) => void;
  onOpenEditorFile?: (file: string) => void;
  onRefreshWorkspace?: () => void;
  onLog: (stream: "stdout" | "stderr" | "system", text: string) => void;
}

export const MmpbsaTab: React.FC<MmpbsaTabProps> = ({
  lang,
  workDir = ".",
  overview,
  onExecuteCommands,
  onOpenEditorFile,
  onRefreshWorkspace,
  onLog,
}) => {
  const [startPs, setStartPs] = useState(0);
  const [endPs, setEndPs] = useState(230);
  const [dtPs, setDtPs] = useState(10);
  const [cfg, setCfg] = useState<MmpbsaConfig>(DEFAULT_MMPBSA_CONFIG);

  const [mmpbsaExe, setMmpbsaExe] = useState("gmx_MMPBSA");
  const [inFileName, setInFileName] = useState("mmpbsa.in");
  const [tprFile, setTprFile] = useState(overview?.tpr_files?.[0] || "md.tpr");
  const [xtcFile, setXtcFile] = useState(overview?.xtc_files?.[0] || "md_center.xtc");
  const [ndxFile, setNdxFile] = useState(overview?.ndx_files?.[0] || "index.ndx");
  const [topFile, setTopFile] = useState(overview?.top_files?.[0] || "topol.top");
  const [receptorGrp, setReceptorGrp] = useState(1);
  const [ligandGrp, setLigandGrp] = useState(13);
  const [outDatFile, setOutDatFile] = useState("FINAL_RESULTS_MMPBSA.dat");
  const [decompFile, setDecompFile] = useState("FINAL_DECOMP_MMPBSA.dat");
  const [ndxGroups, setNdxGroups] = useState<Array<[number, string]>>([]);
  const [mmpbsaIn, setMmpbsaIn] = useState("");
  const [resultSummary, setResultSummary] = useState<MmpbsaResultSummary | null>(null);
  const [decompRows, setDecompRows] = useState<ResidueDecompRow[]>([]);

  useEffect(() => {
    const next = resolveWorkspaceDefaults(overview, { tprFile, xtcFile, ndxFile, topFile });
    if (next.tprFile !== tprFile) setTprFile(next.tprFile);
    if (next.xtcFile !== xtcFile) setXtcFile(next.xtcFile);
    if (next.ndxFile !== ndxFile) setNdxFile(next.ndxFile);
    if (next.topFile !== topFile) setTopFile(next.topFile);
  }, [
    workDir,
    overview?.tpr_files?.join(","),
    overview?.xtc_files?.join(","),
    overview?.ndx_files?.join(","),
    overview?.top_files?.join(","),
  ]);

  const convertFrames = async () => {
    try {
      const [s, e] = await convertMmpbsaFrames(startPs, endPs, dtPs);
      setCfg((prev) => ({ ...prev, startframe: s, endframe: e }));
      onLog("system", `ps -> 1-based 帧索引换算完成: [${s}, ${e}]`);
    } catch (err) {
      onLog("stderr", String(err));
    }
  };

  const generateIn = async (): Promise<string> => {
    const txt = await buildMmpbsaIn(cfg);
    setMmpbsaIn(txt);
    onLog("system", `已生成 gmx_MMPBSA 输入内容 (${cfg.ff_preset || "gromacs_tpr_native"})`);
    return txt;
  };

  const handleWriteIn = async () => {
    try {
      const txt = mmpbsaIn.trim() ? mmpbsaIn : await generateIn();
      const targetPath = joinMmpbsaPath(workDir, inFileName.trim() || "mmpbsa.in");
      await writeFile(targetPath, txt);
      onLog("system", `已写入工作区（含 .bak 备份保护）: ${targetPath}`);
      onRefreshWorkspace?.();
    } catch (err) {
      onLog("stderr", `写入 mmpbsa.in 失败: ${err}`);
    }
  };

  const handleLoadNdxGroups = async () => {
    try {
      const groups = await parseNdxGroups(joinMmpbsaPath(workDir, ndxFile.trim() || "index.ndx"));
      setNdxGroups(groups);
      if (groups.length >= 2) {
        onLog("system", `已从 ${ndxFile} 解析出 ${groups.length} 个索引分组`);
      } else {
        onLog("stderr", `未在 ${ndxFile} 中检测到有效索引组，请确认文件路径`);
      }
    } catch (err) {
      onLog("stderr", `解析 .ndx 失败: ${err}`);
    }
  };

  const handleRunMmpbsa = async () => {
    try {
      const preset = cfg.ff_preset || "gromacs_tpr_native";
      const validationErr = validateMmpbsaRunInputs(preset, topFile);
      if (validationErr) {
        onLog("stderr", validationErr);
        return;
      }
      const txt = mmpbsaIn.trim() ? mmpbsaIn : await generateIn();
      const inName = inFileName.trim() || "mmpbsa.in";
      await writeFile(joinMmpbsaPath(workDir, inName), txt);
      const spec = await buildMmpbsaRunCommand({
        exe: mmpbsaExe,
        inputIn: inName,
        tpr: tprFile,
        xtc: xtcFile,
        ndx: ndxFile,
        top: topFile.trim() || null,
        receptorGroup: receptorGrp,
        ligandGroup: ligandGrp,
        outputDat: outDatFile.trim() || "FINAL_RESULTS_MMPBSA.dat",
        ffPreset: preset,
      });
      onRefreshWorkspace?.();
      if (onExecuteCommands) {
        onExecuteCommands([spec]);
      } else {
        onLog("system", `生成命令: ${spec.program} ${spec.args.join(" ")}`);
      }
    } catch (err) {
      onLog("stderr", `构建或提交 gmx_MMPBSA 失败: ${err}`);
    }
  };

  const handleParseResults = async () => {
    try {
      const targetPath = joinMmpbsaPath(workDir, outDatFile.trim() || "FINAL_RESULTS_MMPBSA.dat");
      const res = await parseMmpbsaResults(targetPath);
      setResultSummary(res);
      onLog(
        "system",
        `已解析结合自由能结果: ΔTOTAL = ${res.delta_total ?? "—"} ± ${res.delta_total_sem ?? "—"} kcal/mol`
      );
    } catch (err) {
      onLog("stderr", `解析 ${outDatFile} 失败: ${err}`);
    }
  };

  const handleParseDecomp = async () => {
    try {
      const targetPath = joinMmpbsaPath(workDir, decompFile.trim() || "FINAL_DECOMP_MMPBSA.dat");
      const raw = await readFile(targetPath);
      const parsed = parseMmpbsaDecompText(raw);
      setDecompRows(parsed);
      const s = summarizeDecompRows(parsed, 1.0);
      onLog(
        parsed.length > 0 ? "system" : "stderr",
        parsed.length > 0
          ? `已解析 ${parsed.length} 个残基能量分解（热点 |ΔG|≥1.0 kcal/mol: ${s.hotspotCount} 个）`
          : `未在 ${decompFile} 中解析到有效残基分解数据，请确认已开启 &decomp`
      );
    } catch (err) {
      onLog("stderr", `解析 ${decompFile} 失败: ${err}`);
    }
  };

  return (
    <div className="space-y-4 text-xs">
      <MmpbsaConfigForm
        lang={lang} workDir={workDir} mmpbsaExe={mmpbsaExe}
        startPs={startPs} endPs={endPs} dtPs={dtPs} cfg={cfg}
        tprFile={tprFile} xtcFile={xtcFile} ndxFile={ndxFile} topFile={topFile}
        receptorGrp={receptorGrp} ligandGrp={ligandGrp}
        inFileName={inFileName} outDatFile={outDatFile} ndxGroups={ndxGroups}
        onMmpbsaExeChange={setMmpbsaExe} onStartPsChange={setStartPs}
        onEndPsChange={setEndPs} onDtPsChange={setDtPs} onCfgChange={setCfg}
        onTprFileChange={setTprFile} onXtcFileChange={setXtcFile}
        onNdxFileChange={setNdxFile} onTopFileChange={setTopFile}
        onReceptorGrpChange={setReceptorGrp} onLigandGrpChange={setLigandGrp}
        onInFileNameChange={setInFileName} onOutDatFileChange={setOutDatFile}
        onConvertFrames={convertFrames} onLoadNdxGroups={handleLoadNdxGroups}
        onGenerateIn={() => void generateIn()} onWriteIn={handleWriteIn}
        onOpenInEditor={
          onOpenEditorFile
            ? async () => { await handleWriteIn(); onOpenEditorFile(inFileName.trim() || "mmpbsa.in"); }
            : undefined
        }
        onRunMmpbsa={handleRunMmpbsa} onParseResults={handleParseResults}
      />

      <MmpbsaResultsPanel mmpbsaIn={mmpbsaIn} resultSummary={resultSummary} />
      <MmpbsaDecompPanel
        decompFile={decompFile}
        decompRows={decompRows}
        onDecompFileChange={setDecompFile}
        onParseDecomp={() => void handleParseDecomp()}
        onLog={onLog}
      />
    </div>
  );
};
