//! Lightweight Headless Web Daemon for GROMACS-Studio (`gmx-studio-daemon`).
//! Provides 100% command parity with the Tauri v2 desktop runtime (`src-tauri`) plus a raw
//! binary `.xtc` frame endpoint (`GET /api/xtc/frame`), sharing the exact same `gmx-core`
//! scientific engine and persistent `jobs_state` ledger across headless Linux / Windows / SSH hosts.

use std::collections::HashMap;
use std::net::SocketAddr;
use std::path::{Component, Path, PathBuf};
use std::process::Stdio;
use std::sync::Arc;

use gmx_core::{
    ai_bridge::{
        build_diagnostic_prompt, detect_ai_cli_bridges, run_ai_cli_bridge,
        run_openai_compatible_chat, validate_openai_endpoint_url,
    },
    autotuner::{
        build_20ps_benchmark_plan, build_smart_resume_command,
        build_windows_scratch_staging_script, check_binary_trajectory_integrity,
        evaluate_equilibration_gate, lint_and_tune_mdp, list_opv_workflow_templates,
        plan_dual_gpu_concurrency, probe_host_hardware_and_gmx,
    },
    ecosystem::{
        build_cloud_muse_script, build_dual_engine_md_commands, build_dynamol_opv_analysis_command,
        build_molnova_command, export_dynamol_run_bundle, export_molnova_scene_file,
        inspect_dynamol_run_bundle, DualEngineRunRequest, MdEngineKind, MolnovaSceneRequest,
        RunBundleExportRequest,
    },
    jobs::Jobs,
    mdp::{
        build_annealing_mdp_with_groups, build_plumed_abf_with_cv, build_plumed_metad_with_cv,
        build_simple_mdp_with_opts,
    },
    mmpbsa::{build_mmpbsa_in, build_mmpbsa_run_command, parse_mmpbsa_results_dat, MmpbsaConfig},
    runner::{
        build_analysis_command, build_full_md_pipeline, convert_ps_to_mmpbsa_frames,
        parse_ndx_groups, CommandSpec, MdPipelineConfig,
    },
    sa::{delete_solvent_molecules_gro, rollback_backup_file, SolventDeleteStrategy},
    targets::{
        backup_before_overwrite, build_remote_cluster_probe_cmd, build_remote_list_dir_cmd,
        build_remote_tail_cmd, build_scheduler_cancel_cmd, build_scheduler_status_cmd,
        build_scheduler_submit_cmd, build_scp_pull_command, build_slurm_sbatch_script,
        build_ssh_command, ExecutionTarget, SlurmJobConfig, SshProfile,
    },
    telemetry::{
        build_resume_mdrun_command, parse_md_telemetry_chunk, read_md_telemetry_incremental,
    },
    text::{
        decode_text_bytes, probe_environment, read_text_file_bounded, validate_cli_arg,
        validate_fs_path, validate_studio_job_program, MAX_TEXT_READ_BYTES,
    },
    validation::{
        extract_grompp_warnings, load_structure_for_3d, parse_gro_preview,
        record_maxwarn_override_manifest, validate_gro_structure, validate_md_log,
    },
    workspace::{
        app_state_base_dir, inspect_workspace_dir, integrate_ligand_itp_into_top,
        write_workspace_file_with_backup,
    },
    xtc::{seed_demo_workspace, XtcSessionRegistry},
    xvg::parse_xvg_file,
};
use serde::Deserialize;
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::process::Command;

const MAX_HTTP_REQ_BYTES: usize = 8 * 1024 * 1024;

struct DaemonState {
    dist_dir: PathBuf,
    auth_token: Option<String>,
    allow_shell_scripts: bool,
    jobs: Jobs,
    xtc: XtcSessionRegistry,
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn extract_origin_authority(origin: &str) -> Option<&str> {
    let rest = origin
        .trim()
        .strip_prefix("http://")
        .or_else(|| origin.trim().strip_prefix("https://"))?;
    let authority = rest.split('/').next().unwrap_or("").trim();
    if authority.is_empty() {
        None
    } else {
        Some(authority)
    }
}

#[derive(Deserialize)]
struct RpcRequest {
    cmd: String,
    #[serde(default)]
    args: Value,
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let mut host = "127.0.0.1".to_string();
    let mut port: u16 = 18430;
    let mut dist_dir = PathBuf::from("dist");
    let mut auth_token = std::env::var("GMX_STUDIO_TOKEN")
        .ok()
        .filter(|s| !s.is_empty());
    let mut allow_lan = false;
    let mut allow_shell_scripts = false;

