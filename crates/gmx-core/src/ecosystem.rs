use chrono::Utc;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Component, Path, PathBuf};

use crate::runner::CommandSpec;
use crate::text::{
    read_text_file_bounded, validate_cli_arg, validate_engine_executable_path, validate_fs_path,
    MAX_TEXT_READ_BYTES,
};
use crate::validation::validate_maxwarn;
use crate::CoreError;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum MdEngineKind {
    #[default]
    Gromacs,
    Dynamol,
}

impl MdEngineKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Gromacs => "gromacs",
            Self::Dynamol => "dynamol",
        }
    }

    pub fn parse_opt(raw: Option<&str>) -> Result<Self, CoreError> {
        match raw
            .unwrap_or("gromacs")
            .trim()
            .to_ascii_lowercase()
            .as_str()
        {
            "" | "gromacs" | "gmx" => Ok(Self::Gromacs),
            "dynamol" => Ok(Self::Dynamol),
            other => Err(CoreError::Validation(format!(
                "不支持的动力学引擎类型: {other}（仅允许 gromacs 或 dynamol）"
            ))),
        }
    }
}

// ── Contract 2: `dynamol.run_bundle.v1` ─────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DynamolRunBundle {
    pub schema: String,
    pub engine: String,
    pub title: String,
    pub structure_gro: String,
    pub topology_top: String,
    pub itp_dir: String,
    pub mdp_file: String,
    pub workflow_file: Option<String>,
    pub telemetry_jsonl: String,
    pub trajectory_out: String,
    pub molnova_scene: String,
    pub created_at_utc: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DynamolAnnealSegment {
    pub temp_start_k: f64,
    pub temp_end_k: f64,
    pub steps: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DynamolStageSpec {
    pub name: String,
    pub kind: String, // "minimize" | "nvt" | "npt" | "evaporation" | "annealing"
    #[serde(skip_serializing_if = "Option::is_none")]
    pub steps: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dt_ps: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub temp_k: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub temp_end_k: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pressure_bar: Option<f64>,
    #[serde(default)]
    pub semiisotropic: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub evap_z: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub evap_every: Option<u64>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub evap_templates: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub segments: Vec<DynamolAnnealSegment>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DynamolWorkflowPlan {
    pub name: String,
    pub gro: String,
    pub top: String,
    pub work_dir: String,
    pub device: String,
    pub fast: bool,
    pub enable_3dc: bool,
    pub enable_walls: bool,
    pub traj_format: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mdp: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub constraints: Option<String>,
    pub stages: Vec<DynamolStageSpec>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RunBundleExportRequest {
    pub engine: MdEngineKind,
    pub title: String,
    pub structure_gro: String,
    pub topology_top: String,
    pub mdp_file: String,
    pub device: String,
    pub temp_k: f64,
    pub pressure_bar: f64,
    pub nsteps: u64,
    pub dt_ps: f64,
    pub evap_z: Option<f64>,
    pub evap_every: Option<u64>,
    pub evap_templates: Vec<String>,
    pub include_workflow: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RunBundleSummary {
    pub bundle_dir: String,
    pub bundle_json_path: String,
    pub provenance_json_path: String,
    pub workflow_json_path: Option<String>,
    pub included_itps: Vec<String>,
    pub bundle: DynamolRunBundle,
}

fn validate_simple_rel_filename(name: &str, label: &str) -> Result<String, CoreError> {
    let clean = name.trim();
    validate_cli_arg(clean, label)?;
    if clean.is_empty() || clean.starts_with('-') {
        return Err(CoreError::Validation(format!("{label} 文件名无效")));
    }
    let p = Path::new(clean);
    if p.is_absolute()
        || clean.contains(':')
        || p.components()
            .any(|c| matches!(c, Component::ParentDir | Component::Prefix(_)))
    {
        return Err(CoreError::Validation(format!(
            "{label} 必须为相对路径且禁止包含盘符或 '..': {clean}"
        )));
    }
    Ok(clean.replace('\\', "/"))
}

/// Verify all `#include "..."` directives in `.top` use relative portable paths (zero drive letters).
pub fn validate_portable_topology_includes(top_content: &str) -> Result<Vec<String>, CoreError> {
    let mut includes = Vec::new();
    for (idx, line) in top_content.lines().enumerate() {
        let trimmed = line.trim();
        if !trimmed.starts_with("#include") {
            continue;
        }
        let rest = trimmed.trim_start_matches("#include").trim();
        let target = if let Some(stripped) = rest.strip_prefix('"') {
            stripped.split('"').next().unwrap_or("")
        } else if let Some(stripped) = rest.strip_prefix('<') {
            stripped.split('>').next().unwrap_or("")
        } else {
            ""
        };
        if target.is_empty() {
            continue;
        }
        let has_drive = target.len() >= 2
            && target.as_bytes()[0].is_ascii_alphabetic()
            && target.as_bytes()[1] == b':';
        if has_drive || target.starts_with('/') || target.starts_with('\\') || target.contains("..")
        {
            return Err(CoreError::Validation(format!(
                "拓扑文件第 {} 行 #include 包含非可移植绝对路径或穿越段 ({target})，违反 dynamol.run_bundle.v1 零盘符契约",
                idx + 1
            )));
        }
        includes.push(target.replace('\\', "/"));
    }
    Ok(includes)
}

pub fn export_dynamol_run_bundle(
    work_dir: &Path,
    req: &RunBundleExportRequest,
) -> Result<RunBundleSummary, CoreError> {
    validate_fs_path(work_dir)?;
    let gro = validate_simple_rel_filename(&req.structure_gro, "structure_gro")?;
    let top = validate_simple_rel_filename(&req.topology_top, "topology_top")?;
    let mdp = validate_simple_rel_filename(&req.mdp_file, "mdp_file")?;

    fs::create_dir_all(work_dir)?;
    fs::create_dir_all(work_dir.join("itp"))?;
    fs::create_dir_all(work_dir.join("outputs"))?;

    let top_path = work_dir.join(&top);
    let included_itps = if top_path.is_file() {
        let top_raw = read_text_file_bounded(&top_path, MAX_TEXT_READ_BYTES)?;
        validate_portable_topology_includes(&top_raw)?
    } else {
        Vec::new()
    };

    let traj_out = if req.evap_z.is_some() || req.engine == MdEngineKind::Dynamol {
        "outputs/traj.dmtj".to_string()
    } else {
        "outputs/traj.xtc".to_string()
    };

    let workflow_rel = if req.include_workflow {
        let mut stages = vec![
            DynamolStageSpec {
                name: "01_minimize".into(),
                kind: "minimize".into(),
                steps: Some(5000),
                dt_ps: None,
                temp_k: None,
                temp_end_k: None,
                pressure_bar: None,
                semiisotropic: false,
                evap_z: None,
                evap_every: None,
                evap_templates: Vec::new(),
                segments: Vec::new(),
            },
            DynamolStageSpec {
                name: "02_nvt_heat".into(),
                kind: "nvt".into(),
                steps: Some(25_000),
                dt_ps: Some(req.dt_ps),
                temp_k: Some(req.temp_k),
                temp_end_k: None,
                pressure_bar: None,
                semiisotropic: false,
                evap_z: None,
                evap_every: None,
                evap_templates: Vec::new(),
                segments: Vec::new(),
            },
            DynamolStageSpec {
                name: "03_npt_equil".into(),
                kind: "npt".into(),
                steps: Some(req.nsteps),
                dt_ps: Some(req.dt_ps),
                temp_k: Some(req.temp_k),
                temp_end_k: None,
                pressure_bar: Some(req.pressure_bar),
                semiisotropic: true,
                evap_z: None,
                evap_every: None,
                evap_templates: Vec::new(),
                segments: Vec::new(),
            },
        ];
        if let Some(ez) = req.evap_z {
            stages.push(DynamolStageSpec {
                name: "04_insitu_evaporation".into(),
                kind: "evaporation".into(),
                steps: Some(req.nsteps),
                dt_ps: Some(req.dt_ps),
                temp_k: Some(req.temp_k),
                temp_end_k: None,
                pressure_bar: Some(req.pressure_bar),
                semiisotropic: true,
                evap_z: Some(ez),
                evap_every: Some(req.evap_every.unwrap_or(500)),
                evap_templates: req.evap_templates.clone(),
                segments: Vec::new(),
            });
        }
        let wf = DynamolWorkflowPlan {
            name: if req.title.trim().is_empty() {
                "opv_blend_workflow".into()
            } else {
                req.title.trim().to_string()
            },
            gro: gro.clone(),
            top: top.clone(),
            work_dir: ".".into(),
            device: if req.device.trim().is_empty() {
                "cuda".into()
            } else {
                req.device.trim().to_ascii_lowercase()
            },
            fast: true,
            enable_3dc: req.evap_z.is_some(),
            enable_walls: req.evap_z.is_some(),
            traj_format: if req.evap_z.is_some() {
                "dmtj".into()
            } else {
                "xtc".into()
            },
            mdp: Some(mdp.clone()),
            constraints: Some("h-bonds".into()),
            stages,
        };
        let wf_path = work_dir.join("workflow.json");
        fs::write(&wf_path, serde_json::to_string_pretty(&wf)?)?;
        Some("workflow.json".to_string())
    } else {
        None
    };

    let bundle = DynamolRunBundle {
        schema: "dynamol.run_bundle.v1".into(),
        engine: req.engine.as_str().into(),
        title: if req.title.trim().is_empty() {
            "OPV MD Run Bundle".into()
        } else {
            req.title.trim().to_string()
        },
        structure_gro: gro,
        topology_top: top,
        itp_dir: "itp".into(),
        mdp_file: mdp,
        workflow_file: workflow_rel.clone(),
        telemetry_jsonl: "outputs/telemetry.jsonl".into(),
        trajectory_out: traj_out,
        molnova_scene: "outputs/molnova_scene.json".into(),
        created_at_utc: Utc::now().to_rfc3339(),
    };

    let bundle_json_path = work_dir.join("bundle.json");
    fs::write(&bundle_json_path, serde_json::to_string_pretty(&bundle)?)?;

    let (prov_path, _) = write_molforge_provenance(
        work_dir,
        &bundle.structure_gro,
        &bundle.topology_top,
        &bundle.mdp_file,
        None,
    )?;

    Ok(RunBundleSummary {
        bundle_dir: work_dir.display().to_string(),
        bundle_json_path: bundle_json_path.display().to_string(),
        provenance_json_path: prov_path.display().to_string(),
        workflow_json_path: workflow_rel.map(|f| work_dir.join(f).display().to_string()),
        included_itps,
        bundle,
    })
}

pub fn inspect_dynamol_run_bundle(work_dir: &Path) -> Result<Option<DynamolRunBundle>, CoreError> {
    validate_fs_path(work_dir)?;
    let p = work_dir.join("bundle.json");
    if !p.is_file() {
        return Ok(None);
    }
    let raw = read_text_file_bounded(&p, MAX_TEXT_READ_BYTES)?;
    let val: serde_json::Value = serde_json::from_str(&raw)?;
    let schema = val
        .get("schema")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    if schema != "dynamol.run_bundle.v1" {
        return Err(CoreError::Validation(format!(
            "未知的 bundle.json schema: {}（期望 dynamol.run_bundle.v1）",
            schema
        )));
    }
    if let Ok(direct) = serde_json::from_value::<DynamolRunBundle>(val.clone()) {
        return Ok(Some(direct));
    }
    // Cross-repo compatibility: also accept MolForge v0.12+ bundle.json schema seamlessly
    let str_or = |keys: &[&str], fallback: &str| -> String {
        for k in keys {
            if let Some(s) = val.get(*k).and_then(|v| v.as_str()) {
                let t = s.trim();
                if !t.is_empty() {
                    return t.to_string();
                }
            }
        }
        fallback.to_string()
    };
    let outputs = val.get("outputs");
    let out_or = |top_key: &str, out_key: &str, fallback: &str| -> String {
        if let Some(s) = val
            .get(top_key)
            .and_then(|v| v.as_str())
            .filter(|s| !s.trim().is_empty())
        {
            return s.trim().to_string();
        }
        if let Some(s) = outputs
            .and_then(|o| o.get(out_key))
            .and_then(|v| v.as_str())
            .filter(|s| !s.trim().is_empty())
        {
            return s.trim().to_string();
        }
        fallback.to_string()
    };
    let itp_raw = str_or(&["itp_dir", "itp"], "itp");
    let itp_dir = if itp_raw.ends_with(".itp") {
        Path::new(&itp_raw)
            .parent()
            .and_then(|pp| pp.to_str())
            .filter(|s| !s.is_empty())
            .unwrap_or("itp")
            .to_string()
    } else {
        itp_raw
    };
    let wf_opt = val
        .get("workflow_file")
        .or_else(|| val.get("workflow"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from);

    Ok(Some(DynamolRunBundle {
        schema,
        engine: str_or(&["engine"], "dynamol"),
        title: str_or(&["title", "molecule_name"], "OPV MD Run Bundle"),
        structure_gro: str_or(&["structure_gro", "structure"], "frame.gro"),
        topology_top: str_or(&["topology_top", "topology"], "system.top"),
        itp_dir,
        mdp_file: str_or(&["mdp_file", "mdp"], "md.mdp"),
        workflow_file: wf_opt,
        telemetry_jsonl: out_or(
            "telemetry_jsonl",
            "telemetry_jsonl",
            "outputs/telemetry.jsonl",
        ),
        trajectory_out: out_or("trajectory_out", "trajectory", "outputs/traj.dmtj"),
        molnova_scene: out_or(
            "molnova_scene",
            "molnova_scene",
            "outputs/molnova_scene.json",
        ),
        created_at_utc: str_or(&["created_at_utc"], "1970-01-01T00:00:00Z"),
    }))
}

// ── Dual-Engine Adapter (`MdEngineAdapter`: GROMACS | DynaMol) ─────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DualEngineRunRequest {
    pub engine: MdEngineKind,
    pub executable: String,
    pub gro: String,
    pub top: String,
    pub mdp: String,
    pub deffnm: String,
    pub is_em: bool,
    pub maxwarn: Option<i32>,
    pub device: String, // "cuda" | "cpu"
    pub ntomp: usize,
    pub use_gpu_resident: bool,
    pub enable_cuda_graph: bool,
    pub evap_z: Option<f64>,
    pub evap_every: Option<u64>,
    pub evap_templates: Vec<String>,
    pub use_workflow_json: Option<String>,
    pub emit_telemetry_jsonl: bool,
}

pub fn build_dual_engine_md_commands(
    req: &DualEngineRunRequest,
    work_dir: Option<&Path>,
) -> Result<Vec<CommandSpec>, CoreError> {
    let exe = req.executable.trim();
    validate_engine_executable_path(req.engine.as_str(), exe, work_dir)?;
    let gro = validate_simple_rel_filename(&req.gro, "gro")?;
    let top = validate_simple_rel_filename(&req.top, "top")?;
    let mdp = validate_simple_rel_filename(&req.mdp, "mdp")?;
    let deffnm = validate_simple_rel_filename(&req.deffnm, "deffnm")?;

    match req.engine {
        MdEngineKind::Gromacs => {
            let mw = validate_maxwarn(req.maxwarn)?;
            let tpr = format!("{deffnm}.tpr");
            let grompp = CommandSpec::new(
                exe,
                vec![
                    "grompp".into(),
                    "-f".into(),
                    mdp,
                    "-c".into(),
                    gro,
                    "-p".into(),
                    top,
                    "-o".into(),
                    tpr,
                    "-maxwarn".into(),
                    mw.to_string(),
                ],
                &format!("GROMACS grompp ({deffnm}.tpr, -maxwarn {mw})"),
            );

            let threads = req.ntomp.clamp(1, 64).to_string();
            let mut md_args = vec![
                "mdrun".into(),
                "-deffnm".into(),
                deffnm.clone(),
                "-ntmpi".into(),
                "1".into(),
                "-ntomp".into(),
                threads,
                "-pin".into(),
                "on".into(),
            ];
            if req.use_gpu_resident {
                if req.is_em {
                    // EM safety rule: EM does NOT support GPU PME or GPU update
                    md_args.extend([
                        "-gpu_id".into(),
                        "0".into(),
                        "-nb".into(),
                        "gpu".into(),
                        "-pme".into(),
                        "cpu".into(),
                        "-bonded".into(),
                        "gpu".into(),
                        "-update".into(),
                        "cpu".into(),
                    ]);
                } else {
                    md_args.extend([
                        "-gpu_id".into(),
                        "0".into(),
                        "-nb".into(),
                        "gpu".into(),
                        "-pme".into(),
                        "gpu".into(),
                        "-bonded".into(),
                        "gpu".into(),
                        "-update".into(),
                        "gpu".into(),
                    ]);
                }
            }
            let mut mdrun = CommandSpec::new(
                exe,
                md_args,
                &format!(
                    "GROMACS mdrun ({deffnm}{})",
                    if req.use_gpu_resident && !req.is_em {
                        " · 全 GPU 驻留"
                    } else if req.is_em {
                        " · EM 安全卸载"
                    } else {
                        ""
                    }
                ),
            );
            if req.enable_cuda_graph && !req.is_em {
                mdrun = mdrun.with_env("GMX_CUDA_GRAPH", "1");
            }
            Ok(vec![grompp, mdrun])
        }
        MdEngineKind::Dynamol => {
            if let Some(ref wf) = req.use_workflow_json {
                let clean_wf = validate_simple_rel_filename(wf, "workflow_json")?;
                let mut args = vec!["workflow".into(), clean_wf.clone()];
                if req.emit_telemetry_jsonl {
                    args.extend(["--telemetry-jsonl".into(), "outputs/telemetry.jsonl".into()]);
                }
                return Ok(vec![CommandSpec::new(
                    exe,
                    args,
                    &format!("DynaMol 声明式多阶段工作流 ({clean_wf})"),
                )]);
            }

            let device = if req.device.eq_ignore_ascii_case("cpu") {
                "cpu"
            } else {
                "cuda"
            };
            let mut args = vec![
                "run".into(),
                "--gro".into(),
                gro,
                "--top".into(),
                top,
                "--mdp".into(),
                mdp,
                "--device".into(),
                device.into(),
            ];
            if device == "cuda" {
                args.push("--fast".into());
            }
            let traj_ext = if req.evap_z.is_some() { "dmtj" } else { "xtc" };
            args.extend([
                "--traj-out".into(),
                format!("outputs/{deffnm}.{traj_ext}"),
                "--traj-compressed".into(),
                "--gro-out".into(),
                format!("{deffnm}_out.gro"),
                "--checkpoint-out".into(),
                format!("{deffnm}.cpt"),
            ]);
            if let Some(ez) = req.evap_z {
                args.extend([
                    "--3dc".into(),
                    "--z-walls".into(),
                    "--semiisotropic".into(),
                    "--evap-z".into(),
                    format!("{ez:.3}"),
                    "--evap-every".into(),
                    req.evap_every.unwrap_or(500).to_string(),
                    "--top-out".into(),
                    format!("{deffnm}_dried.top"),
                ]);
                if !req.evap_templates.is_empty() {
                    let clean_tmpls: Result<Vec<String>, CoreError> = req
                        .evap_templates
                        .iter()
                        .map(|t| {
                            validate_cli_arg(t, "evap_template")?;
                            Ok(t.trim().to_string())
                        })
                        .collect();
                    args.extend(["--evap-template".into(), clean_tmpls?.join(",")]);
                }
            }
            if req.emit_telemetry_jsonl {
                args.extend(["--telemetry-jsonl".into(), "outputs/telemetry.jsonl".into()]);
            }
            Ok(vec![CommandSpec::new(
                exe,
                args,
                &format!(
                    "DynaMol {} ({deffnm})",
                    if req.evap_z.is_some() {
                        "GPU 原位动态溶剂蒸发 (--evap-z)"
                    } else {
                        "动力学模拟"
                    }
                ),
            )])
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DualEngineAnalysisRequest {
    pub engine: MdEngineKind,
    pub executable: String,
    pub task: String, // "opv_analyze" | "opv_transport" | GROMACS key ("rmsd", "rdf", etc.)
    pub traj_file: String,
    pub top_or_tpr_file: String,
    pub csv_out_dir: String,
    pub kmc_mode: Option<String>,
    pub coupling_json: Option<String>,
}

#[allow(clippy::too_many_arguments)]
pub fn build_dynamol_opv_analysis_command(
    exe: &str,
    task: &str,
    traj_file: &str,
    top_file: &str,
    csv_out_dir: &str,
    kmc_mode: Option<&str>,
    coupling_json: Option<&str>,
    work_dir: Option<&Path>,
) -> Result<CommandSpec, CoreError> {
    validate_engine_executable_path("dynamol", exe, work_dir)?;
    let traj = validate_simple_rel_filename(traj_file, "traj_file")?;
    let top = validate_simple_rel_filename(top_file, "top_file")?;
    let csv_dir = validate_simple_rel_filename(csv_out_dir, "csv_out_dir")?;

    match task {
        "opv_transport" | "transport" => {
            let mode = kmc_mode.unwrap_or("all").trim();
            validate_cli_arg(mode, "kmc_mode")?;
            let mut args = vec![
                "transport".into(),
                traj,
                "--top".into(),
                top,
                "--kmc-mode".into(),
                mode.into(),
                "--csv-dir".into(),
                csv_dir.clone(),
            ];
            if let Some(cj) = coupling_json.filter(|s| !s.trim().is_empty()) {
                let clean_cj = validate_simple_rel_filename(cj, "coupling_json")?;
                args.extend(["--coupling-json".into(), clean_cj]);
            }
            Ok(CommandSpec::new(
                exe,
                args,
                &format!("DynaMol OPV 电荷输运分析 (KPM-TLT / ToF → {csv_dir})"),
            ))
        }
        _ => {
            let args = vec![
                "analyze".into(),
                traj,
                "--top".into(),
                top,
                "--eq-skip".into(),
                "0.2".into(),
                "--csv-dir".into(),
                csv_dir.clone(),
            ];
            Ok(CommandSpec::new(
                exe,
                args,
                &format!("DynaMol OPV 形貌分析 (ρ(z) / π-π RDF / Herman P₂ → {csv_dir})"),
            ))
        }
    }
}

/// Generate a portable Cloud GPU (Colab A100 / H100 `cloud-ops-muse`) unattended supervisor script.
pub fn build_cloud_muse_script(
    job_name: &str,
    gpu_tier: &str,
    commands: &[CommandSpec],
) -> Result<String, CoreError> {
    validate_cli_arg(job_name, "job_name")?;
    validate_cli_arg(gpu_tier, "gpu_tier")?;
    let mut lines = vec![
        "#!/usr/bin/env bash".to_string(),
        format!("# DynaMol-Studio × Cloud-Ops-Muse Unattended Supervisor ({job_name})"),
        format!("# Target Cloud Tier: {gpu_tier} | Schema: dynamol.run_bundle.v1"),
        "set -euo pipefail".to_string(),
        "mkdir -p outputs checkpoints".to_string(),
        "echo \"[MUSE] Starting MD bundle at $(date -u +%Y-%m-%dT%H:%M:%SZ)\"".to_string(),
    ];
    for (idx, spec) in commands.iter().enumerate() {
        let env_prefix = if spec.env.is_empty() {
            String::new()
        } else {
            let pairs: Vec<String> = spec
                .env
                .iter()
                .map(|(k, v)| format!("{k}={}", crate::targets::posix_shell_quote(v)))
                .collect();
            format!("{} ", pairs.join(" "))
        };
        let quoted_prog = crate::targets::posix_shell_quote(&spec.program);
        let quoted_args: Vec<String> = spec
            .args
            .iter()
            .map(|a| crate::targets::posix_shell_quote(a))
            .collect();
        lines.push(format!("# Step {}: {}", idx + 1, spec.description));
        lines.push(format!(
            "{env_prefix}{quoted_prog} {}",
            quoted_args.join(" ")
        ));
    }
    lines.push(
        "sha256sum *.gro *.top outputs/* 2>/dev/null > outputs/SHA256SUMS.txt || true".into(),
    );
    lines.push("echo \"[MUSE] Completed cleanly at $(date -u +%Y-%m-%dT%H:%M:%SZ)\"".into());
    Ok(lines.join("\n") + "\n")
}

// ── Contract 3A: `ecofig.style.v1` ──────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EcofigStyleV1 {
    pub schema: String,
    pub preset: String, // "acs-bold" | "nature-clean" | "transparent-pub" | "cn-thesis"
    pub palette: String, // "okabe-ito" | "classic-br" | "opv-binary" | "opv-ternary"
    pub background: String,
    pub font_family: String,
    pub spine_width_pt: f64,
    pub line_width_pt: f64,
    pub inward_ticks: bool,
    pub show_grid: bool,
    pub width_in: f64,
    pub height_in: f64,
    pub dpi: u32,
}

impl Default for EcofigStyleV1 {
    fn default() -> Self {
        Self {
            schema: "ecofig.style.v1".into(),
            preset: "acs-bold".into(),
            palette: "okabe-ito".into(),
            background: "#FFFFFF".into(),
            font_family: "Arial, Helvetica, \"Times New Roman\", \"Microsoft YaHei\", sans-serif"
                .into(),
            spine_width_pt: 1.25,
            line_width_pt: 2.0,
            inward_ticks: true,
            show_grid: false,
            width_in: 3.25,
            height_in: 2.45,
            dpi: 600,
        }
    }
}

// ── Contract 3B: `molnova.scene.v1` ─────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MolnovaLighting {
    pub style: String,
    pub ao_samples: u32,
    pub ao_ambient: f64,
    pub ao_direct: f64,
    pub shadows: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MolnovaVolumetricCube {
    pub path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color_cube: Option<String>,
    pub isovalue: f64,
    pub colormap: String,
    pub range: [f64; 2],
    pub material: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MolnovaInputs {
    pub structure: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub trajectory: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub topology: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub volumetric_cubes: Vec<MolnovaVolumetricCube>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MolnovaLayer {
    pub selection: String,
    pub style: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub radius_ang: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ball_scale: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bond_radius: Option<f64>,
    pub color_mode: String,
    pub color: String,
    pub material: String,
    pub opacity: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MolnovaSceneV1 {
    pub schema: String,
    pub title: String,
    pub preset: String,
    pub background: String,
    pub projection: String,
    pub resolution: [u32; 2],
    pub dpi: u32,
    pub lighting: MolnovaLighting,
    pub inputs: MolnovaInputs,
    pub layers: Vec<MolnovaLayer>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MolnovaSceneRequest {
    pub title: String,
    pub structure_file: String,
    pub trajectory_file: Option<String>,
    pub topology_file: Option<String>,
    pub donor_resname: Option<String>,
    pub acceptor_resname: Option<String>,
    pub guest_resname: Option<String>,
    pub background: String, // "transparent" | "#FFFFFF"
    pub dpi: u32,
}

pub fn build_molnova_scene(req: &MolnovaSceneRequest) -> Result<MolnovaSceneV1, CoreError> {
    let structure = validate_simple_rel_filename(&req.structure_file, "structure_file")?;
    let trajectory = match req
        .trajectory_file
        .as_deref()
        .filter(|s| !s.trim().is_empty())
    {
        Some(t) => Some(validate_simple_rel_filename(t, "trajectory_file")?),
        None => None,
    };
    let topology = match req
        .topology_file
        .as_deref()
        .filter(|s| !s.trim().is_empty())
    {
        Some(tp) => Some(validate_simple_rel_filename(tp, "topology_file")?),
        None => None,
    };

    let mut layers = Vec::new();
    let donor = req.donor_resname.as_deref().unwrap_or("PM6").trim();
    if !donor.is_empty() {
        validate_cli_arg(donor, "donor_resname")?;
        layers.push(MolnovaLayer {
            selection: format!("resname {donor}"),
            style: "licorice".into(),
            radius_ang: Some(0.16),
            ball_scale: None,
            bond_radius: None,
            color_mode: "uniform".into(),
            color: "#0072B2".into(), // Okabe-Ito Blue
            material: "ao_chalky".into(),
            opacity: 0.88,
        });
    }
    let acceptor = req.acceptor_resname.as_deref().unwrap_or("BTP").trim();
    if !acceptor.is_empty() {
        validate_cli_arg(acceptor, "acceptor_resname")?;
        layers.push(MolnovaLayer {
            selection: format!("resname {acceptor}"),
            style: "cpk_ball_stick".into(),
            radius_ang: None,
            ball_scale: Some(0.85),
            bond_radius: Some(0.30),
            color_mode: "uniform".into(),
            color: "#D55E00".into(), // Okabe-Ito Vermilion
            material: "ao_chalky".into(),
            opacity: 1.0,
        });
    }
    if let Some(guest) = req
        .guest_resname
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        validate_cli_arg(guest, "guest_resname")?;
        layers.push(MolnovaLayer {
            selection: format!("resname {guest}"),
            style: "cpk_ball_stick".into(),
            radius_ang: None,
            ball_scale: Some(0.82),
            bond_radius: Some(0.28),
            color_mode: "uniform".into(),
            color: "#009E73".into(), // Okabe-Ito Bluish Green
            material: "glossy".into(),
            opacity: 0.95,
        });
    }

    Ok(MolnovaSceneV1 {
        schema: "molnova.scene.v1".into(),
        title: if req.title.trim().is_empty() {
            "OPV Active Layer Morphology & Stacking".into()
        } else {
            req.title.trim().to_string()
        },
        preset: "journal-glossy-cpk".into(),
        background: if req.background.trim().is_empty() {
            "transparent".into()
        } else {
            req.background.trim().to_string()
        },
        projection: "orthographic".into(),
        resolution: [3840, 2160],
        dpi: req.dpi.clamp(150, 1200),
        lighting: MolnovaLighting {
            style: "ao-glossy-tachyon".into(),
            ao_samples: 32,
            ao_ambient: 0.80,
            ao_direct: 0.42,
            shadows: "soft".into(),
        },
        inputs: MolnovaInputs {
            structure,
            trajectory,
            topology,
            volumetric_cubes: Vec::new(),
        },
        layers,
    })
}

pub fn export_molnova_scene_file(
    work_dir: &Path,
    req: &MolnovaSceneRequest,
) -> Result<(PathBuf, MolnovaSceneV1), CoreError> {
    validate_fs_path(work_dir)?;
    let scene = build_molnova_scene(req)?;
    let out_dir = work_dir.join("outputs");
    fs::create_dir_all(&out_dir)?;
    let scene_path = out_dir.join("molnova_scene.json");
    fs::write(&scene_path, serde_json::to_string_pretty(&scene)?)?;
    Ok((scene_path, scene))
}

pub fn build_molnova_command(
    molnova_bin: &str,
    scene_rel_path: &str,
    headless_out_png: Option<&str>,
    work_dir: Option<&Path>,
    dpi: u32,
) -> Result<CommandSpec, CoreError> {
    let bin = molnova_bin.trim();
    validate_engine_executable_path("molnova", bin, work_dir)?;
    let scene = validate_simple_rel_filename(scene_rel_path, "scene_json")?;
    if let Some(out_png) = headless_out_png.filter(|s| !s.trim().is_empty()) {
        let clean_png = validate_simple_rel_filename(out_png, "out_png")?;
        Ok(CommandSpec::new(
            bin,
            vec![
                "render".into(),
                scene,
                "--out".into(),
                clean_png.clone(),
                "--dpi".into(),
                dpi.clamp(150, 1200).to_string(),
            ],
            &format!("MolNova 无头 600 DPI 顶刊渲染 ({clean_png})"),
        ))
    } else {
        Ok(CommandSpec::new(
            bin,
            vec![scene],
            "唤起 MolNova 交互式 3D 渲染工作台",
        ))
    }
}

// ── Contract 5: `opv.qc_couplings.v1` (MolForge v0.13.0 / CalChem Sidecar) ──

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OpvDihedralFit {
    pub ai: usize,
    pub aj: usize,
    pub ak: usize,
    pub al: usize,
    pub rb_coeffs_kj_mol: [f64; 6],
    #[serde(default)]
    pub rmse_kj_mol: Option<f64>,
    #[serde(default)]
    pub source: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OpvQcCouplingsV1 {
    pub schema: String,
    pub molecule_name: String,
    pub engine: String,
    #[serde(default)]
    pub engine_version: Option<String>,
    pub method: String,
    pub charge_model: String,
    pub atomic_charges: Vec<f64>,
    #[serde(default)]
    pub dihedral_fits: Vec<OpvDihedralFit>,
    #[serde(default)]
    pub total_energy_hartree: Option<f64>,
    #[serde(default)]
    pub homo_ev: Option<f64>,
    #[serde(default)]
    pub lumo_ev: Option<f64>,
    #[serde(default)]
    pub gap_ev: Option<f64>,
    #[serde(default)]
    pub dipole_debye: Option<f64>,
    #[serde(default)]
    pub lambda_hole_ev: Option<f64>,
    #[serde(default)]
    pub lambda_electron_ev: Option<f64>,
    #[serde(default)]
    pub v_hole_mev: Option<f64>,
    #[serde(default)]
    pub v_electron_mev: Option<f64>,
    #[serde(default)]
    pub fchk_path: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
    #[serde(default)]
    pub rel_file: String,
}

impl OpvQcCouplingsV1 {
    pub fn net_charge_e(&self) -> f64 {
        let sum: f64 = self.atomic_charges.iter().sum();
        (sum * 1.0e6).round() / 1.0e6
    }
}

pub fn inspect_opv_qc_couplings_dir(work_dir: &Path) -> Result<Vec<OpvQcCouplingsV1>, CoreError> {
    validate_fs_path(work_dir)?;
    if !work_dir.is_dir() {
        return Ok(Vec::new());
    }
    let mut results = Vec::new();
    let scan_dirs: [(&str, PathBuf); 3] = [
        ("", work_dir.to_path_buf()),
        ("itp/", work_dir.join("itp")),
        ("outputs/", work_dir.join("outputs")),
    ];

    for (prefix, dir) in &scan_dirs {
        let Ok(entries) = fs::read_dir(dir) else {
            continue;
        };
        let mut paths: Vec<PathBuf> = entries
            .flatten()
            .map(|e| e.path())
            .filter(|p| {
                p.is_file()
                    && p.extension()
                        .and_then(|x| x.to_str())
                        .map(|s| s.eq_ignore_ascii_case("json"))
                        .unwrap_or(false)
            })
            .collect();
        paths.sort();

        for p in paths {
            let fname = p
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("")
                .to_string();
            if fname == "bundle.json"
                || fname == "provenance.json"
                || fname == "workflow.json"
                || fname == "molnova_scene.json"
                || fname == "simulation_manifest.json"
            {
                continue;
            }
            let Ok(raw) = read_text_file_bounded(&p, MAX_TEXT_READ_BYTES) else {
                continue;
            };
            let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) else {
                continue;
            };
            let is_qc_schema = val
                .get("schema")
                .and_then(|v| v.as_str())
                .map(|s| s == "opv.qc_couplings.v1")
                .unwrap_or(false);
            if !is_qc_schema {
                continue;
            }
            let mut parsed: OpvQcCouplingsV1 = serde_json::from_value(val)?;
            if parsed.atomic_charges.is_empty() {
                return Err(CoreError::Validation(format!(
                    "opv.qc_couplings.v1 ({fname}) 的 atomic_charges 数组不能为空"
                )));
            }
            parsed.rel_file = format!("{prefix}{fname}");
            results.push(parsed);
        }
    }
    Ok(results)
}

/// Build an end-to-end 1-click MolForge (`bundle.json` + `*.qc_couplings.json`) -> DynaMol MD ->
/// Morphology (`analyze --task all`) -> KPM-TLT Charge Transport (`transport --couplings ...`) pipeline.
pub fn build_molforge_opv_pipeline(
    work_dir: &Path,
    dynamol_exe: &str,
    device: &str,
    ntomp: usize,
) -> Result<Vec<CommandSpec>, CoreError> {
    validate_fs_path(work_dir)?;
    validate_engine_executable_path("dynamol", dynamol_exe, Some(work_dir))?;

    let bundle_opt = inspect_dynamol_run_bundle(work_dir)?;
    let qc_list = inspect_opv_qc_couplings_dir(work_dir)?;

    let (gro, top, mdp, traj_out, wf_opt) = if let Some(ref b) = bundle_opt {
        (
            b.structure_gro.clone(),
            b.topology_top.clone(),
            b.mdp_file.clone(),
            b.trajectory_out.clone(),
            b.workflow_file.clone(),
        )
    } else {
        (
            "demo_md.gro".into(),
            "topol.top".into(),
            "md.mdp".into(),
            "outputs/traj.dmtj".into(),
            None,
        )
    };

    let md_req = DualEngineRunRequest {
        engine: MdEngineKind::Dynamol,
        executable: dynamol_exe.trim().to_string(),
        gro,
        top: top.clone(),
        mdp,
        deffnm: "opv_film".into(),
        is_em: false,
        maxwarn: Some(0),
        device: if device.trim().is_empty() {
            "cuda".into()
        } else {
            device.trim().to_ascii_lowercase()
        },
        ntomp: ntomp.clamp(1, 64),
        use_gpu_resident: true,
        enable_cuda_graph: true,
        evap_z: None,
        evap_every: None,
        evap_templates: Vec::new(),
        use_workflow_json: wf_opt,
        emit_telemetry_jsonl: true,
    };
    let mut cmds = build_dual_engine_md_commands(&md_req, Some(work_dir))?;

    cmds.push(build_dynamol_opv_analysis_command(
        dynamol_exe,
        "all",
        &traj_out,
        &top,
        "outputs/analysis_csv",
        None,
        None,
        Some(work_dir),
    )?);

    let coupling_rel = qc_list.first().map(|q| q.rel_file.as_str());
    cmds.push(build_dynamol_opv_analysis_command(
        dynamol_exe,
        "transport",
        &traj_out,
        &top,
        "outputs/transport_csv",
        Some("kpm-tlt"),
        coupling_rel,
        Some(work_dir),
    )?);

    Ok(cmds)
}

// ── Contract 1 & 4: `opv.molecule.v1` & `molforge.provenance.v1` (GATE-05 Parity) ──

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OpvMoleculeV1 {
    pub schema: String,
    pub name: String,
    #[serde(default)]
    pub role: Option<String>, // "donor" | "acceptor" | "guest" | "solvent"
    #[serde(default)]
    pub smiles: Option<String>,
    #[serde(default)]
    pub polymer_smiles_v2: Option<String>,
    #[serde(default)]
    pub charge_method: Option<String>,
    #[serde(default)]
    pub forcefield: Option<String>,
    #[serde(default)]
    pub atom_count: Option<usize>,
    #[serde(default)]
    pub net_charge: Option<i32>,
    #[serde(default)]
    pub rel_file: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MolforgeProvenanceV1 {
    pub schema: String,
    pub generator: String,
    pub smiles_or_2d_sha256: String,
    pub conformer_3d_xyz_sha256: String,
    pub forcefield_itp_sha256: String,
    pub mdp_sha256: String,
    pub topology_top_sha256: String,
    pub structure_file: String,
    pub topology_file: String,
    pub mdp_file: String,
    #[serde(default)]
    pub itp_file_hashes: BTreeMap<String, String>,
    pub created_at_utc: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProvenanceVerifyReport {
    pub provenance_path: String,
    pub passed: bool,
    pub checked_artifacts: usize,
    pub mismatches: Vec<String>,
    pub provenance: MolforgeProvenanceV1,
}

fn sha256_bytes_hex(bytes: &[u8]) -> String {
    let mut h = Sha256::new();
    h.update(bytes);
    format!("{:x}", h.finalize())
}

fn sha256_file_or_empty_tag(path: &Path) -> String {
    if let Ok(bytes) = fs::read(path) {
        sha256_bytes_hex(&bytes)
    } else {
        sha256_bytes_hex(b"missing")
    }
}

fn collect_itp_hashes(work_dir: &Path) -> (String, BTreeMap<String, String>) {
    let mut map = BTreeMap::new();
    for (prefix, dir) in [("", work_dir.to_path_buf()), ("itp/", work_dir.join("itp"))] {
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_file()
                && p.extension()
                    .and_then(|e| e.to_str())
                    .map(|s| s.eq_ignore_ascii_case("itp"))
                    .unwrap_or(false)
            {
                if let Some(fname) = p.file_name().and_then(|n| n.to_str()) {
                    if let Ok(bytes) = fs::read(&p) {
                        map.insert(format!("{prefix}{fname}"), sha256_bytes_hex(&bytes));
                    }
                }
            }
        }
    }
    let mut combined = Sha256::new();
    for (rel, digest) in &map {
        combined.update(rel.as_bytes());
        combined.update(b":");
        combined.update(digest.as_bytes());
        combined.update(b"\n");
    }
    (format!("{:x}", combined.finalize()), map)
}

pub fn write_molforge_provenance(
    work_dir: &Path,
    structure_rel: &str,
    topology_rel: &str,
    mdp_rel: &str,
    smiles_hint: Option<&str>,
) -> Result<(PathBuf, MolforgeProvenanceV1), CoreError> {
    validate_fs_path(work_dir)?;
    let s_rel = validate_simple_rel_filename(structure_rel, "structure_file")?;
    let t_rel = validate_simple_rel_filename(topology_rel, "topology_file")?;
    let m_rel = validate_simple_rel_filename(mdp_rel, "mdp_file")?;

    let smiles_seed = if let Some(sm) = smiles_hint.filter(|s| !s.trim().is_empty()) {
        sm.trim().to_string()
    } else {
        inspect_opv_molecules_dir(work_dir)
            .ok()
            .and_then(|v| v.into_iter().find_map(|m| m.polymer_smiles_v2.or(m.smiles)))
            .unwrap_or_else(|| format!("workspace:{s_rel}:{t_rel}"))
    };

    let smiles_sha = sha256_bytes_hex(smiles_seed.as_bytes());
    let struct_sha = sha256_file_or_empty_tag(&work_dir.join(&s_rel));
    let top_sha = sha256_file_or_empty_tag(&work_dir.join(&t_rel));
    let mdp_sha = sha256_file_or_empty_tag(&work_dir.join(&m_rel));
    let (itp_agg_sha, itp_map) = collect_itp_hashes(work_dir);

    let prov = MolforgeProvenanceV1 {
        schema: "molforge.provenance.v1".into(),
        generator: format!("DynaMol-Studio/{}", env!("CARGO_PKG_VERSION")),
        smiles_or_2d_sha256: smiles_sha,
        conformer_3d_xyz_sha256: struct_sha,
        forcefield_itp_sha256: itp_agg_sha,
        mdp_sha256: mdp_sha,
        topology_top_sha256: top_sha,
        structure_file: s_rel,
        topology_file: t_rel,
        mdp_file: m_rel,
        itp_file_hashes: itp_map,
        created_at_utc: Utc::now().to_rfc3339(),
    };
    let out_path = work_dir.join("provenance.json");
    fs::write(&out_path, serde_json::to_string_pretty(&prov)?)?;
    Ok((out_path, prov))
}

pub fn verify_molforge_provenance(work_dir: &Path) -> Result<ProvenanceVerifyReport, CoreError> {
    validate_fs_path(work_dir)?;
    let prov_path = work_dir.join("provenance.json");
    if !prov_path.is_file() {
        return Err(CoreError::Validation(format!(
            "未找到 provenance.json (molforge.provenance.v1): {}",
            prov_path.display()
        )));
    }
    let raw = read_text_file_bounded(&prov_path, MAX_TEXT_READ_BYTES)?;
    let prov: MolforgeProvenanceV1 = serde_json::from_str(&raw)?;
    if prov.schema != "molforge.provenance.v1" {
        return Err(CoreError::Validation(format!(
            "非法溯源契约 schema: {}（期望 molforge.provenance.v1）",
            prov.schema
        )));
    }

    let s_rel = validate_simple_rel_filename(&prov.structure_file, "structure_file")?;
    let t_rel = validate_simple_rel_filename(&prov.topology_file, "topology_file")?;
    let m_rel = validate_simple_rel_filename(&prov.mdp_file, "mdp_file")?;

    let mut mismatches = Vec::new();
    let mut checked = 3usize + prov.itp_file_hashes.len();

    let cur_struct = sha256_file_or_empty_tag(&work_dir.join(&s_rel));
    if cur_struct != prov.conformer_3d_xyz_sha256 {
        mismatches.push(format!(
            "3D 结构哈希不匹配 ({s_rel}): 期望 {}.. != 实际 {}..",
            &prov.conformer_3d_xyz_sha256[..12.min(prov.conformer_3d_xyz_sha256.len())],
            &cur_struct[..12.min(cur_struct.len())]
        ));
    }
    let cur_top = sha256_file_or_empty_tag(&work_dir.join(&t_rel));
    if cur_top != prov.topology_top_sha256 {
        mismatches.push(format!(
            "主拓扑哈希不匹配 ({t_rel}): 期望 {}.. != 实际 {}..",
            &prov.topology_top_sha256[..12.min(prov.topology_top_sha256.len())],
            &cur_top[..12.min(cur_top.len())]
        ));
    }
    let cur_mdp = sha256_file_or_empty_tag(&work_dir.join(&m_rel));
    if cur_mdp != prov.mdp_sha256 {
        mismatches.push(format!(
            "MDP 参数哈希不匹配 ({m_rel}): 期望 {}.. != 实际 {}..",
            &prov.mdp_sha256[..12.min(prov.mdp_sha256.len())],
            &cur_mdp[..12.min(cur_mdp.len())]
        ));
    }

    let (cur_itp_agg, cur_itp_map) = collect_itp_hashes(work_dir);
    if cur_itp_agg != prov.forcefield_itp_sha256 {
        checked = checked.max(3 + cur_itp_map.len());
        mismatches.push("力场 ITP 聚合 SHA-256 哈希链发生漂移或篡改".into());
    }

    Ok(ProvenanceVerifyReport {
        provenance_path: prov_path.display().to_string(),
        passed: mismatches.is_empty(),
        checked_artifacts: checked,
        mismatches,
        provenance: prov,
    })
}

pub fn inspect_opv_molecules_dir(work_dir: &Path) -> Result<Vec<OpvMoleculeV1>, CoreError> {
    validate_fs_path(work_dir)?;
    if !work_dir.is_dir() {
        return Ok(Vec::new());
    }
    let mut results = Vec::new();
    for (prefix, dir) in [
        ("", work_dir.to_path_buf()),
        ("itp/", work_dir.join("itp")),
        ("molecules/", work_dir.join("molecules")),
    ] {
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        let mut paths: Vec<PathBuf> = entries
            .flatten()
            .map(|e| e.path())
            .filter(|p| {
                p.is_file()
                    && p.extension()
                        .and_then(|x| x.to_str())
                        .map(|s| s.eq_ignore_ascii_case("json"))
                        .unwrap_or(false)
            })
            .collect();
        paths.sort();

        for p in paths {
            let fname = p
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("")
                .to_string();
            let Ok(raw) = read_text_file_bounded(&p, MAX_TEXT_READ_BYTES) else {
                continue;
            };
            let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) else {
                continue;
            };
            let is_mol = val
                .get("schema")
                .and_then(|v| v.as_str())
                .map(|s| s == "opv.molecule.v1")
                .unwrap_or(false);
            if !is_mol {
                continue;
            }
            let mut parsed: OpvMoleculeV1 = serde_json::from_value(val)?;
            parsed.rel_file = format!("{prefix}{fname}");
            results.push(parsed);
        }
    }
    Ok(results)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn portable_topology_rejects_drive_letters_and_parent_traversal() {
        let ok_top = "#include \"itp/pm6.itp\"\n#include \"itp/btp_resp.itp\"\n[ system ]\nOPV\n";
        let list = validate_portable_topology_includes(ok_top).unwrap();
        assert_eq!(list, vec!["itp/pm6.itp", "itp/btp_resp.itp"]);

        let bad_drive = format!("#include \"{}{}\\ff\\oplsaa.itp\"\n", 'C', ':');
        assert!(validate_portable_topology_includes(&bad_drive).is_err());

        let bad_parent = "#include \"../secret/ff.itp\"\n";
        assert!(validate_portable_topology_includes(bad_parent).is_err());
    }

    #[test]
    fn exports_and_inspects_run_bundle_and_molnova_scene() {
        let dir = std::env::temp_dir().join(format!("gmx_studio_bundle_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        fs::write(
            dir.join("system.top"),
            "#include \"itp/pm6.itp\"\n[ molecules ]\nPM6 10\n",
        )
        .unwrap();

        let req = RunBundleExportRequest {
            engine: MdEngineKind::Dynamol,
            title: "PM6:BTP Spin-Coating".into(),
            structure_gro: "frame.gro".into(),
            topology_top: "system.top".into(),
            mdp_file: "md.mdp".into(),
            device: "cuda".into(),
            temp_k: 300.0,
            pressure_bar: 1.0,
            nsteps: 100_000,
            dt_ps: 0.002,
            evap_z: Some(8.5),
            evap_every: Some(500),
            evap_templates: vec!["CF".into(), "CN".into()],
            include_workflow: true,
        };
        let summary = export_dynamol_run_bundle(&dir, &req).unwrap();
        assert_eq!(summary.bundle.schema, "dynamol.run_bundle.v1");
        assert_eq!(summary.bundle.trajectory_out, "outputs/traj.dmtj");

        let loaded = inspect_dynamol_run_bundle(&dir).unwrap().unwrap();
        assert_eq!(loaded.engine, "dynamol");

        let (scene_path, scene) = export_molnova_scene_file(
            &dir,
            &MolnovaSceneRequest {
                title: "PM6:BTP Blend".into(),
                structure_file: "frame.gro".into(),
                trajectory_file: Some("outputs/traj.dmtj".into()),
                topology_file: Some("system.top".into()),
                donor_resname: Some("PM6".into()),
                acceptor_resname: Some("BTP".into()),
                guest_resname: Some("HDO".into()),
                background: "transparent".into(),
                dpi: 600,
            },
        )
        .unwrap();
        assert!(scene_path.is_file());
        assert_eq!(scene.schema, "molnova.scene.v1");
        assert_eq!(scene.layers.len(), 3);

        // Verify 4-stage molforge.provenance.v1 SHA-256 chain passes untouched & catches tampering
        let prov_ok = verify_molforge_provenance(&dir).unwrap();
        assert!(prov_ok.passed);
        fs::write(
            dir.join("system.top"),
            "#include \"itp/pm6.itp\"\n[ molecules ]\nPM6 99\n",
        )
        .unwrap();
        let prov_tampered = verify_molforge_provenance(&dir).unwrap();
        assert!(!prov_tampered.passed);
        assert!(!prov_tampered.mismatches.is_empty());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn dual_engine_builder_enforces_em_gpu_safety_and_dynamol_evap_flags() {
        let em_req = DualEngineRunRequest {
            engine: MdEngineKind::Gromacs,
            executable: "gmx".into(),
            gro: "ions.gro".into(),
            top: "topol.top".into(),
            mdp: "em.mdp".into(),
            deffnm: "em".into(),
            is_em: true,
            maxwarn: Some(0),
            device: "cuda".into(),
            ntomp: 6,
            use_gpu_resident: true,
            enable_cuda_graph: true,
            evap_z: None,
            evap_every: None,
            evap_templates: vec![],
            use_workflow_json: None,
            emit_telemetry_jsonl: false,
        };
        let em_cmds = build_dual_engine_md_commands(&em_req, None).unwrap();
        assert_eq!(em_cmds.len(), 2);
        // EM must fallback PME & update to CPU and MUST NOT set GMX_CUDA_GRAPH
        assert!(em_cmds[1].args.windows(2).any(|w| w == ["-pme", "cpu"]));
        assert!(em_cmds[1].args.windows(2).any(|w| w == ["-update", "cpu"]));
        assert!(em_cmds[1].env.is_empty());

        let dm_req = DualEngineRunRequest {
            engine: MdEngineKind::Dynamol,
            executable: "dynamol".into(),
            gro: "film.gro".into(),
            top: "system.top".into(),
            mdp: "evap.mdp".into(),
            deffnm: "evap".into(),
            is_em: false,
            maxwarn: None,
            device: "cuda".into(),
            ntomp: 8,
            use_gpu_resident: true,
            enable_cuda_graph: false,
            evap_z: Some(9.2),
            evap_every: Some(400),
            evap_templates: vec!["CF".into()],
            use_workflow_json: None,
            emit_telemetry_jsonl: true,
        };
        let dm_cmds = build_dual_engine_md_commands(&dm_req, None).unwrap();
        assert_eq!(dm_cmds.len(), 1);
        assert!(dm_cmds[0].args.contains(&"--evap-z".to_string()));
        assert!(dm_cmds[0].args.contains(&"--telemetry-jsonl".to_string()));
    }

    #[test]
    fn inspects_opv_qc_couplings_v1_and_builds_end_to_end_pipeline() {
        let dir = std::env::temp_dir().join(format!("gmx_studio_qc_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("itp")).unwrap();

        let qc = serde_json::json!({
            "schema": "opv.qc_couplings.v1",
            "molecule_name": "BTP-eC9",
            "engine": "calchem",
            "method": "wB97X-D/def2-SVP",
            "charge_model": "resp",
            "atomic_charges": [0.15, -0.15, 0.22, -0.22],
            "homo_ev": -5.65,
            "lumo_ev": -3.88,
            "lambda_electron_ev": 0.135,
            "v_electron_mev": 52.4
        });
        fs::write(
            dir.join("itp/btp.qc_couplings.json"),
            serde_json::to_string_pretty(&qc).unwrap(),
        )
        .unwrap();

        let found = inspect_opv_qc_couplings_dir(&dir).unwrap();
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].molecule_name, "BTP-eC9");
        assert_eq!(found[0].rel_file, "itp/btp.qc_couplings.json");
        assert!(found[0].net_charge_e().abs() < 1e-6);

        let pipe = build_molforge_opv_pipeline(&dir, "dynamol", "cuda", 8).unwrap();
        assert_eq!(pipe.len(), 3);
        assert!(pipe[2]
            .args
            .contains(&"itp/btp.qc_couplings.json".to_string()));

        let _ = fs::remove_dir_all(&dir);
    }
}
