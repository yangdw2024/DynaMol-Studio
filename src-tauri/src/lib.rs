use std::path::Path;
use std::process::Stdio;

use gmx_core::{
    ai_bridge::{
        build_diagnostic_prompt, detect_ai_cli_bridges, run_ai_cli_bridge,
        run_openai_compatible_chat, validate_openai_endpoint_url, AiCliBridgeInfo,
    },
    autotuner::{
        build_20ps_benchmark_plan, build_smart_resume_command,
        build_windows_scratch_staging_script, check_binary_trajectory_integrity,
        evaluate_equilibration_gate, lint_and_tune_mdp, list_opv_workflow_templates,
        plan_dual_gpu_concurrency, probe_host_hardware_and_gmx, BenchmarkSuitePlan,
        BinaryIntegrityReport, DualConcurrencyPlan, EquilibrationGateVerdict, HostHardwareAudit,
        MdpAuditReport, OpvWorkflowTemplate, SmartResumePlan,
    },
    ecosystem::{
        build_cloud_muse_script, build_dual_engine_md_commands, build_dynamol_opv_analysis_command,
        build_molforge_opv_pipeline, build_molnova_command, export_dynamol_run_bundle,
        export_molnova_scene_file, inspect_dynamol_run_bundle, inspect_opv_molecules_dir,
        inspect_opv_qc_couplings_dir, verify_molforge_provenance, DualEngineRunRequest,
        DynamolRunBundle, MdEngineKind, MolnovaSceneRequest, MolnovaSceneV1, OpvMoleculeV1,
        OpvQcCouplingsV1, ProvenanceVerifyReport, RunBundleExportRequest, RunBundleSummary,
    },
    edr::{inspect_edr_summary, EdrFileSummary},
    mdp::{
        build_annealing_mdp_with_groups, build_plumed_abf_with_cv, build_plumed_metad_with_cv,
        build_simple_mdp_with_opts,
    },
    mmpbsa::{
        build_mmpbsa_in, build_mmpbsa_run_command, parse_mmpbsa_results_dat, MmpbsaConfig,
        MmpbsaResultSummary,
    },
    rpc::{dispatch_studio_rpc, StudioRpcState},
    runner::{
        build_analysis_command, build_full_md_pipeline, convert_ps_to_mmpbsa_frames,
        parse_ndx_groups, CommandSpec, MdPipelineConfig,
    },
    sa::{
        delete_solvent_molecules_gro, rollback_backup_file, SolventDeleteResult,
        SolventDeleteStrategy,
    },
    targets::{
        backup_before_overwrite, build_remote_cluster_probe_cmd, build_remote_list_dir_cmd,
        build_remote_tail_cmd, build_scheduler_cancel_cmd, build_scheduler_status_cmd,
        build_scheduler_submit_cmd, build_scp_pull_command, build_slurm_sbatch_script,
        build_ssh_command, ExecutionTarget, SlurmJobConfig, SshProfile,
    },
    telemetry::{
        build_resume_mdrun_command, parse_md_telemetry_chunk, read_md_telemetry_incremental,
        MdTelemetrySnapshot,
    },
    text::{
        decode_text_bytes, probe_environment, read_text_file_bounded, validate_cli_arg,
        validate_fs_path, validate_studio_job_program, EnvironmentProbe, MAX_TEXT_READ_BYTES,
    },
    topology_lint::{audit_topology_preflight, TopologyPreflightReport},
    validation::{
        extract_grompp_warnings, load_structure_for_3d, parse_gro_preview,
        record_maxwarn_override_manifest, validate_gro_structure, validate_md_log, GroPreview,
        Structure3DData, ValidationResult,
    },
    workspace::{
        app_state_base_dir, inspect_workspace_dir, integrate_ligand_itp_into_top,
        write_workspace_file_with_backup, WorkspaceOverview,
    },
    xtc::{seed_demo_workspace, DemoWorkspaceSummary, XtcSessionRegistry, XtcTrajectorySummary},
    xvg::{parse_xvg_file, XvgData},
};
use serde::Serialize;
use tokio::io::AsyncWriteExt;
use tokio::process::Command;