    let argv: Vec<String> = std::env::args().skip(1).collect();
    let mut i = 0usize;
    while i < argv.len() {
        match argv[i].as_str() {
            "--host" if i + 1 < argv.len() => {
                host = argv[i + 1].clone();
                i += 2;
            }
            "--port" if i + 1 < argv.len() => {
                port = argv[i + 1].parse()?;
                i += 2;
            }
            "--dist" if i + 1 < argv.len() => {
                dist_dir = PathBuf::from(&argv[i + 1]);
                i += 2;
            }
            "--token" if i + 1 < argv.len() => {
                auth_token = Some(argv[i + 1].clone());
                i += 2;
            }
            "--allow-lan" => {
                allow_lan = true;
                i += 1;
            }
            "--allow-shell-scripts" => {
                allow_shell_scripts = true;
                i += 1;
            }
            "-h" | "--help" => {
                println!(
                    "gmx-studio-daemon — Headless Web Server for GROMACS-Studio\n\
                     Usage: gmx-studio-daemon [--host 127.0.0.1] [--port 18430] [--dist ./dist] [--token <SECRET>] [--allow-lan] [--allow-shell-scripts]"
                );
                return Ok(());
            }
            _ => i += 1,
        }
    }

    let addr: SocketAddr = format!("{host}:{port}").parse()?;
    if !addr.ip().is_loopback() && (!allow_lan || auth_token.is_none()) {
        anyhow::bail!(
            "Security gate: non-loopback bind ({addr}) requires BOTH --allow-lan and --token / GMX_STUDIO_TOKEN"
        );
    }

    let state = Arc::new(DaemonState {
        dist_dir,
        auth_token,
        allow_shell_scripts,
        jobs: Jobs::with_shared_default(None),
        xtc: XtcSessionRegistry::default(),
    });
    let listener = TcpListener::bind(addr).await?;
    eprintln!("GROMACS-Studio Headless Web Daemon listening on http://{addr}");

