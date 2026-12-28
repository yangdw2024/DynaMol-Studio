use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

use crate::runner::CommandSpec;
use crate::text::{
    read_text_file_bounded, validate_cli_arg, validate_engine_executable_path, validate_fs_path,
    MAX_TEXT_READ_BYTES,
};
use crate::validation::validate_maxwarn;
use crate::CoreError;

use super::bundle::inspect_dynamol_run_bundle;
use super::{validate_simple_rel_filename, MdEngineKind};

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
