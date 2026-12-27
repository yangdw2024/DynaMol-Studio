import React, { useState } from "react";
import { AlertTriangle, Eye, Film, Play, Sparkles, Terminal } from "lucide-react";
import type { CommandSpec, Language } from "../types/gromacs";
import { FilePathInput } from "../components/FilePathInput";

interface TrajectoryTabProps {
  lang: Language;
  workDir?: string;
  onExecuteCommands: (cmds: CommandSpec[]) => void;
  onOpenViewer3D?: () => void;
  onLog?: (stream: "stdout" | "stderr" | "system", text: string) => void;
}

const PBC_STEPS = [
  {
    id: 1,
    title: "1. whole",
    desc: "修复跨边界断裂共价分子 (-pbc whole)",
    args: ["-pbc", "whole"],
    defaultStdin: "0",
    defaultOut: "md_whole.xtc",
    requiresTpr: true,
  },
  {
    id: 2,
    title: "2. nojump",
    desc: "消除跨盒周期瞬移 (-pbc nojump)",
    args: ["-pbc", "nojump"],
    defaultStdin: "0",
    defaultOut: "md_nojump.xtc",
    requiresTpr: false,
  },
  {
    id: 3,
    title: "3. center",
    desc: "溶质居中与紧致化 (-center -pbc mol -ur compact)",
    args: ["-center", "-pbc", "mol", "-ur", "compact"],
    defaultStdin: "1 0",
    defaultOut: "md_center.xtc",
    requiresTpr: true,
  },
  {
    id: 4,
    title: "4. fit",
    desc: "消除整体平动与转动 (-fit rot+trans)",
    args: ["-fit", "rot+trans"],
    defaultStdin: "4 0",
    defaultOut: "md_fit.xtc",
    requiresTpr: true,
  },
  {
    id: 5,
    title: "5. dry",
    desc: "提取无溶剂干膜/溶质轨迹",
    args: ["-pbc", "mol"],
    defaultStdin: "1",
    defaultOut: "md_dry.xtc",
    requiresTpr: true,
  },
];

