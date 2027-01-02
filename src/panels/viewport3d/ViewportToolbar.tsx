import { useRef } from "react";
import {
  Activity,
  Box,
  Camera,
  Eye,
  EyeOff,
  FolderOpen,
  Layers,
  RefreshCw,
  RotateCcw,
  Ruler,
  Sparkles,
} from "lucide-react";
import type { Structure3DData, WorkspaceOverview } from "../../types/gromacs";
import { exportMolnovaScene, pickFile } from "../../services/tauriBridge";
import { triggerTextDownload } from "../../utils/chartTheme";
import { MEASURE_MODE_OPTIONS } from "./geometryMeasure";
import type {
  CanvasBg,
  ColorScheme,
  LabelScope,
  MeasureMode,
  RenderStyle,
  ViewPreset,
} from "./types";

export interface ViewportToolbarProps {
  workDir: string;
  overview: WorkspaceOverview | null;
  data: Structure3DData | null;
  activeStructureFile: string;
  activeXtcFile: string;
  frameIdx: number;
  viewerRef: { current: any };
  onLog: (stream: "stdout" | "stderr" | "system", text: string) => void;
  availableFiles: string[];
  loading: boolean;
  renderStyle: RenderStyle;
  labelScope: LabelScope;
  colorScheme: ColorScheme;
  showSolvent: boolean;
  showBox: boolean;
  enableZCut: boolean;
  canvasBg: CanvasBg;
  measureMode: MeasureMode;
  onChangeFile: (file: string) => void;
  onReload: () => void;
  onSeedDemoWorkspace?: () => void;
  onRenderStyleChange: (style: RenderStyle) => void;
  onLabelScopeChange: (scope: LabelScope) => void;
  onColorSchemeChange: (scheme: ColorScheme) => void;
  onToggleSolvent: () => void;
  onToggleBox: () => void;
  onToggleZCut: () => void;
  onCanvasBgChange: (bg: CanvasBg) => void;
  onMeasureModeChange: (mode: MeasureMode) => void;
  onApplyViewPreset: (preset: ViewPreset) => void;
  onImportRmsfXvg?: (fileName: string, rawText: string) => void;
}

