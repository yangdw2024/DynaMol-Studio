import React, { useMemo, useState } from "react";
import { Copy, Download, Flame, Search } from "lucide-react";
import { triggerTextDownload } from "../../utils/chartTheme";
import {
  buildDecompCsv,
  buildDecompInSnippet,
  filterAndSortDecompRows,
  summarizeDecompRows,
  type DecompRoleFilter,
  type DecompSortMode,
  type ResidueDecompRow,
} from "./mmpbsaDecompHelpers";

interface MmpbsaDecompPanelProps {
  decompFile: string;
  decompRows: ResidueDecompRow[];
  onDecompFileChange: (val: string) => void;
  onParseDecomp: () => void;
  onLog: (stream: "stdout" | "stderr" | "system", text: string) => void;
}

export const MmpbsaDecompPanel: React.FC<MmpbsaDecompPanelProps> = ({
  decompFile,
  decompRows,
  onDecompFileChange,
  onParseDecomp,
  onLog,
}) => {
  const [role, setRole] = useState<DecompRoleFilter>("all");
  const [sortMode, setSortMode] = useState<DecompSortMode>("most_favorable");
  const [search, setSearch] = useState("");
  const [topN, setTopN] = useState<number>(20);

  const summary = useMemo(() => summarizeDecompRows(decompRows, 1.0), [decompRows]);
  const visibleRows = useMemo(
    () => filterAndSortDecompRows(decompRows, { role, sortMode, search, topN }),
    [decompRows, role, sortMode, search, topN]
  );

  const handleCopySnippet = async () => {
    const snippet = buildDecompInSnippet("within 4");
    try {
      await navigator.clipboard.writeText(snippet);
      onLog("system", "已复制 gmx_MMPBSA &decomp 逐残基分解配置块到剪贴板");
    } catch {
      onLog("system", `逐残基分解配置块:\n${snippet}`);
    }
  };

  const handleExportCsv = () => {
    if (visibleRows.length === 0) return;
    triggerTextDownload(
      `mmpbsa_decomp_hotspots_${Date.now()}.csv`,
      buildDecompCsv(visibleRows),
      "text/csv;charset=utf-8"
    );
    onLog("system", `已导出 ${visibleRows.length} 个残基能量分解 CSV`);
  };

  const barScale = summary.maxAbsTotal > 1e-6 ? summary.maxAbsTotal : 1;

  return (
    <div className="gmx-section space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-semibold flex items-center gap-2" style={{ color: "var(--text-primary)" }}>
          <Flame className="w-4 h-4 shrink-0" style={{ color: "var(--accent)" }} />
          <span>逐残基能量分解与关键热点残基排序 (Per-Residue Decomposition)</span>
        </div>
        {decompRows.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
            <span className="px-2 py-0.5 rounded" style={{ backgroundColor: "var(--accent-soft)", color: "var(--accent)" }}>
              热点 |ΔG|≥1.0: {summary.hotspotCount}
            </span>
            <span className="px-2 py-0.5 rounded" style={{ backgroundColor: "var(--ok-soft)", color: "var(--ok)" }}>
              有利 {summary.favorableCount}
            </span>
            <span className="px-2 py-0.5 rounded" style={{ backgroundColor: "var(--bg-subtle)", color: "var(--text-secondary)" }}>
              ΣΔG = {summary.sumTotal.toFixed(2)} kcal/mol
            </span>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-end gap-2">
        <label className="space-y-1 flex-1 min-w-[200px]">
          <span className="gmx-label">分解结果文件 (FINAL_DECOMP_MMPBSA.dat)</span>
          <input
            value={decompFile}
            onChange={(e) => onDecompFileChange(e.target.value)}
            className="gmx-input font-mono"
            placeholder="FINAL_DECOMP_MMPBSA.dat"
          />
        </label>
        <button type="button" onClick={onParseDecomp} className="gmx-btn gmx-btn-sm gmx-btn-primary">
          解析逐残基分解
        </button>
        <button type="button" onClick={() => void handleCopySnippet()} className="gmx-btn gmx-btn-sm">
          <Copy className="w-3.5 h-3.5" />
          复制 &amp;decomp 块
        </button>
        <button
          type="button"
          onClick={handleExportCsv}
          disabled={visibleRows.length === 0}
          className="gmx-btn gmx-btn-sm disabled:opacity-45"
        >
          <Download className="w-3.5 h-3.5" />
          导出热点 CSV
        </button>
      </div>

      {decompRows.length > 0 && (
        <>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(130px,1fr))] gap-2">
            <label className="space-y-1">
              <span className="gmx-label">角色筛选</span>
              <select value={role} onChange={(e) => setRole(e.target.value as DecompRoleFilter)} className="gmx-select">
                <option value="all">全部 ({decompRows.length})</option>
                <option value="Receptor">仅受体 (Receptor)</option>
                <option value="Ligand">仅配体 (Ligand)</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="gmx-label">排序方式</span>
              <select value={sortMode} onChange={(e) => setSortMode(e.target.value as DecompSortMode)} className="gmx-select">
                <option value="most_favorable">最有利结合 (ΔG 升序)</option>
                <option value="most_unfavorable">最大阻力 (ΔG 降序)</option>
                <option value="abs_magnitude">贡献绝对值 (|ΔG| 降序)</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="gmx-label">显示数量</span>
              <select value={topN} onChange={(e) => setTopN(Number(e.target.value))} className="gmx-select font-mono">
                <option value={10}>Top 10</option>
                <option value={20}>Top 20</option>
                <option value={50}>Top 50</option>
                <option value={0}>全部 ({decompRows.length})</option>
              </select>
            </label>
            <label className="space-y-1">
              <span className="gmx-label">残基搜索</span>
              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-2 top-1/2 -translate-y-1/2 opacity-50" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="gmx-input pl-7 font-mono"
                  placeholder="ASP / TYR / 145..."
                />
              </div>
            </label>
          </div>

          <div className="overflow-x-auto max-h-72 overflow-y-auto">
            <table className="w-full font-mono text-[11px] border-collapse">
              <thead>
                <tr
                  style={{
                    borderTop: "1.8px solid var(--text-primary)",
                    borderBottom: "1px solid var(--border-strong)",
                    color: "var(--text-secondary)",
                  }}
                >
                  <th className="py-1.5 px-2 text-left">Residue</th>
                  <th className="py-1.5 px-1.5 text-right">VDW</th>
                  <th className="py-1.5 px-1.5 text-right">Elec</th>
                  <th className="py-1.5 px-1.5 text-right">Polar</th>
                  <th className="py-1.5 px-1.5 text-right">NonPol</th>
                  <th className="py-1.5 px-2 text-right">ΔG ± SD</th>
                  <th className="py-1.5 px-2 text-left w-28">Hotspot Bar</th>
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((r) => {
                  const pct = Math.min(100, (Math.abs(r.total) / barScale) * 100);
                  const favorable = r.total <= 0;
                  return (
                    <tr key={r.residue} style={{ borderBottom: "1px solid var(--border-subtle)" }}>
                      <td className="py-1 px-2 font-semibold" style={{ color: "var(--text-primary)" }}>
                        {r.residue}
                      </td>
                      <td className="py-1 px-1.5 text-right">{r.vdw.toFixed(2)}</td>
                      <td className="py-1 px-1.5 text-right">{r.elec.toFixed(2)}</td>
                      <td className="py-1 px-1.5 text-right">{r.polar.toFixed(2)}</td>
                      <td className="py-1 px-1.5 text-right">{r.nonpolar.toFixed(2)}</td>
                      <td
                        className="py-1 px-2 text-right font-semibold"
                        style={{ color: favorable ? "var(--ok)" : "var(--danger)" }}
                      >
                        {r.total.toFixed(2)} ± {r.sd.toFixed(2)}
                      </td>
                      <td className="py-1 px-2">
                        <div className="h-2.5 w-full rounded overflow-hidden" style={{ backgroundColor: "var(--bg-subtle)" }}>
                          <div
                            className="h-full rounded"
                            style={{
                              width: `${pct.toFixed(1)}%`,
                              backgroundColor: favorable ? "var(--ok)" : "var(--danger)",
                            }}
                          />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
};
