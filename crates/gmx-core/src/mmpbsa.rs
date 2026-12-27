use serde::{Deserialize, Serialize};
use std::path::Path;

use crate::runner::CommandSpec;
use crate::text::{
    read_text_file_bounded, validate_cli_arg, validate_fs_path, MAX_TEXT_READ_BYTES,
};
use crate::CoreError;

fn default_ff_preset() -> String {
    "gromacs_tpr_native".to_string()
}

fn default_temperature() -> f64 {
    298.15
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MmpbsaConfig {
    pub startframe: usize,
    pub endframe: usize,
    pub interval: usize,
    pub enable_gb: bool,
    pub igb: u8,
    pub saltcon: f64,
    pub enable_pb: bool,
    pub istrng: f64,
    pub enable_decomp: bool,
    pub enable_ie: bool,
    #[serde(default = "default_ff_preset")]
    pub ff_preset: String,
    #[serde(default = "default_temperature")]
    pub temperature: f64,
    #[serde(default)]
    pub sys_name: Option<String>,
}

impl Default for MmpbsaConfig {
    fn default() -> Self {
        Self {
            startframe: 1,
            endframe: 100,
            interval: 1,
            enable_gb: true,
            igb: 5,
            saltcon: 0.15,
            enable_pb: false,
            istrng: 0.15,
            enable_decomp: false,
            enable_ie: false,
            ff_preset: default_ff_preset(),
            temperature: default_temperature(),
            sys_name: None,
        }
    }
}

pub fn build_mmpbsa_in(cfg: &MmpbsaConfig) -> String {
    let clean_name: String = cfg
        .sys_name
        .as_deref()
        .unwrap_or("DynaMol-Studio-MMPBSA")
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.'))
        .take(48)
        .collect();
    let sys_name = if clean_name.is_empty() {
        "DynaMol-Studio-MMPBSA"
    } else {
        clean_name.as_str()
    };
    let temp = if cfg.temperature.is_finite() && cfg.temperature > 10.0 {
        cfg.temperature
    } else {
        298.15
    };

    let mut lines = vec![
        "&general".to_string(),
        format!("sys_name=\"{sys_name}\","),
        format!("startframe={},", cfg.startframe.max(1)),
        format!("endframe={},", cfg.endframe.max(cfg.startframe.max(1))),
        format!("interval={},", cfg.interval.max(1)),
        format!("temperature={temp:.2},"),
    ];

    match cfg.ff_preset.trim() {
        "amber_ff14sb_gaff2" => {
            lines.push("forcefields=\"leaprc.protein.ff14SB,leaprc.gaff2\",".to_string());
        }
        "charmm36" => {
            lines.push("forcefields=\"leaprc.charmm36\",".to_string());
        }
        "legacy_ff99sb" => {
            lines.push("forcefields=\"oldff/leaprc.ff99SB,leaprc.gaff\",".to_string());
        }
        _ => {
            // gromacs_tpr_native: omit `forcefields=` so gmx_MMPBSA converts native GROMACS .tpr + -cp topol.top directly
        }
    }
    lines.push("/".to_string());

    if cfg.enable_gb {
        lines.extend([
            "&gb".to_string(),
            format!("igb={}, saltcon={:.3},", cfg.igb, cfg.saltcon),
            "/".to_string(),
        ]);
    }
    if cfg.enable_pb {
        lines.extend([
            "&pb".to_string(),
            format!("istrng={:.3}, fillratio=4.0,", cfg.istrng),
            "/".to_string(),
        ]);
    }
    if cfg.enable_ie {
        lines.extend([
            "&ie".to_string(),
            "ie_segment=25,".to_string(),
            "/".to_string(),
        ]);
    }
    if cfg.enable_decomp {
        lines.extend([
            "&decomp".to_string(),
            "idecomp=2, dec_verbose=0,".to_string(),
            "/".to_string(),
        ]);
    }

    lines.join("\n") + "\n"
}

#[allow(clippy::too_many_arguments)]
pub fn build_mmpbsa_run_command(
    exe: &str,
    input_in: &str,
    tpr: &str,
    xtc: &str,
    ndx: &str,
    top: Option<&str>,
    receptor_group: usize,
    ligand_group: usize,
    output_dat: &str,
    ff_preset: Option<&str>,
) -> Result<CommandSpec, CoreError> {
    let bin = if exe.trim().is_empty() {
        "gmx_MMPBSA"
    } else {
        exe.trim()
    };
    validate_cli_arg(bin, "mmpbsa_exe")?;
    validate_cli_arg(input_in, "input_in")?;
    validate_cli_arg(tpr, "tpr")?;
    validate_cli_arg(xtc, "xtc")?;
    validate_cli_arg(ndx, "ndx")?;
    validate_cli_arg(output_dat, "output_dat")?;

    let clean_top = top.map(str::trim).filter(|s| !s.is_empty());
    let mode = ff_preset.unwrap_or("gromacs_tpr_native").trim();
    if mode == "gromacs_tpr_native" && clean_top.is_none() {
        return Err(CoreError::Validation(
            "原生 GROMACS TPR 模式 (gromacs_tpr_native) 必须提供非空 -cp 拓扑文件（如 topol.top），否则 gmx_MMPBSA 无法完成拓扑转换；若无 .top 文件请切换至 Amber/CHARMM 力场预设模式。".into(),
        ));
    }

    let mut args = vec![
        "-O".into(),
        "-i".into(),
        input_in.to_string(),
        "-cs".into(),
        tpr.to_string(),
        "-ct".into(),
        xtc.to_string(),
        "-ci".into(),
        ndx.to_string(),
        "-cg".into(),
        receptor_group.to_string(),
        ligand_group.to_string(),
    ];
    if let Some(t) = clean_top {
        validate_cli_arg(t, "top")?;
        args.push("-cp".into());
        args.push(t.to_string());
    }
    args.push("-o".into());
    args.push(output_dat.to_string());
    args.push("-nogui".into());

    Ok(CommandSpec::new(
        bin,
        args,
        &format!("gmx_MMPBSA 结合自由能计算 ({xtc} -> {output_dat})"),
    ))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MmpbsaEnergyTerm {
    pub component: String,
    pub average: f64,
    pub sd_prop: Option<f64>,
    pub sd: f64,
    pub sem: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MmpbsaResultSummary {
    pub source_path: String,
    pub terms: Vec<MmpbsaEnergyTerm>,
    pub delta_g_gas: Option<f64>,
    pub delta_g_solv: Option<f64>,
    pub delta_total: Option<f64>,
    pub delta_total_sem: Option<f64>,
}

pub fn parse_mmpbsa_results_dat(path: &Path) -> Result<MmpbsaResultSummary, CoreError> {
    validate_fs_path(path)?;
    if !path.is_file() {
        return Err(CoreError::Validation(format!(
            "MM-PBSA 结果文件不存在: {}",
            path.display()
        )));
    }
    let text = read_text_file_bounded(path, MAX_TEXT_READ_BYTES)?;
    parse_mmpbsa_results_text(&text, &path.display().to_string())
}

pub fn parse_mmpbsa_results_text(
    text: &str,
    source_label: &str,
) -> Result<MmpbsaResultSummary, CoreError> {
    let mut in_delta_section = !text.contains("Delta (Complex - Receptor - Ligand)");
    let mut terms = Vec::new();
    let mut delta_g_gas = None;
    let mut delta_g_solv = None;
    let mut delta_total = None;
    let mut delta_total_sem = None;

    for raw_line in text.lines() {
        let line = raw_line.trim();
        if line.contains("Delta (Complex - Receptor - Ligand)") {
            in_delta_section = true;
            continue;
        }
        if !in_delta_section || line.is_empty() || line.starts_with('-') || line.starts_with('|') {
            continue;
        }
        if line.starts_with("Poisson Boltzmann")
            || line.starts_with("Generalized Born")
            || line.starts_with("Differences (Complex")
        {
            continue;
        }
        let tokens: Vec<&str> = line.split_whitespace().collect();
        if tokens.len() < 4 {
            continue;
        }
        // Parse trailing 3 or 4 floats; leading token(s) form component label (e.g. "ΔTOTAL" or "DELTA TOTAL")
        let mut nums: Vec<f64> = Vec::new();
        let mut label_end = tokens.len();
        for idx in (1..tokens.len()).rev() {
            if let Ok(v) = tokens[idx].parse::<f64>() {
                if v.is_finite() {
                    nums.push(v);
                    label_end = idx;
                    if nums.len() == 4 {
                        break;
                    }
                    continue;
                }
            }
            break;
        }
        if nums.len() < 3 || label_end == 0 {
            continue;
        }
        nums.reverse();
        let label = tokens[..label_end].join(" ");
        let (average, sd_prop, sd, sem) = if nums.len() == 4 {
            (nums[0], Some(nums[1]), nums[2], nums[3])
        } else {
            (nums[0], None, nums[1], nums[2])
        };

        let norm = label
            .trim_start_matches('Δ')
            .trim_start_matches("DELTA")
            .trim()
            .to_ascii_uppercase();
        if norm == "GGAS" || norm == "G GAS" {
            delta_g_gas = Some(average);
        } else if norm == "GSOLV" || norm == "G SOLV" {
            delta_g_solv = Some(average);
        } else if norm == "TOTAL" {
            delta_total = Some(average);
            delta_total_sem = Some(sem);
        }

        terms.push(MmpbsaEnergyTerm {
            component: label,
            average,
            sd_prop,
            sd,
            sem,
        });
    }

    if terms.is_empty() {
        return Err(CoreError::Validation(
            "未在结果文件中解析到有效的 MM-PBSA 自由能分项".into(),
        ));
    }

    Ok(MmpbsaResultSummary {
        source_path: source_label.to_string(),
        terms,
        delta_g_gas,
        delta_g_solv,
        delta_total,
        delta_total_sem,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_mmpbsa_uses_native_tpr_without_legacy_ff99sb_and_parses_results() {
        let cfg = MmpbsaConfig::default();
        let inp = build_mmpbsa_in(&cfg);
        assert!(!inp.contains("oldff/leaprc.ff99SB"));
        assert!(inp.contains("temperature=298.15,"));

        let sample = "\
| Run on Demo
|Delta (Complex - Receptor - Ligand):
Energy Component            Average              SD(Prop.)         SD               SEM
-------------------------------------------------------------------------------
ΔVDWAALS                     -34.82                0.45           1.92             0.39
ΔEEL                         -18.64                0.62           2.41             0.49
ΔGGAS                        -53.46                0.77           2.98             0.61
ΔGSOLV                        19.77                0.52           1.88             0.38
ΔTOTAL                       -33.69                0.93           3.12             0.64
";
        let parsed = parse_mmpbsa_results_text(sample, "FINAL_RESULTS_MMPBSA.dat").unwrap();
        assert_eq!(parsed.terms.len(), 5);
        assert_eq!(parsed.delta_total, Some(-33.69));
        assert_eq!(parsed.delta_total_sem, Some(0.64));

        // Native TPR mode requires -cp topol.top; leaprc preset allows omitting -cp
        assert!(build_mmpbsa_run_command(
            "gmx_MMPBSA",
            "mmpbsa.in",
            "md.tpr",
            "md.xtc",
            "index.ndx",
            None,
            1,
            13,
            "FINAL_RESULTS_MMPBSA.dat",
            Some("gromacs_tpr_native"),
        )
        .is_err());
        assert!(build_mmpbsa_run_command(
            "gmx_MMPBSA",
            "mmpbsa.in",
            "md.tpr",
            "md.xtc",
            "index.ndx",
            Some("topol.top"),
            1,
            13,
            "FINAL_RESULTS_MMPBSA.dat",
            Some("gromacs_tpr_native"),
        )
        .is_ok());
        assert!(build_mmpbsa_run_command(
            "gmx_MMPBSA",
            "mmpbsa.in",
            "md.tpr",
            "md.xtc",
            "index.ndx",
            None,
            1,
            13,
            "FINAL_RESULTS_MMPBSA.dat",
            Some("amber_ff14sb_gaff2"),
        )
        .is_ok());
    }
}