/** Top professional 3D toolbar: structure loading, style, selection & export. */
export function ViewportToolbar(props: ViewportToolbarProps) {
  const rmsfInputRef = useRef<HTMLInputElement | null>(null);

  const handleRmsfFilePicked = async (file: File | undefined) => {
    if (!file || !props.onImportRmsfXvg) return;
    try {
      const text = await file.text();
      props.onImportRmsfXvg(file.name, text);
    } catch (err) {
      props.onLog("stderr", `读取 RMSF 文件失败: ${err}`);
    }
  };
  const handlePickExternal = async () => {
    const picked = await pickFile({
      initialPath: props.workDir,
      filterName: "Structure Files",
      extensions: ["gro", "pdb"],
    });
    if (picked) props.onChangeFile(picked);
  };

  const handleExportPng = () => {
    const viewer = props.viewerRef.current;
    if (!viewer) return;
    try {
      const uri = viewer.pngURI();
      const a = document.createElement("a");
      a.href = uri;
      a.download = `${(props.activeStructureFile || "structure").replace(/\.[^.]+$/, "")}_f${props.frameIdx}_3d.png`;
      a.click();
      props.onLog("system", "已导出 3D 分子高清 PNG 截图");
    } catch (err) {
      props.onLog("stderr", `PNG 导出失败: ${err}`);
    }
  };

  const handleExportMolnovaScene = async () => {
    try {
      const res = await exportMolnovaScene(props.workDir, {
        title: props.data?.title || "OPV Active Layer",
        structure_file: props.activeStructureFile || "md.gro",
        trajectory_file:
          props.activeXtcFile ||
          props.overview?.dmtj_files?.[0] ||
          props.overview?.xtc_files?.[0] ||
          null,
        topology_file: props.overview?.top_files?.[0] || null,
        donor_resname: "PM6",
        acceptor_resname: "BTP",
        guest_resname: null,
        background: "transparent",
        dpi: 600,
      });
      triggerTextDownload(
        "molnova_scene.json",
        JSON.stringify(res.scene, null, 2),
        "application/json;charset=utf-8"
      );
      props.onLog("system", `已导出 MolNova 600 DPI 顶刊渲染清单 (${res.scene_path})`);
    } catch (err) {
      props.onLog("stderr", `导出 molnova.scene.v1 失败: ${err}`);
    }
  };

  return (
    <div
      className="px-3 py-2 flex flex-wrap items-center gap-2 shrink-0"
      style={{
        borderBottom: "1px solid var(--border-subtle)",
        backgroundColor: "var(--bg-subtle)",
      }}
    >
      <div className="flex items-center gap-1.5">
        <Box className="w-4 h-4 shrink-0" style={{ color: "var(--accent)" }} />
        <select
          value={props.activeStructureFile}
          onChange={(e) => props.onChangeFile(e.target.value)}
          className="gmx-select h-7 w-[155px] font-mono text-[11.5px]"
        >
          {props.availableFiles.length === 0 && (
            <option value={props.activeStructureFile || "md.gro"}>
              {props.activeStructureFile || "未选择结构"}
            </option>
          )}
          {props.availableFiles.map((f) => (
            <option key={f} value={f}>
              {f}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => void handlePickExternal()}
          title="打开任意外部 .gro / .pdb 文件"
          className="gmx-btn gmx-btn-sm px-2"
        >
          <FolderOpen className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={props.onReload}
          title="重新读取结构"
          className="gmx-btn gmx-btn-sm px-2"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${props.loading ? "animate-spin" : ""}`} />
        </button>
        {props.onSeedDemoWorkspace && (
          <button
            type="button"
            onClick={props.onSeedDemoWorkspace}
            title="一键生成并打开内置 24 原子 + 24 帧真实 .xtc OPV 示例盒"
            className="gmx-btn gmx-btn-sm"
          >
            <Sparkles className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />
            示例盒
          </button>
        )}
      </div>

      <div className="h-4 w-px" style={{ backgroundColor: "var(--border-strong)" }} />

      <select
        value={props.renderStyle}
        onChange={(e) => props.onRenderStyleChange(e.target.value as RenderStyle)}
        className="gmx-select gmx-select-inline h-7 text-[11.5px]"
        title="渲染样式"
      >
        <option value="ballstick">球棍 (Ball &amp; Stick)</option>
        <option value="licorice">甘草棒 (Licorice 0.16Å)</option>
        <option value="stick">棍状 (Stick)</option>
        <option value="cartoon">飘带 (Cartoon)</option>
        <option value="sphere">范德华球 (Sphere)</option>
        <option value="line">线框 (Line)</option>
      </select>

      <select
        value={props.labelScope}
        onChange={(e) => props.onLabelScopeChange(e.target.value as LabelScope)}
        className="gmx-select gmx-select-inline h-7 text-[11.5px]"
        title="原子标签（与着色独立开关，默认关闭）"
      >
        <option value="off">标签: 关</option>
        <option value="heavy">标签: 非氢</option>
        <option value="all">标签: 全部</option>
      </select>

      <select
        value={props.colorScheme}
        onChange={(e) => props.onColorSchemeChange(e.target.value as ColorScheme)}
        className="gmx-select gmx-select-inline h-7 text-[11.5px]"
        title="着色方案"
      >
        <option value="default">元素着色 (CPK)</option>
        <option value="chain">按链着色</option>
        <option value="residue">按残基着色</option>
        <option value="spectrum">彩虹渐变</option>
        <option value="bfactor">B-Factor / RMSF 热图</option>
      </select>

      {props.onImportRmsfXvg && (
        <>
          <input
            ref={rmsfInputRef}
            type="file"
            accept=".xvg,.dat,.txt"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              void handleRmsfFilePicked(f);
              e.target.value = "";
            }}
          />
          {props.colorScheme === "bfactor" && (
            <button
              type="button"
              onClick={() => rmsfInputRef.current?.click()}
              title="导入 GROMACS gmx rmsf 生成的 rmsf.xvg 并按 Debye-Waller 公式映射至 3D 残基颜色"
              className="gmx-btn gmx-btn-sm"
              style={{ borderColor: "var(--accent-border)", color: "var(--accent)" }}
            >
              <Activity className="w-3.5 h-3.5" />
              导入 RMSF
            </button>
          )}
        </>
      )}

      <button
        type="button"
        onClick={props.onToggleSolvent}
        className="gmx-btn gmx-btn-sm"
        style={
          props.showSolvent
            ? { borderColor: "var(--accent-border)", color: "var(--accent)" }
            : undefined
        }
      >
        {props.showSolvent ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
        {props.showSolvent ? "隐藏水分子" : "显示水分子"}
      </button>

      <button
        type="button"
        onClick={props.onToggleBox}
        className="gmx-btn gmx-btn-sm"
        style={
          props.showBox
            ? { borderColor: "var(--accent-border)", color: "var(--accent)" }
            : undefined
        }
      >
        晶胞框
      </button>

      <button
        type="button"
        onClick={props.onToggleZCut}
        className="gmx-btn gmx-btn-sm"
        style={
          props.enableZCut
            ? { borderColor: "var(--danger)", color: "var(--danger)" }
            : undefined
        }
      >
        <Layers className="w-3.5 h-3.5" />
        SA Z-切片
      </button>

      <select
        value={props.canvasBg}
        onChange={(e) => props.onCanvasBgChange(e.target.value as CanvasBg)}
        className="gmx-select gmx-select-inline h-7 text-[11.5px]"
        title="画布背景"
      >
        <option value="auto">背景: 跟随主题</option>
        <option value="white">背景: 论文纯白</option>
        <option value="dark">背景: 深灰</option>
        <option value="black">背景: 纯黑</option>
      </select>

      <div className="flex items-center gap-1">
        <Ruler
          className="w-3.5 h-3.5 shrink-0"
          style={{ color: props.measureMode !== "off" ? "var(--accent)" : "var(--text-muted)" }}
        />
        <select
          value={props.measureMode}
          onChange={(e) => props.onMeasureModeChange(e.target.value as MeasureMode)}
          className="gmx-select gmx-select-inline h-7 text-[11.5px]"
          style={
            props.measureMode !== "off"
              ? { borderColor: "var(--accent-border)", color: "var(--accent)" }
              : undefined
          }
          title="3D 交互几何测量：点击原子测量键长 / 键角 / 二面角"
        >
          {MEASURE_MODE_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>

      <div className="ml-auto flex flex-wrap items-center gap-1">
        <button
          type="button"
          onClick={() => props.onApplyViewPreset("front")}
          className="gmx-btn gmx-btn-sm px-2"
          title="正视图"
        >
          正
        </button>
        <button
          type="button"
          onClick={() => props.onApplyViewPreset("side")}
          className="gmx-btn gmx-btn-sm px-2"
          title="侧视图"
        >
          侧
        </button>
        <button
          type="button"
          onClick={() => props.onApplyViewPreset("top")}
          className="gmx-btn gmx-btn-sm px-2"
          title="顶视图"
        >
          顶
        </button>
        <button
          type="button"
          onClick={() => props.onApplyViewPreset("reset")}
          className="gmx-btn gmx-btn-sm"
          title="重置居中视角"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          复位
        </button>
        <button
          type="button"
          onClick={() => void handleExportMolnovaScene()}
          className="gmx-btn gmx-btn-sm"
          title="导出 molnova.scene.v1 移交 MolNova 进行 600 DPI AO 顶刊渲染"
        >
          MolNova 600 DPI
        </button>
        <button
          type="button"
          onClick={handleExportPng}
          className="gmx-btn gmx-btn-sm gmx-btn-primary"
        >
          <Camera className="w-3.5 h-3.5" />
          导出 PNG
        </button>
      </div>
    </div>
  );
}
