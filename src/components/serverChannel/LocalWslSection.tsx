import React from "react";
import { Cpu, Server, Terminal } from "lucide-react";
import type { ExecutionTarget, Language } from "../../types/gromacs";
import type { EnvironmentProbe } from "../../services/tauriBridge";
import type { ServerChannelFormState } from "./serverChannelHelpers";

interface LocalWslSectionProps {
  lang: Language;
  form: ServerChannelFormState;
  patchForm: (patch: Partial<ServerChannelFormState>) => void;
  onChangeMode: (mode: ExecutionTarget["type"]) => void;
  envProbe: EnvironmentProbe | null;
  formError: string | null;
}

export const LocalWslSection: React.FC<LocalWslSectionProps> = ({
  lang,
  form,
  patchForm,
  onChangeMode,
  envProbe,
  formError,
}) => {
  const { mode, distro, gromacsRoot, wslEnv } = form;
  return (
    <>
      {envProbe && (
        <div
          className="rounded-lg px-3 py-2 flex flex-wrap items-center gap-3 text-[11px] font-mono"
          style={{
            backgroundColor: "var(--bg-subtle)",
            border: "1px solid var(--border-subtle)",
            color: "var(--text-secondary)",
          }}
        >
          <span>OS: {envProbe.os}/{envProbe.arch}</span>
          <span>CPU 线程: {envProbe.cpu_threads}</span>
          <span>
            PATH gmx:{" "}
            <strong style={{ color: envProbe.detected_gmx ? "var(--ok)" : "var(--warn)" }}>
              {envProbe.detected_gmx ?? "未检测到"}
            </strong>
          </span>
          <span>WSL: {envProbe.wsl_distros.length}</span>
          <span>SSH config: {envProbe.ssh_hosts.length}</span>
        </div>
      )}

      <div className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-2">
        {(
          [
            { id: "Local", label: lang === "zh" ? "本机环境" : "Local Host", icon: Cpu },
            { id: "Wsl2", label: "WSL2 Linux", icon: Terminal },
            { id: "LinuxSsh", label: lang === "zh" ? "远程 Linux SSH / HPC" : "Remote SSH / HPC", icon: Server },
          ] as const
        ).map((opt) => {
          const Icon = opt.icon;
          const active = mode === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => onChangeMode(opt.id)}
              className="flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl border font-medium transition"
              style={{
                backgroundColor: active ? "var(--accent-soft)" : "var(--bg-subtle)",
                borderColor: active ? "var(--accent)" : "var(--border-subtle)",
                color: active ? "var(--accent)" : "var(--text-secondary)",
              }}
            >
              <Icon className="w-4 h-4" />
              {opt.label}
            </button>
          );
        })}
      </div>

      {formError && (
        <div
          className="rounded-lg px-3 py-2 text-[11.5px]"
          style={{
            backgroundColor: "var(--danger-soft)",
            border: "1px solid var(--danger)",
            color: "var(--danger)",
          }}
        >
          {formError}
        </div>
      )}

      {mode === "Wsl2" && (
        <div
          className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-3 rounded-xl p-4"
          style={{
            backgroundColor: "var(--bg-subtle)",
            border: "1px solid var(--border-subtle)",
          }}
        >
          <label className="space-y-1">
            <span className="gmx-label">WSL Distro</span>
            <input
              value={distro}
              list="detected-wsl-list"
              onChange={(e) => patchForm({ distro: e.target.value })}
              placeholder="运行 wsl -l -q 探测结果"
              className="gmx-input font-mono"
            />
            <datalist id="detected-wsl-list">
              {(envProbe?.wsl_distros ?? []).map((d) => (
                <option key={d} value={d} />
              ))}
            </datalist>
          </label>
          <label className="space-y-1">
            <span className="gmx-label">GROMACS Root (可选)</span>
            <input
              value={gromacsRoot}
              onChange={(e) => patchForm({ gromacsRoot: e.target.value })}
              placeholder="例如 /usr/local/gromacs"
              className="gmx-input font-mono"
            />
          </label>
          <label className="col-span-full space-y-1">
            <span className="gmx-label">GMXRC 环境脚本 (可选)</span>
            <input
              value={wslEnv}
              onChange={(e) => patchForm({ wslEnv: e.target.value })}
              placeholder="留空则使用 PATH 或 GROMACS Root/bin"
              className="gmx-input font-mono"
            />
          </label>
        </div>
      )}
    </>
  );
};
