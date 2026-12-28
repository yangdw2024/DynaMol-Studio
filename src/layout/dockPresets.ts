import type { DockviewApi } from "dockview-react";
import type { WorkspaceProfile } from "../hooks/useWorkspaceProfile";

export type PresetId = "simulation" | "viewer3d" | "analysis" | "split";

export type PanelId =
  | "explorer"
  | "md"
  | "ecosystem"
  | "tuner"
  | "viewer3d"
  | "xvg"
  | "editor"
  | "omni"
  | "structure"
  | "trajectory"
  | "analysis"
  | "sampling"
  | "mmpbsa"
  | "script"
  | "mcp"
  | "terminal";

export const PANEL_CATALOG: Record<PanelId, { title: string; component: PanelId }> = {
  explorer: { title: "工作区文件", component: "explorer" },
  ecosystem: { title: "双引擎 · OPV 联动", component: "ecosystem" },
  tuner: { title: "GPU 调优 · MDP 医生", component: "tuner" },
  md: { title: "MD 12 步流程", component: "md" },
  viewer3d: { title: "3D 分子视口", component: "viewer3d" },
  xvg: { title: "XVG / CSV 出版绘图", component: "xvg" },
  editor: { title: "MDP / 代码编辑器", component: "editor" },
  omni: { title: "GROMACS 全命令库 (90+)", component: "omni" },
  structure: { title: "结构与拓扑工具", component: "structure" },
  trajectory: { title: "轨迹 PBC 预处理", component: "trajectory" },
  analysis: { title: "轨迹分析计算", component: "analysis" },
  sampling: { title: "增强采样 / PLUMED", component: "sampling" },
  mmpbsa: { title: "MMPBSA 自由能", component: "mmpbsa" },
  script: { title: "脚本与 SLURM", component: "script" },
  mcp: { title: "AI 智能体 · MCP", component: "mcp" },
  terminal: { title: "运行终端 & 作业中心", component: "terminal" },
};

export function applyPresetLayout(
  api: DockviewApi,
  preset: PresetId,
  profile: WorkspaceProfile = "standard"
) {
  api.clear();

  const add = (id: PanelId, pos?: any) =>
    api.addPanel({
      id,
      component: id,
      title: PANEL_CATALOG[id].title,
      position: pos,
    });

  if (preset === "simulation") {
    const main = add(profile === "opv_ecosystem" ? "ecosystem" : "md");
    if (profile === "opv_ecosystem") {
      add("md", { referencePanel: main });
    } else {
      add("ecosystem", { referencePanel: main });
    }
    add("tuner", { referencePanel: main });
    add("omni", { referencePanel: main });
    add("structure", { referencePanel: main });
    add("trajectory", { referencePanel: main });
    add("analysis", { referencePanel: main });
    add("editor", { referencePanel: main });
    add("viewer3d", { referencePanel: main });
    add("xvg", { referencePanel: main });
    add("mcp", { referencePanel: main });
    main.api.setActive();

    const explorer = add("explorer", { referencePanel: main, direction: "left" });
    explorer.group.api.setSize({ width: 235 });

    const term = add("terminal", { referencePanel: main, direction: "below" });
    term.group.api.setSize({ height: 250 });
  } else if (preset === "viewer3d") {
    const v3d = add("viewer3d");
    const explorer = add("explorer", { referencePanel: v3d, direction: "left" });
    explorer.group.api.setSize({ width: 235 });
    v3d.api.setActive();
  } else if (preset === "analysis") {
    const xvg = add("xvg");
    const analysis = add("analysis", { referencePanel: xvg, direction: "left" });
    add("trajectory", { referencePanel: analysis });
    add("explorer", { referencePanel: analysis });
    analysis.api.setActive();
    analysis.group.api.setSize({ width: 420 });
    const term = add("terminal", { referencePanel: xvg, direction: "below" });
    term.group.api.setSize({ height: 170 });
  } else {
    const left = add("md");
    add("editor", { referencePanel: left });
    add("explorer", { referencePanel: left });
    left.api.setActive();

    const right = add("viewer3d", { referencePanel: left, direction: "right" });
    add("xvg", { referencePanel: right });
    right.api.setActive();

    const term = add("terminal", { referencePanel: left, direction: "below" });
    term.group.api.setSize({ height: 175 });
  }
}
