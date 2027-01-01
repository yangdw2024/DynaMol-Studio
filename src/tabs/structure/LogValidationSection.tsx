import React from "react";
import { CheckCircle2 } from "lucide-react";
import type { ValidationResult } from "../../types/gromacs";
import { FilePathInput } from "../../components/FilePathInput";
import { resolveValidationTone } from "./structureHelpers";

interface LogValidationSectionProps {
  workDir: string;
  logFile: string;
  valResult: ValidationResult | null;
  onLogFileChange: (v: string) => void;
  onValidateLog: () => void;
}

export const LogValidationSection: React.FC<LogValidationSectionProps> = ({
  workDir,
  logFile,
  valResult,
  onLogFileChange,
  onValidateLog,
}) => {
  const tone = valResult ? resolveValidationTone(valResult.status) : null;
  return (
    <div className="gmx-section space-y-3">
      <div className="font-semibold text-sm flex items-center gap-2">
        <CheckCircle2 className="w-4 h-4" style={{ color: "var(--ok)" }} />
        <span>模拟日志 (md.log / em.log) 科学收敛校验</span>
      </div>
      <div className="flex flex-wrap items-end gap-2.5">
        <div className="flex-1 min-w-[240px]">
          <FilePathInput
            label="GROMACS 日志文件 (.log)"
            value={logFile}
            onChange={onLogFileChange}
            extensions={["log"]}
            workDir={workDir}
          />
        </div>
        <button type="button" onClick={onValidateLog} className="gmx-btn gmx-btn-primary">
          执行收敛与 LINCS 校验
        </button>
      </div>

      {valResult && tone && (
        <div
          className="p-3 rounded-lg font-mono text-xs space-y-1"
          style={{ backgroundColor: tone.bg, color: tone.color }}
        >
          <div className="font-semibold">
            [{valResult.status}] {valResult.summary}
          </div>
          {valResult.issues.map((issue, idx) => (
            <div key={idx} className="text-[11px]">
              • [{issue.code}] {issue.message}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
