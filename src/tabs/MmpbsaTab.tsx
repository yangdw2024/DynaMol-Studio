import React, { useEffect, useState } from "react";
import { Calculator, ExternalLink, FileCode2, Play, Save, Table2 } from "lucide-react";
import type {
  CommandSpec,
  Language,
  MmpbsaConfig,
  MmpbsaFfPreset,
  MmpbsaResultSummary,
  WorkspaceOverview,
} from "../types/gromacs";
import {
  buildMmpbsaIn,
  buildMmpbsaRunCommand,
  convertMmpbsaFrames,
  parseMmpbsaResults,
  parseNdxGroups,
  writeFile,
} from "../services/tauriBridge";
import { FilePathInput } from "../components/FilePathInput";

interface MmpbsaTabProps {
  lang: Language;
  workDir?: string;
  overview?: WorkspaceOverview | null;
  onExecuteCommands?: (cmds: CommandSpec[]) => void;
  onOpenEditorFile?: (file: string) => void;
  onRefreshWorkspace?: () => void;
  onLog: (stream: "stdout" | "stderr" | "system", text: string) => void;
}

function joinPath(dir: string, file: string): string {
  if (!file) return dir;
  if (/^[a-zA-Z]:[\\/]/.test(file) || file.startsWith("/")) return file;
  return `${dir.replace(/[/\\]+$/, "")}/${file}`;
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
  const [cfg, setCfg] = useState<MmpbsaConfig>({
    startframe: 1,
    endframe: 24,
    interval: 1,
    enable_gb: true,
    igb: 5,
    saltcon: 0.15,
    enable_pb: false,
    istrng: 0.15,
    enable_decomp: false,
    enable_ie: false,
    ff_preset: "gromacs_tpr_native",
    temperature: 298.15,
  });

  const [mmpbsaExe, setMmpbsaExe] = useState("gmx_MMPBSA");
  const [inFileName, setInFileName] = useState("mmpbsa.in");
  const [tprFile, setTprFile] = useState(overview?.tpr_files?.[0] || "md.tpr");
  const [xtcFile, setXtcFile] = useState(overview?.xtc_files?.[0] || "md_center.xtc");
  const [ndxFile, setNdxFile] = useState(overview?.ndx_files?.[0] || "index.ndx");
  const [topFile, setTopFile] = useState(overview?.top_files?.[0] || "topol.top");
  const [receptorGrp, setReceptorGrp] = useState(1);
  const [ligandGrp, setLigandGrp] = useState(13);
  const [outDatFile, setOutDatFile] = useState("FINAL_RESULTS_MMPBSA.dat");
  const [ndxGroups, setNdxGroups] = useState<Array<[number, string]>>([]);
  const [mmpbsaIn, setMmpbsaIn] = useState("");
  const [resultSummary, setResultSummary] = useState<MmpbsaResultSummary | null>(null);

  useEffect(() => {
    if (!overview) return;
    if (overview.tpr_files.length > 0 && !overview.tpr_files.includes(tprFile)) {
      setTprFile(overview.tpr_files[0]);
    }
    if (overview.xtc_files.length > 0 && !overview.xtc_files.includes(xtcFile)) {
      setXtcFile(overview.xtc_files[0]);
    }
    if (overview.ndx_files.length > 0 && !overview.ndx_files.includes(ndxFile)) {
      setNdxFile(overview.ndx_files[0]);
    }
    if (overview.top_files.length > 0 && (!topFile.trim() || !overview.top_files.includes(topFile))) {
      setTopFile(overview.top_files[0]);
    }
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
      const targetPath = joinPath(workDir, inFileName.trim() || "mmpbsa.in");
      await writeFile(targetPath, txt);
      onLog("system", `已写入工作区（含 .bak 备份保护）: ${targetPath}`);
      onRefreshWorkspace?.();
    } catch (err) {
      onLog("stderr", `写入 mmpbsa.in 失败: ${err}`);
    }
  };

  const handleLoadNdxGroups = async () => {
    try {
      const groups = await parseNdxGroups(joinPath(workDir, ndxFile.trim() || "index.ndx"));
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
      if (preset === "gromacs_tpr_native" && !topFile.trim()) {
        onLog(
          "stderr",
          "原生 GROMACS TPR 模式下必须填写非空 -cp 拓扑文件（如 topol.top）；若无 .top 文件请先切换力场拓扑转换模式。"
        );
        return;
      }
      const txt = mmpbsaIn.trim() ? mmpbsaIn : await generateIn();
      const inName = inFileName.trim() || "mmpbsa.in";
      await writeFile(joinPath(workDir, inName), txt);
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
      const targetPath = joinPath(workDir, outDatFile.trim() || "FINAL_RESULTS_MMPBSA.dat");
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

  return (
    <div className="space-y-4 text-xs">
      <div className="gmx-section space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            className="font-semibold flex items-center gap-2"
            style={{ color: "var(--text-primary)" }}
          >
            <Calculator className="w-4 h-4 shrink-0" style={{ color: "var(--accent)" }} />
            <span>
              {lang === "zh"
                ? "gmx_MMPBSA 结合自由能闭环工作台 (原生 TPR 拓扑 / 帧换算 / 落盘执行 / 结果解析)"
                : "gmx_MMPBSA Free Energy End-to-End Workbench"}
            </span>
          </div>
          <input
            value={mmpbsaExe}
            onChange={(e) => setMmpbsaExe(e.target.value)}
            className="gmx-input font-mono h-7 max-w-[210px] text-[11px]"
            title="gmx_MMPBSA 可执行程序名或路径"
          />
        </div>

        <div className="grid grid-cols-[repeat(auto-fit,minmax(145px,1fr))] gap-2.5">
          <label className="space-y-1">
            <span className="gmx-label">Start (ps)</span>
            <input
              type="number"
              value={startPs}
              onChange={(e) => setStartPs(Number(e.target.value))}
              className="gmx-input font-mono"
            />
          </label>
          <label className="space-y-1">
            <span className="gmx-label">End (ps)</span>
            <input
              type="number"
              value={endPs}
              onChange={(e) => setEndPs(Number(e.target.value))}
              className="gmx-input font-mono"
            />
          </label>
          <label className="space-y-1">
            <span className="gmx-label">traj dt (ps)</span>
            <input
              type="number"
              value={dtPs}
              onChange={(e) => setDtPs(Number(e.target.value))}
              className="gmx-input font-mono"
            />
          </label>
          <label className="space-y-1">
            <span className="gmx-label">帧抽样间隔 (interval)</span>
            <input
              type="number"
              min={1}
              value={cfg.interval}
              onChange={(e) => setCfg({ ...cfg, interval: Math.max(1, Number(e.target.value)) })}
              className="gmx-input font-mono"
            />
          </label>
          <label className="space-y-1">
            <span className="gmx-label">温度 (K)</span>
            <input
              type="number"
              step={0.05}
              value={cfg.temperature ?? 298.15}
              onChange={(e) => setCfg({ ...cfg, temperature: Number(e.target.value) })}
              className="gmx-input font-mono"
            />
          </label>
          <label className="space-y-1">
            <span className="gmx-label">力场拓扑转换模式</span>
            <select
              value={cfg.ff_preset || "gromacs_tpr_native"}
              onChange={(e) => setCfg({ ...cfg, ff_preset: e.target.value as MmpbsaFfPreset })}
              className="gmx-select font-mono"
            >
              <option value="gromacs_tpr_native">原生 GROMACS (-cp topol.top 通用推荐)</option>
              <option value="amber_ff14sb_gaff2">AMBER ff14SB + GAFF2</option>
              <option value="charmm36">CHARMM36</option>
              <option value="legacy_ff99sb">Legacy ff99SB + GAFF</option>
            </select>
          </label>
        </div>

        <div
          className="flex flex-wrap items-center gap-4 pt-1"
          style={{ color: "var(--text-secondary)" }}
        >
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={cfg.enable_gb}
              onChange={(e) => setCfg({ ...cfg, enable_gb: e.target.checked })}
            />
            GB (igb=
            <select
              value={cfg.igb}
              onChange={(e) => setCfg({ ...cfg, igb: Number(e.target.value) })}
              className="gmx-select gmx-select-inline h-6 font-mono text-[11px]"
            >
              <option value={2}>2 (OBC1)</option>
              <option value={5}>5 (OBC2)</option>
              <option value={8}>8 (GB-Neck2)</option>
            </select>
            )
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={cfg.enable_pb}
              onChange={(e) => setCfg({ ...cfg, enable_pb: e.target.checked })}
            />
            PB (Poisson-Boltzmann)
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={cfg.enable_ie}
              onChange={(e) => setCfg({ ...cfg, enable_ie: e.target.checked })}
            />
            IE 相互作用熵
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={cfg.enable_decomp}
              onChange={(e) => setCfg({ ...cfg, enable_decomp: e.target.checked })}
            />
            残基能量分解
          </label>
        </div>

        <div className="gmx-grid-2 pt-2" style={{ borderTop: "1px solid var(--border-subtle)" }}>
          <FilePathInput label="编译拓扑 (-cs)" flagHint="-cs" value={tprFile} onChange={setTprFile} extensions={["tpr"]} workDir={workDir} />
          <FilePathInput label="PBC 修复后轨迹 (-ct)" flagHint="-ct" value={xtcFile} onChange={setXtcFile} extensions={["xtc", "trr"]} workDir={workDir} />
          <FilePathInput label="分组索引 (-ci)" flagHint="-ci" value={ndxFile} onChange={setNdxFile} extensions={["ndx"]} workDir={workDir} />
          <FilePathInput label="GROMACS 拓扑 (-cp，推荐)" flagHint="-cp" value={topFile} onChange={setTopFile} extensions={["top"]} workDir={workDir} />
        </div>

        <div className="grid grid-cols-[repeat(auto-fit,minmax(145px,1fr))] gap-2.5 items-end">
          <label className="space-y-1">
            <span className="gmx-label">Receptor 索引组编号</span>
            {ndxGroups.length > 0 ? (
              <select
                value={receptorGrp}
                onChange={(e) => setReceptorGrp(Number(e.target.value))}
                className="gmx-select font-mono"
              >
                {ndxGroups.map(([idx, name]) => (
                  <option key={idx} value={idx}>
                    {idx}: {name}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="number"
                min={0}
                value={receptorGrp}
                onChange={(e) => setReceptorGrp(Number(e.target.value))}
                className="gmx-input font-mono"
              />
            )}
          </label>
          <label className="space-y-1">
            <span className="gmx-label">Ligand 索引组编号</span>
            {ndxGroups.length > 0 ? (
              <select
                value={ligandGrp}
                onChange={(e) => setLigandGrp(Number(e.target.value))}
                className="gmx-select font-mono"
              >
                {ndxGroups.map(([idx, name]) => (
                  <option key={idx} value={idx}>
                    {idx}: {name}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="number"
                min={0}
                value={ligandGrp}
                onChange={(e) => setLigandGrp(Number(e.target.value))}
                className="gmx-input font-mono"
              />
            )}
          </label>
          <label className="space-y-1">
            <span className="gmx-label">输入参数文件名</span>
            <input
              value={inFileName}
              onChange={(e) => setInFileName(e.target.value)}
              className="gmx-input font-mono"
            />
          </label>
          <label className="space-y-1">
            <span className="gmx-label">结果输出文件 (-o)</span>
            <input
              value={outDatFile}
              onChange={(e) => setOutDatFile(e.target.value)}
              className="gmx-input font-mono"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button type="button" onClick={convertFrames} className="gmx-btn">
            换算帧范围 ({cfg.startframe}~{cfg.endframe})
          </button>
          <button type="button" onClick={handleLoadNdxGroups} className="gmx-btn">
            读取 .ndx 分组
          </button>
          <button type="button" onClick={() => void generateIn()} className="gmx-btn">
            <FileCode2 className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />
            预览 mmpbsa.in
          </button>
          <button type="button" onClick={handleWriteIn} className="gmx-btn">
            <Save className="w-3.5 h-3.5" style={{ color: "var(--ok)" }} />
            写入工作区
          </button>
          {onOpenEditorFile && (
            <button
              type="button"
              onClick={async () => {
                await handleWriteIn();
                onOpenEditorFile(inFileName.trim() || "mmpbsa.in");
              }}
              className="gmx-btn"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              在编辑器打开
            </button>
          )}
          <button type="button" onClick={handleRunMmpbsa} className="gmx-btn gmx-btn-primary">
            <Play className="w-3.5 h-3.5" />
            一键执行 gmx_MMPBSA
          </button>
          <button type="button" onClick={handleParseResults} className="gmx-btn">
            <Table2 className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />
            解析自由能结果 (.dat)
          </button>
        </div>
      </div>

      {mmpbsaIn && (
        <pre
          className="rounded-xl p-4 font-mono text-[11px] overflow-x-auto"
          style={{
            backgroundColor: "var(--bg-code)",
            border: "1px solid var(--border-subtle)",
            color: "var(--text-primary)",
          }}
        >
          {mmpbsaIn}
        </pre>
      )}

      {resultSummary && (
        <div className="gmx-section space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold" style={{ color: "var(--text-primary)" }}>
              结合自由能热力学分项汇总 ({resultSummary.source_path})
            </span>
            {resultSummary.delta_total !== null && (
              <span
                className="px-2.5 py-0.5 rounded-md font-mono font-semibold"
                style={{
                  backgroundColor: "var(--ok-soft)",
                  color: "var(--ok)",
                }}
              >
                ΔG_total = {resultSummary.delta_total.toFixed(2)} ±{" "}
                {(resultSummary.delta_total_sem ?? 0).toFixed(2)} kcal/mol
              </span>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full font-mono text-[11.5px] border-collapse">
              <thead>
                <tr
                  style={{
                    borderTop: "1.8px solid var(--text-primary)",
                    borderBottom: "1px solid var(--border-strong)",
                    color: "var(--text-secondary)",
                  }}
                >
                  <th className="py-1.5 px-2 text-left">Energy Component</th>
                  <th className="py-1.5 px-2 text-right">Average</th>
                  <th className="py-1.5 px-2 text-right">SD</th>
                  <th className="py-1.5 px-2 text-right">SEM</th>
                </tr>
              </thead>
              <tbody>
                {resultSummary.terms.map((t, idx) => {
                  const isTotal = t.component.toLowerCase().includes("total");
                  return (
                    <tr
                      key={idx}
                      style={{
                        borderBottom:
                          idx === resultSummary.terms.length - 1
                            ? "1.8px solid var(--text-primary)"
                            : "1px solid var(--border-subtle)",
                        fontWeight: isTotal ? 700 : 400,
                        color: isTotal ? "var(--accent)" : "var(--text-primary)",
                      }}
                    >
                      <td className="py-1.5 px-2">{t.component}</td>
                      <td className="py-1.5 px-2 text-right">{t.average.toFixed(2)}</td>
                      <td className="py-1.5 px-2 text-right">{t.sd.toFixed(2)}</td>
                      <td className="py-1.5 px-2 text-right">{t.sem.toFixed(2)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
