use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::Path;

use crate::text::{read_text_file_bounded, MAX_TEXT_READ_BYTES};
use crate::CoreError;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct XvgSeries {
    pub label: String,
    pub points: Vec<[f64; 2]>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct XvgData {
    pub title: String,
    pub x_label: String,
    pub y_label: String,
    pub series: Vec<XvgSeries>,
}

const MAX_XVG_SERIES: usize = 128;
const MAX_XVG_POINTS_RAW: usize = 2_000_000;

/// Downsample a time series to at most `cap` points (minimum budget 100) while
/// preserving both the first and final endpoint so converged final values are never lost.
pub(crate) fn downsample_points(pts: Vec<[f64; 2]>, max_points_per_series: usize) -> Vec<[f64; 2]> {
    let cap = max_points_per_series.max(100);
    if pts.len() <= cap {
        return pts;
    }
    let last_pt = pts.last().copied();
    let step = (pts.len() as f64 / cap as f64).ceil() as usize;
    let mut sampled: Vec<[f64; 2]> = pts.into_iter().step_by(step.max(1)).collect();
    if let Some(last) = last_pt {
        if sampled.last().copied() != Some(last) {
            if sampled.len() >= cap {
                if let Some(slot) = sampled.last_mut() {
                    *slot = last;
                }
            } else {
                sampled.push(last);
            }
        }
    }
    sampled
}

/// Format raw CSV/code headers into clean `ecofig.style.v1` typographic labels (zero ugly code underscores).
pub fn format_scientific_axis_label(raw: &str) -> String {
    let trimmed = raw.trim().trim_matches('"');
    let lower = trimmed.to_ascii_lowercase();
    match lower.as_str() {
        "z" | "z_nm" => "z (nm)".into(),
        "r" | "r_nm" | "dist_nm" => "r (nm)".into(),
        "time_ps" | "t_ps" => "Time (ps)".into(),
        "time_ns" | "t_ns" => "Time (ns)".into(),
        "rho" | "rho_z" | "total_rho" => "ρ(z) (nm⁻³)".into(),
        "g_r" | "rdf" | "g(r)" => "g(r)".into(),
        "p2" | "herman_p2" => "Herman P₂".into(),
        "domain_purity" | "phase_purity" => "Phase Purity".into(),
        "tof_current" | "tof_photocurrent" | "photocurrent" => "ToF Photocurrent (a.u.)".into(),
        "mobility" | "mu_cm2_vs" | "kpm_tlt_mobility" => "μ (cm² V⁻¹ s⁻¹)".into(),
        "field_v_cm" | "sqrt_e" => "E¹ᐟ² ((V cm⁻¹)¹ᐟ²)".into(),
        "delta_e_tot" | "delta_e" => "ΔE (kJ mol⁻¹)".into(),
        _ => {
            if lower.ends_with("_rho") {
                let prefix = &trimmed[..trimmed.len().saturating_sub(4)];
                format!("{prefix} ρ(z)")
            } else if lower.starts_with("g_r_") {
                let suffix = &trimmed[4..];
                format!("g(r) {}", suffix.replace('_', "–"))
            } else if lower.starts_with("mu_") {
                let suffix = &trimmed[3..];
                format!("μ ({})", suffix.replace('_', " "))
            } else {
                trimmed.replace('_', " ")
            }
        }
    }
}

/// 解析 DynaMol analyze / transport 导出的标准 CSV 图表文件为统一 XvgData
pub fn parse_csv_as_xvg(path: &Path, max_points_per_series: usize) -> Result<XvgData, CoreError> {
    let raw = read_text_file_bounded(path, MAX_TEXT_READ_BYTES)?;
    let stem = path
        .file_stem()
        .and_then(|n| n.to_str())
        .unwrap_or("OPV Analysis");
    let title = format_scientific_axis_label(stem);

    let mut header_cols: Vec<String> = Vec::new();
    let mut cols: Vec<Vec<[f64; 2]>> = Vec::new();

    for line in raw.lines() {
        let t = line.trim();
        if t.is_empty() || t.starts_with('#') {
            continue;
        }
        let tokens: Vec<&str> = t.split(',').map(str::trim).collect();
        if tokens.len() < 2 {
            continue;
        }
        if header_cols.is_empty() && tokens[0].parse::<f64>().is_err() {
            header_cols = tokens
                .iter()
                .map(|s| format_scientific_axis_label(s))
                .collect();
            continue;
        }
        let Ok(x) = tokens[0].parse::<f64>() else {
            continue;
        };
        if !x.is_finite() {
            continue;
        }
        for (idx, tok) in tokens[1..].iter().take(MAX_XVG_SERIES).enumerate() {
            if let Ok(y) = tok.parse::<f64>() {
                if y.is_finite() {
                    while cols.len() <= idx {
                        cols.push(Vec::new());
                    }
                    if cols[idx].len() < MAX_XVG_POINTS_RAW {
                        cols[idx].push([x, y]);
                    }
                }
            }
        }
    }

    let x_label = header_cols
        .first()
        .cloned()
        .unwrap_or_else(|| "X".to_string());
    let y_label = if header_cols.len() == 2 {
        header_cols[1].clone()
    } else if stem.to_ascii_lowercase().contains("rho") {
        "ρ(z) (nm⁻³)".into()
    } else if stem.to_ascii_lowercase().contains("rdf") {
        "g(r)".into()
    } else if stem.to_ascii_lowercase().contains("p2") {
        "Herman P₂".into()
    } else if stem.to_ascii_lowercase().contains("tof") {
        "ToF Photocurrent (a.u.)".into()
    } else if stem.to_ascii_lowercase().contains("kpm")
        || stem.to_ascii_lowercase().contains("transport")
    {
        "μ (cm² V⁻¹ s⁻¹)".into()
    } else {
        "Observable".into()
    };

    let series = cols
        .into_iter()
        .enumerate()
        .map(|(i, pts)| {
            let sampled = downsample_points(pts, max_points_per_series);
            let label = header_cols
                .get(i + 1)
                .cloned()
                .unwrap_or_else(|| format!("Series {}", i + 1));
            XvgSeries {
                label,
                points: sampled,
            }
        })
        .collect();

    Ok(XvgData {
        title,
        x_label,
        y_label,
        series,
    })
}

/// 解析 GROMACS .xvg / 二进制 .edr 或 DynaMol OPV .csv 图表文件（支持 @ title / xaxis / yaxis / sN legend，兼容 UTF-16/UTF-8 BOM）
pub fn parse_xvg_file(path: &Path, max_points_per_series: usize) -> Result<XvgData, CoreError> {
    if path
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("csv"))
    {
        return parse_csv_as_xvg(path, max_points_per_series);
    }
    if path
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| e.eq_ignore_ascii_case("edr"))
    {
        return crate::edr::parse_edr_file(path, max_points_per_series);
    }
    let raw = read_text_file_bounded(path, MAX_TEXT_READ_BYTES)?;
    let mut title = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("XVG Plot")
        .to_string();
    let mut x_label = "Time (ps)".to_string();
    let mut y_label = "Value".to_string();
    let mut legends: BTreeMap<usize, String> = BTreeMap::new();
    let mut cols: Vec<Vec<[f64; 2]>> = Vec::new();

    for line in raw.lines() {
        let t = line.trim();
        if t.is_empty() || t.starts_with('#') {
            continue;
        }
        if t.starts_with('@') {
            let body = t.trim_start_matches('@').trim();
            if is_grace_directive(body, "title") {
                if let Some(val) = extract_quoted(body, "title") {
                    title = val;
                }
            } else if is_grace_directive(body, "xaxis") && body.contains("label") {
                if let Some(val) = extract_quoted(body, "label") {
                    x_label = val;
                }
            } else if is_grace_directive(body, "yaxis") && body.contains("label") {
                if let Some(val) = extract_quoted(body, "label") {
                    y_label = val;
                }
            } else if let Some((series_idx, val)) = parse_grace_series_legend(body) {
                if series_idx < MAX_XVG_SERIES {
                    legends.insert(series_idx, val);
                }
            }
            continue;
        }

        let mut tokens = t.split_whitespace();
        let Some(x_tok) = tokens.next() else {
            continue;
        };
        let Ok(x) = x_tok.parse::<f64>() else {
            continue;
        };
        if !x.is_finite() {
            continue;
        }
        for (idx, tok) in tokens.take(MAX_XVG_SERIES).enumerate() {
            if let Ok(y) = tok.parse::<f64>() {
                if y.is_finite() {
                    while cols.len() <= idx {
                        cols.push(Vec::new());
                    }
                    if cols[idx].len() < MAX_XVG_POINTS_RAW {
                        cols[idx].push([x, y]);
                    }
                }
            }
        }
    }

    let series = cols
        .into_iter()
        .enumerate()
        .map(|(i, pts)| {
            let sampled = downsample_points(pts, max_points_per_series);
            let label = legends
                .get(&i)
                .cloned()
                .unwrap_or_else(|| format!("Series {}", i + 1));
            XvgSeries {
                label,
                points: sampled,
            }
        })
        .collect();

    Ok(XvgData {
        title,
        x_label,
        y_label,
        series,
    })
}