export const TrajectoryTab: React.FC<TrajectoryTabProps> = ({
  workDir,
  onExecuteCommands,
  onOpenViewer3D,
  onLog,
}) => {
  const [gmxBin, setGmxBin] = useState("gmx");
  const [tpr, setTpr] = useState("md.tpr");
  const [xtc, setXtc] = useState("md.xtc");
  const [ndx, setNdx] = useState("");
  const [outXtc, setOutXtc] = useState("md_center.xtc");
  const [stepId, setStepId] = useState(3);
  const [stdinGroups, setStdinGroups] = useState("1 0");
  const [centerGroup, setCenterGroup] = useState("1");
  const [outputGroup, setOutputGroup] = useState("0");
  const [bPs, setBPs] = useState(0);
  const [ePs, setEPs] = useState(0);
  const [dtPs, setDtPs] = useState(0);

  const step = PBC_STEPS.find((s) => s.id === stepId) ?? PBC_STEPS[2];
  const isNonTprTopology =
    tpr.trim().length > 0 && !tpr.trim().toLowerCase().endsWith(".tpr");

  const appendWindowFlags = (args: string[]) => {
    if (ndx.trim()) args.push("-n", ndx.trim());
    if (bPs > 0) args.push("-b", String(bPs));
    if (ePs > 0) args.push("-e", String(ePs));
    if (dtPs > 0) args.push("-dt", String(dtPs));
  };

  const buildSpec = (): CommandSpec => {
    const args = ["trjconv", "-s", tpr, "-f", xtc, "-o", outXtc, ...step.args];
    appendWindowFlags(args);
    const stdinLines = stdinGroups
      .trim()
      .split(/[\s,]+/)
      .filter(Boolean)
      .join("\n");
    return {
      program: gmxBin,
      args,
      stdin: stdinLines ? `${stdinLines}\n` : null,
      description: `PBC 预处理: ${step.title}`,
    };
  };

  const buildThreeStepStandardPipeline = (): CommandSpec[] => {
    const stem = xtc.replace(/\.[^.]+$/, "") || "md";
    const wholeFile = `${stem}_whole.xtc`;
    const nojumpFile = `${stem}_nojump.xtc`;
    const finalFile = outXtc.trim() || `${stem}_center.xtc`;
    const cGrp = centerGroup.trim() || "1";
    const oGrp = outputGroup.trim() || "0";

    const args1 = ["trjconv", "-s", tpr, "-f", xtc, "-o", wholeFile, "-pbc", "whole"];
    appendWindowFlags(args1);

    const args2 = ["trjconv", "-s", tpr, "-f", wholeFile, "-o", nojumpFile, "-pbc", "nojump"];
    if (ndx.trim()) args2.push("-n", ndx.trim());

    const args3 = [
      "trjconv",
      "-s",
      tpr,
      "-f",
      nojumpFile,
      "-o",
      finalFile,
      "-center",
      "-pbc",
      "mol",
      "-ur",
      "compact",
    ];
    if (ndx.trim()) args3.push("-n", ndx.trim());

    return [
      {
        program: gmxBin,
        args: args1,
        stdin: `${oGrp}\n`,
        description: `Step 1/3 · 修复跨边界断键 (-pbc whole -> ${wholeFile})`,
      },
      {
        program: gmxBin,
        args: args2,
        stdin: `${oGrp}\n`,
        description: `Step 2/3 · 消除跨盒跳变 (-pbc nojump -> ${nojumpFile})`,
      },
      {
        program: gmxBin,
        args: args3,
        stdin: `${cGrp}\n${oGrp}\n`,
        description: `Step 3/3 · 溶质居中与紧致晶胞 (-center -pbc mol -ur compact -> ${finalFile})`,
      },
    ];
  };

  const spec = buildSpec();

  const handleRunChainedPipeline = () => {
    if (isNonTprTopology) {
      onLog?.(
        "stderr",
        `拦截提示：3 步链式 PBC (-pbc whole / -pbc mol) 依赖分子拓扑键连关系，-s 必须指定二进制 .tpr 文件（当前为 '${tpr}'）。`
      );
      return;
    }
    onExecuteCommands(buildThreeStepStandardPipeline());
  };

  return (
    <div className="gmx-panel p-4 md:p-5 space-y-4">
      <div className="gmx-section space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="font-semibold text-sm flex items-center gap-2">
            <Film className="w-4 h-4" style={{ color: "var(--accent)" }} />
            <span>周期性边界 (PBC) 链式修复流水线 & 轨迹抽帧 (gmx trjconv)</span>
          </div>
          <div className="flex items-center gap-2">
            {onOpenViewer3D && (
              <button
                type="button"
                onClick={onOpenViewer3D}
                className="gmx-btn gmx-btn-sm"
                title="前往 3D 分子视口直接流式播放二进制 .xtc 轨迹"
              >
                <Eye className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />
                打开 3D 轨迹流式播放器
              </button>
            )}
            <input
              value={gmxBin}
              onChange={(e) => setGmxBin(e.target.value)}
              className="gmx-input font-mono h-7 max-w-[220px] text-[11px]"
            />
          </div>
        </div>

        <div className="gmx-grid-2">
          <FilePathInput
            label="输入二进制拓扑 (.tpr 必需含键连信息)"
            flagHint="-s"
            value={tpr}
            onChange={setTpr}
            extensions={["tpr", "gro"]}
            workDir={workDir}
          />
          <FilePathInput
            label="输入原始轨迹 (.xtc / .trr)"
            flagHint="-f"
            value={xtc}
            onChange={setXtc}
            extensions={["xtc", "trr"]}
            workDir={workDir}
          />
          <FilePathInput
            label="最终输出轨迹 (.xtc / .pdb / .gro)"
            flagHint="-o"
            value={outXtc}
            onChange={setOutXtc}
            extensions={["xtc", "trr", "pdb", "gro"]}
            workDir={workDir}
          />
          <FilePathInput
            label="自定义索引 (可选)"
            flagHint="-n"
            value={ndx}
            onChange={setNdx}
            placeholder="留空使用默认索引"
            extensions={["ndx"]}
            workDir={workDir}
          />
        </div>

        {isNonTprTopology && step.requiresTpr && (
          <div
            className="p-2.5 rounded-lg text-xs flex items-start gap-2"
            style={{
              backgroundColor: "var(--warn-soft)",
              border: "1px solid var(--warn)",
              color: "var(--warn)",
            }}
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              科学拓扑提示：<code>-pbc whole</code>、<code>-pbc mol</code> 与{" "}
              <code>-fit rot+trans</code> 需要分子共价键连关系与质量信息，请将{" "}
              <code>-s</code> 设为编译后的 <strong>.tpr</strong> 文件（仅穿{" "}
              <code>.gro</code> 会导致 GROMACS 报错或无法拼合跨边界断键）。
            </span>
          </div>
        )}

        {/* Recommended 1-Click 3-Step Chained PBC Pipeline Card */}
        <div
          className="p-3 rounded-xl space-y-2.5"
          style={{
            backgroundColor: "var(--bg-subtle)",
            border: "1px solid var(--border-strong)",
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-semibold text-xs flex items-center gap-1.5" style={{ color: "var(--accent)" }}>
              <Sparkles className="w-3.5 h-3.5" />
              <span>推荐：一键 3 步标准链式 PBC 修复 (whole → nojump → center + compact)</span>
            </div>
            <div className="flex items-center gap-2 text-[11px] font-mono">
              <span>Center 组:</span>
              <input
                value={centerGroup}
                onChange={(e) => setCenterGroup(e.target.value)}
                className="gmx-input font-mono h-6 w-12 text-center"
                title="居中参考组 (如 1=Protein/Solute)"
              />
              <span>Output 组:</span>
              <input
                value={outputGroup}
                onChange={(e) => setOutputGroup(e.target.value)}
                className="gmx-input font-mono h-6 w-12 text-center"
                title="输出组 (如 0=System 或 1=干膜)"
              />
              <button
                type="button"
                onClick={handleRunChainedPipeline}
                className="gmx-btn gmx-btn-sm gmx-btn-primary"
              >
                <Play className="w-3.5 h-3.5" />
                一键串联执行 3 步修复
              </button>
            </div>
          </div>
          <div className="text-[11px]" style={{ color: "var(--text-secondary)" }}>
            单步执行 <code>-center -pbc mol</code> 常遗留聚合体散架或跨盒闪烁；此流水线自动按科研规范串联生成{" "}
            <code>_whole.xtc</code> → <code>_nojump.xtc</code> → <code>{outXtc || "md_center.xtc"}</code>。
          </div>
        </div>

        <div className="gmx-grid-4">
          {PBC_STEPS.map((s) => {
            const active = stepId === s.id;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => {
                  setStepId(s.id);
                  setOutXtc(s.defaultOut);
                  setStdinGroups(s.defaultStdin);
                }}
                className="px-3 py-2 rounded-lg text-left transition"
                style={{
                  backgroundColor: active ? "var(--bg-active)" : "var(--bg-panel)",
                  border: `1px solid ${active ? "var(--accent)" : "var(--border-subtle)"}`,
                  color: active ? "var(--accent)" : "var(--text-primary)",
                }}
              >
                <div className="font-mono font-semibold text-xs">{s.title}</div>
                <div className="text-[11px] mt-0.5" style={{ color: "var(--text-secondary)" }}>
                  {s.desc}
                </div>
              </button>
            );
          })}
        </div>

        <div className="gmx-grid-4">
          <div>
            <label className="gmx-label">单步交互组选择 (空格分隔)</label>
            <input
              value={stdinGroups}
              onChange={(e) => setStdinGroups(e.target.value)}
              className="gmx-input font-mono"
            />
          </div>
          <div>
            <label className="gmx-label">起始 -b (ps, 0=默认)</label>
            <input
              type="number"
              min={0}
              value={bPs}
              onChange={(e) => setBPs(Number(e.target.value))}
              className="gmx-input font-mono"
            />
          </div>
          <div>
            <label className="gmx-label">结束 -e (ps, 0=末尾)</label>
            <input
              type="number"
              min={0}
              value={ePs}
              onChange={(e) => setEPs(Number(e.target.value))}
              className="gmx-input font-mono"
            />
          </div>
          <div>
            <label className="gmx-label">步长 -dt (ps, 0=全部)</label>
            <input
              type="number"
              min={0}
              value={dtPs}
              onChange={(e) => setDtPs(Number(e.target.value))}
              className="gmx-input font-mono"
            />
          </div>
        </div>

        <div
          className="rounded-lg px-3 py-2 font-mono text-[11.5px] flex items-center gap-2"
          style={{ backgroundColor: "var(--bg-code)", border: "1px solid var(--border-subtle)" }}
        >
          <Terminal className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--accent)" }} />
          <span className="break-all">
            {spec.stdin ? `printf "${spec.stdin.replace(/\n/g, "\\n")}" | ` : ""}
            {spec.program} {spec.args.join(" ")}
          </span>
        </div>

        <button
          type="button"
          onClick={() => {
            if (isNonTprTopology && step.requiresTpr) {
              onLog?.(
                "stderr",
                `拦截提示：${step.title} 需要包含分子键连信息的 .tpr 文件，请先将 -s 指向 .tpr。`
              );
              return;
            }
            onExecuteCommands([spec]);
          }}
          className="gmx-btn"
        >
          <Play className="w-3.5 h-3.5" />
          仅执行当前单步 ({step.title})
        </button>
      </div>
    </div>
  );
};
