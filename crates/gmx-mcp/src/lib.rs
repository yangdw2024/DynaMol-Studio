use std::path::Path;

use gmx_core::{
    autotuner::{
        check_binary_trajectory_integrity, evaluate_equilibration_gate, lint_and_tune_mdp,
        plan_dual_gpu_concurrency, probe_host_hardware_and_gmx,
    },
    dmtj::scan_dmtj_index,
    ecosystem::{
        build_dual_engine_md_commands, build_dynamol_opv_analysis_command,
        build_molforge_opv_pipeline, build_molnova_command, export_dynamol_run_bundle,
        export_molnova_scene_file, inspect_dynamol_run_bundle, inspect_opv_molecules_dir,
        inspect_opv_qc_couplings_dir, verify_molforge_provenance, DualEngineRunRequest,
        MdEngineKind, MolnovaSceneRequest, RunBundleExportRequest,
    },
    edr::parse_edr_with_summary,
    jobs::{execution_report, Jobs},
    runner::{
        build_analysis_command, build_full_md_pipeline, convert_ps_to_mmpbsa_frames,
        detect_existing_sa_loops, parse_ndx_groups, CommandSpec, MdPipelineConfig,
    },
    targets::{build_ssh_command, ExecutionTarget},
    telemetry::read_md_telemetry_incremental,
    text::validate_engine_executable_path,
    topology_lint::audit_topology_preflight,
    validation::{
        extract_grompp_warnings, parse_gro_preview, record_maxwarn_override_manifest,
        validate_gro_structure, validate_maxwarn, validate_md_log, DEFAULT_MAXWARN,
        MAXWARN_HARD_CAP, SA_SAFE_MAXWARN,
    },
    workspace::inspect_workspace_dir,
    xtc::{scan_or_load_xtc_index, seed_demo_workspace, XtcSessionRegistry},
};
use rmcp::{
    model::{CallToolResult, Content, Implementation, ServerCapabilities, ServerInfo},
    schemars, tool, Error as McpError, ServerHandler,
};
use serde::Deserialize;

#[derive(Debug, Clone, Default)]
pub struct GmxMcpServer {
    jobs: Jobs,
    job_profile: Option<JobProfile>,
}

