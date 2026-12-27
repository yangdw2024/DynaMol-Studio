import React, { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, ExternalLink, Flame, Play, Save, Sliders } from "lucide-react";
import type { CommandSpec, HostHardwareAudit, Language, WorkspaceOverview } from "../types/gromacs";
import { buildMdpFile, probeHostHardware, writeFile } from "../services/tauriBridge";

interface AdvancedSamplingTabProps {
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

  // Configurable PLUMED Collective Variable & Bias controls
  const [plumedCv, setPlumedCv] = useState("DISTANCE");
  const [plumedAtoms, setPlumedAtoms] = useState("1,8");
  const [plumedBiasfactor, setPlumedBiasfactor] = useState(10.0);
  const [plumedHeight, setPlumedHeight] = useState(1.2);
  const [plumedSigma, setPlumedSigma] = useState(0.05);
  const [plumedMin, setPlumedMin] = useState(0.2);
  const [plumedMax, setPlumedMax] = useState(2.5);
  const [plumedBins, setPlumedBins] = useState(50);

  const [gmxBin, setGmxBin] = useState("gmx");
  const [tprFile, setTprFile] = useState(overview?.tpr_files?.[0] || "md.tpr");
  const [deffnm, setDeffnm] = useState("md_plumed");
  const [hwAudit, setHwAudit] = useState<HostHardwareAudit | null>(null);
  const [preview, setPreview] = useState("");

  useEffect(() => {
    probeHostHardware(gmxBin)
      .then(setHwAudit)
      .catch(() => setHwAudit(null));
  }, [gmxBin]);

  const targetFilenameForKind = (k: string) =>
    k.startsWith("plumed_") ? "plumed.dat" : `${k}.mdp`;

  const generate = async (targetKind: string): Promise<string> => {
    setKind(targetKind);
    const content = await buildMdpFile({
      kind: targetKind,
      tempK,
      nsteps,
      dt,
      tauT,
      annealTemps,
      annealTimes,
      tcGrps,
      plumedCv,
      plumedAtoms,
      plumedBiasfactor,
      plumedHeight,
      plumedSigma,
      plumedMin,
      plumedMax,
      plumedBins,
    });
    setPreview(content);
    onLog("system", `已生成 ${targetFilenameForKind(targetKind)} 参数内容`);
    return content;
  };

  const handleWriteToWorkspace = async () => {
    try {
      const content = preview.trim() ? preview : await generate(kind);
      const fname = targetFilenameForKind(kind);
      const fullPath = joinPath(workDir, fname);
      await writeFile(fullPath, content);
      onLog("system", `已写入工作区（含自动 .bak 备份保护）: ${fullPath}`);
      onRefreshWorkspace?.();
    } catch (err) {
      onLog("stderr", `写入参数文件失败: ${err}`);
    }
  };

  const handleRunPlumedMdrun = async () => {
    try {
      const content =
        kind.startsWith("plumed_") && preview.trim()
          ? preview
          : await generate(kind.startsWith("plumed_") ? kind : "plumed_metad");
      await writeFile(joinPath(workDir, "plumed.dat"), content);
      onRefreshWorkspace?.();
      if (hwAudit && !hwAudit.gmx_has_plumed) {
        onLog(
          "stderr",
          "预检提示：当前本机 gmx --version 未检测到 PLUMED 补丁标识；若本机执行报 -plumed 未知参数，请切换至已编译 PLUMED 的 WSL2 / Linux SSH 通道。"
        );
      }
      const spec: CommandSpec = {
        program: gmxBin.trim() || "gmx",
        args: ["mdrun", "-s", tprFile.trim() || "md.tpr", "-deffnm", deffnm.trim() || "md_plumed", "-plumed", "plumed.dat", "-v"],
        stdin: null,
        description: `PLUMED 增强采样动力学 (${deffnm.trim() || "md_plumed"} -plumed plumed.dat)`,
      };
      if (onExecuteCommands) {
        onExecuteCommands([spec]);
      } else {
        onLog("system", `命令预览: ${spec.program} ${spec.args.join(" ")}`);
      }
    } catch (err) {
      onLog("stderr", `提交 PLUMED 作业失败: ${err}`);
    }
  };

