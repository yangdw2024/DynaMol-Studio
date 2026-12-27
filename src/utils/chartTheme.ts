export type ChartPresetId =
  | "acs_bold"
  | "nature_minimal"
  | "transparent_ink"
  | "cn_thesis"
  | "dark_talk";

export type PaletteId =
  | "okabe_ito"
  | "classic_br"
  | "opv_binary"
  | "opv_ternary"
  | "nature_npg"
  | "adv_mater"
  | "jacs_acs"
  | "science_aaas";

export type PrintSizeId = "screen_auto" | "single_col_325" | "full_width_650";

export const PUBLICATION_FONT =
  'Arial, Helvetica, "Times New Roman", "Microsoft YaHei", "SimSun", sans-serif';

export const CN_THESIS_FONT =
  '"Times New Roman", "SimSun", "Songti SC", "Microsoft YaHei", serif';

export const PRINT_DIMENSIONS: Record<
  PrintSizeId,
  { label: string; widthIn: number; heightIn: number; dpi: number }
> = {
  screen_auto: {
    label: "自适应画布 (600 DPI 导出)",
    widthIn: 3.5,
    heightIn: 2.6,
    dpi: 600,
  },
  single_col_325: {
    label: "ACS/Nature 单栏 (3.25 × 2.45 in @ 600 DPI)",
    widthIn: 3.25,
    heightIn: 2.45,
    dpi: 600,
  },
  full_width_650: {
    label: "JPCL/JACS 整栏 (6.50 × 4.20 in @ 600 DPI)",
    widthIn: 6.5,
    heightIn: 4.2,
    dpi: 600,
  },
};

export const CHART_PRESETS: Record<
  ChartPresetId,
  {
    label: string;
    ecofigName: string;
    bg: string;
    textColor: string;
    axisColor: string;
    splitColor: string;
    fontFamily?: string;
    fontWeight: number;
    titleWeight: number;
    spineWidth: number;
    lineWidth: number;
    fontScale: number;
  }
> = {
  acs_bold: {
    label: "ACS 粗体 (白底)",
    ecofigName: "acs-bold",
    bg: "#ffffff",
    textColor: "#0f172a",
    axisColor: "#0f172a",
    splitColor: "#cbd5e1",
    fontWeight: 700,
    titleWeight: 700,
    spineWidth: 1.8,
    lineWidth: 2.3,
    fontScale: 1.08,
  },
  nature_minimal: {
    label: "Nature 极简",
    ecofigName: "nature-clean",
    bg: "#ffffff",
    textColor: "#111827",
    axisColor: "#1f2937",
    splitColor: "#e2e8f0",
    fontWeight: 600,
    titleWeight: 600,
    spineWidth: 1.4,
    lineWidth: 2.0,
    fontScale: 1.02,
  },
  transparent_ink: {
    label: "透明黑字 (PPT/AI)",
    ecofigName: "transparent-pub",
    bg: "transparent",
    textColor: "#000000",
    axisColor: "#000000",
    splitColor: "#94a3b8",
    fontWeight: 700,
    titleWeight: 700,
    spineWidth: 1.8,
    lineWidth: 2.3,
    fontScale: 1.08,
  },
  cn_thesis: {
    label: "硕博学位论文 (宋体 + TNR)",
    ecofigName: "cn-thesis",
    bg: "#ffffff",
    textColor: "#000000",
    axisColor: "#000000",
    splitColor: "#cbd5e1",
    fontFamily: CN_THESIS_FONT,
    fontWeight: 700,
    titleWeight: 700,
    spineWidth: 1.6,
    lineWidth: 2.2,
    fontScale: 1.06,
  },
  dark_talk: {
    label: "暗色汇报",
    ecofigName: "dark-talk",
    bg: "#111827",
    textColor: "#f1f5f9",
    axisColor: "#cbd5e1",
    splitColor: "#334155",
    fontWeight: 600,
    titleWeight: 700,
    spineWidth: 1.6,
    lineWidth: 2.4,
    fontScale: 1.05,
  },
};

export const SCIENTIFIC_PALETTES: Record<
  PaletteId,
  { label: string; ecofigName: string; colors: string[] }
