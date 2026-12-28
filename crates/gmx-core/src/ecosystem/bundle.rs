use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;

use crate::text::{read_text_file_bounded, validate_fs_path, MAX_TEXT_READ_BYTES};
use crate::CoreError;

use super::provenance::write_molforge_provenance;
use super::{validate_simple_rel_filename, MdEngineKind};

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
