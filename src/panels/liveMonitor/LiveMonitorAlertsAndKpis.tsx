import React from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Gauge,
  ShieldAlert,
  Thermometer,
  Zap,
} from "lucide-react";
import type { MdTelemetrySnapshot, TelemetryAlert } from "../../types/gromacs";
import { fmtVal, MAX_WINDOW_POINTS } from "./liveMonitorHelpers";

interface LiveMonitorAlertsAndKpisProps {
  snapshot: MdTelemetrySnapshot | null;
  criticalAlerts: TelemetryAlert[];
  warningAlerts: TelemetryAlert[];
  healthLabel: string;
  healthColor: string;
  alertsExpanded: boolean;
  onToggleAlertsExpanded: () => void;
  errorMsg: string | null;
  windowPointsCount: number;
}

export const LiveMonitorAlertsAndKpis: React.FC<LiveMonitorAlertsAndKpisProps> = ({
  snapshot,
  criticalAlerts,
  warningAlerts,
  healthLabel,
  healthColor,
  alertsExpanded,
  onToggleAlertsExpanded,
  errorMsg,
  windowPointsCount,
}) => {
  return (
    <>
      {(snapshot?.alerts?.length ?? 0) > 0 && (
        <div
          className="rounded-lg px-2.5 py-1.5 text-[11px]"
          style={{
            backgroundColor:
              criticalAlerts.length > 0
                ? "var(--danger-soft)"
                : warningAlerts.length > 0
                ? "var(--warn-soft)"
                : "var(--bg-panel)",
            border: `1px solid ${
              criticalAlerts.length > 0
                ? "var(--danger)"
                : warningAlerts.length > 0
                ? "var(--warn)"
                : "var(--border-subtle)"
            }`,
            color: criticalAlerts.length > 0 ? "var(--danger)" : "var(--text-primary)",
          }}
        >
          <button
            type="button"
            onClick={onToggleAlertsExpanded}
            className="w-full flex items-center justify-between gap-2 text-left"
          >
            <span className="flex items-center gap-1.5 min-w-0">
              {criticalAlerts.length > 0 ? (
                <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
              ) : warningAlerts.length > 0 ? (
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--warn)" }} />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--ok)" }} />
              )}
              <span className="truncate font-medium">
                {criticalAlerts.length > 0
                  ? `严重告警 (${criticalAlerts.length}): ${criticalAlerts[0].message}`
                  : warningAlerts.length > 0
                  ? `警告 (${warningAlerts.length}): ${warningAlerts[0].message}`
                  : snapshot?.alerts[0].message}
              </span>
            </span>
            {alertsExpanded ? (
              <ChevronUp className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 shrink-0" />
            )}
          </button>
          {alertsExpanded && (
            <div className="mt-2 space-y-1 pt-1.5" style={{ borderTop: "1px solid var(--border-subtle)" }}>
              {snapshot?.alerts.map((a, idx) => (
                <div key={`${a.code}-${idx}`} className="text-[11px]" style={{ color: "var(--text-primary)" }}>
                  <strong
                    className="mr-1.5 font-mono"
                    style={{
                      color:
                        a.severity === "CRITICAL"
                          ? "var(--danger)"
                          : a.severity === "WARNING"
                          ? "var(--warn)"
                          : "var(--accent)",
                    }}
                  >
                    [{a.severity}]
                  </strong>
                  <span>{a.message}</span>
                  {a.recommendation && (
                    <span className="ml-1" style={{ color: "var(--text-secondary)" }}>
                      建议：{a.recommendation}
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {errorMsg && (
        <div
          className="rounded-lg px-2.5 py-1.5 text-[11px]"
          style={{
            backgroundColor: "var(--danger-soft)",
            border: "1px solid var(--danger)",
            color: "var(--danger)",
          }}
        >
          遥测读取提示：{errorMsg}
        </div>
      )}

      <div className="grid grid-cols-[repeat(auto-fit,minmax(130px,1fr))] gap-2">
        <div
          className="rounded-lg px-3 py-2"
          style={{ backgroundColor: "var(--bg-panel)", border: "1px solid var(--border-subtle)" }}
        >
          <div className="flex items-center gap-1.5 text-[10.5px]" style={{ color: "var(--text-muted)" }}>
            <Activity className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />
            <span>Progress / Step / Time</span>
          </div>
          <div className="font-mono text-sm font-semibold mt-0.5" style={{ color: "var(--text-primary)" }}>
            {snapshot?.latest_step ?? "—"}
          </div>
          <div className="font-mono text-[10.5px]" style={{ color: "var(--text-secondary)" }}>
            t = {fmtVal(snapshot?.latest_time_ps, 2)} ps · {snapshot?.mode ?? "—"}
          </div>
        </div>

        <div
          className="rounded-lg px-3 py-2"
          style={{ backgroundColor: "var(--bg-panel)", border: "1px solid var(--border-subtle)" }}
        >
          <div className="flex items-center gap-1.5 text-[10.5px]" style={{ color: "var(--text-muted)" }}>
            <Thermometer className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />
            <span>Temp / Pressure</span>
          </div>
          <div className="font-mono text-sm font-semibold mt-0.5" style={{ color: "var(--text-primary)" }}>
            {fmtVal(snapshot?.temperature, 1)} K
          </div>
          <div className="font-mono text-[10.5px]" style={{ color: "var(--text-secondary)" }}>
            P = {fmtVal(snapshot?.pressure, 1)} bar · ρ = {fmtVal(snapshot?.density, 1)}
          </div>
        </div>

        <div
          className="rounded-lg px-3 py-2"
          style={{ backgroundColor: "var(--bg-panel)", border: "1px solid var(--border-subtle)" }}
        >
          <div className="flex items-center gap-1.5 text-[10.5px]" style={{ color: "var(--text-muted)" }}>
            <Zap className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />
            <span>Throughput / ETA</span>
          </div>
          <div className="font-mono text-sm font-semibold mt-0.5" style={{ color: "var(--text-primary)" }}>
            {fmtVal(snapshot?.performance_ns_per_day, 2)} ns/day
          </div>
          <div className="font-mono text-[10.5px] truncate" style={{ color: "var(--text-secondary)" }}>
            ETA: {snapshot?.eta_text ?? "—"}
            {snapshot?.vram_mib ? ` · VRAM ${fmtVal(snapshot.vram_mib, 0)}M` : ""}
            {snapshot?.evap_count !== null && snapshot?.evap_count !== undefined
              ? ` · 蒸发 ${snapshot.evap_count}`
              : ""}
          </div>
        </div>

        <div
          className="rounded-lg px-3 py-2"
          style={{ backgroundColor: "var(--bg-panel)", border: "1px solid var(--border-subtle)" }}
        >
          <div className="flex items-center gap-1.5 text-[10.5px]" style={{ color: "var(--text-muted)" }}>
            <Gauge className="w-3.5 h-3.5" style={{ color: healthColor }} />
            <span>LINCS / Health</span>
          </div>
          <div className="font-mono text-sm font-semibold mt-0.5" style={{ color: healthColor }}>
            {healthLabel}
          </div>
          <div className="font-mono text-[10.5px]" style={{ color: "var(--text-secondary)" }}>
            LINCS: {snapshot?.lincs_warning_count ?? 0} · 窗口 {windowPointsCount}/{MAX_WINDOW_POINTS}
          </div>
        </div>
      </div>
    </>
  );
};