    loop {
        let (stream, _) = listener.accept().await?;
        let state_cl = state.clone();
        tokio::spawn(async move {
            let _ = handle_connection(stream, state_cl).await;
        });
    }
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
        } else if bytes[i] == b'+' {
            out.push(b' ');
            i += 1;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn parse_query_params(query: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    for pair in query.split('&') {
        if pair.is_empty() {
            continue;
        }
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        map.insert(percent_decode(k), percent_decode(v));
    }
    map
}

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

async fn handle_connection(mut stream: TcpStream, state: Arc<DaemonState>) -> anyhow::Result<()> {
    let mut buf = Vec::with_capacity(65_536);
    let mut chunk = [0u8; 32_768];
    let mut hdr_end_opt: Option<usize> = None;
    let mut expected_body_len: usize = 0;

    loop {
        let n = stream.read(&mut chunk).await?;
        if n == 0 {
            if buf.is_empty() {
                return Ok(());
            }
            break;
        }
        if buf.len() + n > MAX_HTTP_REQ_BYTES {
            return write_http(
                &mut stream,
                400,
                "application/json",
                b"{\"error\":\"payload exceeds 8 MiB limit\"}",
            )
            .await;
        }
        buf.extend_from_slice(&chunk[..n]);

        if hdr_end_opt.is_none() {
            if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                hdr_end_opt = Some(pos);
                let hdrs = String::from_utf8_lossy(&buf[..pos]);
                for ln in hdrs.lines() {
                    if let Some((k, v)) = ln.split_once(':') {
                        if k.trim().eq_ignore_ascii_case("content-length") {
                            expected_body_len = v.trim().parse::<usize>().unwrap_or(0);
                        }
                    }
                }
            }
        }
        if let Some(he) = hdr_end_opt {
            if expected_body_len > MAX_HTTP_REQ_BYTES {
                return write_http(
                    &mut stream,
                    400,
                    "application/json",
                    b"{\"error\":\"content-length exceeds 8 MiB limit\"}",
                )
                .await;
            }
            if buf.len() >= he + 4 + expected_body_len {
                break;
            }
        }
    }

    let Some(hdr_end) = hdr_end_opt else {
        return write_http(
            &mut stream,
            400,
            "application/json",
            b"{\"error\":\"bad request\"}",
        )
        .await;
    };
    let hdr_text = String::from_utf8_lossy(&buf[..hdr_end]);
    let body_end = (hdr_end + 4 + expected_body_len).min(buf.len());
    let body_bytes = &buf[hdr_end + 4..body_end];

    let mut lines = hdr_text.lines();
    let req_line = lines.next().unwrap_or("");
    let mut parts = req_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let raw_target = parts.next().unwrap_or("/");
    let (url_path, query_str) = raw_target.split_once('?').unwrap_or((raw_target, ""));

    if method.eq_ignore_ascii_case("OPTIONS") {
        return write_http(
            &mut stream,
            403,
            "application/json",
            b"{\"ok\":false,\"error\":\"CORS preflight rejected\"}",
        )
        .await;
    }

    let mut host_hdr: Option<&str> = None;
    let mut origin_hdr: Option<&str> = None;
    let mut sec_fetch_site_hdr: Option<&str> = None;
    let mut content_type_hdr: Option<&str> = None;
    let mut bearer_hdr: Option<&str> = None;
    for l in lines.clone() {
        if let Some((k, v)) = l.split_once(':') {
            let key = k.trim();
            let val = v.trim();
            if key.eq_ignore_ascii_case("host") {
                host_hdr = Some(val);
            } else if key.eq_ignore_ascii_case("origin") {
                origin_hdr = Some(val);
            } else if key.eq_ignore_ascii_case("sec-fetch-site") {
                sec_fetch_site_hdr = Some(val);
            } else if key.eq_ignore_ascii_case("content-type") {
                content_type_hdr = Some(val);
            } else if key.eq_ignore_ascii_case("authorization") {
                bearer_hdr = val.strip_prefix("Bearer ").map(str::trim);
            }
        }
    }

    if url_path.starts_with("/api/") {
        if let Some(sfs) = sec_fetch_site_hdr {
            if sfs.eq_ignore_ascii_case("cross-site") {
                return write_http(
                    &mut stream,
                    403,
                    "application/json",
                    b"{\"ok\":false,\"error\":\"cross-site browser request blocked\"}",
                )
                .await;
            }
        }
        if let Some(orig) = origin_hdr {
            let allowed = match (extract_origin_authority(orig), host_hdr) {
                (Some(orig_auth), Some(h)) => orig_auth.eq_ignore_ascii_case(h.trim()),
                _ => false,
            };
            if !allowed {
                return write_http(
                    &mut stream,
                    403,
                    "application/json",
                    b"{\"ok\":false,\"error\":\"cross-origin request blocked\"}",
                )
                .await;
            }
        }
    }

    if let Some(ref expected) = state.auth_token {
        if url_path.starts_with("/api/") && url_path != "/api/health" {
            let authed = bearer_hdr
                .map(|b| constant_time_eq(b.as_bytes(), expected.as_bytes()))
                .unwrap_or(false);
            if !authed {
                return write_http(
                    &mut stream,
                    401,
                    "application/json",
                    b"{\"error\":\"unauthorized\"}",
                )
                .await;
            }
        }
    }

    if method == "GET" && url_path == "/api/health" {
        let payload = serde_json::to_vec(&json!({
            "ok": true,
            "mode": "headless_daemon",
            "version": env!("CARGO_PKG_VERSION"),
        }))?;
        return write_http(&mut stream, 200, "application/json", &payload).await;
    }

    if method == "GET" && url_path == "/api/xtc/frame" {
        let q = parse_query_params(query_str);
        let session_id = q.get("session").map(String::as_str).unwrap_or("");
        let frame_idx: u32 = q.get("frame").and_then(|s| s.parse().ok()).unwrap_or(0);
        let unwrap_pbc = q
            .get("unwrap")
            .map(|s| s == "1" || s.eq_ignore_ascii_case("true"))
            .unwrap_or(false);
        match state
            .xtc
            .get_frame_binary(session_id, frame_idx, unwrap_pbc)
        {
            Ok(bytes) => {
                return write_http(&mut stream, 200, "application/octet-stream", &bytes).await;
            }
            Err(err) => {
                let out = serde_json::to_vec(&json!({ "ok": false, "error": err.to_string() }))?;
                return write_http(&mut stream, 400, "application/json", &out).await;
            }
        }
    }

    if method == "POST" && url_path == "/api/invoke" {
        let is_json = content_type_hdr
            .and_then(|ct| ct.split(';').next())
            .map(|mime| mime.trim().eq_ignore_ascii_case("application/json"))
            .unwrap_or(false);
        if !is_json {
            return write_http(
                &mut stream,
                415,
                "application/json",
                b"{\"ok\":false,\"error\":\"Content-Type must be application/json\"}",
            )
            .await;
        }
        let rpc: RpcRequest = match serde_json::from_slice(body_bytes) {
            Ok(r) => r,
            Err(e) => {
                let err = serde_json::to_vec(&json!({ "ok": false, "error": e.to_string() }))?;
                return write_http(&mut stream, 400, "application/json", &err).await;
            }
        };
        match dispatch_rpc(&state, &rpc.cmd, &rpc.args).await {
            Ok(data) => {
                let out = serde_json::to_vec(&json!({ "ok": true, "data": data }))?;
                return write_http(&mut stream, 200, "application/json", &out).await;
            }
            Err(err_msg) => {
                let out = serde_json::to_vec(&json!({ "ok": false, "error": err_msg }))?;
                return write_http(&mut stream, 400, "application/json", &out).await;
            }
        }
    }

    if method == "GET" {
        let rel = url_path.trim_start_matches('/');
        let target_rel = if rel.is_empty() { "index.html" } else { rel };
        let rel_path = Path::new(target_rel);
        if rel_path.components().any(|c| {
            matches!(
                c,
                Component::ParentDir | Component::Prefix(_) | Component::RootDir
            )
        }) {
            return write_http(&mut stream, 403, "text/plain", b"Forbidden").await;
        }
        let candidate = state.dist_dir.join(rel_path);
        let serve_path = if candidate.is_file() {
            candidate
        } else {
            state.dist_dir.join("index.html")
        };
        if let Ok(bytes) = std::fs::read(&serve_path) {
            let mime = guess_mime(&serve_path);
            return write_http(&mut stream, 200, mime, &bytes).await;
        }
    }

    write_http(&mut stream, 404, "text/plain", b"Not Found").await
}

async fn dispatch_rpc(state: &DaemonState, cmd: &str, args: &Value) -> Result<Value, String> {
    let str_arg = |k: &str| args.get(k).and_then(|v| v.as_str()).unwrap_or("");
    let opt_str = |k: &str| {
        args.get(k)
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
    };

    match cmd {
        "probe_environment_cmd" => {
            serde_json::to_value(probe_environment()).map_err(|e| e.to_string())
        }
        "probe_host_hardware_cmd" => {
            serde_json::to_value(probe_host_hardware_and_gmx(opt_str("gmxBin")))
                .map_err(|e| e.to_string())
        }
        "inspect_workspace" => serde_json::to_value(inspect_workspace_dir(str_arg("workspaceDir")))
            .map_err(|e| e.to_string()),
        "parse_gro_preview_cmd" => {
            let max_a = args
                .get("maxAtoms")
                .and_then(|v| v.as_u64())
                .unwrap_or(6000) as usize;
            parse_gro_preview(Path::new(str_arg("groPath")), max_a)
                .map_err(|e| e.to_string())
                .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
        }
        "load_structure_3d_cmd" => {
            let max_s = args
                .get("maxSolventAtoms")
                .and_then(|v| v.as_u64())
                .unwrap_or(4500) as usize;
            load_structure_for_3d(Path::new(str_arg("path")), max_s)
                .map_err(|e| e.to_string())
                .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
        }
        "parse_xvg_cmd" => {
            let max_p = args
                .get("maxPoints")
                .and_then(|v| v.as_u64())
                .unwrap_or(2000) as usize;
            parse_xvg_file(Path::new(str_arg("xvgPath")), max_p)
                .map_err(|e| e.to_string())
                .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
        }
        "validate_gro_cmd" => {
            serde_json::to_value(validate_gro_structure(Path::new(str_arg("groPath"))))
                .map_err(|e| e.to_string())
        }
        "validate_log_cmd" => serde_json::to_value(validate_md_log(Path::new(str_arg("logPath"))))
            .map_err(|e| e.to_string()),
        "read_md_telemetry_cmd" => {
            let off = args.get("byteOffset").and_then(|v| v.as_u64()).unwrap_or(0);
            let temp = args.get("targetTempK").and_then(|v| v.as_f64());
            read_md_telemetry_incremental(Path::new(str_arg("logPath")), off, temp)
                .map_err(|e| e.to_string())
                .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
        }
        "build_resume_mdrun_cmd" => {
            build_resume_mdrun_command(str_arg("deffnm"), str_arg("gmxPath"))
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
            let kind = str_arg("kind");
            let temp_k = args.get("tempK").and_then(|v| v.as_f64()).unwrap_or(300.0);
            let nsteps = args
                .get("nsteps")
                .and_then(|v| v.as_u64())
                .unwrap_or(50_000);
            let dt = args.get("dt").and_then(|v| v.as_f64()).unwrap_or(0.002);
            let tau_t = args.get("tauT").and_then(|v| v.as_f64()).unwrap_or(0.1);
            let tc_grps = opt_str("tcGrps");
            let out = match kind {
                "anneal" => {
                    let times: Vec<f64> = opt_str("annealTimes")
                        .unwrap_or("0 500 1000")
                        .split_whitespace()
                        .filter_map(|s| s.parse().ok())
                        .collect();
                    let temps: Vec<f64> = opt_str("annealTemps")
                        .unwrap_or("300 450 300")
                        .split_whitespace()
                        .filter_map(|s| s.parse().ok())
                        .collect();
                    build_annealing_mdp_with_groups("anneal", &times, &temps, "single", tc_grps)
                }
                "plumed_metad" => build_plumed_metad_with_cv(
                    opt_str("plumedCv").unwrap_or("DISTANCE"),
                    opt_str("plumedAtoms").unwrap_or("1,8"),
                    args.get("plumedBiasfactor")
                        .and_then(|v| v.as_f64())
                        .unwrap_or(10.0),
                    args.get("plumedHeight")
                        .and_then(|v| v.as_f64())
                        .unwrap_or(1.2),
                    args.get("plumedSigma")
                        .and_then(|v| v.as_f64())
                        .unwrap_or(0.05),
                    temp_k,
                    500,
                ),
                "plumed_abf" => build_plumed_abf_with_cv(
                    opt_str("plumedCv").unwrap_or("DISTANCE"),
                    opt_str("plumedAtoms").unwrap_or("1,8"),
                    args.get("plumedMin")
                        .and_then(|v| v.as_f64())
                        .unwrap_or(0.2),
                    args.get("plumedMax")
                        .and_then(|v| v.as_f64())
                        .unwrap_or(2.5),
                    args.get("plumedBins")
                        .and_then(|v| v.as_i64())
                        .unwrap_or(50) as i32,
                ),
                _ => {
                    build_simple_mdp_with_opts(kind, dt, nsteps as i64, temp_k, 1.0, tau_t, tc_grps)
                }
            };
            Ok(Value::String(out))
        }
        "build_mmpbsa_in_cmd" => {
            let cfg: MmpbsaConfig =
                serde_json::from_value(args.get("cfg").cloned().unwrap_or(Value::Null))
                    .map_err(|e| e.to_string())?;
            Ok(Value::String(build_mmpbsa_in(&cfg)))
        }
        "build_mmpbsa_run_cmd" => build_mmpbsa_run_command(
            str_arg("exe"),
            str_arg("inputIn"),
            str_arg("tpr"),
            str_arg("xtc"),
            str_arg("ndx"),
            opt_str("top"),
            args.get("receptorGroup")
                .and_then(|v| v.as_u64())
                .unwrap_or(1) as usize,
            args.get("ligandGroup")
                .and_then(|v| v.as_u64())
                .unwrap_or(13) as usize,
            str_arg("outputDat"),
            opt_str("ffPreset"),
        )
        .map_err(|e| e.to_string())
        .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string())),
        "parse_mmpbsa_results_cmd" => parse_mmpbsa_results_dat(Path::new(str_arg("datPath")))
            .map_err(|e| e.to_string())
            .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string())),
        "build_analysis_cmd" => {
            let spec = build_analysis_command(
                str_arg("key"),
                str_arg("gmx"),
                str_arg("tpr"),
                str_arg("xtc"),
                str_arg("edr"),
                str_arg("ndx"),
                Path::new(str_arg("workDir")),
                args.get("bPs").and_then(|v| v.as_f64()).unwrap_or(0.0),
                args.get("ePs").and_then(|v| v.as_f64()).unwrap_or(0.0),
                args.get("dtPs").and_then(|v| v.as_f64()).unwrap_or(0.0),
                str_arg("sel"),
                str_arg("refGrp"),
                str_arg("out"),
            );
            serde_json::to_value(spec).map_err(|e| e.to_string())
        }
        "convert_mmpbsa_frames_cmd" => convert_ps_to_mmpbsa_frames(
            args.get("startPs").and_then(|v| v.as_f64()).unwrap_or(0.0),
            args.get("endPs").and_then(|v| v.as_f64()).unwrap_or(100.0),
            args.get("dtPs").and_then(|v| v.as_f64()).unwrap_or(1.0),
        )
        .map_err(|e| e.to_string())
        .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string())),
        "parse_ndx_cmd" => serde_json::to_value(parse_ndx_groups(Path::new(str_arg("ndxPath"))))
            .map_err(|e| e.to_string()),
        "delete_solvent_sa_cmd" => {
            let strategy: SolventDeleteStrategy = serde_json::from_value(
                args.get("strategy")
                    .cloned()
                    .unwrap_or_else(|| json!("z_top")),
            )
            .map_err(|e| e.to_string())?;
            delete_solvent_molecules_gro(
                Path::new(str_arg("inGro")),
                Path::new(str_arg("outGro")),
                Path::new(str_arg("inTop")),
                Path::new(str_arg("outTop")),
                str_arg("solventResname"),
                args.get("deleteCount")
                    .and_then(|v| v.as_u64())
                    .unwrap_or(1) as usize,
                strategy,
            )
            .map_err(|e| e.to_string())
            .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
        }
        "record_maxwarn_override_cmd" => {
            let warnings = extract_grompp_warnings(str_arg("gromppOutput"));
            record_maxwarn_override_manifest(
                Path::new(str_arg("workDir")),
                str_arg("stepName"),
                args.get("maxwarn").and_then(|v| v.as_i64()).unwrap_or(0) as i32,
                str_arg("reason"),
                &warnings,
                str_arg("command"),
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
            let work_dir = str_arg("workDir").to_string();
            if matches!(target, ExecutionTarget::Local { .. }) {
                let wd = Path::new(&work_dir);
                for spec in &specs {
                    validate_studio_job_program(&spec.program, Some(wd), state.allow_shell_scripts)
                        .map_err(|e| e.to_string())?;
                }
            }
            state
                .jobs
                .submit(target, work_dir, specs)
                .map(Value::String)
        }
        "job_status" => state
            .jobs
            .status(str_arg("id"))
            .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string())),
        "list_jobs" => serde_json::to_value(state.jobs.list()).map_err(|e| e.to_string()),
        "job_logs_since" => {
            let after_seq = args
                .get("afterSequence")
                .and_then(|v| v.as_u64())
                .unwrap_or(0);
            state
                .jobs
                .logs_since(str_arg("id"), after_seq)
                .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
        }
        "cancel_job" => state.jobs.cancel(str_arg("id")).map(|_| Value::Null),
        "write_file_cmd" => {
            write_workspace_file_with_backup(Path::new(str_arg("path")), str_arg("content"))
                .map(|_| Value::Null)
        }
        "read_file_cmd" => read_text_file_bounded(Path::new(str_arg("path")), MAX_TEXT_READ_BYTES)
            .map(Value::String)
            .map_err(|e| format!("读取文件失败: {e}")),
        "rollback_backup_cmd" => rollback_backup_file(Path::new(str_arg("path")))
            .map(Value::Bool)
            .map_err(|e| e.to_string()),
        "read_manifest_cmd" => {
            let dir = Path::new(str_arg("workDir"));
            validate_fs_path(dir).map_err(|e| e.to_string())?;
            let mp = dir.join("simulation_manifest.json");
            if !mp.is_file() {
                return Ok(Value::Null);
            }
            read_text_file_bounded(&mp, MAX_TEXT_READ_BYTES)
                .map(Value::String)
                .map_err(|e| e.to_string())
        }
        "get_mcp_client_config_cmd" => {
            let exe = opt_str("binaryPath")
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
            let max_solv = args
                .get("maxSolventAtoms")
                .and_then(|v| v.as_u64())
                .unwrap_or(4500) as usize;
            state
                .xtc
                .open_session(
                    Path::new(str_arg("xtcPath")),
                    opt_str("topologyPath").map(Path::new),
                    max_solv,
                )
                .map_err(|e| e.to_string())
                .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
        }
        "close_xtc_session_cmd" => Ok(Value::Bool(state.xtc.close_session(str_arg("sessionId")))),
        "seed_demo_workspace_cmd" => seed_demo_workspace(Path::new(str_arg("baseDir")))
            .map_err(|e| e.to_string())
            .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string())),
        "integrate_itp_into_top_cmd" => integrate_ligand_itp_into_top(
            Path::new(str_arg("topPath")),
            str_arg("itpRelPath"),
            str_arg("molName"),
            args.get("molCount").and_then(|v| v.as_u64()).unwrap_or(1) as usize,
        )
        .map(Value::String)
        .map_err(|e| e.to_string()),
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
            let port = args.get("port").and_then(|v| v.as_u64()).unwrap_or(22) as u16;
            let host = str_arg("host");
            let username = str_arg("username");
            let probe = CommandSpec::new(
                "gmx",
                vec!["--version".into()],
                "Remote GROMACS environment probe",
            );
            let spec = build_ssh_command(
                host,
                port,
                username,
                opt_str("identityFile"),
                opt_str("remoteEnvScript"),
                str_arg("remoteWorkdir"),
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
            let port = args.get("port").and_then(|v| v.as_u64()).unwrap_or(22) as u16;
            let spec = build_remote_cluster_probe_cmd(
                str_arg("host"),
                port,
                str_arg("username"),
                opt_str("identityFile"),
                opt_str("remoteEnvScript"),
            )
            .map_err(|e| e.to_string())?;
            run_command_spec_captured(&spec, 25)
                .await
                .map(Value::String)
        }
        "list_remote_dir_cmd" => {
            let port = args.get("port").and_then(|v| v.as_u64()).unwrap_or(22) as u16;
            let spec = build_remote_list_dir_cmd(
                str_arg("host"),
                port,
                str_arg("username"),
                opt_str("identityFile"),
                str_arg("remoteDir"),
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
            let port = args.get("port").and_then(|v| v.as_u64()).unwrap_or(22) as u16;
            let cap = args
                .get("maxBytes")
                .and_then(|v| v.as_u64())
                .unwrap_or(262_144);
            let host = str_arg("host");
            let username = str_arg("username");
            let rlog = str_arg("remoteLogPath");
            let spec =
                build_remote_tail_cmd(host, port, username, opt_str("identityFile"), rlog, cap)
                    .map_err(|e| e.to_string())?;
            let raw = run_command_spec_captured(&spec, 20).await?;
            let len = raw.len() as u64;
            let snap = parse_md_telemetry_chunk(
                &raw,
                &format!("ssh://{username}@{host}:{port}{rlog}"),
                args.get("targetTempK").and_then(|v| v.as_f64()),
                0,
                len,
                len,
                len >= cap,
                false,
            );
            serde_json::to_value(snap).map_err(|e| e.to_string())
        }
        "pull_remote_artifact_cmd" => {
            let port = args.get("port").and_then(|v| v.as_u64()).unwrap_or(22) as u16;
            let work_dir = Path::new(str_arg("localWorkDir"));
            validate_fs_path(work_dir).map_err(|e| e.to_string())?;
            std::fs::create_dir_all(work_dir).map_err(|e| format!("创建本地工作目录失败: {e}"))?;
            let (spec, dest) = build_scp_pull_command(
                str_arg("host"),
                port,
                str_arg("username"),
                opt_str("identityFile"),
                str_arg("remoteFile"),
                work_dir,
                str_arg("localFilename"),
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
            let port = args.get("port").and_then(|v| v.as_u64()).unwrap_or(22) as u16;
            let spec = build_scheduler_submit_cmd(
                str_arg("host"),
                port,
                str_arg("username"),
                opt_str("identityFile"),
                str_arg("scheduler"),
                str_arg("remoteWorkdir"),
                str_arg("scriptFilename"),
            )
            .map_err(|e| e.to_string())?;
            run_command_spec_captured(&spec, 25)
                .await
                .map(Value::String)
        }
        "scheduler_status_cmd" => {
            let port = args.get("port").and_then(|v| v.as_u64()).unwrap_or(22) as u16;
            let spec = build_scheduler_status_cmd(
                str_arg("host"),
                port,
                str_arg("username"),
                opt_str("identityFile"),
                str_arg("scheduler"),
                str_arg("jobId"),
            )
            .map_err(|e| e.to_string())?;
            run_command_spec_captured(&spec, 20)
                .await
                .map(Value::String)
        }
        "scheduler_cancel_cmd" => {
            let port = args.get("port").and_then(|v| v.as_u64()).unwrap_or(22) as u16;
            let spec = build_scheduler_cancel_cmd(
                str_arg("host"),
                port,
                str_arg("username"),
                opt_str("identityFile"),
                str_arg("scheduler"),
                str_arg("jobId"),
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
            let timeout = args
                .get("timeoutSecs")
                .and_then(|v| v.as_u64())
                .unwrap_or(120);
            run_ai_cli_bridge(str_arg("provider"), str_arg("prompt"), timeout)
                .await
                .map(Value::String)
                .map_err(|e| e.to_string())
        }
        "build_diagnostic_prompt_cmd" => Ok(Value::String(build_diagnostic_prompt(
            str_arg("taskKind"),
            str_arg("envSummary"),
            opt_str("manifestJson"),
            str_arg("telemetrySummary"),
            opt_str("xvgStats"),
            opt_str("userQuestion"),
        ))),
        "validate_ai_endpoint_cmd" => {
            let ep =
                validate_openai_endpoint_url(str_arg("endpointUrl")).map_err(|e| e.to_string())?;
            Ok(Value::String(format!(
                "已通过 SSRF 校验: {} ({})",
                ep.url, ep.pinned_ip
            )))
        }
        "run_openai_compatible_chat_cmd" => {
            let timeout = args
                .get("timeoutSecs")
                .and_then(|v| v.as_u64())
                .unwrap_or(90);
            run_openai_compatible_chat(
                str_arg("endpointUrl"),
                str_arg("apiKey"),
                str_arg("model"),
                str_arg("prompt"),
                timeout,
            )
            .await
            .map(Value::String)
            .map_err(|e| e.to_string())
        }
        "lint_and_tune_mdp_cmd" => {
            let threads = args
                .get("cpuThreads")
                .and_then(|v| v.as_u64())
                .unwrap_or(16) as usize;
            let has_gpu = args.get("hasGpu").and_then(|v| v.as_bool()).unwrap_or(true);
            serde_json::to_value(lint_and_tune_mdp(str_arg("mdpText"), threads, has_gpu))
                .map_err(|e| e.to_string())
        }
        "build_20ps_benchmark_cmd" => build_20ps_benchmark_plan(
            str_arg("gmxBin"),
            str_arg("mdpText"),
            str_arg("groFile"),
            str_arg("topFile"),
            args.get("dtPs").and_then(|v| v.as_f64()).unwrap_or(0.002),
            args.get("cpuThreads")
                .and_then(|v| v.as_u64())
                .unwrap_or(16) as usize,
            opt_str("workDir").map(Path::new),
        )
        .map_err(|e| e.to_string())
        .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string())),
        "plan_dual_gpu_concurrency_cmd" => plan_dual_gpu_concurrency(
            str_arg("gmxBin"),
            str_arg("deffnmA"),
            str_arg("deffnmB"),
            args.get("cpuThreads")
                .and_then(|v| v.as_u64())
                .unwrap_or(16) as usize,
            args.get("totalVramMib")
                .and_then(|v| v.as_u64())
                .unwrap_or(8192),
            args.get("singleJobVramMib")
                .and_then(|v| v.as_u64())
                .unwrap_or(1500),
            args.get("gpuTempC")
                .and_then(|v| v.as_f64())
                .unwrap_or(55.0),
            opt_str("workDir").map(Path::new),
        )
        .map_err(|e| e.to_string())
        .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string())),
        "check_binary_integrity_cmd" => {
            check_binary_trajectory_integrity(Path::new(str_arg("filePath")))
                .map_err(|e| e.to_string())
                .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
        }
        "build_smart_resume_cmd" => {
            let eng = MdEngineKind::parse_opt(opt_str("engine")).map_err(|e| e.to_string())?;
            build_smart_resume_command(
                Path::new(str_arg("workDir")),
                str_arg("deffnm"),
                eng,
                str_arg("exePath"),
                opt_str("groFile"),
                opt_str("topFile"),
            )
            .map_err(|e| e.to_string())
            .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
        }
        "build_scratch_staging_script_cmd" => build_windows_scratch_staging_script(
            str_arg("jobName"),
            str_arg("deffnm"),
            str_arg("gmxBin"),
        )
        .map(Value::String)
        .map_err(|e| e.to_string()),
        "evaluate_equilibration_gate_cmd" => {
            let t_ref = args
                .get("targetTempK")
                .and_then(|v| v.as_f64())
                .unwrap_or(300.0);
            let fmax = args
                .get("maxFmax")
                .and_then(|v| v.as_f64())
                .unwrap_or(1000.0);
            let snap = read_md_telemetry_incremental(Path::new(str_arg("logPath")), 0, Some(t_ref))
                .map_err(|e| e.to_string())?;
            serde_json::to_value(evaluate_equilibration_gate(
                str_arg("stage"),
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
            export_dynamol_run_bundle(Path::new(str_arg("workDir")), &req)
                .map_err(|e| e.to_string())
                .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
        }
        "inspect_run_bundle_cmd" => inspect_dynamol_run_bundle(Path::new(str_arg("workDir")))
            .map_err(|e| e.to_string())
            .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string())),
        "build_dual_engine_md_cmd" => {
            let req: DualEngineRunRequest =
                serde_json::from_value(args.get("req").cloned().unwrap_or(Value::Null))
                    .map_err(|e| e.to_string())?;
            build_dual_engine_md_commands(&req, opt_str("workDir").map(Path::new))
                .map_err(|e| e.to_string())
                .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
        }
        "build_dynamol_analysis_cmd" => build_dynamol_opv_analysis_command(
            str_arg("exe"),
            str_arg("task"),
            str_arg("trajFile"),
            str_arg("topFile"),
            str_arg("csvOutDir"),
            opt_str("kmcMode"),
            opt_str("couplingJson"),
            Some(Path::new(str_arg("workDir"))),
        )
        .map_err(|e| e.to_string())
        .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string())),
        "build_cloud_muse_script_cmd" => {
            let cmds: Vec<CommandSpec> =
                serde_json::from_value(args.get("commands").cloned().unwrap_or_else(|| json!([])))
                    .map_err(|e| e.to_string())?;
            build_cloud_muse_script(str_arg("jobName"), str_arg("gpuTier"), &cmds)
                .map(Value::String)
                .map_err(|e| e.to_string())
        }
        "export_molnova_scene_cmd" => {
            let req: MolnovaSceneRequest =
                serde_json::from_value(args.get("req").cloned().unwrap_or(Value::Null))
                    .map_err(|e| e.to_string())?;
            let (p, scene) = export_molnova_scene_file(Path::new(str_arg("workDir")), &req)
                .map_err(|e| e.to_string())?;
            Ok(json!({
                "scene_path": p.display().to_string(),
                "scene": scene,
            }))
        }
        "build_molnova_render_cmd" => build_molnova_command(
            str_arg("molnovaBin"),
            str_arg("sceneRelPath"),
            opt_str("headlessOutPng"),
            opt_str("workDir").map(Path::new),
            args.get("dpi").and_then(|v| v.as_u64()).unwrap_or(600) as u32,
        )
        .map_err(|e| e.to_string())
        .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string())),
        other => Err(format!("Unsupported headless daemon command: {other}")),
    }
}

fn guess_mime(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "application/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "json" => "application/json; charset=utf-8",
        "ico" => "image/x-icon",
        _ => "application/octet-stream",
    }
}

async fn write_http(
    stream: &mut TcpStream,
    status: u16,
    content_type: &str,
    body: &[u8],
) -> anyhow::Result<()> {
    let reason = match status {
        200 => "OK",
        400 => "Bad Request",
        401 => "Unauthorized",
        403 => "Forbidden",
        404 => "Not Found",
        415 => "Unsupported Media Type",
        _ => "Internal Server Error",
    };
    let hdr = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n",
        body.len()
    );
    stream.write_all(hdr.as_bytes()).await?;
    stream.write_all(body).await?;
    stream.flush().await?;
    Ok(())
}