#[derive(Debug, Clone, Deserialize)]
struct JobProfile {
    work_dir: String,
    target: ExecutionTarget,
    report_dir: Option<std::path::PathBuf>,
    #[serde(default)]
    dynamol_path: Option<String>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct SubmitMdrun {
    #[schemars(
        description = "A .tpr filename (for GROMACS) or .gro filename (when engine='dynamol') in the operator-configured working directory"
    )]
    pub tpr: String,
    #[schemars(description = "Required step count override, from 1 to 1000000")]
    pub steps: u32,
    #[serde(default)]
    #[schemars(description = "Optional MD engine selector: 'gromacs' (default) or 'dynamol'")]
    pub engine: Option<String>,
    #[serde(default)]
    #[schemars(
        description = "Optional topology .top filename in workspace when engine='dynamol' (default: system.top)"
    )]
    pub top: Option<String>,
    #[serde(default)]
    #[schemars(description = "Optional .mdp filename in workspace when engine='dynamol'")]
    pub mdp: Option<String>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct JobId {
    pub id: String,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct GenerateReportParams {
    pub job_id: String,
    pub gro_path: Option<String>,
    pub log_path: Option<String>,
    pub is_npt: Option<bool>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct WorkspaceInspectParams {
    #[schemars(
        description = "Absolute path to the GROMACS / DynaMol simulation workspace directory"
    )]
    pub workspace_dir: String,
    #[schemars(description = "Optional SA loop prefix (default: sa_loop)")]
    pub sa_prefix: Option<String>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct ValidateFilesParams {
    #[schemars(description = "Optional path to .gro file for structural & box geometry check")]
    pub gro_path: Option<String>,
    #[schemars(
        description = "Optional path to md.log or telemetry.jsonl file for physical convergence & error check"
    )]
    pub log_path: Option<String>,
    #[serde(default)]
    #[schemars(
        description = "Optional path to .xtc/.tpr/.edr/.dmtj binary file for ASCII CRLF corruption scan"
    )]
    pub binary_traj_path: Option<String>,
    #[schemars(description = "Whether the log comes from an NPT simulation")]
    pub is_npt: Option<bool>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct BuildMdPipelineParams {
    #[serde(default)]
    #[schemars(description = "MD engine backend: 'gromacs' (default) or 'dynamol'")]
    pub engine: Option<String>,
    pub gmx_bin: Option<String>,
    pub ff: Option<String>,
    pub water: Option<String>,
    pub ion_conc: Option<f64>,
    pub pdb: Option<String>,
    pub use_existing_top: Option<bool>,
    pub se_gro: Option<String>,
    pub se_top: Option<String>,
    pub maxwarn: Option<i32>,
    #[serde(default)]
    pub evap_z: Option<f64>,
    #[serde(default)]
    pub emit_telemetry_jsonl: Option<bool>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct CheckGromppSafetyParams {
    pub maxwarn: i32,
    pub reason: Option<String>,
    pub workspace_dir: Option<String>,
    pub step_name: Option<String>,
    pub grompp_stderr: Option<String>,
    pub command: Option<String>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct ParseNdxAndMmpbsaParams {
    pub ndx_path: Option<String>,
    pub start_ps: Option<f64>,
    pub end_ps: Option<f64>,
    pub dt_ps: Option<f64>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct PreviewGroParams {
    pub gro_path: String,
    pub max_atoms: Option<usize>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct BuildRemoteSshParams {
    pub host: String,
    pub user: String,
    pub port: Option<u16>,
    pub key_path: Option<String>,
    pub remote_env_script: Option<String>,
    pub remote_workdir: String,
    #[serde(default)]
    pub engine: Option<String>,
    pub gmx_bin: Option<String>,
    pub program_args: Vec<String>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct BuildAnalysisParams {
    #[serde(default)]
    #[schemars(
        description = "Analysis engine: 'gromacs' (default) or 'dynamol' (supports opv_analyze / opv_transport)"
    )]
    pub engine: Option<String>,
    pub gmx_bin: Option<String>,
    pub tool_name: String,
    pub tpr_file: String,
    pub traj_file: String,
    pub edr_file: Option<String>,
    pub ndx_file: Option<String>,
    pub work_dir: String,
    pub b_ps: Option<f64>,
    pub e_ps: Option<f64>,
    pub dt_ps: Option<f64>,
    pub selection: Option<String>,
    pub ref_group: Option<String>,
    pub output_file: String,
    #[serde(default)]
    pub coupling_json: Option<String>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct AuditAndTuneMdpParams {
    #[schemars(description = "Raw .mdp file text or path to an .mdp file")]
    pub mdp_text_or_path: String,
    #[serde(default)]
    pub gmx_bin: Option<String>,
    #[serde(default)]
    pub single_job_vram_mib: Option<u64>,
    #[serde(default)]
    pub dual_deffnm_a: Option<String>,
    #[serde(default)]
    pub dual_deffnm_b: Option<String>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct ManageRunBundleParams {
    pub workspace_dir: String,
    #[serde(default)]
    #[schemars(description = "'inspect' or 'export' (default: 'export')")]
    pub action: Option<String>,
    #[serde(default)]
    pub engine: Option<String>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub structure_gro: Option<String>,
    #[serde(default)]
    pub topology_top: Option<String>,
    #[serde(default)]
    pub mdp_file: Option<String>,
    #[serde(default)]
    pub evap_z: Option<f64>,
    #[serde(default)]
    pub evap_templates: Option<Vec<String>>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct EvaluateGateParams {
    #[schemars(description = "Stage name: 'em', 'nvt', 'npt', 'evaporation', or 'production'")]
    pub stage: String,
    #[schemars(description = "Path to md.log or outputs/telemetry.jsonl")]
    pub log_or_jsonl_path: String,
    #[serde(default)]
    pub target_temp_k: Option<f64>,
    #[serde(default)]
    pub max_fmax_threshold: Option<f64>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct ExportMolnovaParams {
    pub workspace_dir: String,
    pub structure_file: String,
    #[serde(default)]
    pub trajectory_file: Option<String>,
    #[serde(default)]
    pub topology_file: Option<String>,
    #[serde(default)]
    pub donor_resname: Option<String>,
    #[serde(default)]
    pub acceptor_resname: Option<String>,
    #[serde(default)]
    pub guest_resname: Option<String>,
    #[serde(default)]
    pub dpi: Option<u32>,
    #[serde(default)]
    pub molnova_bin: Option<String>,
    #[serde(default)]
    pub headless_out_png: Option<String>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct InspectXtcParams {
    #[schemars(
        description = "Absolute or workspace path to a GROMACS .xtc binary trajectory file"
    )]
    pub xtc_path: String,
    #[serde(default)]
    #[schemars(
        description = "Optional path to a matching .gro or .pdb structure file to check full / dry-solute atom count compatibility"
    )]
    pub topology_path: Option<String>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct SeedDemoParams {
    #[schemars(
        description = "Parent directory where the self-contained 'demo_box/' OPV PM6:CF 24-atom + 24-frame .xtc/.edr/.dmtj sample workspace will be created"
    )]
    pub base_dir: String,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct InspectEdrParams {
    #[schemars(
        description = "Path to a GROMACS .edr binary energy file (enx v1..v5, single or double precision) to inspect natively without invoking gmx energy"
    )]
    pub edr_path: String,
    #[serde(default)]
    #[schemars(
        description = "Maximum downsampled data points per thermodynamic series to return (default: 400)"
    )]
    pub max_points: Option<usize>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct AuditTopologyAndQcParams {
    #[schemars(description = "Path to the root GROMACS / DynaMol .top topology file")]
    pub top_path: String,
    #[serde(default)]
    #[schemars(
        description = "Optional matching .gro or .pdb structure file to verify exact atom-count parity"
    )]
    pub structure_path: Option<String>,
    #[serde(default)]
    #[schemars(
        description = "Optional preprocessor macro symbols to define during #ifdef/#ifndef expansion (e.g. ['POSRES'])"
    )]
    pub defines: Vec<String>,
    #[serde(default)]
    #[schemars(
        description = "Optional workspace directory to scan for MolForge v0.13.0 opv.qc_couplings.v1 JSON sidecars and build a 1-click DynaMol transport pipeline"
    )]
    pub workspace_dir: Option<String>,
}

fn is_safe_simple_filename(name: &str, expected_ext: Option<&str>) -> bool {
    !name.starts_with(['-', '.'])
        && name.len() <= 128
        && expected_ext.is_none_or(|ext| name.ends_with(ext))
        && name
            .bytes()
            .all(|ch| ch.is_ascii_alphanumeric() || b"._-".contains(&ch))
}

#[tool(tool_box)]
impl GmxMcpServer {
    pub fn new() -> Self {
        Self {
            jobs: Jobs::with_shared_default(None),
            job_profile: None,
        }
    }

    pub fn list_tools_metadata() -> Vec<rmcp::model::Tool> {
        Self::tool_box().list()
    }

    pub fn from_environment() -> anyhow::Result<Self> {
        let job_profile: Option<JobProfile> = match std::env::var_os("GMX_STUDIO_JOB_PROFILE") {
            Some(path) => Some(serde_json::from_slice(&std::fs::read(path)?)?),
            None => None,
        };
        let report_dir = job_profile
            .as_ref()
            .and_then(|profile| profile.report_dir.clone());
        let shared_state = gmx_core::workspace::app_state_base_dir().map(|b| b.join("jobs_state"));
        let jobs = Jobs::with_dirs(report_dir, shared_state).map_err(anyhow::Error::msg)?;
        Ok(Self { job_profile, jobs })
    }