fn is_grace_directive(body: &str, keyword: &str) -> bool {
    let Some(rest) = body.strip_prefix(keyword) else {
        return false;
    };
    rest.is_empty() || rest.starts_with(char::is_whitespace) || rest.starts_with('"')
}

fn parse_grace_series_legend(body: &str) -> Option<(usize, String)> {
    let mut parts = body.split_whitespace();
    let head = parts.next()?;
    let idx_str = head.strip_prefix('s')?;
    if idx_str.is_empty() || !idx_str.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    let idx = idx_str.parse::<usize>().ok()?;
    let next_kw = parts.next()?;
    if next_kw != "legend" {
        return None;
    }
    let val = extract_quoted(body, "legend")?;
    Some((idx, val))
}

fn extract_quoted(line: &str, keyword: &str) -> Option<String> {
    let idx = line.find(keyword)?;
    let rest = &line[idx + keyword.len()..];
    let first_q = rest.find('"')?;
    let after = &rest[first_q + 1..];
    let second_q = after.find('"')?;
    Some(after[..second_q].to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn parses_xvg_headers_and_series() {
        let dir = std::env::temp_dir().join("gmx_studio_xvg_test");
        let _ = fs::create_dir_all(&dir);
        let p = dir.join("rmsd.xvg");
        let content = r#"
# comment
@    title "Backbone RMSD"
@    xaxis  label "Time (ns)"
@    yaxis  label "RMSD (nm)"
@ s0 legend "Run 1"
0.0   0.05
1.0   0.18
2.0   0.22
"#;
        fs::write(&p, content).unwrap();
        let data = parse_xvg_file(&p, 1000).unwrap();
        assert_eq!(data.title, "Backbone RMSD");
        assert_eq!(data.x_label, "Time (ns)");
        assert_eq!(data.y_label, "RMSD (nm)");
        assert_eq!(data.series.len(), 1);
        assert_eq!(data.series[0].label, "Run 1");
        assert_eq!(data.series[0].points.len(), 3);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn parses_dynamol_opv_csv_with_ecofig_typographic_labels() {
        let dir = std::env::temp_dir().join(format!("gmx_studio_csv_test_{}", std::process::id()));
        let _ = fs::create_dir_all(&dir);
        let p = dir.join("rho_z.csv");
        let csv = "z_nm,PM6_rho,BTP_rho\n0.5,12.4,8.1\n1.0,15.2,11.9\n";
        fs::write(&p, csv).unwrap();
        let data = parse_xvg_file(&p, 1000).unwrap();
        assert_eq!(data.x_label, "z (nm)");
        assert_eq!(data.y_label, "ρ(z) (nm⁻³)");
        assert_eq!(data.series.len(), 2);
        assert_eq!(data.series[0].label, "PM6 ρ(z)");
        let _ = fs::remove_dir_all(&dir);
    }
}
