import React, { useEffect, useState } from "react";
import type { CommandSpec, HostHardwareAudit, Language, WorkspaceOverview } from "../types/gromacs";
import { buildMdpFile, probeHostHardware, writeFile } from "../services/tauriBridge";
import { PlumedSamplingSection } from "./advancedSampling/PlumedSamplingSection";
import { UmbrellaPmfSection } from "./advancedSampling/UmbrellaPmfSection";
import { FepAlchemicalSection } from "./advancedSampling/FepAlchemicalSection";
import {
  buildSmdPullMdp, buildUmbrellaWindowMdp, buildWhamCommandSpec, buildWhamManifestFiles,
  computeUmbrellaWindowCenters, DEFAULT_UMBRELLA_CONFIG, joinSamplingPath, targetFilenameForKind,
  type UmbrellaConfig,
} from "./advancedSampling/umbrellaHelpers";
import {
  buildFepBatchRunScript, buildFepWindowMdp, buildGmxBarCommandSpec, DEFAULT_FEP_CONFIG,
  type FepConfig,
} from "./advancedSampling/fepHelpers";

interface AdvancedSamplingTabProps {
  lang: Language;
  workDir?: string;
  overview?: WorkspaceOverview | null;
  onExecuteCommands?: (cmds: CommandSpec[]) => void;
  onOpenEditorFile?: (file: string) => void;
  onRefreshWorkspace?: () => void;
  onLog: (stream: "stdout" | "stderr" | "system", text: string) => void;
}

