//! Lightweight Headless Web Daemon for GROMACS-Studio (`gmx-studio-daemon`).
//! Allows deploying the exact same Rust scientific core (`gmx-core`) on headless Linux workstations
//! or HPC login nodes accessed over SSH port-forwarding (`127.0.0.1:18430` by default).

use std::net::SocketAddr;
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;

use gmx_core::{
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
    runner::detect_existing_sa_loops,
    telemetry::read_md_telemetry_incremental,
    text::probe_environment,
    validation::{
        load_structure_for_3d, parse_gro_preview, validate_gro_structure, validate_md_log,
    },
    xvg::parse_xvg_file,
};
use serde::Deserialize;
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

struct DaemonConfig {
    dist_dir: PathBuf,
    auth_token: Option<String>,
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
            "-h" | "--help" => {
                println!(
                    "gmx-studio-daemon — Headless Web Server for GROMACS-Studio\n\
                     Usage: gmx-studio-daemon [--host 127.0.0.1] [--port 18430] [--dist ./dist] [--token <SECRET>] [--allow-lan]"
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

    let cfg = Arc::new(DaemonConfig {
        dist_dir,
        auth_token,
    });
    let listener = TcpListener::bind(addr).await?;
    eprintln!("GROMACS-Studio Headless Web Daemon listening on http://{addr}");

    loop {
        let (stream, _) = listener.accept().await?;
        let cfg_cl = cfg.clone();
        tokio::spawn(async move {
            let _ = handle_connection(stream, cfg_cl).await;
        });
    }
}

async fn handle_connection(mut stream: TcpStream, cfg: Arc<DaemonConfig>) -> anyhow::Result<()> {
    let mut buf = vec![0u8; 262_144];
    let mut total = 0usize;
    let mut hdr_end_opt: Option<usize> = None;
    let mut expected_body_len: usize = 0;

    loop {
        if total >= buf.len() {
            break;
        }
        let n = stream.read(&mut buf[total..]).await?;
        if n == 0 {
            if total == 0 {
                return Ok(());
            }
            break;
        }
        total += n;
        if hdr_end_opt.is_none() {
            if let Some(pos) = buf[..total].windows(4).position(|w| w == b"\r\n\r\n") {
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
            if total >= he + 4 + expected_body_len {
                break;
            }
        }
    }
    let raw = &buf[..total];
    let Some(hdr_end) = hdr_end_opt else {
        return write_http(
            &mut stream,
            400,
            "application/json",
            b"{\"error\":\"bad request\"}",
        )
        .await;
    };
    let hdr_text = String::from_utf8_lossy(&raw[..hdr_end]);
    let body_end = (hdr_end + 4 + expected_body_len).min(raw.len());
    let body_bytes = &raw[hdr_end + 4..body_end];

    let mut lines = hdr_text.lines();
    let req_line = lines.next().unwrap_or("");
    let mut parts = req_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let url_path = parts.next().unwrap_or("/").split('?').next().unwrap_or("/");

    if let Some(ref expected) = cfg.auth_token {
        if url_path.starts_with("/api/") && url_path != "/api/health" {
            let authed = lines.clone().any(|l| {
                if let Some((k, v)) = l.split_once(':') {
                    k.trim().eq_ignore_ascii_case("authorization")
                        && v.trim().strip_prefix("Bearer ").map(str::trim)
                            == Some(expected.as_str())
                } else {
                    false
                }
            });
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

    if method == "POST" && url_path == "/api/invoke" {
        let rpc: RpcRequest = match serde_json::from_slice(body_bytes) {
            Ok(r) => r,
            Err(e) => {
                let err = serde_json::to_vec(&json!({ "ok": false, "error": e.to_string() }))?;
                return write_http(&mut stream, 400, "application/json", &err).await;
            }
        };
        match dispatch_rpc(&rpc.cmd, &rpc.args) {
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
        let candidate = cfg.dist_dir.join(rel_path);
        let serve_path = if candidate.is_file() {
            candidate
        } else {
            cfg.dist_dir.join("index.html")
        };
        if let Ok(bytes) = std::fs::read(&serve_path) {
            let mime = guess_mime(&serve_path);
            return write_http(&mut stream, 200, mime, &bytes).await;
        }
    }

    write_http(&mut stream, 404, "text/plain", b"Not Found").await
}

fn dispatch_rpc(cmd: &str, args: &Value) -> Result<Value, String> {
    let str_arg = |k: &str| args.get(k).and_then(|v| v.as_str()).unwrap_or("");
    match cmd {
        "probe_environment_cmd" => {
            serde_json::to_value(probe_environment()).map_err(|e| e.to_string())
        }
        "probe_host_hardware_cmd" => {
            let bin = args.get("gmxBin").and_then(|v| v.as_str());
            serde_json::to_value(probe_host_hardware_and_gmx(bin)).map_err(|e| e.to_string())
        }
        "inspect_workspace" => {
            let wd = str_arg("workspaceDir");
            let dir = Path::new(wd);
            let (next_sa, last_sa) = if dir.is_dir() {
                detect_existing_sa_loops(dir, "sa_loop")
            } else {
                (1, None)
            };
            Ok(json!({
                "workspace_dir": wd,
                "exists": dir.is_dir(),
                "has_run_bundle": dir.join("bundle.json").is_file(),
                "has_molnova_scene": dir.join("outputs").join("molnova_scene.json").is_file(),
                "next_sa_loop": next_sa,
                "last_completed_sa_loop": last_sa,
            }))
        }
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
            None,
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
            None,
        )
        .map_err(|e| e.to_string())
        .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string())),
        "check_binary_integrity_cmd" => {
            check_binary_trajectory_integrity(Path::new(str_arg("filePath")))
                .map_err(|e| e.to_string())
                .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
        }
        "build_smart_resume_cmd" => {
            let eng = MdEngineKind::parse_opt(args.get("engine").and_then(|v| v.as_str()))
                .map_err(|e| e.to_string())?;
            build_smart_resume_command(
                Path::new(str_arg("workDir")),
                str_arg("deffnm"),
                eng,
                str_arg("exePath"),
                args.get("groFile").and_then(|v| v.as_str()),
                args.get("topFile").and_then(|v| v.as_str()),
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
            let wd = args.get("workDir").and_then(|v| v.as_str()).map(Path::new);
            build_dual_engine_md_commands(&req, wd)
                .map_err(|e| e.to_string())
                .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string()))
        }
        "build_dynamol_analysis_cmd" => build_dynamol_opv_analysis_command(
            str_arg("exe"),
            str_arg("task"),
            str_arg("trajFile"),
            str_arg("topFile"),
            str_arg("csvOutDir"),
            args.get("kmcMode").and_then(|v| v.as_str()),
            args.get("couplingJson").and_then(|v| v.as_str()),
            Some(Path::new(str_arg("workDir"))),
        )
        .map_err(|e| e.to_string())
        .and_then(|v| serde_json::to_value(v).map_err(|e| e.to_string())),
        "build_cloud_muse_script_cmd" => {
            let cmds: Vec<gmx_core::runner::CommandSpec> =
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
            args.get("headlessOutPng").and_then(|v| v.as_str()),
            args.get("workDir").and_then(|v| v.as_str()).map(Path::new),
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
        _ => "Error",
    };
    let hdr = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n",
        body.len()
    );
    stream.write_all(hdr.as_bytes()).await?;
    stream.write_all(body).await?;
    Ok(())
}
