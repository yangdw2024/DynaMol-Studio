//! Lightweight Headless Web Daemon for GROMACS-Studio (`gmx-studio-daemon`).
//! Provides 100% command parity with the Tauri v2 desktop runtime (`src-tauri`) via the centralized
//! `gmx_core::rpc::dispatch_studio_rpc` engine, plus a raw binary `.xtc`/`.dmtj` frame endpoint
//! (`GET /api/xtc/frame`), sharing the exact same scientific core and persistent `jobs_state` ledger.

use std::collections::HashMap;
use std::net::SocketAddr;
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;

use gmx_core::{
    jobs::Jobs,
    rpc::{dispatch_studio_rpc, StudioRpcState},
    xtc::XtcSessionRegistry,
};
use serde::Deserialize;
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

const MAX_HTTP_REQ_BYTES: usize = 8 * 1024 * 1024;

struct DaemonState {
    dist_dir: PathBuf,
    auth_token: Option<String>,
    rpc: StudioRpcState,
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
        rpc: StudioRpcState {
            jobs: Jobs::with_shared_default(None),
            xtc: XtcSessionRegistry::default(),
            allow_shell_scripts,
        },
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
            b"{\"error\":\"malformed HTTP headers\"}",
        )
        .await;
    };

    let header_str = String::from_utf8_lossy(&buf[..hdr_end]);
    let body_start = hdr_end + 4;
    let body_end = (body_start + expected_body_len).min(buf.len());
    let body_bytes = &buf[body_start..body_end];

    let mut lines = header_str.lines();
    let req_line = lines.next().unwrap_or("");
    let mut parts = req_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let raw_target = parts.next().unwrap_or("/");
    let (url_path, query_str) = raw_target.split_once('?').unwrap_or((raw_target, ""));

    if method == "OPTIONS" {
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
    for l in lines {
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
            .rpc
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
        let rpc_req: RpcRequest = match serde_json::from_slice(body_bytes) {
            Ok(r) => r,
            Err(e) => {
                let err = serde_json::to_vec(&json!({ "ok": false, "error": e.to_string() }))?;
                return write_http(&mut stream, 400, "application/json", &err).await;
            }
        };
        match dispatch_studio_rpc(&state.rpc, &rpc_req.cmd, &rpc_req.args).await {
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