    #[tool(
        description = "Submit a bounded GROMACS mdrun or DynaMol run using an input in the operator-configured Local or Linux SSH workspace. Poll gromacs_job_status and retrieve gromacs_job_report after exit."
    )]
    async fn submit_mdrun(
        &self,
        #[tool(aggr)] params: SubmitMdrun,
    ) -> Result<CallToolResult, McpError> {
        let bad = |message: &str| McpError::invalid_params(message.to_owned(), None);
        let profile = self
            .job_profile
            .as_ref()
            .ok_or_else(|| bad("No GMX_STUDIO_JOB_PROFILE configured by operator"))?;
        let engine =
            MdEngineKind::parse_opt(params.engine.as_deref()).map_err(|e| bad(&e.to_string()))?;
        if !(1..=1_000_000).contains(&params.steps) {
            return Err(bad("steps must be between 1 and 1000000"));
        }

        let prefix = format!(
            "studio-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map_err(|e| bad(&e.to_string()))?
                .as_nanos()
        );

        let command = match engine {
            MdEngineKind::Gromacs => {
                let name = &params.tpr;
                if !is_safe_simple_filename(name, Some(".tpr")) {
                    return Err(bad(
                        "Use a simple .tpr filename (ASCII letters, digits, dot, underscore or hyphen)",
                    ));
                }
                let program = match &profile.target {
                    ExecutionTarget::Local { gmx_path } => {
                        let dir = Path::new(&profile.work_dir)
                            .canonicalize()
                            .map_err(|e| bad(&format!("Workspace: {e}")))?;
                        let input = dir
                            .join(name)
                            .canonicalize()
                            .map_err(|e| bad(&format!("TPR: {e}")))?;
                        if input.parent() != Some(dir.as_path()) || !input.is_file() {
                            return Err(bad("TPR must be a file in the configured workspace"));
                        }
                        gmx_path
                    }
                    ExecutionTarget::LinuxSsh {
                        remote_gmx_path, ..
                    } => remote_gmx_path,
                    _ => {
                        return Err(bad(
                            "MCP submissions support Local and direct Linux SSH profiles",
                        ))
                    }
                };
                CommandSpec::new(
                    program,
                    vec![
                        "mdrun".into(),
                        "-s".into(),
                        name.clone(),
                        "-deffnm".into(),
                        prefix.clone(),
                        "-nsteps".into(),
                        params.steps.to_string(),
                        "-ntmpi".into(),
                        "1".into(),
                        "-ntomp".into(),
                        "1".into(),
                        "-v".into(),
                    ],
                    &format!("mdrun {name} ({} steps) → {prefix}", params.steps),
                )
            }
            MdEngineKind::Dynamol => {
                let gro_name = &params.tpr;
                if !is_safe_simple_filename(gro_name, Some(".gro")) {
                    return Err(bad(
                        "For engine='dynamol', pass a simple .gro filename in `tpr`",
                    ));
                }
                let top_name = params.top.as_deref().unwrap_or("system.top");
                if !is_safe_simple_filename(top_name, Some(".top")) {
                    return Err(bad("Use a simple .top filename"));
                }
                let dm_bin = profile.dynamol_path.as_deref().unwrap_or("dynamol");
                validate_engine_executable_path(
                    "dynamol",
                    dm_bin,
                    Some(Path::new(&profile.work_dir)),
                )
                .map_err(|e| bad(&e.to_string()))?;
                if matches!(profile.target, ExecutionTarget::Local { .. }) {
                    let dir = Path::new(&profile.work_dir)
                        .canonicalize()
                        .map_err(|e| bad(&format!("Workspace: {e}")))?;
                    for f in [gro_name.as_str(), top_name] {
                        let p = dir
                            .join(f)
                            .canonicalize()
                            .map_err(|e| bad(&format!("{f}: {e}")))?;
                        if p.parent() != Some(dir.as_path()) || !p.is_file() {
                            return Err(bad(
                                "Input .gro/.top must reside inside configured workspace",
                            ));
                        }
                    }
                }
                let mut args = vec![
                    "run".into(),
                    "--gro".into(),
                    gro_name.clone(),
                    "--top".into(),
                    top_name.to_string(),
                    "--steps".into(),
                    params.steps.to_string(),
                    "--gro-out".into(),
                    format!("{prefix}.gro"),
                ];
                if let Some(ref mdp_name) = params.mdp {
                    if !is_safe_simple_filename(mdp_name, Some(".mdp")) {
                        return Err(bad("Use a simple .mdp filename"));
                    }
                    args.extend(["--mdp".into(), mdp_name.clone()]);
                }
                CommandSpec::new(
                    dm_bin,
                    args,
                    &format!("dynamol run {gro_name} ({} steps) → {prefix}", params.steps),
                )
            }
        };

        let id = self
            .jobs
            .submit(
                profile.target.clone(),
                profile.work_dir.clone(),
                vec![command],
            )
            .map_err(|e| bad(&e))?;
        Ok(CallToolResult::success(vec![Content::json(
            serde_json::json!({
                "id": id,
                "engine": engine.as_str(),
                "input": params.tpr,
                "output_prefix": prefix,
                "requested_steps": params.steps
            }),
        )?]))
    }

    #[tool(
        description = "Get actual job state, stage, latest reported GROMACS/DynaMol step, and the last 128 log entries from this MCP session or persisted state."
    )]
    async fn gromacs_job_status(
        &self,
        #[tool(aggr)] params: JobId,
    ) -> Result<CallToolResult, McpError> {
        let job = self
            .jobs
            .status(&params.id)
            .map_err(|e| McpError::invalid_params(e, None))?;
        Ok(CallToolResult::success(vec![Content::json(job)?]))
    }

    #[tool(description = "List all active and persisted GROMACS / DynaMol jobs.")]
    async fn list_gromacs_jobs(&self) -> Result<CallToolResult, McpError> {
        Ok(CallToolResult::success(vec![Content::json(
            self.jobs.list(),
        )?]))
    }

    #[tool(
        description = "Cancel an active job by terminating its local direct or WSL/SSH wrapper process. Detached remote HPC descendants must still be verified on the remote host."
    )]
    async fn cancel_gromacs_job(
        &self,
        #[tool(aggr)] params: JobId,
    ) -> Result<CallToolResult, McpError> {
        self.jobs
            .cancel(&params.id)
            .map_err(|e| McpError::invalid_params(e, None))?;
        Ok(CallToolResult::success(vec![Content::text(
            "Cancellation requested; poll job status.",
        )]))
    }

    #[tool(
        description = "Retrieve a completed job's execution evidence for an AI report. Exit status does not certify scientific convergence."
    )]
    async fn gromacs_job_report(
        &self,
        #[tool(aggr)] params: JobId,
    ) -> Result<CallToolResult, McpError> {
        let job = self
            .jobs
            .status(&params.id)
            .map_err(|e| McpError::invalid_params(e, None))?;
        if job.finished_at.is_none() {
            return Err(McpError::invalid_params(
                "Job is still active; poll gromacs_job_status",
                None,
            ));
        }
        Ok(CallToolResult::success(vec![Content::json(
            execution_report(&job),
        )?]))
    }

    #[tool(
        description = "Generate a traceable AI scientific report combining job execution evidence with .gro structure and md.log / telemetry.jsonl physical validation."
    )]
    async fn generate_scientific_report(
        &self,
        #[tool(aggr)] params: GenerateReportParams,
    ) -> Result<CallToolResult, McpError> {
        let job = self
            .jobs
            .status(&params.job_id)
            .map_err(|e| McpError::invalid_params(e, None))?;
        let gro_val = params
            .gro_path
            .as_deref()
            .map(|p| gmx_core::validation::validate_gro_structure(Path::new(p)));
        let log_val = params
            .log_path
            .as_deref()
            .map(|p| gmx_core::validation::validate_md_log(Path::new(p)));
        let verdict = if job.exit_code != Some(0) {
            "execution_failed"
        } else if let Some(ref c) = job.convergence {
            if c.starts_with("not_converged:") {
                "completed_not_converged"
            } else {
                "completed_converged"
            }
        } else {
            "completed_unverified_convergence"
        };
        Ok(CallToolResult::success(vec![Content::json(
            serde_json::json!({
                "job_id": job.id,
                "scientific_verdict": verdict,
                "execution": execution_report(&job),
                "gro_validation": gro_val,
                "log_validation": log_val,
            }),
        )?]))
    }

    #[tool(
        description = "Inspect a GROMACS / DynaMol simulation directory: list .pdb, .gro, .top, .itp, .mdp, .tpr, .xtc, .dmtj, .edr, .ndx, .xvg, .csv, .jsonl, .log files, check dynamol.run_bundle.v1 / molnova.scene.v1, and detect SA loops."
    )]
    async fn inspect_workspace(
        &self,
        #[tool(aggr)] params: WorkspaceInspectParams,
    ) -> Result<CallToolResult, McpError> {
        let mut overview = inspect_workspace_dir(&params.workspace_dir);
        if let Some(prefix) = params.sa_prefix.as_deref().filter(|p| *p != "sa_loop") {
            let dir = Path::new(&params.workspace_dir);
            if dir.is_dir() {
                let (next_loop, last_done) = detect_existing_sa_loops(dir, prefix);
                overview.next_sa_loop = next_loop;
                overview.last_completed_sa_loop = last_done;
            }
        }
        Ok(CallToolResult::success(vec![Content::text(
            serde_json::to_string_pretty(&overview).unwrap_or_default(),
        )]))
    }

    #[tool(
        description = "Validate a .gro structure, md.log / telemetry.jsonl simulation log, and optional binary trajectory (.xtc/.tpr/.edr/.dmtj) for ASCII CRLF corruption."
    )]
    async fn validate_structure_and_log(
        &self,
        #[tool(aggr)] params: ValidateFilesParams,
    ) -> Result<CallToolResult, McpError> {
        let mut out = serde_json::Map::new();
        if let Some(gro) = params.gro_path {
            let res = validate_gro_structure(Path::new(&gro));
            out.insert(
                "gro_validation".into(),
                serde_json::to_value(res).unwrap_or_default(),
            );
        }
        if let Some(log) = params.log_path {
            let p = Path::new(&log);
            if log.to_ascii_lowercase().ends_with(".jsonl") {
                match read_md_telemetry_incremental(p, 0, Some(300.0)) {
                    Ok(snap) => {
                        out.insert(
                            "telemetry_jsonl_validation".into(),
                            serde_json::to_value(snap).unwrap_or_default(),
                        );
                    }
                    Err(e) => {
                        out.insert(
                            "telemetry_jsonl_error".into(),
                            serde_json::Value::String(e.to_string()),
                        );
                    }
                }
            } else {
                let res = validate_md_log(p);
                out.insert(
                    "log_validation".into(),
                    serde_json::to_value(res).unwrap_or_default(),
                );
            }
        }
        if let Some(bin_p) = params.binary_traj_path {
            match check_binary_trajectory_integrity(Path::new(&bin_p)) {
                Ok(rep) => {
                    out.insert(
                        "binary_integrity".into(),
                        serde_json::to_value(rep).unwrap_or_default(),
                    );
                }
                Err(e) => {
                    out.insert(
                        "binary_integrity_error".into(),
                        serde_json::Value::String(e.to_string()),
                    );
                }
            }
        }
        Ok(CallToolResult::success(vec![Content::text(
            serde_json::to_string_pretty(&out).unwrap_or_default(),
        )]))
    }

    #[tool(
        description = "Generate a safe, non-executing dry-run MD pipeline for GROMACS (-maxwarn 0) or DynaMol (--device cuda --fast / --evap-z / --telemetry-jsonl)."
    )]
    async fn build_md_pipeline_dry_run(
        &self,
        #[tool(aggr)] params: BuildMdPipelineParams,
    ) -> Result<CallToolResult, McpError> {
        let engine = match MdEngineKind::parse_opt(params.engine.as_deref()) {
            Ok(e) => e,
            Err(err) => return Ok(CallToolResult::error(vec![Content::text(err.to_string())])),
        };
        if engine == MdEngineKind::Dynamol {
            let req = DualEngineRunRequest {
                engine: MdEngineKind::Dynamol,
                executable: params.gmx_bin.unwrap_or_else(|| "dynamol".into()),
                gro: params
                    .se_gro
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| "frame.gro".into()),
                top: params
                    .se_top
                    .filter(|s| !s.is_empty())
                    .unwrap_or_else(|| "system.top".into()),
                mdp: "md.mdp".into(),
                deffnm: "md".into(),
                is_em: false,
                maxwarn: None,
                device: "cuda".into(),
                ntomp: 8,
                use_gpu_resident: true,
                enable_cuda_graph: false,
                evap_z: params.evap_z,
                evap_every: Some(500),
                evap_templates: vec![],
                use_workflow_json: None,
                emit_telemetry_jsonl: params.emit_telemetry_jsonl.unwrap_or(true),
            };
            return match build_dual_engine_md_commands(&req, None) {
                Ok(cmds) => Ok(CallToolResult::success(vec![Content::text(
                    serde_json::to_string_pretty(&cmds).unwrap_or_default(),
                )])),
                Err(e) => Ok(CallToolResult::error(vec![Content::text(e.to_string())])),
            };
        }

        let cfg = MdPipelineConfig {
            gmx: params.gmx_bin.unwrap_or_else(|| "gmx".into()),
            ff: params.ff.unwrap_or_else(|| "amber99sb-ildn".into()),
            water: params.water.unwrap_or_else(|| "tip3p".into()),
            ion_conc: params.ion_conc.unwrap_or(0.15),
            pdb: params.pdb.unwrap_or_else(|| "protein.pdb".into()),
            use_existing_top: params.use_existing_top.unwrap_or(false),
            se_gro: params.se_gro.unwrap_or_default(),
            se_top: params.se_top.unwrap_or_default(),
            skip_editconf: false,
            skip_solvate: false,
            skip_genion: false,
            box_params: vec!["-bt".into(), "cubic".into(), "-d".into(), "1.0".into()],
            extra_em: vec![],
            extra_mdrun: vec![],
            maxwarn: Some(params.maxwarn.unwrap_or(DEFAULT_MAXWARN)),
        };
        match build_full_md_pipeline(&cfg) {
            Ok(cmds) => Ok(CallToolResult::success(vec![Content::text(
                serde_json::to_string_pretty(&cmds).unwrap_or_default(),
            )])),
            Err(e) => Ok(CallToolResult::error(vec![Content::text(e.to_string())])),
        }
    }

    #[tool(
        description = "Check -maxwarn safety policy (default=0, SA<=5, hard cap=10) and optionally record an audit entry to simulation_manifest.json."
    )]
    async fn check_grompp_safety(
        &self,
        #[tool(aggr)] params: CheckGromppSafetyParams,
    ) -> Result<CallToolResult, McpError> {
        match validate_maxwarn(Some(params.maxwarn)) {
            Ok(w) => {
                let warnings_list = params
                    .grompp_stderr
                    .as_deref()
                    .map(extract_grompp_warnings)
                    .unwrap_or_default();
                let mut payload = serde_json::json!({
                    "allowed": true,
                    "maxwarn": w,
                    "default_maxwarn": DEFAULT_MAXWARN,
                    "sa_safe_maxwarn": SA_SAFE_MAXWARN,
                    "hard_cap": MAXWARN_HARD_CAP,
                    "extracted_warnings": warnings_list,
                });
                if w > 0 {
                    if let (Some(ws), Some(reason)) = (params.workspace_dir, params.reason) {
                        let step = params.step_name.unwrap_or_else(|| "grompp".into());
                        let cmd = params.command.unwrap_or_else(|| "gmx grompp".into());
                        match record_maxwarn_override_manifest(
                            Path::new(&ws),
                            &step,
                            w,
                            &reason,
                            &warnings_list,
                            &cmd,
                        ) {
                            Ok(manifest_path) => {
                                payload["manifest_recorded"] = serde_json::json!(true);
                                payload["manifest_path"] =
                                    serde_json::json!(manifest_path.display().to_string());
                            }
                            Err(e) => {
                                payload["manifest_recorded"] = serde_json::json!(false);
                                payload["manifest_error"] = serde_json::json!(e.to_string());
                            }
                        }
                    }
                }
                Ok(CallToolResult::success(vec![Content::text(
                    serde_json::to_string_pretty(&payload).unwrap_or_default(),
                )]))
            }
            Err(e) => Ok(CallToolResult::error(vec![Content::text(e.to_string())])),
        }
    }

    #[tool(
        description = "Parse a GROMACS .ndx index file into group names and/or convert ps time range to 1-based MMPBSA frame indices."
    )]
    async fn parse_ndx_and_convert_mmpbsa(
        &self,
        #[tool(aggr)] params: ParseNdxAndMmpbsaParams,
    ) -> Result<CallToolResult, McpError> {
        let mut out = serde_json::Map::new();
        if let Some(ndx) = params.ndx_path {
            out.insert(
                "ndx_groups".into(),
                serde_json::to_value(parse_ndx_groups(Path::new(&ndx))).unwrap_or_default(),
            );
        }
        if let (Some(start), Some(end), Some(dt)) = (params.start_ps, params.end_ps, params.dt_ps) {
            match convert_ps_to_mmpbsa_frames(start, end, dt) {
                Ok((s_frame, e_frame)) => {
                    out.insert(
                        "mmpbsa_frames".into(),
                        serde_json::json!({
                            "start_frame_1based": s_frame,
                            "end_frame_1based": e_frame,
                            "total_frames": e_frame - s_frame + 1,
                        }),
                    );
                }
                Err(e) => {
                    return Ok(CallToolResult::error(vec![Content::text(e.to_string())]));
                }
            }
        }
        Ok(CallToolResult::success(vec![Content::text(
            serde_json::to_string_pretty(&out).unwrap_or_default(),
        )]))
    }

    #[tool(
        description = "Parse a .gro file into box dimensions and 3D atom coordinates for WebGPU/3D viewport or AI inspection."
    )]
    async fn preview_gro_structure(
        &self,
        #[tool(aggr)] params: PreviewGroParams,
    ) -> Result<CallToolResult, McpError> {
        match parse_gro_preview(
            Path::new(&params.gro_path),
            params.max_atoms.unwrap_or(5000),
        ) {
            Ok(preview) => Ok(CallToolResult::success(vec![Content::text(
                serde_json::to_string_pretty(&preview).unwrap_or_default(),
            )])),
            Err(e) => Ok(CallToolResult::error(vec![Content::text(e.to_string())])),
        }
    }

    #[tool(
        description = "Build a safely POSIX-quoted remote SSH command for executing GROMACS or DynaMol on a Linux HPC/cluster node."
    )]
    async fn build_remote_ssh_command(
        &self,
        #[tool(aggr)] params: BuildRemoteSshParams,
    ) -> Result<CallToolResult, McpError> {
        let engine = match MdEngineKind::parse_opt(params.engine.as_deref()) {
            Ok(e) => e,
            Err(err) => return Ok(CallToolResult::error(vec![Content::text(err.to_string())])),
        };
        let exe = params.gmx_bin.unwrap_or_else(|| match engine {
            MdEngineKind::Gromacs => "gmx".into(),
            MdEngineKind::Dynamol => "dynamol".into(),
        });
        let inner = CommandSpec::new(
            &exe,
            params.program_args,
            &format!("Remote {} Command", engine.as_str()),
        );
        match build_ssh_command(
            &params.host,
            params.port.unwrap_or(22),
            &params.user,
            params.key_path.as_deref(),
            params.remote_env_script.as_deref(),
            &params.remote_workdir,
            &inner,
        ) {
            Ok(spec) => Ok(CallToolResult::success(vec![Content::text(
                serde_json::to_string_pretty(&spec).unwrap_or_default(),
            )])),
            Err(e) => Ok(CallToolResult::error(vec![Content::text(e.to_string())])),
        }
    }

    #[tool(
        description = "Build a GROMACS trajectory analysis command or DynaMol OPV analysis/transport command (opv_analyze, opv_transport, rmsd, rmsf, gyrate, sasa, hbond, rdf, msd, energy, mindist, cluster, covar, density)."
    )]
    async fn build_analysis_tool_command(
        &self,
        #[tool(aggr)] params: BuildAnalysisParams,
    ) -> Result<CallToolResult, McpError> {
        let engine = match MdEngineKind::parse_opt(params.engine.as_deref()) {
            Ok(e) => e,
            Err(err) => return Ok(CallToolResult::error(vec![Content::text(err.to_string())])),
        };
        if engine == MdEngineKind::Dynamol {
            let exe = params.gmx_bin.unwrap_or_else(|| "dynamol".into());
            return match build_dynamol_opv_analysis_command(
                &exe,
                &params.tool_name,
                &params.traj_file,
                &params.tpr_file,
                &params.output_file,
                params.selection.as_deref(),
                params.coupling_json.as_deref(),
                Some(Path::new(&params.work_dir)),
            ) {
                Ok(spec) => Ok(CallToolResult::success(vec![Content::text(
                    serde_json::to_string_pretty(&spec).unwrap_or_default(),
                )])),
                Err(e) => Ok(CallToolResult::error(vec![Content::text(e.to_string())])),
            };
        }

        let gmx = params.gmx_bin.unwrap_or_else(|| "gmx".into());
        match build_analysis_command(
            &params.tool_name,
            &gmx,
            &params.tpr_file,
            &params.traj_file,
            params.edr_file.as_deref().unwrap_or("ener.edr"),
            params.ndx_file.as_deref().unwrap_or(""),
            Path::new(&params.work_dir),
            params.b_ps.unwrap_or(0.0),
            params.e_ps.unwrap_or(0.0),
            params.dt_ps.unwrap_or(0.0),
            params.selection.as_deref().unwrap_or(""),
            params.ref_group.as_deref().unwrap_or(""),
            &params.output_file,
        ) {
            Some(spec) => Ok(CallToolResult::success(vec![Content::text(
                serde_json::to_string_pretty(&spec).unwrap_or_default(),
            )])),
            None => Ok(CallToolResult::error(vec![Content::text(format!(
                "Unsupported analysis tool key: {}",
                params.tool_name
            ))])),
        }
    }

    #[tool(
        description = "Audit an .mdp file for hidden CPU-GPU sync killers (tau_p<2.0 -> nstpcouple=2, nstcomm<100, nstlist<100, uncompressed .trr), probe sm_120 PTX compatibility, and optionally plan single-GPU -pinoffset dual-job concurrency."
    )]
    async fn audit_and_tune_mdp(
        &self,
        #[tool(aggr)] params: AuditAndTuneMdpParams,
    ) -> Result<CallToolResult, McpError> {
        let p = Path::new(&params.mdp_text_or_path);
        let mdp_text = if p.is_file() {
            match gmx_core::text::read_text_file_bounded(p, gmx_core::text::MAX_TEXT_READ_BYTES) {
                Ok(t) => t,
                Err(e) => return Ok(CallToolResult::error(vec![Content::text(e.to_string())])),
            }
        } else {
            params.mdp_text_or_path
        };
        let hw = probe_host_hardware_and_gmx(params.gmx_bin.as_deref());
        let report = lint_and_tune_mdp(&mdp_text, hw.cpu_logical_threads, !hw.gpus.is_empty());

        let dual_plan = if let (Some(vram_job), Some(da), Some(db)) = (
            params.single_job_vram_mib,
            params.dual_deffnm_a.as_deref(),
            params.dual_deffnm_b.as_deref(),
        ) {
            let total_vram = hw.gpus.first().map(|g| g.vram_total_mib).unwrap_or(8192);
            let temp = hw.gpus.first().map(|g| g.temperature_c).unwrap_or(50.0);
            plan_dual_gpu_concurrency(
                params.gmx_bin.as_deref().unwrap_or("gmx"),
                da,
                db,
                hw.cpu_logical_threads,
                total_vram,
                vram_job,
                temp,
                None,
            )
            .ok()
        } else {
            None
        };

        Ok(CallToolResult::success(vec![Content::json(
            serde_json::json!({
                "hardware": hw,
                "mdp_audit": report,
                "dual_concurrency": dual_plan,
            }),
        )?]))
    }

    #[tool(
        description = "Export or inspect a zero-drive-path portable dynamol.run_bundle.v1 directory (bundle.json + workflow.json + outputs/) for seamless MolForge / DynaMol-Studio / DynaMol interoperability."
    )]
    async fn manage_dynamol_run_bundle(
        &self,
        #[tool(aggr)] params: ManageRunBundleParams,
    ) -> Result<CallToolResult, McpError> {
        let dir = Path::new(&params.workspace_dir);
        let action = params.action.as_deref().unwrap_or("export");
        if action.eq_ignore_ascii_case("verify") {
            return match verify_molforge_provenance(dir) {
                Ok(rep) => Ok(CallToolResult::success(vec![Content::json(rep)?])),
                Err(e) => Ok(CallToolResult::error(vec![Content::text(e.to_string())])),
            };
        }
        if action.eq_ignore_ascii_case("inspect") {
            return match inspect_dynamol_run_bundle(dir) {
                Ok(b) => {
                    let prov = verify_molforge_provenance(dir).ok();
                    Ok(CallToolResult::success(vec![Content::json(
                        serde_json::json!({
                            "bundle": b,
                            "provenance_audit": prov,
                        }),
                    )?]))
                }
                Err(e) => Ok(CallToolResult::error(vec![Content::text(e.to_string())])),
            };
        }
        let engine = match MdEngineKind::parse_opt(params.engine.as_deref()) {
            Ok(e) => e,
            Err(err) => return Ok(CallToolResult::error(vec![Content::text(err.to_string())])),
        };
        let req = RunBundleExportRequest {
            engine,
            title: params
                .title
                .unwrap_or_else(|| "OPV Blend Run Bundle".into()),
            structure_gro: params.structure_gro.unwrap_or_else(|| "frame.gro".into()),
            topology_top: params.topology_top.unwrap_or_else(|| "system.top".into()),
            mdp_file: params.mdp_file.unwrap_or_else(|| "md.mdp".into()),
            device: "cuda".into(),
            temp_k: 300.0,
            pressure_bar: 1.0,
            nsteps: 500_000,
            dt_ps: 0.002,
            evap_z: params.evap_z,
            evap_every: Some(500),
            evap_templates: params.evap_templates.unwrap_or_default(),
            include_workflow: true,
        };
        match export_dynamol_run_bundle(dir, &req) {
            Ok(summary) => Ok(CallToolResult::success(vec![Content::json(summary)?])),
            Err(e) => Ok(CallToolResult::error(vec![Content::text(e.to_string())])),
        }
    }

    #[tool(
        description = "Evaluate the physical Equilibration Gatekeeper (Fmax convergence, ±5% target temperature stability, 0 LINCS warnings, no volume collapse) on md.log or outputs/telemetry.jsonl."
    )]
    async fn evaluate_stage_equilibration_gate(
        &self,
        #[tool(aggr)] params: EvaluateGateParams,
    ) -> Result<CallToolResult, McpError> {
        let t_ref = params.target_temp_k.unwrap_or(300.0);
        let max_fmax = params.max_fmax_threshold.unwrap_or(1000.0);
        match read_md_telemetry_incremental(Path::new(&params.log_or_jsonl_path), 0, Some(t_ref)) {
            Ok(snap) => {
                let verdict = evaluate_equilibration_gate(&params.stage, &snap, t_ref, max_fmax);
                Ok(CallToolResult::success(vec![Content::json(verdict)?]))
            }
            Err(e) => Ok(CallToolResult::error(vec![Content::text(e.to_string())])),
        }
    }

    #[tool(
        description = "Export a molnova.scene.v1 600 DPI Journal Glossy CPK + Tachyon AO scene JSON for MolNova 3D trajectory/morphology rendering, with optional allowlist-checked render CommandSpec."
    )]
    async fn export_molnova_scene_bundle(
        &self,
        #[tool(aggr)] params: ExportMolnovaParams,
    ) -> Result<CallToolResult, McpError> {
        let dir = Path::new(&params.workspace_dir);
        let dpi = params.dpi.unwrap_or(600);
        let req = MolnovaSceneRequest {
            title: "OPV Active Layer Morphology".into(),
            structure_file: params.structure_file,
            trajectory_file: params.trajectory_file,
            topology_file: params.topology_file,
            donor_resname: params.donor_resname,
            acceptor_resname: params.acceptor_resname,
            guest_resname: params.guest_resname,
            background: "transparent".into(),
            dpi,
        };
        match export_molnova_scene_file(dir, &req) {
            Ok((scene_path, scene)) => {
                let cmd = params.molnova_bin.as_deref().and_then(|bin| {
                    build_molnova_command(
                        bin,
                        "outputs/molnova_scene.json",
                        params.headless_out_png.as_deref(),
                        Some(dir),
                        dpi,
                    )
                    .ok()
                });
                Ok(CallToolResult::success(vec![Content::json(
                    serde_json::json!({
                        "scene_path": scene_path.display().to_string(),
                        "scene": scene,
                        "molnova_command": cmd,
                    }),
                )?]))
            }
            Err(e) => Ok(CallToolResult::error(vec![Content::text(e.to_string())])),
        }
    }

    #[tool(
        description = "Index a GROMACS .xtc or DynaMol .dmtj (v1/v2 variable-atom evaporation) binary trajectory via pure-Rust sparse header scanning, returning format, frame count, atom count range, time span (ps), and optional .gro/.pdb topology compatibility."
    )]
    async fn inspect_xtc_trajectory(
        &self,
        #[tool(aggr)] params: InspectXtcParams,
    ) -> Result<CallToolResult, McpError> {
        let xtc_p = Path::new(&params.xtc_path);
        let is_dmtj = xtc_p
            .extension()
            .and_then(|e| e.to_str())
            .map(|s| s.eq_ignore_ascii_case("dmtj"))
            .unwrap_or(false);

        let topo_match = if let Some(ref tp) = params.topology_path {
            let reg = XtcSessionRegistry::default();
            match reg.open_session(xtc_p, Some(Path::new(tp)), 4500) {
                Ok(s) => serde_json::json!({
                    "compatible": true,
                    "format": s.format,
                    "match_mode": s.match_mode,
                    "streamed_atoms": s.streamed_atoms,
                    "has_variable_atoms": s.has_variable_atoms,
                    "min_atoms_in_traj": s.min_atoms_in_traj,
                }),
                Err(e) => serde_json::json!({
                    "compatible": false,
                    "error": e.to_string(),
                }),
            }
        } else {
            serde_json::Value::Null
        };

        if is_dmtj {
            match scan_dmtj_index(xtc_p) {
                Ok(idx) => Ok(CallToolResult::success(vec![Content::json(
                    serde_json::json!({
                        "xtc_path": params.xtc_path,
                        "format": format!("dmtj_v{}", idx.version),
                        "natoms": idx.initial_atoms,
                        "min_atoms": idx.min_atoms,
                        "max_atoms": idx.max_atoms,
                        "has_variable_atoms": idx.has_variable_atoms,
                        "total_frames": idx.frames.len(),
                        "start_time_ps": idx.frames.first().map(|f| f.time_ps).unwrap_or(0.0),
                        "end_time_ps": idx.frames.last().map(|f| f.time_ps).unwrap_or(0.0),
                        "first_step": idx.frames.first().map(|f| f.step).unwrap_or(0),
                        "last_step": idx.frames.last().map(|f| f.step).unwrap_or(0),
                        "topology_check": topo_match,
                    }),
                )?])),
                Err(e) => Ok(CallToolResult::error(vec![Content::text(e.to_string())])),
            }
        } else {
            match scan_or_load_xtc_index(xtc_p) {
                Ok((natoms, frames)) => Ok(CallToolResult::success(vec![Content::json(
                    serde_json::json!({
                        "xtc_path": params.xtc_path,
                        "format": "xtc",
                        "natoms": natoms,
                        "min_atoms": natoms,
                        "max_atoms": natoms,
                        "has_variable_atoms": false,
                        "total_frames": frames.len(),
                        "start_time_ps": frames.first().map(|f| f.time_ps).unwrap_or(0.0),
                        "end_time_ps": frames.last().map(|f| f.time_ps).unwrap_or(0.0),
                        "first_step": frames.first().map(|f| f.step).unwrap_or(0),
                        "last_step": frames.last().map(|f| f.step).unwrap_or(0),
                        "topology_check": topo_match,
                    }),
                )?])),
                Err(e) => Ok(CallToolResult::error(vec![Content::text(e.to_string())])),
            }
        }
    }

    #[tool(
        description = "Seed a self-contained built-in 24-atom OPV PM6:CF demo workspace ('demo_box/') with real .xtc, enx v5 .edr, variable-atom .dmtj, opv.qc_couplings.v1 JSON, self-contained .top/.itp, .gro, .mdp, .xvg, md.log, and FINAL_RESULTS_MMPBSA.dat."
    )]
    async fn seed_demo_workspace(
        &self,
        #[tool(aggr)] params: SeedDemoParams,
    ) -> Result<CallToolResult, McpError> {
        match seed_demo_workspace(Path::new(&params.base_dir)) {
            Ok(summary) => Ok(CallToolResult::success(vec![Content::json(summary)?])),
            Err(e) => Ok(CallToolResult::error(vec![Content::text(e.to_string())])),
        }
    }

    #[tool(
        description = "Parse a GROMACS .edr binary energy file (enx v1..v5 XDR, single or double precision) in pure Rust without calling gmx energy, returning thermodynamic term metadata, frame count, and mean/min/final statistics."
    )]
    async fn inspect_edr_energy(
        &self,
        #[tool(aggr)] params: InspectEdrParams,
    ) -> Result<CallToolResult, McpError> {
        let cap = params.max_points.unwrap_or(400).clamp(50, 5000);
        match parse_edr_with_summary(Path::new(&params.edr_path), cap) {
            Ok((summary, xvg)) => {
                let stats: Vec<serde_json::Value> = xvg
                    .series
                    .iter()
                    .map(|s| {
                        let n = s.points.len().max(1) as f64;
                        let sum: f64 = s.points.iter().map(|p| p[1]).sum();
                        let mean = sum / n;
                        let first = s.points.first().map(|p| p[1]).unwrap_or(0.0);
                        let last = s.points.last().map(|p| p[1]).unwrap_or(0.0);
                        serde_json::json!({
                            "label": s.label,
                            "samples": s.points.len(),
                            "mean": (mean * 1000.0).round() / 1000.0,
                            "initial": (first * 1000.0).round() / 1000.0,
                            "final": (last * 1000.0).round() / 1000.0,
                        })
                    })
                    .collect();
                Ok(CallToolResult::success(vec![Content::json(
                    serde_json::json!({
                        "summary": summary,
                        "series_statistics": stats,
                    }),
                )?]))
            }
            Err(e) => Ok(CallToolResult::error(vec![Content::text(e.to_string())])),
        }
    }

    #[tool(
        description = "Run a pure-Rust GROMACS/DynaMol topology pre-flight audit (#include/#define/#ifdef expansion, [ atomtypes ] directive order, .gro/.pdb atom-count parity, exact net charge & genion counter-ion prescription) plus optional MolForge opv.qc_couplings.v1 sidecar discovery."
    )]
    async fn audit_topology_and_qc_couplings(
        &self,
        #[tool(aggr)] params: AuditTopologyAndQcParams,
    ) -> Result<CallToolResult, McpError> {
        let top_p = Path::new(&params.top_path);
        let struct_opt = params
            .structure_path
            .as_deref()
            .filter(|s| !s.is_empty())
            .map(Path::new);
        match audit_topology_preflight(top_p, struct_opt, &params.defines) {
            Ok(report) => {
                let ws_dir = params
                    .workspace_dir
                    .as_deref()
                    .filter(|s| !s.is_empty())
                    .map(Path::new)
                    .or_else(|| top_p.parent());
                let qc_sidecars = ws_dir
                    .and_then(|d| inspect_opv_qc_couplings_dir(d).ok())
                    .unwrap_or_default();
                let opv_molecules = ws_dir
                    .and_then(|d| inspect_opv_molecules_dir(d).ok())
                    .unwrap_or_default();
                let provenance_audit = ws_dir.and_then(|d| verify_molforge_provenance(d).ok());
                let pipeline_preview = ws_dir
                    .filter(|_| !qc_sidecars.is_empty())
                    .and_then(|d| build_molforge_opv_pipeline(d, "dynamol", "cuda", 8).ok());
                Ok(CallToolResult::success(vec![Content::json(
                    serde_json::json!({
                        "topology_audit": report,
                        "opv_molecules": opv_molecules,
                        "qc_couplings_sidecars": qc_sidecars,
                        "provenance_audit": provenance_audit,
                        "molforge_dynamol_pipeline": pipeline_preview,
                    }),
                )?]))
            }
            Err(e) => Ok(CallToolResult::error(vec![Content::text(e.to_string())])),
        }
    }
}