> = {
  okabe_ito: {
    label: "Okabe-Ito (生态默认 · 色盲友好)",
    ecofigName: "okabe-ito",
    colors: ["#0072B2", "#D55E00", "#009E73", "#CC79A7", "#E69F00", "#56B4E9", "#334155"],
  },
  classic_br: {
    label: "Classic Blue-Rose (WaveCraft 标准)",
    ecofigName: "classic-br",
    colors: ["#0284C7", "#E11D48", "#10B981", "#7C3AED", "#D97706", "#334155"],
  },
  opv_binary: {
    label: "OPV 二元体系",
    ecofigName: "opv-binary",
    colors: ["#17304C", "#D95F43", "#1F6F78", "#8A7DB3", "#D5A44C", "#5C6B73"],
  },
  opv_ternary: {
    label: "OPV 三元体系",
    ecofigName: "opv-ternary",
    colors: ["#17304C", "#1F6F78", "#E07A5F", "#7A5195", "#D5A44C", "#4D9078"],
  },
  nature_npg: {
    label: "Nature (NPG)",
    ecofigName: "nature-npg",
    colors: ["#E64B35", "#4DBBD5", "#00A087", "#3C5488", "#F39B7F", "#8491B4"],
  },
  adv_mater: {
    label: "Adv. Mater.",
    ecofigName: "adv-mater",
    colors: ["#1D3557", "#E63946", "#2A9D8F", "#E9C46A", "#457B9D", "#6D597A"],
  },
  jacs_acs: {
    label: "JACS / ACS",
    ecofigName: "jacs-acs",
    colors: ["#003F5C", "#BC5090", "#FF6361", "#FFA600", "#58508D", "#2F4B7C"],
  },
  science_aaas: {
    label: "Science (AAAS)",
    ecofigName: "science-aaas",
    colors: ["#3B4992", "#EE0000", "#008B45", "#631879", "#008280", "#BB0021"],
  },
};

export interface EcofigStyleV1 {
  schema: "ecofig.style.v1";
  preset: string;
  palette: string;
  background: string;
  font_family: string;
  spine_width_pt: number;
  line_width_pt: number;
  inward_ticks: boolean;
  show_grid: boolean;
  smooth: boolean;
  width_in: number;
  height_in: number;
  dpi: number;
}

export function buildEcofigStyleJson(params: {
  presetId: ChartPresetId;
  paletteId: PaletteId;
  printSizeId: PrintSizeId;
  originBox: boolean;
  showGrid: boolean;
  smooth: boolean;
}): string {
  const p = CHART_PRESETS[params.presetId];
  const pal = SCIENTIFIC_PALETTES[params.paletteId];
  const dim = PRINT_DIMENSIONS[params.printSizeId];
  const payload: EcofigStyleV1 = {
    schema: "ecofig.style.v1",
    preset: p.ecofigName,
    palette: pal.ecofigName,
    background: p.bg,
    font_family: p.fontFamily || PUBLICATION_FONT,
    spine_width_pt: p.spineWidth,
    line_width_pt: p.lineWidth,
    inward_ticks: params.originBox,
    show_grid: params.showGrid,
    smooth: params.smooth,
    width_in: dim.widthIn,
    height_in: dim.heightIn,
    dpi: dim.dpi,
  };
  return JSON.stringify(payload, null, 2);
}

export function parseEcofigStyleJson(rawJson: string): {
  presetId: ChartPresetId;
  paletteId: PaletteId;
  printSizeId: PrintSizeId;
  originBox: boolean;
  showGrid: boolean;
  smooth: boolean;
} {
  const parsed = JSON.parse(rawJson) as Partial<EcofigStyleV1>;
  if (parsed.schema && parsed.schema !== "ecofig.style.v1") {
    throw new Error(`不匹配的样式契约: ${parsed.schema}（期望 ecofig.style.v1）`);
  }
  const presetEntry = (Object.entries(CHART_PRESETS) as Array<[ChartPresetId, (typeof CHART_PRESETS)[ChartPresetId]]>).find(
    ([id, item]) => item.ecofigName === parsed.preset || id === parsed.preset
  );
  const paletteEntry = (Object.entries(SCIENTIFIC_PALETTES) as Array<[PaletteId, (typeof SCIENTIFIC_PALETTES)[PaletteId]]>).find(
    ([id, item]) => item.ecofigName === parsed.palette || id === parsed.palette
  );
  let printSizeId: PrintSizeId = "single_col_325";
  if (typeof parsed.width_in === "number") {
    if (parsed.width_in >= 5.5) {
      printSizeId = "full_width_650";
    } else if (parsed.width_in <= 3.35) {
      printSizeId = "single_col_325";
    } else {
      printSizeId = "screen_auto";
    }
  }
  return {
    presetId: presetEntry ? presetEntry[0] : "acs_bold",
    paletteId: paletteEntry ? paletteEntry[0] : "okabe_ito",
    printSizeId,
    originBox: parsed.inward_ticks ?? true,
    showGrid: parsed.show_grid ?? false,
    smooth: parsed.smooth ?? false,
  };
}

