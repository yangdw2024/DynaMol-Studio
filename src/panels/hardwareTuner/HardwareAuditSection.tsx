import React from "react";
import { AlertTriangle, Gauge, RefreshCw } from "lucide-react";
import type { HostHardwareAudit } from "../../types/gromacs";
import { describeSm120Status, resolveHardwareDefaults } from "./hardwareTunerHelpers";

interface HardwareAuditSectionProps {
  title: string;
  gmxBin: string;
  onGmxBinChange: (value: string) => void;
  onRefresh: () => void;
  hw: HostHardwareAudit | null;
}

export const HardwareAuditSection: React.FC<HardwareAuditSectionProps> = ({
  title,
  gmxBin,
  onGmxBinChange,
  onRefresh,
  hw,
}) => {
  const gpu0 = hw?.gpus?.[0];
  const defaults = resolveHardwareDefaults(hw);
  const sm120 = describeSm120Status(hw);

  return (
    <div className="gmx-section space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-semibold flex items-center gap-2">
          <Gauge className="w-4 h-4" style={{ color: "var(--accent)" }} />
          <span>{title}</span>
        </div>
        <div className="flex items-center gap-1.5">
          <input
            value={gmxBin}
            onChange={(e) => onGmxBinChange(e.target.value)}
            className="gmx-input font-mono w-44"
            placeholder="gmx 可执行路径"
          />
          <button type="button" onClick={onRefresh} className="gmx-btn gmx-btn-sm">
            <RefreshCw className="w-3.5 h-3.5" />
            重新探测
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 font-mono text-[11px]">
        <div className="p-2 rounded-lg" style={{ backgroundColor: "var(--bg-subtle)" }}>
          <div style={{ color: "var(--text-muted)" }}>CPU 逻辑线程 / 推荐绑核</div>
          <div className="font-semibold text-xs mt-0.5">
            {hw?.cpu_logical_threads ?? "—"}T · 推荐 -ntomp {defaults.recommendedNtomp} -pin on
          </div>
        </div>
        <div className="p-2 rounded-lg" style={{ backgroundColor: "var(--bg-subtle)" }}>
          <div style={{ color: "var(--text-muted)" }}>GPU 架构与算力</div>
          <div className="font-semibold text-xs mt-0.5 truncate">
            {gpu0 ? `${gpu0.name} (cc ${gpu0.compute_cap})` : "未检出 NVIDIA GPU"}
          </div>
        </div>
        <div className="p-2 rounded-lg" style={{ backgroundColor: "var(--bg-subtle)" }}>
          <div style={{ color: "var(--text-muted)" }}>显存 / 温度 / 功耗</div>
          <div className="font-semibold text-xs mt-0.5">
            {gpu0
              ? `${gpu0.vram_used_mib}/${gpu0.vram_total_mib} MiB · ${gpu0.temperature_c}°C · ${gpu0.power_draw_w}W`
              : "—"}
          </div>
        </div>
        <div className="p-2 rounded-lg" style={{ backgroundColor: "var(--bg-subtle)" }}>
          <div style={{ color: "var(--text-muted)" }}>sm_120 PTX #218 校验</div>
          <div
            className="font-semibold text-xs mt-0.5"
            style={{ color: sm120.isError ? "#dc2626" : "var(--ok)" }}
          >
            {sm120.label}
          </div>
        </div>
      </div>

      {hw?.alerts && hw.alerts.length > 0 && (
        <div className="space-y-1">
          {hw.alerts.map((al) => (
            <div
              key={al}
              className="p-2 rounded flex items-center gap-1.5 text-[11px]"
              style={{ backgroundColor: "var(--bg-subtle)", color: "#dc2626" }}
            >
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>{al}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
