//! Unified RPC dispatcher shared between Tauri v2 Desktop (`src-tauri`) and Headless Web Daemon (`gmx-studio-daemon`).
//! Eliminates command-table duplication and guarantees 100% behavioral parity across Desktop, Browser/SSH Daemon, and CI tests.

use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use tokio::io::AsyncWriteExt;
use tokio::process::Command;

use crate::{
    ai_bridge::{
        build_diagnostic_prompt, build_mdp_hitl_diff_proposal, detect_ai_cli_bridges,
        run_ai_cli_bridge, run_openai_compatible_chat, validate_openai_endpoint_url,
    },
    autotuner::{
        build_20ps_benchmark_plan, build_smart_resume_command,
        build_windows_scratch_staging_script, check_binary_trajectory_integrity,
        evaluate_equilibration_gate, lint_and_tune_mdp, list_opv_workflow_templates,
        plan_dual_gpu_concurrency, probe_host_hardware_and_gmx,
    },
    ecosystem::{
        build_cloud_muse_script, build_dual_engine_md_commands, build_dynamol_opv_analysis_command,
        build_molforge_opv_pipeline, build_molnova_command, export_dynamol_run_bundle,
        export_molnova_scene_file, inspect_dynamol_run_bundle, inspect_opv_molecules_dir,
        inspect_opv_qc_couplings_dir, verify_molforge_provenance, DualEngineRunRequest,
        MdEngineKind, MolnovaSceneRequest, RunBundleExportRequest,
    },
    edr::inspect_edr_summary,
    jobs::Jobs,
    mdp::{
        build_annealing_mdp_with_groups, build_biomolecular_mdp_preset, build_plumed_abf_with_cv,
        build_plumed_metad_with_cv, build_simple_mdp_with_opts, list_biomolecular_mdp_presets,
    },
    mmpbsa::{build_mmpbsa_in, build_mmpbsa_run_command, parse_mmpbsa_results_dat, MmpbsaConfig},
    runner::{
        build_analysis_command, build_full_md_pipeline, convert_ps_to_mmpbsa_frames,
        parse_ndx_groups, CommandSpec, MdPipelineConfig,
    },
    sa::{delete_solvent_molecules_gro, rollback_backup_file, SolventDeleteStrategy},
    targets::{
        backup_before_overwrite, build_pbs_script, build_remote_cluster_probe_cmd,
        build_remote_list_dir_cmd, build_remote_tail_cmd, build_scheduler_cancel_cmd,
        build_scheduler_status_cmd, build_scheduler_submit_cmd, build_scp_pull_command,
        build_slurm_sbatch_script, build_ssh_command, build_ssh_daemon_tunnel_cmd,
        validate_safe_env_script_path, ExecutionTarget, PbsJobConfig, SlurmJobConfig, SshProfile,
    },
    telemetry::{
        build_resume_mdrun_command, parse_md_telemetry_chunk, read_md_telemetry_incremental,
    },
    text::{
        decode_text_bytes, probe_environment, read_text_file_bounded, validate_cli_arg,
        validate_studio_job_program, MAX_TEXT_READ_BYTES,
    },
    topology_lint::audit_topology_preflight_with_includes,
    validation::{
        extract_grompp_warnings, load_structure_for_3d, parse_gro_preview,
        record_maxwarn_override_manifest, validate_gro_structure, validate_md_log,
    },
    workspace::{
        app_state_base_dir, inspect_workspace_dir, integrate_ligand_itp_into_top,
        resolve_sandboxed_path, write_workspace_file_with_backup_policy,
    },
    xtc::{seed_demo_workspace, XtcSessionRegistry},
    xvg::parse_xvg_file,
};

#[derive(Clone)]
pub struct StudioRpcState {
    pub jobs: Jobs,
    pub xtc: XtcSessionRegistry,
    pub allow_shell_scripts: bool,
    pub workspace_root: Option<PathBuf>,
}

impl Default for StudioRpcState {
    fn default() -> Self {
        Self {
            jobs: Jobs::with_shared_default(None),
            xtc: XtcSessionRegistry::default(),
            allow_shell_scripts: false,
            workspace_root: None,
        }
    }
}

pub async fn run_command_spec_captured(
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

fn is_safe_scientific_env_key(key: &str) -> bool {
    let up = key.trim().to_ascii_uppercase();
    up.starts_with("GMX_")
        || up.starts_with("OMP_")
        || up.starts_with("PLUMED_")
        || up.starts_with("DYNAMOL_")
        || matches!(
            up.as_str(),
            "CUDA_VISIBLE_DEVICES"
                | "HIP_VISIBLE_DEVICES"
                | "ROCR_VISIBLE_DEVICES"
                | "OPENBLAS_NUM_THREADS"
                | "MKL_NUM_THREADS"
        )
}

fn sandbox_read(state: &StudioRpcState, raw: &str) -> Result<PathBuf, String> {
    resolve_sandboxed_path(state.workspace_root.as_deref(), Path::new(raw), false)
}

fn sandbox_write(state: &StudioRpcState, raw: &str) -> Result<PathBuf, String> {
    resolve_sandboxed_path(state.workspace_root.as_deref(), Path::new(raw), true)
}

fn get_val<'a>(args: &'a Value, camel: &str, snake: &str) -> Option<&'a Value> {
    args.get(camel).or_else(|| args.get(snake))
}

