import React from "react";
import { Cloud, Droplets, FileJson, Play } from "lucide-react";
import type { DualEngineFormState } from "./dualEngineHelpers";

interface DualEngineAdapterSectionProps {
  form: DualEngineFormState;
  onPatch: (patch: Partial<DualEngineFormState>) => void;
  onExportBundle: () => void;
  onDryRunCommands: () => void;
  onExecuteBuiltCommands: () => void;
  onExportCloudMuse: () => void;
}

export const DualEngineAdapterSection: React.FC<DualEngineAdapterSectionProps> = ({
  form,
  onPatch,
  onExportBundle,
  onDryRunCommands,
  onExecuteBuiltCommands,
  onExportCloudMuse,
}) => {
  return (
    <div className="space-y-3">
      <div className="gmx-section space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold">1. 动力学求解引擎切换 (MdEngineAdapter)</span>
          <div className="flex items-center gap-1.5">
            {(["gromacs", "dynamol"] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => onPatch({ engine: k })}
                className="gmx-btn gmx-btn-sm font-semibold"
                style={
                  form.engine === k
                    ? {
                        backgroundColor: "var(--accent)",
                        borderColor: "var(--accent)",
                        color: "var(--text-inverse)",
                      }
                    : undefined
                }
              >
                {k === "gromacs" ? "GROMACS (gmx)" : "DynaMol (Rust + CUDA)"}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
          <div>
            <label className="gmx-label">实验包标题 (RunBundle / MolNova Title)</label>
            <input
              value={form.bundleTitle}
              onChange={(e) => onPatch({ bundleTitle: e.target.value })}
              className="gmx-input"
            />
          </div>
          <div>
            <label className="gmx-label">
              {form.engine === "dynamol" ? "DynaMol 可执行文件" : "GROMACS 可执行文件"}
            </label>
            <input
              value={form.engine === "dynamol" ? form.dynamolBin : form.gmxBin}
              onChange={(e) =>
                form.engine === "dynamol"
                  ? onPatch({ dynamolBin: e.target.value })
                  : onPatch({ gmxBin: e.target.value })
              }
              className="gmx-input font-mono"
            />
          </div>
          <div>
            <label className="gmx-label">初始结构 (.gro)</label>
            <input
              value={form.groFile}
              onChange={(e) => onPatch({ groFile: e.target.value })}
              className="gmx-input font-mono"
            />
          </div>
          <div>
            <label className="gmx-label">系统拓扑 (.top · 零绝对盘符)</label>
            <input
              value={form.topFile}
              onChange={(e) => onPatch({ topFile: e.target.value })}
              className="gmx-input font-mono"
            />
          </div>
          <div>
            <label className="gmx-label">参数文件 (.mdp)</label>
            <input
              value={form.mdpFile}
              onChange={(e) => onPatch({ mdpFile: e.target.value })}
              className="gmx-input font-mono"
            />
          </div>
          <div>
            <label className="gmx-label">输出前缀 (deffnm)</label>
            <input
              value={form.deffnm}
              onChange={(e) => onPatch({ deffnm: e.target.value })}
              className="gmx-input font-mono"
            />
          </div>
          <div>
            <label className="gmx-label">计算设备 / 线程 (-ntomp)</label>
            <div className="flex items-center gap-1.5">
              <select
                value={form.device}
                onChange={(e) => onPatch({ device: e.target.value as "cuda" | "cpu" })}
                className="gmx-select"
              >
                <option value="cuda">CUDA GPU 全驻留</option>
                <option value="cpu">CPU 双精度基准</option>
              </select>
              <input
                type="number"
                min={1}
                max={64}
                value={form.ntomp}
                onChange={(e) => onPatch({ ntomp: Number(e.target.value) || 8 })}
                className="gmx-input w-20 font-mono"
              />
            </div>
          </div>
        </div>

        {/* Dual-Track Solvent Evaporation Comparison Box */}
        <div
          className="p-2.5 rounded-lg space-y-2"
          style={{
            backgroundColor: "var(--bg-subtle)",
            border: "1px solid var(--border-subtle)",
          }}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-semibold">
              <Droplets className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />
              <span>OPV 溶剂蒸发退火 (SA) 双引擎机制对照</span>
            </div>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={form.enableEvap}
                onChange={(e) => onPatch({ enableEvap: e.target.checked })}
              />
              <span>启用气液界面动态溶剂挥发 (--evap-z)</span>
            </label>
          </div>
          <p className="text-[11px] leading-relaxed" style={{ color: "var(--text-secondary)" }}>
            {form.engine === "dynamol"
              ? "当前为 DynaMol 原生蒸发模式：自动启用 3dc 偶极修正 + Z 轴 9-3 墙 + 半各向同性控压，在单次 GPU 驻留事务内按频率动态剔除越过气相阈值的溶剂分子并流式输出 .dmtj 变粒子数轨迹，零停机拓扑错位。"
              : "当前为 GROMACS 经典模式：采用多轮短步长 NPT 停机 → 按真实空间 Z 坐标剔除顶层溶剂并重编 .top → 重新 grompp 编译循环（可在「MD 12 步流程 -> 溶剂蒸发」执行单轮操作）。"}
          </p>
          {form.engine === "dynamol" && form.enableEvap && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
              <div>
                <label className="gmx-label">气相剔除高度 Z (nm)</label>
                <input
                  type="number"
                  step={0.2}
                  value={form.evapZ}
                  onChange={(e) => onPatch({ evapZ: Number(e.target.value) || 8.5 })}
                  className="gmx-input font-mono"
                />
              </div>
              <div>
                <label className="gmx-label">蒸发探测步频 (--evap-every)</label>
                <input
                  type="number"
                  step={100}
                  value={form.evapEvery}
                  onChange={(e) => onPatch({ evapEvery: Number(e.target.value) || 500 })}
                  className="gmx-input font-mono"
                />
              </div>
              <div>
                <label className="gmx-label">挥发溶剂模板名 (逗号分隔)</label>
                <input
                  value={form.evapTemplatesText}
                  onChange={(e) => onPatch({ evapTemplatesText: e.target.value })}
                  placeholder="CF,CB,CN"
                  className="gmx-input font-mono"
                />
              </div>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-1.5 mr-2">
            <input
              type="checkbox"
              checked={form.emitJsonl}
              onChange={(e) => onPatch({ emitJsonl: e.target.checked })}
            />
            <span>流式输出 outputs/telemetry.jsonl</span>
          </label>

          <button type="button" onClick={onExportBundle} className="gmx-btn gmx-btn-sm">
            <FileJson className="w-3.5 h-3.5" />
            封装 dynamol.run_bundle.v1
          </button>
          <button type="button" onClick={onDryRunCommands} className="gmx-btn gmx-btn-sm">
            Dry-Run 预览命令
          </button>
          <button
            type="button"
            onClick={onExecuteBuiltCommands}
            className="gmx-btn gmx-btn-sm gmx-btn-primary"
          >
            <Play className="w-3.5 h-3.5" />
            启动双引擎模拟
          </button>
          <div className="ml-auto flex items-center gap-1.5">
            <select
              value={form.cloudGpuTier}
              onChange={(e) => onPatch({ cloudGpuTier: e.target.value })}
              className="gmx-select text-[11px]"
            >
              <option value="NVIDIA-H100-80GB">Cloud Muse · H100</option>
              <option value="Colab-A100-HighMem">Colab · A100 80G</option>
            </select>
            <button type="button" onClick={onExportCloudMuse} className="gmx-btn gmx-btn-sm">
              <Cloud className="w-3.5 h-3.5" />
              导出云端无值守脚本
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