export interface StatSummaryRow {
  name: string;
  count: number;
  mean: number;
  sd: number;
  min: number;
  max: number;
}

function escapeCsvCell(val: string | number): string {
  const s = String(val);
  if (s.includes(",") || s.includes('"') || s.includes("\n")) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function escapeLatex(raw: string): string {
  return raw
    .replace(/\\/g, "\\textbackslash{}")
    .replace(/([_%#$&{}])/g, "\\$1")
    .replace(/~/g, "\\textasciitilde{}")
    .replace(/\^/g, "\\textasciicircum{}");
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function buildStatsCsv(rows: StatSummaryRow[], rangeLabel: string): string {
  const header = ["Series", "Window", "N", "Mean", "SD", "Min", "Max"].join(",");
  const lines = rows.map((r) =>
    [
      escapeCsvCell(r.name),
      escapeCsvCell(rangeLabel),
      r.count,
      r.mean.toFixed(6),
      r.sd.toFixed(6),
      r.min.toFixed(6),
      r.max.toFixed(6),
    ].join(",")
  );
  return [header, ...lines].join("\r\n");
}

export function buildStatsLatexTable(rows: StatSummaryRow[], rangeLabel: string): string {
  const body = rows
    .map(
      (r) =>
        `${escapeLatex(r.name)} & ${r.count} & ${r.mean.toFixed(4)} & ${r.sd.toFixed(4)} & ${r.min.toFixed(4)} & ${r.max.toFixed(4)} \\\\`
    )
    .join("\n");
  return [
    "\\begin{table}[htbp]",
    "\\centering",
    `\\caption{Trajectory statistics (${escapeLatex(rangeLabel)}).}`,
    "\\begin{tabular}{lrrrrr}",
    "\\toprule",
    "Series & $N$ & Mean & SD & Min & Max \\\\",
    "\\midrule",
    body,
    "\\bottomrule",
    "\\end{tabular}",
    "\\end{table}",
  ].join("\n");
}

export function buildStatsWordThreeLineHtml(rows: StatSummaryRow[], rangeLabel: string): string {
  const trs = rows
    .map(
      (r) =>
        `<tr><td style="text-align:left;padding:4px 8px;">${escapeHtml(r.name)}</td><td style="text-align:right;padding:4px 8px;">${r.count}</td><td style="text-align:right;padding:4px 8px;">${r.mean.toFixed(4)}</td><td style="text-align:right;padding:4px 8px;">${r.sd.toFixed(4)}</td><td style="text-align:right;padding:4px 8px;">${r.min.toFixed(4)}</td><td style="text-align:right;padding:4px 8px;">${r.max.toFixed(4)}</td></tr>`
    )
    .join("");
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
body{font-family:Arial,"Microsoft YaHei",sans-serif;font-size:10.5pt;color:#0f172a;}
table{border-collapse:collapse;width:100%;border-top:1.5pt solid #000;border-bottom:1.5pt solid #000;}
th{border-bottom:1pt solid #000;padding:5px 8px;font-weight:bold;text-align:right;}
th:first-child{text-align:left;}
</style></head><body><p><b>Table 1.</b> Trajectory statistics (${escapeHtml(rangeLabel)}).</p><table><thead><tr><th>Series</th><th>N</th><th>Mean</th><th>SD</th><th>Min</th><th>Max</th></tr></thead><tbody>${trs}</tbody></table></body></html>`;
}

export function triggerTextDownload(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