async fn run_command_spec_captured(
    spec: &CommandSpec,
    timeout_secs: u64,
) -> Result<String, String> {
    let mut cmd = Command::new(&spec.program);
    cmd.args(&spec.args)
        .stdin(if spec.stdin.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    #[cfg(target_os = "windows")]
    cmd.creation_flags(0x0800_0000);

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("无法启动 {}: {e}", spec.program))?;
    if let (Some(mut stdin), Some(input)) = (child.stdin.take(), spec.stdin.clone()) {
        tokio::spawn(async move {
            let _ = stdin.write_all(input.as_bytes()).await;
        });
    }
    let output = tokio::time::timeout(
        std::time::Duration::from_secs(timeout_secs.clamp(5, 120)),
        child.wait_with_output(),
    )
    .await
    .map_err(|_| format!("命令执行超时 ({timeout_secs}s): {}", spec.description))?
    .map_err(|e| format!("等待命令失败: {e}"))?;

    let stdout = decode_text_bytes(&output.stdout);
    let stderr = decode_text_bytes(&output.stderr);
    if output.status.success() {
        Ok(stdout)
    } else {
        Err(format!(
            "{} 失败 (code={:?}): {}",
            spec.description,
            output.status.code(),
            if stderr.trim().is_empty() {
                stdout.trim()
            } else {
                stderr.trim()
            }
        ))
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct JobLogEvent {
    pub job_id: String,
    pub stream: String,
    pub line: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct JobStatusEvent {
    pub job_id: String,
    pub status: String,
    pub exit_code: Option<i32>,
    pub warnings: Vec<String>,
}

#[tauri::command]
fn inspect_workspace(workspace_dir: String) -> WorkspaceOverview {
    inspect_workspace_dir(&workspace_dir)
}

#[tauri::command]
fn parse_gro_preview_cmd(gro_path: String, max_atoms: Option<usize>) -> Result<GroPreview, String> {
    parse_gro_preview(Path::new(&gro_path), max_atoms.unwrap_or(6000)).map_err(|e| e.to_string())
}

#[tauri::command]
fn load_structure_3d_cmd(
    path: String,
    max_solvent_atoms: Option<usize>,
) -> Result<Structure3DData, String> {
    load_structure_for_3d(Path::new(&path), max_solvent_atoms.unwrap_or(4500))
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn parse_xvg_cmd(xvg_path: String, max_points: Option<usize>) -> Result<XvgData, String> {
    parse_xvg_file(Path::new(&xvg_path), max_points.unwrap_or(2000)).map_err(|e| e.to_string())
}

#[tauri::command]
fn validate_gro_cmd(gro_path: String) -> ValidationResult {
    validate_gro_structure(Path::new(&gro_path))
}

#[tauri::command]
fn validate_log_cmd(log_path: String) -> ValidationResult {
    validate_md_log(Path::new(&log_path))
}

// ── Phase A: Live MD Telemetry & Resume Command ─────────────────────────
#[tauri::command]
fn read_md_telemetry_cmd(
    log_path: String,
    byte_offset: u64,
    target_temp_k: Option<f64>,
) -> Result<MdTelemetrySnapshot, String> {
    read_md_telemetry_incremental(Path::new(&log_path), byte_offset, target_temp_k)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn build_resume_mdrun_cmd(deffnm: String, gmx_path: String) -> Result<CommandSpec, String> {
    build_resume_mdrun_command(&deffnm, &gmx_path).map_err(|e| e.to_string())
}

#[tauri::command]
fn build_md_pipeline_cmd(cfg: MdPipelineConfig) -> Result<Vec<CommandSpec>, String> {
    build_full_md_pipeline(&cfg).map_err(|e| e.to_string())
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn build_mdp_file_cmd(
    kind: String,
    temp_k: f64,
    nsteps: u64,
    dt: f64,
    tau_t: f64,
    anneal_temps: Option<String>,
    anneal_times: Option<String>,
    tc_grps: Option<String>,
    plumed_cv: Option<String>,
    plumed_atoms: Option<String>,
    plumed_biasfactor: Option<f64>,
    plumed_height: Option<f64>,
    plumed_sigma: Option<f64>,
    plumed_min: Option<f64>,
    plumed_max: Option<f64>,
    plumed_bins: Option<i32>,
) -> String {
    match kind.as_str() {
        "anneal" => {
            let times: Vec<f64> = anneal_times
                .as_deref()
                .unwrap_or("0 500 1000")
                .split_whitespace()
                .filter_map(|s| s.parse().ok())
                .collect();
            let temps: Vec<f64> = anneal_temps
                .as_deref()
                .unwrap_or("300 450 300")
                .split_whitespace()
                .filter_map(|s| s.parse().ok())
                .collect();
            build_annealing_mdp_with_groups("anneal", &times, &temps, "single", tc_grps.as_deref())
        }
        "plumed_metad" => build_plumed_metad_with_cv(
            plumed_cv.as_deref().unwrap_or("DISTANCE"),
            plumed_atoms.as_deref().unwrap_or("1,8"),
            plumed_biasfactor.unwrap_or(10.0),
            plumed_height.unwrap_or(1.2),
            plumed_sigma.unwrap_or(0.05),
            temp_k,
            500,
        ),
        "plumed_abf" => build_plumed_abf_with_cv(
            plumed_cv.as_deref().unwrap_or("DISTANCE"),
            plumed_atoms.as_deref().unwrap_or("1,8"),
            plumed_min.unwrap_or(0.2),
            plumed_max.unwrap_or(2.5),
            plumed_bins.unwrap_or(50),
        ),
        _ => build_simple_mdp_with_opts(
            &kind,
            dt,
            nsteps as i64,
            temp_k,
            1.0,
            tau_t,
            tc_grps.as_deref(),
        ),
    }
}

#[tauri::command]
fn build_mmpbsa_in_cmd(cfg: MmpbsaConfig) -> String {
    build_mmpbsa_in(&cfg)
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn build_mmpbsa_run_cmd(
    exe: String,
    input_in: String,
    tpr: String,
    xtc: String,
    ndx: String,
    top: Option<String>,
    receptor_group: usize,
    ligand_group: usize,
    output_dat: String,
    ff_preset: Option<String>,
) -> Result<CommandSpec, String> {
    build_mmpbsa_run_command(
        &exe,
        &input_in,
        &tpr,
        &xtc,
        &ndx,
        top.as_deref(),
        receptor_group,
        ligand_group,
        &output_dat,
        ff_preset.as_deref(),
    )
    .map_err(|e| e.to_string())
}

#[tauri::command]
fn parse_mmpbsa_results_cmd(dat_path: String) -> Result<MmpbsaResultSummary, String> {
    parse_mmpbsa_results_dat(Path::new(&dat_path)).map_err(|e| e.to_string())
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn build_analysis_cmd(
    key: String,
    gmx: String,
    tpr: String,
    xtc: String,
    edr: String,
    ndx: String,
    work_dir: String,
    b_ps: f64,
    e_ps: f64,
    dt_ps: f64,
    sel: String,
    ref_grp: String,
    out: String,
) -> Option<CommandSpec> {
    build_analysis_command(
        &key,
        &gmx,
        &tpr,
        &xtc,
        &edr,
        &ndx,
        Path::new(&work_dir),
        b_ps,
        e_ps,
        dt_ps,
        &sel,
        &ref_grp,
        &out,
    )
}

#[tauri::command]
fn convert_mmpbsa_frames_cmd(
    start_ps: f64,
    end_ps: f64,
    dt_ps: f64,
) -> Result<(usize, usize), String> {
    convert_ps_to_mmpbsa_frames(start_ps, end_ps, dt_ps).map_err(|e| e.to_string())
}

#[tauri::command]
fn parse_ndx_cmd(ndx_path: String) -> Vec<(usize, String)> {
    parse_ndx_groups(Path::new(&ndx_path))
}

#[tauri::command]
fn delete_solvent_sa_cmd(
    in_gro: String,
    out_gro: String,
    in_top: String,
    out_top: String,
    solvent_resname: String,
    delete_count: usize,
    strategy: SolventDeleteStrategy,
) -> Result<SolventDeleteResult, String> {
    delete_solvent_molecules_gro(
        Path::new(&in_gro),
        Path::new(&out_gro),
        Path::new(&in_top),
        Path::new(&out_top),
        &solvent_resname,
        delete_count,
        strategy,
    )
    .map_err(|e| e.to_string())
}

#[tauri::command]
fn record_maxwarn_override_cmd(
    work_dir: String,
    step_name: String,
    maxwarn: i32,
    reason: String,
    grompp_output: String,
    command: String,
) -> Result<String, String> {
    let warnings = extract_grompp_warnings(&grompp_output);
    record_maxwarn_override_manifest(
        Path::new(&work_dir),
        &step_name,
        maxwarn,
        &reason,
        &warnings,
        &command,
    )
    .map(|p| p.display().to_string())
    .map_err(|e| e.to_string())
}

#[tauri::command]
fn build_slurm_script_cmd(cfg: SlurmJobConfig) -> String {
    build_slurm_sbatch_script(&cfg)
}

#[tauri::command]
async fn test_ssh_connection_cmd(
    host: String,
    port: u16,
    username: String,
    identity_file: Option<String>,
    remote_env_script: Option<String>,
    remote_workdir: String,
) -> Result<String, String> {
    let probe = CommandSpec::new(
        "gmx",
        vec!["--version".into()],
        "Remote GROMACS environment probe",
    );
    let spec = build_ssh_command(
        &host,
        port,
        &username,
        identity_file.as_deref(),
        remote_env_script.as_deref(),
        &remote_workdir,
        &probe,
    )
    .map_err(|e| e.to_string())?;

    let stdout = run_command_spec_captured(&spec, 20).await?;
    let version = stdout
        .lines()
        .find(|line| line.contains("GROMACS version"))
        .ok_or("远程命令未返回可识别的 GROMACS 版本")?;
    Ok(format!("{username}@{host}:{port} · {}", version.trim()))
}

// ── Phase B: Remote SSH / HPC Multi-Node & Scheduler Commands ───────────
#[tauri::command]
async fn probe_remote_cluster_cmd(
    host: String,
    port: u16,
    username: String,
    identity_file: Option<String>,
    remote_env_script: Option<String>,
) -> Result<String, String> {
    let spec = build_remote_cluster_probe_cmd(
        &host,
        port,
        &username,
        identity_file.as_deref(),
        remote_env_script.as_deref(),
    )
    .map_err(|e| e.to_string())?;
    run_command_spec_captured(&spec, 25).await
}

#[tauri::command]
async fn list_remote_dir_cmd(
    host: String,
    port: u16,
    username: String,
    identity_file: Option<String>,
    remote_dir: String,
) -> Result<Vec<String>, String> {
    let spec = build_remote_list_dir_cmd(
        &host,
        port,
        &username,
        identity_file.as_deref(),
        &remote_dir,
    )
    .map_err(|e| e.to_string())?;
    let out = run_command_spec_captured(&spec, 20).await?;
    Ok(out
        .lines()
        .map(|l| l.trim().to_string())
        .filter(|l| !l.is_empty())
        .collect())
}

#[tauri::command]
async fn tail_remote_log_cmd(
    host: String,
    port: u16,
    username: String,
    identity_file: Option<String>,
    remote_log_path: String,
    max_bytes: Option<u64>,
    target_temp_k: Option<f64>,
) -> Result<MdTelemetrySnapshot, String> {
    let cap = max_bytes.unwrap_or(262_144);
    let spec = build_remote_tail_cmd(
        &host,
        port,
        &username,
        identity_file.as_deref(),
        &remote_log_path,
        cap,
    )
    .map_err(|e| e.to_string())?;
    let raw = run_command_spec_captured(&spec, 20).await?;
    let len = raw.len() as u64;
    Ok(parse_md_telemetry_chunk(
        &raw,
        &format!("ssh://{username}@{host}:{port}{remote_log_path}"),
        target_temp_k,
        0,
        len,
        len,
        len >= cap,
        false,
    ))
}

#[tauri::command]
async fn pull_remote_artifact_cmd(
    host: String,
    port: u16,
    username: String,
    identity_file: Option<String>,
    remote_file: String,
    local_work_dir: String,
    local_filename: String,
) -> Result<String, String> {
    let work_dir = Path::new(&local_work_dir);
    validate_fs_path(work_dir).map_err(|e| e.to_string())?;
    std::fs::create_dir_all(work_dir).map_err(|e| format!("创建本地工作目录失败: {e}"))?;
    let (spec, dest) = build_scp_pull_command(
        &host,
        port,
        &username,
        identity_file.as_deref(),
        &remote_file,
        work_dir,
        &local_filename,
    )
    .map_err(|e| e.to_string())?;
    let bak = backup_before_overwrite(&dest).map_err(|e| e.to_string())?;
    run_command_spec_captured(&spec, 60).await?;
    Ok(match bak {
        Some(bp) => format!(
            "已拉取至 {}（覆盖前已备份 {}）",
            dest.display(),
            bp.display()
        ),
        None => format!("已拉取至 {}", dest.display()),
    })
}

#[tauri::command]
async fn scheduler_submit_cmd(
    host: String,
    port: u16,
    username: String,
    identity_file: Option<String>,
    scheduler: String,
    remote_workdir: String,
    script_filename: String,
) -> Result<String, String> {
    let spec = build_scheduler_submit_cmd(
        &host,
        port,
        &username,
        identity_file.as_deref(),
        &scheduler,
        &remote_workdir,
        &script_filename,
    )
    .map_err(|e| e.to_string())?;
    run_command_spec_captured(&spec, 25).await
}

#[tauri::command]
async fn scheduler_status_cmd(
    host: String,
    port: u16,
    username: String,
    identity_file: Option<String>,
    scheduler: String,
    job_id: String,
) -> Result<String, String> {
    let spec = build_scheduler_status_cmd(
        &host,
        port,
        &username,
        identity_file.as_deref(),
        &scheduler,
        &job_id,
    )
    .map_err(|e| e.to_string())?;
    run_command_spec_captured(&spec, 20).await
}

#[tauri::command]
async fn scheduler_cancel_cmd(
    host: String,
    port: u16,
    username: String,
    identity_file: Option<String>,
    scheduler: String,
    job_id: String,
) -> Result<String, String> {
    let spec = build_scheduler_cancel_cmd(
        &host,
        port,
        &username,
        identity_file.as_deref(),
        &scheduler,
        &job_id,
    )
    .map_err(|e| e.to_string())?;
    run_command_spec_captured(&spec, 20).await
}

#[tauri::command]
fn load_ssh_profiles_cmd() -> Result<Vec<SshProfile>, String> {
    let Some(base) = app_state_base_dir() else {
        return Ok(Vec::new());
    };
    let path = base.join("ssh_profiles.json");
    if !path.is_file() {
        return Ok(Vec::new());
    }
    let content = read_text_file_bounded(&path, 1024 * 1024).map_err(|e| e.to_string())?;
    serde_json::from_str::<Vec<SshProfile>>(&content).map_err(|e| format!("解析 SSH 配置失败: {e}"))
}

#[tauri::command]
fn save_ssh_profiles_cmd(profiles: Vec<SshProfile>) -> Result<(), String> {
    for p in &profiles {
        validate_cli_arg(&p.id, "Profile ID").map_err(|e| e.to_string())?;
        validate_cli_arg(&p.label, "Profile Label").map_err(|e| e.to_string())?;
        validate_cli_arg(&p.host, "SSH Host").map_err(|e| e.to_string())?;
        validate_cli_arg(&p.username, "SSH Username").map_err(|e| e.to_string())?;
        if let Some(ref k) = p.identity_file {
            validate_cli_arg(k, "SSH Key Path").map_err(|e| e.to_string())?;
        }
    }
    let base = app_state_base_dir().ok_or("无法确定应用数据目录")?;
    std::fs::create_dir_all(&base).map_err(|e| format!("创建数据目录失败: {e}"))?;
    let path = base.join("ssh_profiles.json");
    let _ = backup_before_overwrite(&path);
    let json = serde_json::to_string_pretty(&profiles).map_err(|e| e.to_string())?;
    std::fs::write(&path, json).map_err(|e| format!("写入 SSH 配置失败: {e}"))
}

// ── Phase C: AI Agent & Diagnostic Bridge Commands ──────────────────────
#[tauri::command]
fn detect_ai_cli_bridges_cmd() -> Vec<AiCliBridgeInfo> {
    detect_ai_cli_bridges()
}

#[tauri::command]
async fn run_ai_cli_bridge_cmd(
    provider: String,
    prompt: String,
    timeout_secs: Option<u64>,
) -> Result<String, String> {
    run_ai_cli_bridge(&provider, &prompt, timeout_secs.unwrap_or(120))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn build_diagnostic_prompt_cmd(
    task_kind: String,
    env_summary: String,
    manifest_json: Option<String>,
    telemetry_summary: String,
    xvg_stats: Option<String>,
    user_question: Option<String>,
) -> String {
    build_diagnostic_prompt(
        &task_kind,
        &env_summary,
        manifest_json.as_deref(),
        &telemetry_summary,
        xvg_stats.as_deref(),
        user_question.as_deref(),
    )
}

#[tauri::command]
fn validate_ai_endpoint_cmd(endpoint_url: String) -> Result<String, String> {
    let ep = validate_openai_endpoint_url(&endpoint_url).map_err(|e| e.to_string())?;
    Ok(format!("已通过 SSRF 校验: {} ({})", ep.url, ep.pinned_ip))
}

#[tauri::command]
async fn run_openai_compatible_chat_cmd(
    endpoint_url: String,
    api_key: String,
    model: String,
    prompt: String,
    timeout_secs: Option<u64>,
) -> Result<String, String> {
    run_openai_compatible_chat(
        &endpoint_url,
        &api_key,
        &model,
        &prompt,
        timeout_secs.unwrap_or(90),
    )
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
fn probe_environment_cmd() -> EnvironmentProbe {
    probe_environment()
}

#[tauri::command]
fn rollback_backup_cmd(path: String) -> Result<bool, String> {
    rollback_backup_file(Path::new(&path)).map_err(|e| e.to_string())
}

#[tauri::command]
fn read_manifest_cmd(work_dir: String) -> Result<Option<String>, String> {
    let dir = Path::new(&work_dir);
    validate_fs_path(dir).map_err(|e| e.to_string())?;
    let manifest_path = dir.join("simulation_manifest.json");
    if !manifest_path.is_file() {
        return Ok(None);
    }
    read_text_file_bounded(&manifest_path, MAX_TEXT_READ_BYTES)
        .map(Some)
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn submit_job(
    jobs: tauri::State<'_, gmx_core::jobs::Jobs>,
    target: ExecutionTarget,
    work_dir: String,
    specs: Vec<CommandSpec>,
) -> Result<String, String> {
    if matches!(target, ExecutionTarget::Local { .. }) {
        let wd = Path::new(&work_dir);
        for spec in &specs {
            validate_studio_job_program(&spec.program, Some(wd), true)
                .map_err(|e| e.to_string())?;
        }
    }
    jobs.submit(target, work_dir, specs)
}

#[tauri::command]
fn job_status(
    jobs: tauri::State<'_, gmx_core::jobs::Jobs>,
    id: String,
) -> Result<gmx_core::jobs::JobSnapshot, String> {
    jobs.status(&id)
}

#[tauri::command]
fn list_jobs(jobs: tauri::State<'_, gmx_core::jobs::Jobs>) -> Vec<gmx_core::jobs::JobSnapshot> {
    jobs.list()
}

#[tauri::command]
fn job_logs_since(
    jobs: tauri::State<'_, gmx_core::jobs::Jobs>,
    id: String,
    after_sequence: u64,
) -> Result<Vec<gmx_core::jobs::JobLog>, String> {
    jobs.logs_since(&id, after_sequence)
}

#[tauri::command]
fn cancel_job(jobs: tauri::State<'_, gmx_core::jobs::Jobs>, id: String) -> Result<(), String> {
    jobs.cancel(&id)
}

#[tauri::command]
fn get_mcp_client_config_cmd(binary_path: Option<String>) -> String {
    let exe = binary_path
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| {
            std::env::current_exe()
                .ok()
                .and_then(|p| p.parent().map(|d| d.join("gmx-mcp.exe")))
                .map(|p| p.display().to_string())
                .unwrap_or_else(|| "gmx-mcp".into())
        });

    serde_json::to_string_pretty(&serde_json::json!({
        "mcpServers": {
            "gromacs-studio": {
                "command": exe,
                "args": []
            }
        }
    }))
    .unwrap_or_default()
}

#[tauri::command]
async fn pick_folder(initial_path: Option<String>) -> Option<String> {
    let mut dialog = rfd::AsyncFileDialog::new();
    if let Some(p) = initial_path.as_deref().filter(|s| !s.trim().is_empty()) {
        dialog = dialog.set_directory(p);
    }
    dialog
        .pick_folder()
        .await
        .map(|handle| handle.path().display().to_string())
}

#[tauri::command]
async fn pick_file(
    initial_path: Option<String>,
    filter_name: Option<String>,
    extensions: Option<Vec<String>>,
) -> Option<String> {
    let mut dialog = rfd::AsyncFileDialog::new();
    if let Some(p) = initial_path.as_deref().filter(|s| !s.trim().is_empty()) {
        dialog = dialog.set_directory(p);
    }
    if let (Some(name), Some(exts)) = (filter_name, extensions) {
        let ext_slices: Vec<&str> = exts.iter().map(|s| s.as_str()).collect();
        dialog = dialog.add_filter(&name, &ext_slices);
    }
    dialog
        .pick_file()
        .await
        .map(|handle| handle.path().display().to_string())
}

#[tauri::command]
fn write_file_cmd(path: String, content: String) -> Result<(), String> {
    write_workspace_file_with_backup(Path::new(&path), &content).map(|_| ())
}

#[tauri::command]
fn read_file_cmd(path: String) -> Result<String, String> {
    read_text_file_bounded(Path::new(&path), MAX_TEXT_READ_BYTES)
        .map_err(|e| format!("读取文件失败 {path}: {e}"))
}

#[tauri::command]
fn open_xtc_session_cmd(
    xtc: tauri::State<'_, XtcSessionRegistry>,
    xtc_path: String,
    topology_path: Option<String>,
    max_solvent_atoms: Option<usize>,
) -> Result<XtcTrajectorySummary, String> {
    xtc.open_session(
        Path::new(&xtc_path),
        topology_path.as_deref().map(Path::new),
        max_solvent_atoms.unwrap_or(4500),
    )
    .map_err(|e| e.to_string())
}

#[tauri::command]
fn get_xtc_frame_bin_cmd(
    xtc: tauri::State<'_, XtcSessionRegistry>,
    session_id: String,
    frame_idx: u32,
    unwrap_pbc: Option<bool>,
) -> Result<tauri::ipc::Response, String> {
    let bytes = xtc
        .get_frame_binary(&session_id, frame_idx, unwrap_pbc.unwrap_or(false))
        .map_err(|e| e.to_string())?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
fn close_xtc_session_cmd(xtc: tauri::State<'_, XtcSessionRegistry>, session_id: String) -> bool {
    xtc.close_session(&session_id)
}

#[tauri::command]
fn seed_demo_workspace_cmd(base_dir: String) -> Result<DemoWorkspaceSummary, String> {
    seed_demo_workspace(Path::new(&base_dir)).map_err(|e| e.to_string())
}

#[tauri::command]
fn integrate_itp_into_top_cmd(
    top_path: String,
    itp_rel_path: String,
    mol_name: String,
    mol_count: usize,
) -> Result<String, String> {
    integrate_ligand_itp_into_top(Path::new(&top_path), &itp_rel_path, &mol_name, mol_count)
        .map_err(|e| e.to_string())
}

// ── Phase D: Dual-Engine Ecosystem (`dynamol.run_bundle.v1`, `molnova.scene.v1`) & GPU AutoTuner ──

#[tauri::command]
fn probe_host_hardware_cmd(gmx_bin: Option<String>) -> HostHardwareAudit {
    probe_host_hardware_and_gmx(gmx_bin.as_deref())
}

#[tauri::command]
fn lint_and_tune_mdp_cmd(mdp_text: String, cpu_threads: usize, has_gpu: bool) -> MdpAuditReport {
    lint_and_tune_mdp(&mdp_text, cpu_threads, has_gpu)
}

#[tauri::command]
fn build_20ps_benchmark_cmd(
    gmx_bin: String,
    mdp_text: String,
    gro_file: String,
    top_file: String,
    dt_ps: f64,
    cpu_threads: usize,
    work_dir: Option<String>,
) -> Result<BenchmarkSuitePlan, String> {
    build_20ps_benchmark_plan(
        &gmx_bin,
        &mdp_text,
        &gro_file,
        &top_file,
        dt_ps,
        cpu_threads,
        work_dir.as_deref().map(Path::new),
    )
    .map_err(|e| e.to_string())
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn plan_dual_gpu_concurrency_cmd(
    gmx_bin: String,
    deffnm_a: String,
    deffnm_b: String,
    cpu_threads: usize,
    total_vram_mib: u64,
    single_job_vram_mib: u64,
    gpu_temp_c: f64,
    work_dir: Option<String>,
) -> Result<DualConcurrencyPlan, String> {
    plan_dual_gpu_concurrency(
        &gmx_bin,
        &deffnm_a,
        &deffnm_b,
        cpu_threads,
        total_vram_mib,
        single_job_vram_mib,
        gpu_temp_c,
        work_dir.as_deref().map(Path::new),
    )
    .map_err(|e| e.to_string())
}

#[tauri::command]
fn check_binary_integrity_cmd(file_path: String) -> Result<BinaryIntegrityReport, String> {
    check_binary_trajectory_integrity(Path::new(&file_path)).map_err(|e| e.to_string())
}

#[tauri::command]
fn build_smart_resume_cmd(
    work_dir: String,
    deffnm: String,
    engine: Option<String>,
    exe_path: String,
    gro_file: Option<String>,
    top_file: Option<String>,
) -> Result<SmartResumePlan, String> {
    let eng = MdEngineKind::parse_opt(engine.as_deref()).map_err(|e| e.to_string())?;
    build_smart_resume_command(
        Path::new(&work_dir),
        &deffnm,
        eng,
        &exe_path,
        gro_file.as_deref(),
        top_file.as_deref(),
    )
    .map_err(|e| e.to_string())
}

#[tauri::command]
fn build_scratch_staging_script_cmd(
    job_name: String,
    deffnm: String,
    gmx_bin: String,
) -> Result<String, String> {
    build_windows_scratch_staging_script(&job_name, &deffnm, &gmx_bin).map_err(|e| e.to_string())
}

#[tauri::command]
fn evaluate_equilibration_gate_cmd(
    stage: String,
    log_path: String,
    target_temp_k: f64,
    max_fmax: f64,
) -> Result<EquilibrationGateVerdict, String> {
    let snap = read_md_telemetry_incremental(Path::new(&log_path), 0, Some(target_temp_k))
        .map_err(|e| e.to_string())?;
    Ok(evaluate_equilibration_gate(
        &stage,
        &snap,
        target_temp_k,
        max_fmax,
    ))
}

#[tauri::command]
fn list_opv_workflow_templates_cmd() -> Vec<OpvWorkflowTemplate> {
    list_opv_workflow_templates()
}

#[tauri::command]
fn export_run_bundle_cmd(
    work_dir: String,
    req: RunBundleExportRequest,
) -> Result<RunBundleSummary, String> {
    export_dynamol_run_bundle(Path::new(&work_dir), &req).map_err(|e| e.to_string())
}

#[tauri::command]
fn inspect_run_bundle_cmd(work_dir: String) -> Result<Option<DynamolRunBundle>, String> {
    inspect_dynamol_run_bundle(Path::new(&work_dir)).map_err(|e| e.to_string())
}

#[tauri::command]
fn build_dual_engine_md_cmd(
    req: DualEngineRunRequest,
    work_dir: Option<String>,
) -> Result<Vec<CommandSpec>, String> {
    build_dual_engine_md_commands(&req, work_dir.as_deref().map(Path::new))
        .map_err(|e| e.to_string())
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn build_dynamol_analysis_cmd(
    exe: String,
    task: String,
    traj_file: String,
    top_file: String,
    csv_out_dir: String,
    kmc_mode: Option<String>,
    coupling_json: Option<String>,
    work_dir: String,
) -> Result<CommandSpec, String> {
    build_dynamol_opv_analysis_command(
        &exe,
        &task,
        &traj_file,
        &top_file,
        &csv_out_dir,
        kmc_mode.as_deref(),
        coupling_json.as_deref(),
        Some(Path::new(&work_dir)),
    )
    .map_err(|e| e.to_string())
}

#[tauri::command]
fn build_cloud_muse_script_cmd(
    job_name: String,
    gpu_tier: String,
    commands: Vec<CommandSpec>,
) -> Result<String, String> {
    build_cloud_muse_script(&job_name, &gpu_tier, &commands).map_err(|e| e.to_string())
}

#[derive(Debug, Serialize)]
pub struct ExportMolnovaResult {
    pub scene_path: String,
    pub scene: MolnovaSceneV1,
}

#[tauri::command]
fn export_molnova_scene_cmd(
    work_dir: String,
    req: MolnovaSceneRequest,
) -> Result<ExportMolnovaResult, String> {
    let (p, scene) =
        export_molnova_scene_file(Path::new(&work_dir), &req).map_err(|e| e.to_string())?;
    Ok(ExportMolnovaResult {
        scene_path: p.display().to_string(),
        scene,
    })
}

#[tauri::command]
fn build_molnova_render_cmd(
    molnova_bin: String,
    scene_rel_path: String,
    headless_out_png: Option<String>,
    work_dir: Option<String>,
    dpi: u32,
) -> Result<CommandSpec, String> {
    build_molnova_command(
        &molnova_bin,
        &scene_rel_path,
        headless_out_png.as_deref(),
        work_dir.as_deref().map(Path::new),
        dpi,
    )
    .map_err(|e| e.to_string())
}

#[tauri::command]
fn inspect_edr_cmd(edr_path: String) -> Result<EdrFileSummary, String> {
    inspect_edr_summary(Path::new(&edr_path)).map_err(|e| e.to_string())
}

#[tauri::command]
fn audit_topology_cmd(
    top_path: String,
    structure_path: Option<String>,
    defines: Option<Vec<String>>,
) -> Result<TopologyPreflightReport, String> {
    let defs = defines.unwrap_or_default();
    audit_topology_preflight(
        Path::new(&top_path),
        structure_path
            .as_deref()
            .filter(|s| !s.is_empty())
            .map(Path::new),
        &defs,
    )
    .map_err(|e| e.to_string())
}

#[tauri::command]
fn inspect_qc_couplings_cmd(work_dir: String) -> Result<Vec<OpvQcCouplingsV1>, String> {
    inspect_opv_qc_couplings_dir(Path::new(&work_dir)).map_err(|e| e.to_string())
}

#[tauri::command]
fn verify_provenance_cmd(work_dir: String) -> Result<ProvenanceVerifyReport, String> {
    verify_molforge_provenance(Path::new(&work_dir)).map_err(|e| e.to_string())
}

#[tauri::command]
fn inspect_opv_molecules_cmd(work_dir: String) -> Result<Vec<OpvMoleculeV1>, String> {
    inspect_opv_molecules_dir(Path::new(&work_dir)).map_err(|e| e.to_string())
}

#[tauri::command]
fn build_molforge_pipeline_cmd(
    work_dir: String,
    dynamol_exe: String,
    device: Option<String>,
    ntomp: Option<usize>,
) -> Result<Vec<CommandSpec>, String> {
    build_molforge_opv_pipeline(
        Path::new(&work_dir),
        &dynamol_exe,
        device.as_deref().unwrap_or("cuda"),
        ntomp.unwrap_or(8),
    )
    .map_err(|e| e.to_string())
}

#[tauri::command]
async fn invoke_studio_rpc_cmd(
    jobs: tauri::State<'_, gmx_core::jobs::Jobs>,
    xtc: tauri::State<'_, XtcSessionRegistry>,
    cmd: String,
    args: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let state = StudioRpcState {
        jobs: jobs.inner().clone(),
        xtc: xtc.inner().clone(),
        allow_shell_scripts: true,
    };
    dispatch_studio_rpc(&state, &cmd, &args).await
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let jobs = gmx_core::jobs::Jobs::with_shared_default(None);
    let xtc_registry = XtcSessionRegistry::default();
    tauri::Builder::default()
        .manage(jobs)
        .manage(xtc_registry)
        .invoke_handler(tauri::generate_handler![
            inspect_workspace,
            parse_gro_preview_cmd,
            load_structure_3d_cmd,
            parse_xvg_cmd,
            validate_gro_cmd,
            validate_log_cmd,
            read_md_telemetry_cmd,
            build_resume_mdrun_cmd,
            build_md_pipeline_cmd,
            build_mdp_file_cmd,
            build_mmpbsa_in_cmd,
            build_mmpbsa_run_cmd,
            parse_mmpbsa_results_cmd,
            build_analysis_cmd,
            convert_mmpbsa_frames_cmd,
            parse_ndx_cmd,
            delete_solvent_sa_cmd,
            record_maxwarn_override_cmd,
            build_slurm_script_cmd,
            test_ssh_connection_cmd,
            probe_remote_cluster_cmd,
            list_remote_dir_cmd,
            tail_remote_log_cmd,
            pull_remote_artifact_cmd,
            scheduler_submit_cmd,
            scheduler_status_cmd,
            scheduler_cancel_cmd,
            load_ssh_profiles_cmd,
            save_ssh_profiles_cmd,
            detect_ai_cli_bridges_cmd,
            run_ai_cli_bridge_cmd,
            build_diagnostic_prompt_cmd,
            validate_ai_endpoint_cmd,
            run_openai_compatible_chat_cmd,
            submit_job,
            job_status,
            list_jobs,
            job_logs_since,
            cancel_job,
            get_mcp_client_config_cmd,
            pick_folder,
            pick_file,
            write_file_cmd,
            read_file_cmd,
            open_xtc_session_cmd,
            get_xtc_frame_bin_cmd,
            close_xtc_session_cmd,
            seed_demo_workspace_cmd,
            integrate_itp_into_top_cmd,
            probe_environment_cmd,
            rollback_backup_cmd,
            read_manifest_cmd,
            probe_host_hardware_cmd,
            lint_and_tune_mdp_cmd,
            build_20ps_benchmark_cmd,
            plan_dual_gpu_concurrency_cmd,
            check_binary_integrity_cmd,
            build_smart_resume_cmd,
            build_scratch_staging_script_cmd,
            evaluate_equilibration_gate_cmd,
            list_opv_workflow_templates_cmd,
            export_run_bundle_cmd,
            inspect_run_bundle_cmd,
            build_dual_engine_md_cmd,
            build_dynamol_analysis_cmd,
            build_cloud_muse_script_cmd,
            export_molnova_scene_cmd,
            build_molnova_render_cmd,
            inspect_edr_cmd,
            audit_topology_cmd,
            inspect_qc_couplings_cmd,
            verify_provenance_cmd,
            inspect_opv_molecules_cmd,
            build_molforge_pipeline_cmd,
            invoke_studio_rpc_cmd,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