  const isPlumedKind = kind.startsWith("plumed_");

  return (
    <div className="space-y-4 text-xs">
      <div className="gmx-section space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            className="font-semibold flex items-center gap-2"
            style={{ color: "var(--text-primary)" }}
          >
            <Sliders className="w-4 h-4 shrink-0" style={{ color: "var(--accent)" }} />
            <span>
              {lang === "zh"
                ? "MDP 参数生成器 & PLUMED 增强采样闭环 (退火 / Well-Tempered MetaD / DRR-ABF)"
                : "MDP Generator & PLUMED Enhanced Sampling"}
            </span>
          </div>
          {hwAudit && (
            <span
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded font-mono text-[11px]"
              style={{
                backgroundColor: hwAudit.gmx_has_plumed ? "var(--ok-soft)" : "var(--warn-soft)",
                color: hwAudit.gmx_has_plumed ? "var(--ok)" : "var(--warn)",
              }}
            >
              {hwAudit.gmx_has_plumed ? (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  PLUMED Patch 已就绪
                </>
              ) : (
                <>
                  <AlertTriangle className="w-3.5 h-3.5" />
                  本机 GMX 未检出 PLUMED (可落盘或走 SSH/WSL)
                </>
              )}
            </span>
          )}
        </div>

        <div className="grid grid-cols-[repeat(auto-fit,minmax(145px,1fr))] gap-2.5">
          <label className="space-y-1">
            <span className="gmx-label">Temperature (K)</span>
            <input
              type="number"
              value={tempK}
              onChange={(e) => setTempK(Number(e.target.value))}
              className="gmx-input font-mono"
            />
          </label>
          <label className="space-y-1">
            <span className="gmx-label">nsteps</span>
            <input
              type="number"
              value={nsteps}
              onChange={(e) => setNsteps(Number(e.target.value))}
              className="gmx-input font-mono"
            />
          </label>
          <label className="space-y-1">
            <span className="gmx-label">dt (ps)</span>
            <input
              type="number"
              step={0.001}
              value={dt}
              onChange={(e) => setDt(Number(e.target.value))}
              className="gmx-input font-mono"
            />
          </label>
          <label className="space-y-1">
            <span className="gmx-label">tau_t (ps)</span>
            <input
              type="number"
              step={0.05}
              value={tauT}
              onChange={(e) => setTauT(Number(e.target.value))}
              className="gmx-input font-mono"
            />
          </label>
          <label className="space-y-1">
            <span className="gmx-label">控温分组 (tc-grps)</span>
            <input
              value={tcGrps}
              onChange={(e) => setTcGrps(e.target.value)}
              placeholder="System 或 Protein Non-Protein"
              className="gmx-input font-mono"
            />
          </label>
        </div>

        <div className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-2.5">
          <label className="space-y-1">
            <span className="gmx-label">退火温度序列 (K)</span>
            <input
              value={annealTemps}
              onChange={(e) => setAnnealTemps(e.target.value)}
              className="gmx-input font-mono"
            />
          </label>
          <label className="space-y-1">
            <span className="gmx-label">退火时间节点 (ps)</span>
            <input
              value={annealTimes}
              onChange={(e) => setAnnealTimes(e.target.value)}
              className="gmx-input font-mono"
            />
          </label>
        </div>

        <div
          className="grid grid-cols-[repeat(auto-fit,minmax(135px,1fr))] gap-2.5 pt-2"
          style={{ borderTop: "1px solid var(--border-subtle)" }}
        >
          <label className="space-y-1">
            <span className="gmx-label">PLUMED 集体变量 (CV)</span>
            <select
              value={plumedCv}
              onChange={(e) => {
                const v = e.target.value;
                setPlumedCv(v);
                if (v === "TORSION" && plumedAtoms.split(",").length < 4) {
                  setPlumedAtoms("1,2,3,4");
                } else if (v === "GYRATION" && !plumedAtoms.includes("-")) {
                  setPlumedAtoms("1-8");
                }
              }}
              className="gmx-select font-mono"
            >
              <option value="DISTANCE">DISTANCE (双原子间距)</option>
              <option value="TORSION">TORSION (四原子二面角)</option>
              <option value="GYRATION">GYRATION (回转半径)</option>
              <option value="ANGLE">ANGLE (三原子键角)</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="gmx-label">ATOMS 原子序号</span>
            <input
              value={plumedAtoms}
              onChange={(e) => setPlumedAtoms(e.target.value)}
              placeholder="如 1,8 或 1-24"
              className="gmx-input font-mono"
            />
          </label>
          <label className="space-y-1">
            <span className="gmx-label">MetaD BiasFactor</span>
            <input
              type="number"
              step={1}
              value={plumedBiasfactor}
              onChange={(e) => setPlumedBiasfactor(Number(e.target.value))}
              className="gmx-input font-mono"
            />
          </label>
          <label className="space-y-1">
            <span className="gmx-label">MetaD Height / Sigma</span>
            <div className="flex gap-1">
              <input
                type="number"
                step={0.1}
                value={plumedHeight}
                onChange={(e) => setPlumedHeight(Number(e.target.value))}
                className="gmx-input font-mono"
                title="HEIGHT (kJ/mol)"
              />
              <input
                type="number"
                step={0.01}
                value={plumedSigma}
                onChange={(e) => setPlumedSigma(Number(e.target.value))}
                className="gmx-input font-mono"
                title="SIGMA (nm / rad)"
              />
            </div>
          </label>
          <label className="space-y-1">
            <span className="gmx-label">ABF Grid [Min, Max, Bins]</span>
            <div className="flex gap-1">
              <input
                type="number"
                step={0.1}
                value={plumedMin}
                onChange={(e) => setPlumedMin(Number(e.target.value))}
                className="gmx-input font-mono"
              />
              <input
                type="number"
                step={0.1}
                value={plumedMax}
                onChange={(e) => setPlumedMax(Number(e.target.value))}
                className="gmx-input font-mono"
              />
              <input
                type="number"
                min={10}
                value={plumedBins}
                onChange={(e) => setPlumedBins(Number(e.target.value))}
                className="gmx-input font-mono"
              />
            </div>
          </label>
        </div>

        <div className="flex flex-wrap gap-2 pt-1">
          {[
            { id: "em", label: "em.mdp" },
            { id: "nvt", label: "nvt.mdp" },
            { id: "npt", label: "npt.mdp" },
            { id: "md", label: "md.mdp" },
            { id: "anneal", label: "anneal.mdp" },
            { id: "plumed_metad", label: "PLUMED MetaD" },
            { id: "plumed_abf", label: "PLUMED DRR/ABF" },
          ].map((btn) => {
            const active = kind === btn.id;
            return (
              <button
                key={btn.id}
                type="button"
                onClick={() => void generate(btn.id)}
                className="gmx-btn gmx-btn-sm font-mono whitespace-nowrap"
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
                <Flame className="w-3 h-3" style={{ color: "var(--warn)" }} />
                {btn.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button type="button" onClick={handleWriteToWorkspace} className="gmx-btn">
            <Save className="w-3.5 h-3.5" style={{ color: "var(--ok)" }} />
            写入工作区 ({targetFilenameForKind(kind)})
          </button>
          {onOpenEditorFile && (
            <button
              type="button"
              onClick={async () => {
                await handleWriteToWorkspace();
                onOpenEditorFile(targetFilenameForKind(kind));
              }}
              className="gmx-btn"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              在代码编辑器打开
            </button>
          )}
          {isPlumedKind && (
            <>
              <input
                value={gmxBin}
                onChange={(e) => setGmxBin(e.target.value)}
                className="gmx-input font-mono h-7 w-[110px]"
                title="GMX 可执行路径"
              />
              <input
                value={tprFile}
                onChange={(e) => setTprFile(e.target.value)}
                className="gmx-input font-mono h-7 w-[110px]"
                title="输入 .tpr"
              />
              <input
                value={deffnm}
                onChange={(e) => setDeffnm(e.target.value)}
                className="gmx-input font-mono h-7 w-[125px]"
                title="-deffnm 输出前缀"
              />
              <button
                type="button"
                onClick={handleRunPlumedMdrun}
                className="gmx-btn gmx-btn-primary"
              >
                <Play className="w-3.5 h-3.5" />
                运行 mdrun -plumed
              </button>
            </>
          )}
        </div>
      </div>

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
