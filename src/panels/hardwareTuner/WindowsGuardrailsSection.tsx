import React from "react";
import { Download, FileCheck2, ShieldCheck } from "lucide-react";
import type { BinaryIntegrityReport, MdEngineKind } from "../../types/gromacs";

interface WindowsGuardrailsSectionProps {
  trajToScan: string;
  onTrajToScanChange: (value: string) => void;
  onScanBinary: () => void;
  integrityReport: BinaryIntegrityReport | null;
  resumeEngine: MdEngineKind;
  onResumeEngineChange: (engine: MdEngineKind) => void;
  resumeDeffnm: string;
  onResumeDeffnmChange: (value: string) => void;
  onSmartResume: (execute: boolean) => void;
  onDownloadScratchScript: () => void;
}

export const WindowsGuardrailsSection: React.FC<WindowsGuardrailsSectionProps> = ({
  trajToScan,
  onTrajToScanChange,
  onScanBinary,
  integrityReport,
  resumeEngine,
  onResumeEngineChange,
  resumeDeffnm,
  onResumeDeffnmChange,
  onSmartResume,
  onDownloadScratchScript,
}) => (
  <div className="gmx-section space-y-2.5">
    <div className="font-semibold flex items-center gap-1.5">
      <ShieldCheck className="w-4 h-4" style={{ color: "var(--ok)" }} />
      <span>Windows 本机工程避坑护栏：二进制 CRLF 损坏体检 · 智能 .cpt 续跑 · NVMe 权限暂存</span>
    </div>
    <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
      <div className="flex items-end gap-1.5">
        <div className="flex-1">
          <label className="gmx-label">轨迹/拓扑二进制完整性检查</label>
          <input
            value={trajToScan}
            onChange={(e) => onTrajToScanChange(e.target.value)}
            placeholder="md.xtc / outputs/traj.dmtj"
            className="gmx-input font-mono"
          />
        </div>
        <button type="button" onClick={onScanBinary} className="gmx-btn gmx-btn-sm">
          <FileCheck2 className="w-3.5 h-3.5" />
          体检
        </button>
      </div>

      <div className="flex items-end gap-1.5">
        <div className="w-28">
          <label className="gmx-label">续跑引擎</label>
          <select
            value={resumeEngine}
            onChange={(e) => onResumeEngineChange(e.target.value as MdEngineKind)}
            className="gmx-select"
          >
            <option value="gromacs">GROMACS</option>
            <option value="dynamol">DynaMol</option>
          </select>
        </div>
        <div className="flex-1">
          <label className="gmx-label">前缀 (自动探测 .cpt)</label>
          <input
            value={resumeDeffnm}
            onChange={(e) => onResumeDeffnmChange(e.target.value)}
            className="gmx-input font-mono"
          />
        </div>
        <button type="button" onClick={() => onSmartResume(false)} className="gmx-btn gmx-btn-sm">
          预览续跑
        </button>
        <button type="button" onClick={() => onSmartResume(true)} className="gmx-btn gmx-btn-sm gmx-btn-primary">
          安全续跑
        </button>
      </div>

      <div className="flex items-end">
        <button
          type="button"
          onClick={onDownloadScratchScript}
          className="gmx-btn gmx-btn-sm w-full justify-center"
          title="规避 Windows Low Integrity 目录 fopen error 13 权限拒绝并自动 SHA-256 归档"
        >
          <Download className="w-3.5 h-3.5" />
          导出 NVMe Scratch 暂存归档脚本 (.ps1)
        </button>
      </div>
    </div>
    {integrityReport && (
      <div
        className="p-2 rounded text-[11px] font-mono"
        style={{
          backgroundColor: "var(--bg-subtle)",
          color: integrityReport.corrupted_ascii_transfer ? "#dc2626" : "var(--ok)",
        }}
      >
        {integrityReport.summary}
      </div>
    )}
  </div>
);