export const AdvancedSamplingTab: React.FC<AdvancedSamplingTabProps> = ({
  lang,
  workDir = ".",
  overview,
  onExecuteCommands,
  onOpenEditorFile,
  onRefreshWorkspace,
  onLog,
}) => {
  const [kind, setKind] = useState("npt");
  const [tempK, setTempK] = useState(300);
  const [nsteps, setNsteps] = useState(50000);
  const [dt, setDt] = useState(0.002);
  const [tauT, setTauT] = useState(0.1);
  const [tcGrps, setTcGrps] = useState("System");
  const [annealTemps, setAnnealTemps] = useState("300 450 300");
  const [annealTimes, setAnnealTimes] = useState("0 500 1000");

  const [plumedCv, setPlumedCv] = useState("DISTANCE");
  const [plumedAtoms, setPlumedAtoms] = useState("1,8");
  const [plumedBiasfactor, setPlumedBiasfactor] = useState(10.0);
  const [plumedHeight, setPlumedHeight] = useState(1.2);
  const [plumedSigma, setPlumedSigma] = useState(0.05);
  const [plumedMin, setPlumedMin] = useState(0.2);
  const [plumedMax, setPlumedMax] = useState(2.5);
  const [plumedBins, setPlumedBins] = useState(50);

  const [umbrellaCfg, setUmbrellaCfg] = useState<UmbrellaConfig>(DEFAULT_UMBRELLA_CONFIG);
  const [fepCfg, setFepCfg] = useState<FepConfig>(DEFAULT_FEP_CONFIG);
  const [gmxBin, setGmxBin] = useState("gmx");
  const [tprFile, setTprFile] = useState(overview?.tpr_files?.[0] || "md.tpr");
  const [deffnm, setDeffnm] = useState("md_plumed");
  const [hwAudit, setHwAudit] = useState<HostHardwareAudit | null>(null);
  const [preview, setPreview] = useState("");

  useEffect(() => {
    probeHostHardware(gmxBin).then(setHwAudit).catch(() => setHwAudit(null));
  }, [gmxBin]);

  const syncedUmbrellaCfg: UmbrellaConfig = { ...umbrellaCfg, tempK, dt, tauT, tcGrps };
  const syncedFepCfg: FepConfig = { ...fepCfg, tempK, dt, tcGrps };

  const generate = async (targetKind: string): Promise<string> => {
    setKind(targetKind);
    const content =
      targetKind === "smd_pull"
        ? buildSmdPullMdp(syncedUmbrellaCfg)
        : targetKind === "umbrella_window"
          ? buildUmbrellaWindowMdp(syncedUmbrellaCfg)
          : targetKind === "fep_window"
            ? buildFepWindowMdp(syncedFepCfg)
            : await buildMdpFile({
                kind: targetKind, tempK, nsteps, dt, tauT, annealTemps, annealTimes, tcGrps,
                plumedCv, plumedAtoms, plumedBiasfactor, plumedHeight, plumedSigma,
                plumedMin, plumedMax, plumedBins,
              });
    setPreview(content);
    onLog("system", `已生成 ${targetFilenameForKind(targetKind)} 参数内容`);
    return content;
  };

  const handleWriteToWorkspace = async () => {
    try {
      const content = preview.trim() ? preview : await generate(kind);
      const fullPath = joinSamplingPath(workDir, targetFilenameForKind(kind));
      await writeFile(fullPath, content);
      onLog("system", `已写入工作区（含自动 .bak 备份保护）: ${fullPath}`);
      onRefreshWorkspace?.();
    } catch (err) {
      onLog("stderr", `写入参数文件失败: ${err}`);
    }
  };

  const handleRunPlumedMdrun = async () => {
    try {
      const target = kind.startsWith("plumed_") ? kind : "plumed_metad";
      const content = kind.startsWith("plumed_") && preview.trim() ? preview : await generate(target);
      await writeFile(joinSamplingPath(workDir, "plumed.dat"), content);
      onRefreshWorkspace?.();
      if (hwAudit && !hwAudit.gmx_has_plumed) {
        onLog("stderr", "预检提示：当前本机 gmx --version 未检测到 PLUMED 补丁标识；若报 -plumed 未知参数，请切换至 WSL2 / Linux SSH 通道。");
      }
      const spec: CommandSpec = {
        program: gmxBin.trim() || "gmx",
        args: ["mdrun", "-s", tprFile.trim() || "md.tpr", "-deffnm", deffnm.trim() || "md_plumed", "-plumed", "plumed.dat", "-v"],
        stdin: null,
        description: `PLUMED 增强采样动力学 (${deffnm.trim() || "md_plumed"} -plumed plumed.dat)`,
      };
      if (onExecuteCommands) onExecuteCommands([spec]);
      else onLog("system", `命令预览: ${spec.program} ${spec.args.join(" ")}`);
    } catch (err) {
      onLog("stderr", `提交 PLUMED 作业失败: ${err}`);
    }
  };

  const handleWriteWhamManifests = async () => {
    try {
      const centers = computeUmbrellaWindowCenters(
        syncedUmbrellaCfg.windowStartNm,
        syncedUmbrellaCfg.windowEndNm,
        syncedUmbrellaCfg.windowSpacingNm
      );
      const { tprManifest, pullfManifest } = buildWhamManifestFiles(centers.length);
      await writeFile(joinSamplingPath(workDir, "tpr-files.dat"), tprManifest);
      await writeFile(joinSamplingPath(workDir, "pullf-files.dat"), pullfManifest);
      onRefreshWorkspace?.();
      onLog("system", `已写入 WHAM 清单 (${centers.length} 个窗口): tpr-files.dat & pullf-files.dat`);
    } catch (err) {
      onLog("stderr", `写入 WHAM 清单失败: ${err}`);
    }
  };

  const handleRunWham = () => {
    const spec = buildWhamCommandSpec(gmxBin, syncedUmbrellaCfg);
    if (onExecuteCommands) onExecuteCommands([spec]);
    else onLog("system", `命令预览: ${spec.program} ${spec.args.join(" ")}`);
  };

  const handleWriteFepBatchScript = async () => {
    try {
      const mdpPath = joinSamplingPath(workDir, "fep_lambda.mdp");
      const shPath = joinSamplingPath(workDir, "run_fep_windows.sh");
      await writeFile(mdpPath, buildFepWindowMdp(syncedFepCfg));
      await writeFile(shPath, buildFepBatchRunScript(syncedFepCfg, gmxBin));
      onRefreshWorkspace?.();
      onLog("system", `已写入 FEP 模板与批处理脚本: fep_lambda.mdp & run_fep_windows.sh`);
    } catch (err) {
      onLog("stderr", `写入 FEP 批处理脚本失败: ${err}`);
    }
  };

  const handleRunBar = () => {
    const spec = buildGmxBarCommandSpec(gmxBin, syncedFepCfg);
    if (onExecuteCommands) onExecuteCommands([spec]);
    else onLog("system", `命令预览: ${spec.program} ${spec.args.join(" ")}`);
  };

  return (
    <div className="space-y-4 text-xs">
      <PlumedSamplingSection
        lang={lang} kind={kind} tempK={tempK} nsteps={nsteps} dt={dt} tauT={tauT} tcGrps={tcGrps}
        annealTemps={annealTemps} annealTimes={annealTimes} plumedCv={plumedCv} plumedAtoms={plumedAtoms}
        plumedBiasfactor={plumedBiasfactor} plumedHeight={plumedHeight} plumedSigma={plumedSigma}
        plumedMin={plumedMin} plumedMax={plumedMax} plumedBins={plumedBins}
        gmxBin={gmxBin} tprFile={tprFile} deffnm={deffnm} hwAudit={hwAudit}
        onTempKChange={setTempK} onNstepsChange={setNsteps} onDtChange={setDt} onTauTChange={setTauT}
        onTcGrpsChange={setTcGrps} onAnnealTempsChange={setAnnealTemps} onAnnealTimesChange={setAnnealTimes}
        onPlumedCvChange={setPlumedCv} onPlumedAtomsChange={setPlumedAtoms}
        onPlumedBiasfactorChange={setPlumedBiasfactor} onPlumedHeightChange={setPlumedHeight}
        onPlumedSigmaChange={setPlumedSigma} onPlumedMinChange={setPlumedMin}
        onPlumedMaxChange={setPlumedMax} onPlumedBinsChange={setPlumedBins}
        onGmxBinChange={setGmxBin} onTprFileChange={setTprFile} onDeffnmChange={setDeffnm}
        onGenerate={(k) => void generate(k)} onWriteToWorkspace={() => void handleWriteToWorkspace()}
        onOpenInEditor={
          onOpenEditorFile
            ? async () => { await handleWriteToWorkspace(); onOpenEditorFile(targetFilenameForKind(kind)); }
            : undefined
        }
        onRunPlumedMdrun={() => void handleRunPlumedMdrun()}
      />
      <UmbrellaPmfSection
        lang={lang} config={syncedUmbrellaCfg} activeKind={kind} onChange={setUmbrellaCfg}
        onGenerateSmd={() => void generate("smd_pull")}
        onGenerateUmbrella={() => void generate("umbrella_window")}
        onWriteWhamManifests={() => void handleWriteWhamManifests()}
        onRunWham={handleRunWham}
      />
      <FepAlchemicalSection
        lang={lang} config={syncedFepCfg} activeKind={kind} onChange={setFepCfg}
        onGenerateFepMdp={() => void generate("fep_window")}
        onWriteBatchScript={() => void handleWriteFepBatchScript()}
        onRunBar={handleRunBar}
      />
      {preview && (
        <pre
          className="rounded-xl p-4 font-mono text-[11px] overflow-x-auto max-h-72"
          style={{
            backgroundColor: "var(--bg-code)",
            border: "1px solid var(--border-subtle)",
            color: "var(--text-primary)",
          }}
        >
          {preview}
        </pre>
      )}
    </div>
  );
};