pub async fn dispatch_studio_rpc(
    state: &StudioRpcState,
    cmd: &str,
    args: &Value,
) -> Result<Value, String> {
    let str_arg = |camel: &str, snake: &str| -> &str {
        get_val(args, camel, snake)
            .and_then(|v| v.as_str())
            .unwrap_or("")
    };
    let opt_str = |camel: &str, snake: &str| -> Option<&str> {
        get_val(args, camel, snake)
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
    };
    let u64_arg = |camel: &str, snake: &str, def: u64| -> u64 {
        get_val(args, camel, snake)
            .and_then(|v| v.as_u64())
            .unwrap_or(def)
    };
    let u16_port_arg = |camel: &str, snake: &str, def: u16| -> Result<u16, String> {
        match get_val(args, camel, snake) {
            None | Some(Value::Null) => Ok(def),
            Some(v) => {
                let n = v
                    .as_u64()
                    .ok_or_else(|| format!("端口参数 {camel} 必须为非负整数"))?;
                u16::try_from(n)
                    .map_err(|_| format!("安全拦截：端口参数 {camel} ({n}) 超出合法范围 1..=65535"))
            }
        }
    };
    let f64_arg = |camel: &str, snake: &str, def: f64| -> f64 {
        get_val(args, camel, snake)
            .and_then(|v| v.as_f64())
            .unwrap_or(def)
    };

    match cmd {
        "probe_environment_cmd" => {
            serde_json::to_value(probe_environment()).map_err(|e| e.to_string())
        }
        "probe_host_hardware_cmd" => {
            serde_json::to_value(probe_host_hardware_and_gmx(opt_str("gmxBin", "gmx_bin")))
                .map_err(|e| e.to_string())
        }
        "inspect_workspace" => {
            let safe_dir = sandbox_read(state, str_arg("workspaceDir", "workspace_dir"))?;
            serde_json::to_value(inspect_workspace_dir(&safe_dir.to_string_lossy()))
                .map_err(|e| e.to_string())
        }
        "parse_gro_preview_cmd" => {
            let max_a = u64_arg("maxAtoms", "max_atoms", 6000) as usize;
            let safe_path = sandbox_read(state, str_arg("groPath", "gro_path"))?;
            parse_gro_preview(&safe_path, max_a)
                .map_err(|e| e.to_string())
                .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
        }
        "load_structure_3d_cmd" => {
            let max_s = u64_arg("maxSolventAtoms", "max_solvent_atoms", 4500) as usize;
            let safe_path = sandbox_read(state, str_arg("path", "path"))?;
            load_structure_for_3d(&safe_path, max_s)
                .map_err(|e| e.to_string())
                .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
        }
        "parse_xvg_cmd" => {
            let max_p = u64_arg("maxPoints", "max_points", 2000) as usize;
            let safe_path = sandbox_read(state, str_arg("xvgPath", "xvg_path"))?;
            parse_xvg_file(&safe_path, max_p)
                .map_err(|e| e.to_string())
                .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
        }
        "inspect_edr_cmd" => {
            let safe_path = sandbox_read(state, str_arg("edrPath", "edr_path"))?;
            inspect_edr_summary(&safe_path)
                .map_err(|e| e.to_string())
                .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
        }
        "audit_topology_cmd" => {
            let defines: Vec<String> = get_val(args, "defines", "defines")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|x| x.as_str().map(|s| s.trim().to_string()))
                        .filter(|s| !s.is_empty())
                        .collect()
                })
                .unwrap_or_default();
            let raw_inc_dirs: Vec<String> = get_val(args, "includeDirs", "include_dirs")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|x| x.as_str().map(|s| s.trim().to_string()))
                        .filter(|s| !s.is_empty())
                        .collect()
                })
                .unwrap_or_default();
            let mut include_dirs = Vec::with_capacity(raw_inc_dirs.len());
            for d in raw_inc_dirs {
                include_dirs.push(sandbox_read(state, &d)?);
            }
            let safe_top = sandbox_read(state, str_arg("topPath", "top_path"))?;
            let safe_struct = match opt_str("structurePath", "structure_path") {
                Some(sp) => Some(sandbox_read(state, sp)?),
                None => None,
            };
            audit_topology_preflight_with_includes(
                &safe_top,
                safe_struct.as_deref(),
                &defines,
                &include_dirs,
            )
            .map_err(|e| e.to_string())
            .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
        }
        "verify_provenance_cmd" => {
            let safe_dir = sandbox_read(state, str_arg("workDir", "work_dir"))?;
            verify_molforge_provenance(&safe_dir)
                .map_err(|e| e.to_string())
                .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
        }
        "inspect_opv_molecules_cmd" => {
            let safe_dir = sandbox_read(state, str_arg("workDir", "work_dir"))?;
            inspect_opv_molecules_dir(&safe_dir)
                .map_err(|e| e.to_string())
                .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
        }
        "inspect_qc_couplings_cmd" => {
            let safe_dir = sandbox_read(state, str_arg("workDir", "work_dir"))?;
            inspect_opv_qc_couplings_dir(&safe_dir)
                .map_err(|e| e.to_string())
                .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
        }
        "build_molforge_pipeline_cmd" => {
            let safe_dir = sandbox_read(state, str_arg("workDir", "work_dir"))?;
            build_molforge_opv_pipeline(
                &safe_dir,
                str_arg("dynamolExe", "dynamol_exe"),
                opt_str("device", "device").unwrap_or("cuda"),
                u64_arg("ntomp", "ntomp", 8) as usize,
            )
            .map_err(|e| e.to_string())
            .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
        }
        "validate_gro_cmd" => {
            let safe_path = sandbox_read(state, str_arg("groPath", "gro_path"))?;
            serde_json::to_value(validate_gro_structure(&safe_path)).map_err(|e| e.to_string())
        }
        "validate_log_cmd" => {
            let safe_path = sandbox_read(state, str_arg("logPath", "log_path"))?;
            serde_json::to_value(validate_md_log(&safe_path)).map_err(|e| e.to_string())
        }
        "read_md_telemetry_cmd" => {
            let off = u64_arg("byteOffset", "byte_offset", 0);
            let temp = get_val(args, "targetTempK", "target_temp_k").and_then(|v| v.as_f64());
            let safe_path = sandbox_read(state, str_arg("logPath", "log_path"))?;
            read_md_telemetry_incremental(&safe_path, off, temp)
                .map_err(|e| e.to_string())
                .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
        }
        "build_resume_mdrun_cmd" => {
            build_resume_mdrun_command(str_arg("deffnm", "deffnm"), str_arg("gmxPath", "gmx_path"))
                .map_err(|e| e.to_string())
                .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
        }
        "build_md_pipeline_cmd" => {
            let cfg: MdPipelineConfig =
                serde_json::from_value(args.get("cfg").cloned().unwrap_or(Value::Null))
                    .map_err(|e| e.to_string())?;
            build_full_md_pipeline(&cfg)
                .map_err(|e| e.to_string())
                .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
        }
        "build_mdp_file_cmd" => {
            let kind = str_arg("kind", "kind");
            let temp_k = f64_arg("tempK", "temp_k", 300.0);
            let nsteps = u64_arg("nsteps", "nsteps", 50_000);
            let dt = f64_arg("dt", "dt", 0.002);
            let tau_t = f64_arg("tauT", "tau_t", 0.1);
            let tc_grps = opt_str("tcGrps", "tc_grps");
            let out = match kind {
                "anneal" => {
                    let times: Vec<f64> = opt_str("annealTimes", "anneal_times")
                        .unwrap_or("0 500 1000")
                        .split_whitespace()
                        .filter_map(|s| s.parse().ok())
                        .collect();
                    let temps: Vec<f64> = opt_str("annealTemps", "anneal_temps")
                        .unwrap_or("300 450 300")
                        .split_whitespace()
                        .filter_map(|s| s.parse().ok())
                        .collect();
                    build_annealing_mdp_with_groups("anneal", &times, &temps, "single", tc_grps)
                }
                "plumed_metad" => build_plumed_metad_with_cv(
                    opt_str("plumedCv", "plumed_cv").unwrap_or("DISTANCE"),
                    opt_str("plumedAtoms", "plumed_atoms").unwrap_or("1,8"),
                    f64_arg("plumedBiasfactor", "plumed_biasfactor", 10.0),
                    f64_arg("plumedHeight", "plumed_height", 1.2),
                    f64_arg("plumedSigma", "plumed_sigma", 0.05),
                    temp_k,
                    500,
                ),
                "plumed_abf" => build_plumed_abf_with_cv(
                    opt_str("plumedCv", "plumed_cv").unwrap_or("DISTANCE"),
                    opt_str("plumedAtoms", "plumed_atoms").unwrap_or("1,8"),
                    f64_arg("plumedMin", "plumed_min", 0.2),
                    f64_arg("plumedMax", "plumed_max", 2.5),
                    get_val(args, "plumedBins", "plumed_bins")
                        .and_then(|v| v.as_i64())
                        .unwrap_or(50) as i32,
                ),
                _ => {
                    build_simple_mdp_with_opts(kind, dt, nsteps as i64, temp_k, 1.0, tau_t, tc_grps)
                }
            };
            Ok(Value::String(out))
        }
        "list_biomolecular_mdp_presets_cmd" => {
            serde_json::to_value(list_biomolecular_mdp_presets()).map_err(|e| e.to_string())
        }
        "build_biomolecular_mdp_preset_cmd" => {
            let preset_id = str_arg("presetId", "preset_id");
            let temp_k = f64_arg("tempK", "temp_k", 300.0);
            let nsteps = get_val(args, "nsteps", "nsteps")
                .and_then(|v| v.as_i64())
                .unwrap_or(50_000);
            let dt = f64_arg("dt", "dt", 0.002);
            let press_bar = f64_arg("pressBar", "press_bar", 1.0);
            build_biomolecular_mdp_preset(preset_id, dt, nsteps, temp_k, press_bar, None)
                .map(Value::String)
                .map_err(|e| e.to_string())
        }
        "build_pbs_script_cmd" => {
            let cfg: PbsJobConfig =
                serde_json::from_value(args.get("cfg").cloned().unwrap_or(Value::Null))
                    .map_err(|e| e.to_string())?;
            Ok(Value::String(build_pbs_script(&cfg)))
        }
        "build_mmpbsa_in_cmd" => {
            let cfg: MmpbsaConfig =
                serde_json::from_value(args.get("cfg").cloned().unwrap_or(Value::Null))
                    .map_err(|e| e.to_string())?;
            Ok(Value::String(build_mmpbsa_in(&cfg)))
        }
        "build_mmpbsa_run_cmd" => build_mmpbsa_run_command(
            str_arg("exe", "exe"),
            str_arg("inputIn", "input_in"),
            str_arg("tpr", "tpr"),
            str_arg("xtc", "xtc"),
            str_arg("ndx", "ndx"),
            opt_str("top", "top"),
            u64_arg("receptorGroup", "receptor_group", 1) as usize,
            u64_arg("ligandGroup", "ligand_group", 13) as usize,
            str_arg("outputDat", "output_dat"),
            opt_str("ffPreset", "ff_preset"),
        )
        .map_err(|e| e.to_string())
        .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string())),
        "parse_mmpbsa_results_cmd" => {
            let safe_dat = sandbox_read(state, str_arg("datPath", "dat_path"))?;
            parse_mmpbsa_results_dat(&safe_dat)
                .map_err(|e| e.to_string())
                .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
        }
        "build_analysis_cmd" => {
            let spec = build_analysis_command(
                str_arg("key", "key"),
                str_arg("gmx", "gmx"),
                str_arg("tpr", "tpr"),
                str_arg("xtc", "xtc"),
                str_arg("edr", "edr"),
                str_arg("ndx", "ndx"),
                Path::new(str_arg("workDir", "work_dir")),
                f64_arg("bPs", "b_ps", 0.0),
                f64_arg("ePs", "e_ps", 0.0),
                f64_arg("dtPs", "dt_ps", 0.0),
                str_arg("sel", "sel"),
                str_arg("refGrp", "ref_grp"),
                str_arg("out", "out"),
            );
            serde_json::to_value(spec).map_err(|e| e.to_string())
        }
        "convert_mmpbsa_frames_cmd" => convert_ps_to_mmpbsa_frames(
            f64_arg("startPs", "start_ps", 0.0),
            f64_arg("endPs", "end_ps", 100.0),
            f64_arg("dtPs", "dt_ps", 1.0),
        )
        .map_err(|e| e.to_string())
        .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string())),
        "parse_ndx_cmd" => {
            let safe_ndx = sandbox_read(state, str_arg("ndxPath", "ndx_path"))?;
            serde_json::to_value(parse_ndx_groups(&safe_ndx)).map_err(|e| e.to_string())
        }
        "delete_solvent_sa_cmd" => {
            let strategy: SolventDeleteStrategy = serde_json::from_value(
                args.get("strategy")
                    .cloned()
                    .unwrap_or_else(|| json!("z_top")),
            )
            .map_err(|e| e.to_string())?;
            let in_gro = sandbox_read(state, str_arg("inGro", "in_gro"))?;
            let out_gro = sandbox_write(state, str_arg("outGro", "out_gro"))?;
            let in_top = sandbox_read(state, str_arg("inTop", "in_top"))?;
            let out_top = sandbox_write(state, str_arg("outTop", "out_top"))?;
            delete_solvent_molecules_gro(
                &in_gro,
                &out_gro,
                &in_top,
                &out_top,
                str_arg("solventResname", "solvent_resname"),
                u64_arg("deleteCount", "delete_count", 1) as usize,
                strategy,
            )
            .map_err(|e| e.to_string())
            .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
        }
        "record_maxwarn_override_cmd" => {
            let warnings = extract_grompp_warnings(str_arg("gromppOutput", "grompp_output"));
            let safe_wd = sandbox_write(state, str_arg("workDir", "work_dir"))?;
            record_maxwarn_override_manifest(
                &safe_wd,
                str_arg("stepName", "step_name"),
                get_val(args, "maxwarn", "maxwarn")
                    .and_then(|v| v.as_i64())
                    .unwrap_or(0) as i32,
                str_arg("reason", "reason"),
                &warnings,
                str_arg("command", "command"),
            )
            .map(|p| Value::String(p.display().to_string()))
            .map_err(|e| e.to_string())
        }
        "build_slurm_script_cmd" => {
            let cfg: SlurmJobConfig =
                serde_json::from_value(args.get("cfg").cloned().unwrap_or(Value::Null))
                    .map_err(|e| e.to_string())?;
            Ok(Value::String(build_slurm_sbatch_script(&cfg)))
        }
        "submit_job" => {
            let target: ExecutionTarget =
                serde_json::from_value(args.get("target").cloned().unwrap_or(Value::Null))
                    .map_err(|e| e.to_string())?;
            let specs: Vec<CommandSpec> =
                serde_json::from_value(args.get("specs").cloned().unwrap_or_else(|| json!([])))
                    .map_err(|e| e.to_string())?;
            let work_dir = str_arg("workDir", "work_dir").to_string();
            let forbidden_local_dir = match &target {
                ExecutionTarget::Local { .. } => {
                    let safe_wd = resolve_sandboxed_path(
                        state.workspace_root.as_deref(),
                        Path::new(&work_dir),
                        false,
                    )?;
                    Some(safe_wd)
                }
                ExecutionTarget::Wsl2 { env_script, .. } => {
                    if let Some(es) = env_script.as_deref() {
                        validate_safe_env_script_path(es, state.allow_shell_scripts)
                            .map_err(|e| e.to_string())?;
                    }
                    None
                }
                ExecutionTarget::LinuxSsh {
                    remote_env_script, ..
                } => {
                    if let Some(es) = remote_env_script.as_deref() {
                        validate_safe_env_script_path(es, state.allow_shell_scripts)
                            .map_err(|e| e.to_string())?;
                    }
                    None
                }
            };
            // Enforce executable allowlist & safe env var policy across ALL targets
            for spec in &specs {
                validate_studio_job_program(
                    &spec.program,
                    forbidden_local_dir.as_deref(),
                    state.allow_shell_scripts,
                )
                .map_err(|e| e.to_string())?;
                if !state.allow_shell_scripts {
                    for (env_k, _) in &spec.env {
                        if !is_safe_scientific_env_key(env_k) {
                            return Err(format!(
                                "安全拦截：无头沙盒模式 (allow_shell_scripts=false) 禁止注入环境变量 '{env_k}'（仅允许 GMX_*/OMP_*/CUDA_VISIBLE_DEVICES/PLUMED_*/DYNAMOL_* 等安全科学变量）"
                            ));
                        }
                    }
                }
            }
            state
                .jobs
                .submit(target, work_dir, specs)
                .map(Value::String)
        }
        "job_status" => state
            .jobs
            .status(str_arg("id", "id"))
            .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string())),
        "list_jobs" => serde_json::to_value(state.jobs.list()).map_err(|e| e.to_string()),
        "job_logs_since" => {
            let after_seq = u64_arg("afterSequence", "after_sequence", 0);
            state
                .jobs
                .logs_since(str_arg("id", "id"), after_seq)
                .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
        }
        "cancel_job" => state.jobs.cancel(str_arg("id", "id")).map(|_| Value::Null),
        "write_file_cmd" => write_workspace_file_with_backup_policy(
            Path::new(str_arg("path", "path")),
            str_arg("content", "content"),
            state.workspace_root.as_deref(),
            state.allow_shell_scripts,
        )
        .map(|_| Value::Null),
        "read_file_cmd" => {
            let safe_path = resolve_sandboxed_path(
                state.workspace_root.as_deref(),
                Path::new(str_arg("path", "path")),
                false,
            )?;
            read_text_file_bounded(&safe_path, MAX_TEXT_READ_BYTES)
                .map(Value::String)
                .map_err(|e| format!("读取文件失败: {e}"))
        }
        "rollback_backup_cmd" => {
            let safe_path = sandbox_write(state, str_arg("path", "path"))?;
            let bak_path = PathBuf::from(format!("{}.bak", safe_path.display()));
            if std::fs::symlink_metadata(&bak_path).is_ok() {
                let _ = resolve_sandboxed_path(state.workspace_root.as_deref(), &bak_path, false)?;
            }
            rollback_backup_file(&safe_path)
                .map(Value::Bool)
                .map_err(|e| e.to_string())
        }
        "read_manifest_cmd" => {
            let dir = resolve_sandboxed_path(
                state.workspace_root.as_deref(),
                Path::new(str_arg("workDir", "work_dir")),
                false,
            )?;
            let mp = dir.join("simulation_manifest.json");
            if !mp.is_file() {
                return Ok(Value::Null);
            }
            read_text_file_bounded(&mp, MAX_TEXT_READ_BYTES)
                .map(Value::String)
                .map_err(|e| e.to_string())
        }
        "get_mcp_client_config_cmd" => {
            let exe = opt_str("binaryPath", "binary_path")
                .map(ToString::to_string)
                .unwrap_or_else(|| {
                    std::env::current_exe()
                        .ok()
                        .and_then(|p| {
                            let name = if cfg!(windows) {
                                "gmx-mcp.exe"
                            } else {
                                "gmx-mcp"
                            };
                            p.parent().map(|d| d.join(name))
                        })
                        .map(|p| p.display().to_string())
                        .unwrap_or_else(|| "gmx-mcp".into())
                });
            let txt = serde_json::to_string_pretty(&json!({
                "mcpServers": {
                    "gromacs-studio": {
                        "command": exe,
                        "args": []
                    }
                }
            }))
            .unwrap_or_default();
            Ok(Value::String(txt))
        }
        "open_xtc_session_cmd" => {
            let max_solv = u64_arg("maxSolventAtoms", "max_solvent_atoms", 4500) as usize;
            let safe_xtc = sandbox_read(state, str_arg("xtcPath", "xtc_path"))?;
            let safe_top = match opt_str("topologyPath", "topology_path") {
                Some(tp) => Some(sandbox_read(state, tp)?),
                None => None,
            };
            state
                .xtc
                .open_session(&safe_xtc, safe_top.as_deref(), max_solv)
                .map_err(|e| e.to_string())
                .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
        }
        "close_xtc_session_cmd" => Ok(Value::Bool(
            state.xtc.close_session(str_arg("sessionId", "session_id")),
        )),
        "seed_demo_workspace_cmd" => {
            let safe_base = sandbox_write(state, str_arg("baseDir", "base_dir"))?;
            seed_demo_workspace(&safe_base)
                .map_err(|e| e.to_string())
                .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
        }
        "integrate_itp_into_top_cmd" => {
            let safe_top = sandbox_write(state, str_arg("topPath", "top_path"))?;
            integrate_ligand_itp_into_top(
                &safe_top,
                str_arg("itpRelPath", "itp_rel_path"),
                str_arg("molName", "mol_name"),
                u64_arg("molCount", "mol_count", 1) as usize,
            )
            .map(Value::String)
            .map_err(|e| e.to_string())
        }
        "load_ssh_profiles_cmd" => {
            let Some(base) = app_state_base_dir() else {
                return Ok(json!([]));
            };
            let path = base.join("ssh_profiles.json");
            if !path.is_file() {
                return Ok(json!([]));
            }
            let content = read_text_file_bounded(&path, 1024 * 1024).map_err(|e| e.to_string())?;
            let profiles: Vec<SshProfile> =
                serde_json::from_str(&content).map_err(|e| format!("解析 SSH 配置失败: {e}"))?;
            serde_json::to_value(profiles).map_err(|e| e.to_string())
        }
        "save_ssh_profiles_cmd" => {
            let profiles: Vec<SshProfile> =
                serde_json::from_value(args.get("profiles").cloned().unwrap_or_else(|| json!([])))
                    .map_err(|e| e.to_string())?;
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
            let serialized = serde_json::to_string_pretty(&profiles).map_err(|e| e.to_string())?;
            std::fs::write(&path, serialized).map_err(|e| format!("写入 SSH 配置失败: {e}"))?;
            Ok(Value::Null)
        }
        "test_ssh_connection_cmd" => {
            let port = u16_port_arg("port", "port", 22)?;
            let host = str_arg("host", "host");
            let username = str_arg("username", "username");
            if let Some(es) = opt_str("remoteEnvScript", "remote_env_script") {
                validate_safe_env_script_path(es, state.allow_shell_scripts)
                    .map_err(|e| e.to_string())?;
            }
            let probe = CommandSpec::new(
                "gmx",
                vec!["--version".into()],
                "Remote GROMACS environment probe",
            );
            let spec = build_ssh_command(
                host,
                port,
                username,
                opt_str("identityFile", "identity_file"),
                opt_str("remoteEnvScript", "remote_env_script"),
                str_arg("remoteWorkdir", "remote_workdir"),
                &probe,
            )
            .map_err(|e| e.to_string())?;
            let stdout = run_command_spec_captured(&spec, 20).await?;
            let version = stdout
                .lines()
                .find(|line| line.contains("GROMACS version"))
                .ok_or("远程命令未返回可识别的 GROMACS 版本")?;
            Ok(Value::String(format!(
                "{username}@{host}:{port} · {}",
                version.trim()
            )))
        }
        "probe_remote_cluster_cmd" => {
            let port = u16_port_arg("port", "port", 22)?;
            if let Some(es) = opt_str("remoteEnvScript", "remote_env_script") {
                validate_safe_env_script_path(es, state.allow_shell_scripts)
                    .map_err(|e| e.to_string())?;
            }
            let spec = build_remote_cluster_probe_cmd(
                str_arg("host", "host"),
                port,
                str_arg("username", "username"),
                opt_str("identityFile", "identity_file"),
                opt_str("remoteEnvScript", "remote_env_script"),
            )
            .map_err(|e| e.to_string())?;
            run_command_spec_captured(&spec, 25)
                .await
                .map(Value::String)
        }
        "list_remote_dir_cmd" => {
            let port = u16_port_arg("port", "port", 22)?;
            let spec = build_remote_list_dir_cmd(
                str_arg("host", "host"),
                port,
                str_arg("username", "username"),
                opt_str("identityFile", "identity_file"),
                str_arg("remoteDir", "remote_dir"),
            )
            .map_err(|e| e.to_string())?;
            let out = run_command_spec_captured(&spec, 20).await?;
            let entries: Vec<String> = out
                .lines()
                .map(|l| l.trim().to_string())
                .filter(|l| !l.is_empty())
                .collect();
            serde_json::to_value(entries).map_err(|e| e.to_string())
        }
        "tail_remote_log_cmd" => {
            let port = u16_port_arg("port", "port", 22)?;
            let cap = u64_arg("maxBytes", "max_bytes", 262_144);
            let host = str_arg("host", "host");
            let username = str_arg("username", "username");
            let rlog = str_arg("remoteLogPath", "remote_log_path");
            let spec = build_remote_tail_cmd(
                host,
                port,
                username,
                opt_str("identityFile", "identity_file"),
                rlog,
                cap,
            )
            .map_err(|e| e.to_string())?;
            let raw = run_command_spec_captured(&spec, 20).await?;
            let len = raw.len() as u64;
            let snap = parse_md_telemetry_chunk(
                &raw,
                &format!("ssh://{username}@{host}:{port}{rlog}"),
                get_val(args, "targetTempK", "target_temp_k").and_then(|v| v.as_f64()),
                0,
                len,
                len,
                len >= cap,
                false,
            );
            serde_json::to_value(snap).map_err(|e| e.to_string())
        }
        "pull_remote_artifact_cmd" => {
            let port = u16_port_arg("port", "port", 22)?;
            let work_dir = resolve_sandboxed_path(
                state.workspace_root.as_deref(),
                Path::new(str_arg("localWorkDir", "local_work_dir")),
                true,
            )?;
            std::fs::create_dir_all(&work_dir).map_err(|e| format!("创建本地工作目录失败: {e}"))?;
            let (spec, dest) = build_scp_pull_command(
                str_arg("host", "host"),
                port,
                str_arg("username", "username"),
                opt_str("identityFile", "identity_file"),
                str_arg("remoteFile", "remote_file"),
                &work_dir,
                str_arg("localFilename", "local_filename"),
            )
            .map_err(|e| e.to_string())?;
            let bak = backup_before_overwrite(&dest).map_err(|e| e.to_string())?;
            run_command_spec_captured(&spec, 60).await?;
            Ok(Value::String(match bak {
                Some(bp) => format!(
                    "已拉取至 {}（覆盖前已备份 {}）",
                    dest.display(),
                    bp.display()
                ),
                None => format!("已拉取至 {}", dest.display()),
            }))
        }
        "scheduler_submit_cmd" => {
            let port = u16_port_arg("port", "port", 22)?;
            let spec = build_scheduler_submit_cmd(
                str_arg("host", "host"),
                port,
                str_arg("username", "username"),
                opt_str("identityFile", "identity_file"),
                str_arg("scheduler", "scheduler"),
                str_arg("remoteWorkdir", "remote_workdir"),
                str_arg("scriptFilename", "script_filename"),
            )
            .map_err(|e| e.to_string())?;
            run_command_spec_captured(&spec, 25)
                .await
                .map(Value::String)
        }
        "scheduler_status_cmd" => {
            let port = u16_port_arg("port", "port", 22)?;
            let spec = build_scheduler_status_cmd(
                str_arg("host", "host"),
                port,
                str_arg("username", "username"),
                opt_str("identityFile", "identity_file"),
                str_arg("scheduler", "scheduler"),
                str_arg("jobId", "job_id"),
            )
            .map_err(|e| e.to_string())?;
            run_command_spec_captured(&spec, 20)
                .await
                .map(Value::String)
        }
        "scheduler_cancel_cmd" => {
            let port = u16_port_arg("port", "port", 22)?;
            let spec = build_scheduler_cancel_cmd(
                str_arg("host", "host"),
                port,
                str_arg("username", "username"),
                opt_str("identityFile", "identity_file"),
                str_arg("scheduler", "scheduler"),
                str_arg("jobId", "job_id"),
            )
            .map_err(|e| e.to_string())?;
            run_command_spec_captured(&spec, 20)
                .await
                .map(Value::String)
        }
        "detect_ai_cli_bridges_cmd" => {
            serde_json::to_value(detect_ai_cli_bridges()).map_err(|e| e.to_string())
        }
        "run_ai_cli_bridge_cmd" => {
            if state.workspace_root.is_some() && !state.allow_shell_scripts {
                return Err(
                    "安全拦截：无头守护进程默认禁止直接拉起宿主机 AI CLI（如需启用请显式传入 --allow-shell-scripts）"
                        .into(),
                );
            }
            let timeout = u64_arg("timeoutSecs", "timeout_secs", 120);
            run_ai_cli_bridge(
                str_arg("provider", "provider"),
                str_arg("prompt", "prompt"),
                timeout,
            )
            .await
            .map(Value::String)
            .map_err(|e| e.to_string())
        }
        "build_diagnostic_prompt_cmd" => Ok(Value::String(build_diagnostic_prompt(
            str_arg("taskKind", "task_kind"),
            str_arg("envSummary", "env_summary"),
            opt_str("manifestJson", "manifest_json"),
            str_arg("telemetrySummary", "telemetry_summary"),
            opt_str("xvgStats", "xvg_stats"),
            opt_str("userQuestion", "user_question"),
        ))),
        "validate_ai_endpoint_cmd" => {
            let ep = validate_openai_endpoint_url(str_arg("endpointUrl", "endpoint_url"))
                .map_err(|e| e.to_string())?;
            Ok(Value::String(format!(
                "已通过 SSRF 校验: {} ({})",
                ep.url, ep.pinned_ip
            )))
        }
        "run_openai_compatible_chat_cmd" => {
            let timeout = u64_arg("timeoutSecs", "timeout_secs", 90);
            run_openai_compatible_chat(
                str_arg("endpointUrl", "endpoint_url"),
                str_arg("apiKey", "api_key"),
                str_arg("model", "model"),
                str_arg("prompt", "prompt"),
                timeout,
            )
            .await
            .map(Value::String)
            .map_err(|e| e.to_string())
        }
        "lint_and_tune_mdp_cmd" => {
            let threads = u64_arg("cpuThreads", "cpu_threads", 16) as usize;
            let has_gpu = get_val(args, "hasGpu", "has_gpu")
                .and_then(|v| v.as_bool())
                .unwrap_or(true);
            serde_json::to_value(lint_and_tune_mdp(
                str_arg("mdpText", "mdp_text"),
                threads,
                has_gpu,
            ))
            .map_err(|e| e.to_string())
        }
        "build_20ps_benchmark_cmd" => build_20ps_benchmark_plan(
            str_arg("gmxBin", "gmx_bin"),
            str_arg("mdpText", "mdp_text"),
            str_arg("groFile", "gro_file"),
            str_arg("topFile", "top_file"),
            f64_arg("dtPs", "dt_ps", 0.002),
            u64_arg("cpuThreads", "cpu_threads", 16) as usize,
            opt_str("workDir", "work_dir").map(Path::new),
        )
        .map_err(|e| e.to_string())
        .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string())),
        "plan_dual_gpu_concurrency_cmd" => plan_dual_gpu_concurrency(
            str_arg("gmxBin", "gmx_bin"),
            str_arg("deffnmA", "deffnm_a"),
            str_arg("deffnmB", "deffnm_b"),
            u64_arg("cpuThreads", "cpu_threads", 16) as usize,
            u64_arg("totalVramMib", "total_vram_mib", 8192),
            u64_arg("singleJobVramMib", "single_job_vram_mib", 1500),
            f64_arg("gpuTempC", "gpu_temp_c", 55.0),
            opt_str("workDir", "work_dir").map(Path::new),
        )
        .map_err(|e| e.to_string())
        .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string())),
        "check_binary_integrity_cmd" => {
            let safe_path = sandbox_read(state, str_arg("filePath", "file_path"))?;
            check_binary_trajectory_integrity(&safe_path)
                .map_err(|e| e.to_string())
                .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
        }
        "build_smart_resume_cmd" => {
            let eng =
                MdEngineKind::parse_opt(opt_str("engine", "engine")).map_err(|e| e.to_string())?;
            let safe_wd = sandbox_read(state, str_arg("workDir", "work_dir"))?;
            build_smart_resume_command(
                &safe_wd,
                str_arg("deffnm", "deffnm"),
                eng,
                str_arg("exePath", "exe_path"),
                opt_str("groFile", "gro_file"),
                opt_str("topFile", "top_file"),
            )
            .map_err(|e| e.to_string())
            .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
        }
        "build_scratch_staging_script_cmd" => build_windows_scratch_staging_script(
            str_arg("jobName", "job_name"),
            str_arg("deffnm", "deffnm"),
            str_arg("gmxBin", "gmx_bin"),
        )
        .map(Value::String)
        .map_err(|e| e.to_string()),
        "evaluate_equilibration_gate_cmd" => {
            let t_ref = f64_arg("targetTempK", "target_temp_k", 300.0);
            let fmax = f64_arg("maxFmax", "max_fmax", 1000.0);
            let safe_log = sandbox_read(state, str_arg("logPath", "log_path"))?;
            let snap = read_md_telemetry_incremental(&safe_log, 0, Some(t_ref))
                .map_err(|e| e.to_string())?;
            serde_json::to_value(evaluate_equilibration_gate(
                str_arg("stage", "stage"),
                &snap,
                t_ref,
                fmax,
            ))
            .map_err(|e| e.to_string())
        }
        "list_opv_workflow_templates_cmd" => {
            serde_json::to_value(list_opv_workflow_templates()).map_err(|e| e.to_string())
        }
        "export_run_bundle_cmd" => {
            let req: RunBundleExportRequest =
                serde_json::from_value(args.get("req").cloned().unwrap_or(Value::Null))
                    .map_err(|e| e.to_string())?;
            let safe_wd = sandbox_write(state, str_arg("workDir", "work_dir"))?;
            export_dynamol_run_bundle(&safe_wd, &req)
                .map_err(|e| e.to_string())
                .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
        }
        "inspect_run_bundle_cmd" => {
            let safe_wd = sandbox_read(state, str_arg("workDir", "work_dir"))?;
            inspect_dynamol_run_bundle(&safe_wd)
                .map_err(|e| e.to_string())
                .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
        }
        "build_dual_engine_md_cmd" => {
            let req: DualEngineRunRequest =
                serde_json::from_value(args.get("req").cloned().unwrap_or(Value::Null))
                    .map_err(|e| e.to_string())?;
            build_dual_engine_md_commands(&req, opt_str("workDir", "work_dir").map(Path::new))
                .map_err(|e| e.to_string())
                .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
        }
        "build_dynamol_analysis_cmd" => build_dynamol_opv_analysis_command(
            str_arg("exe", "exe"),
            str_arg("task", "task"),
            str_arg("trajFile", "traj_file"),
            str_arg("topFile", "top_file"),
            str_arg("csvOutDir", "csv_out_dir"),
            opt_str("kmcMode", "kmc_mode"),
            opt_str("couplingJson", "coupling_json"),
            Some(Path::new(str_arg("workDir", "work_dir"))),
        )
        .map_err(|e| e.to_string())
        .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string())),
        "build_cloud_muse_script_cmd" => {
            let cmds: Vec<CommandSpec> =
                serde_json::from_value(args.get("commands").cloned().unwrap_or_else(|| json!([])))
                    .map_err(|e| e.to_string())?;
            build_cloud_muse_script(
                str_arg("jobName", "job_name"),
                str_arg("gpuTier", "gpu_tier"),
                &cmds,
            )
            .map(Value::String)
            .map_err(|e| e.to_string())
        }
        "export_molnova_scene_cmd" => {
            let req: MolnovaSceneRequest =
                serde_json::from_value(args.get("req").cloned().unwrap_or(Value::Null))
                    .map_err(|e| e.to_string())?;
            let safe_wd = sandbox_write(state, str_arg("workDir", "work_dir"))?;
            let (p, scene) =
                export_molnova_scene_file(&safe_wd, &req).map_err(|e| e.to_string())?;
            Ok(json!({
                "scene_path": p.display().to_string(),
                "scene": scene,
            }))
        }
        "build_molnova_render_cmd" => build_molnova_command(
            str_arg("molnovaBin", "molnova_bin"),
            str_arg("sceneRelPath", "scene_rel_path"),
            opt_str("headlessOutPng", "headless_out_png"),
            opt_str("workDir", "work_dir").map(Path::new),
            u64_arg("dpi", "dpi", 600) as u32,
        )
        .map_err(|e| e.to_string())
        .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string())),
        "build_ssh_daemon_tunnel_cmd" => build_ssh_daemon_tunnel_cmd(
            str_arg("host", "host"),
            u16_port_arg("port", "port", 22)?,
            str_arg("username", "username"),
            opt_str("identityFile", "identity_file"),
            u16_port_arg("localPort", "local_port", 18765)?,
            u16_port_arg("remotePort", "remote_port", 18765)?,
        )
        .map_err(|e| e.to_string())
        .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string())),
        "build_mdp_diff_proposal_cmd" => {
            let raw_mdp = if let Some(txt) = opt_str("mdpText", "mdp_text") {
                txt.to_string()
            } else {
                let safe_path = sandbox_read(state, str_arg("mdpPath", "mdp_path"))?;
                read_text_file_bounded(&safe_path, MAX_TEXT_READ_BYTES)
                    .map_err(|e| e.to_string())?
            };
            let has_gpu = get_val(args, "hasGpu", "has_gpu")
                .and_then(|v| v.as_bool())
                .unwrap_or(true);
            build_mdp_hitl_diff_proposal(
                str_arg("mdpPath", "mdp_path"),
                &raw_mdp,
                u64_arg("cpuLogicalThreads", "cpu_logical_threads", 8) as usize,
                has_gpu,
            )
            .map_err(|e| e.to_string())
            .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
        }
        other => Err(format!("Unsupported studio RPC command: {other}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn unified_rpc_dispatches_demo_edr_topology_dmtj_and_qc_couplings() {
        let dir = std::env::temp_dir().join(format!("gmx_unified_rpc_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        let state = StudioRpcState::default();
        let demo = dispatch_studio_rpc(
            &state,
            "seed_demo_workspace_cmd",
            &json!({ "baseDir": dir.display().to_string() }),
        )
        .await
        .unwrap();
        let demo_dir = std::path::PathBuf::from(demo["demo_dir"].as_str().unwrap());

        let edr_sum = dispatch_studio_rpc(
            &state,
            "inspect_edr_cmd",
            &json!({ "edrPath": demo_dir.join("demo_md.edr").display().to_string() }),
        )
        .await
        .unwrap();
        assert_eq!(edr_sum["total_frames"].as_u64(), Some(24));

        let top_rep = dispatch_studio_rpc(
            &state,
            "audit_topology_cmd",
            &json!({
                "topPath": demo_dir.join("topol.top").display().to_string(),
                "structurePath": demo_dir.join("demo_md.gro").display().to_string(),
                "defines": ["POSRES"]
            }),
        )
        .await
        .unwrap();
        assert_eq!(top_rep["passed"].as_bool(), Some(true));
        assert_eq!(top_rep["total_topology_atoms"].as_u64(), Some(24));
        assert_eq!(top_rep["is_charge_neutral"].as_bool(), Some(true));

        let qc = dispatch_studio_rpc(
            &state,
            "inspect_qc_couplings_cmd",
            &json!({ "workDir": demo_dir.display().to_string() }),
        )
        .await
        .unwrap();
        assert_eq!(qc.as_array().unwrap().len(), 1);

        let dmtj_sess = dispatch_studio_rpc(
            &state,
            "open_xtc_session_cmd",
            &json!({
                "xtcPath": demo_dir.join("demo_evap.dmtj").display().to_string(),
                "topologyPath": demo_dir.join("demo_md.gro").display().to_string()
            }),
        )
        .await
        .unwrap();
        assert_eq!(dmtj_sess["format"].as_str(), Some("dmtj"));
        assert_eq!(dmtj_sess["has_variable_atoms"].as_bool(), Some(true));

        let tunnel = dispatch_studio_rpc(
            &state,
            "build_ssh_daemon_tunnel_cmd",
            &json!({
                "host": "hpc.example.org",
                "port": 22,
                "username": "alice",
                "localPort": 18765,
                "remotePort": 18765
            }),
        )
        .await
        .unwrap();
        assert_eq!(tunnel["local_url"].as_str(), Some("http://127.0.0.1:18765"));

        let diff_prop = dispatch_studio_rpc(
            &state,
            "build_mdp_diff_proposal_cmd",
            &json!({
                "mdpPath": "npt.mdp",
                "mdpText": "integrator = md\npcoupl = berendsen\ntau_p = 0.5\n",
                "cpuLogicalThreads": 8,
                "hasGpu": true
            }),
        )
        .await
        .unwrap();
        assert_eq!(diff_prop["has_changes"].as_bool(), Some(true));
        assert!(diff_prop["unified_diff"]
            .as_str()
            .unwrap()
            .contains("C-rescale"));

        let _ = std::fs::remove_dir_all(&dir);
    }
}