#[tool(tool_box)]
impl ServerHandler for GmxMcpServer {
    fn get_info(&self) -> ServerInfo {
        ServerInfo {
            instructions: Some(
                "DynaMol-Studio Dual-Engine MCP Server (GROMACS + DynaMol): inspect workspaces & .xtc binary trajectories, seed built-in OPV demo boxes, audit/tune MDP GPU sync bottlenecks, manage dynamol.run_bundle.v1 packages, enforce physical equilibration gates & -maxwarn 0 policies, stream telemetry.jsonl/md.log, and export molnova.scene.v1 600 DPI 3D rendering bundles."
                    .into(),
            ),
            capabilities: ServerCapabilities::builder().enable_tools().build(),
            server_info: Implementation {
                name: "gmx-mcp".into(),
                version: env!("CARGO_PKG_VERSION").into(),
            },
            ..Default::default()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mcp_server_initializes_cleanly_with_all_22_tools() {
        let server = GmxMcpServer::new();
        let info = server.get_info();
        assert!(info.capabilities.tools.is_some());
        assert_eq!(info.server_info.name, "gmx-mcp");
        assert_eq!(info.server_info.version, env!("CARGO_PKG_VERSION"));
        let tools = GmxMcpServer::tool_box().list();
        assert_eq!(tools.len(), 22);
    }
}
