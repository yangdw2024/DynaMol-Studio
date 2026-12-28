//! Lightweight Headless Web Daemon for DynaMol-Studio (`gmx-studio-daemon`).
//! Provides 100% command parity with the Tauri v2 desktop runtime (`src-tauri`) via the centralized
//! `gmx_core::rpc::dispatch_studio_rpc` engine, plus a raw binary `.xtc`/`.dmtj` frame endpoint
//! (`GET /api/xtc/frame`), sharing the exact same scientific core and persistent `jobs_state` ledger.

use std::collections::HashMap;
use std::net::SocketAddr;
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use gmx_core::{
    jobs::Jobs,
    rpc::{dispatch_studio_rpc, StudioRpcState},
    xtc::XtcSessionRegistry,
};
use serde::Deserialize;
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::Semaphore;

const MAX_HTTP_REQ_BYTES: usize = 8 * 1024 * 1024;
const HTTP_READ_TIMEOUT: Duration = Duration::from_secs(15);
const MAX_CONCURRENT_CONNS: usize = 64;

/// Generate a cryptographically secure 256-bit (64 hex chars) Bearer token from OS CSPRNG.
/// Fail-closed: returns an error if OS entropy cannot be read.
fn generate_csprng_token_hex() -> anyhow::Result<String> {
    let mut bytes = [0u8; 32];
    #[cfg(windows)]
    {
        #[link(name = "advapi32")]
        extern "system" {
            fn SystemFunction036(buf: *mut u8, len: u32) -> u8;
        }
        let ok = unsafe { SystemFunction036(bytes.as_mut_ptr(), bytes.len() as u32) };
        if ok == 0 {
            anyhow::bail!("OS CSPRNG (RtlGenRandom) failed while generating Bearer token");
        }
    }
    #[cfg(not(windows))]
    {
        use std::io::Read;
        let mut f = std::fs::File::open("/dev/urandom")?;
        f.read_exact(&mut bytes)?;
    }
    let mut hex = String::with_capacity(64);
    for b in bytes {
        hex.push_str(&format!("{b:02x}"));
    }
    Ok(hex)
}

struct DaemonState {
    dist_dir: PathBuf,
    auth_token: String,
    is_loopback_bind: bool,
    allow_lan: bool,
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

fn is_loopback_host_header(raw_host: &str) -> bool {
    let trimmed = raw_host.trim();
    if trimmed.is_empty() {
        return false;
    }
    let host_only = if let Some(rest) = trimmed.strip_prefix('[') {
        rest.split(']').next().unwrap_or("")
    } else {
        trimmed.split(':').next().unwrap_or("")
    };
    host_only.eq_ignore_ascii_case("127.0.0.1")
        || host_only.eq_ignore_ascii_case("localhost")
        || host_only == "::1"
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
    let mut workspace_root: Option<PathBuf> = std::env::var("GMX_STUDIO_WORKSPACE_ROOT")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from);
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
            "--workspace-root" if i + 1 < argv.len() => {
                workspace_root = Some(PathBuf::from(&argv[i + 1]));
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
                    "gmx-studio-daemon — Headless Web Server for DynaMol-Studio\n\
                     Usage: gmx-studio-daemon [--host 127.0.0.1] [--port 18430] [--dist ./dist] [--workspace-root <DIR>] [--allow-lan] [--allow-shell-scripts]\n\
                     Security: Always enforces Bearer token auth (set GMX_STUDIO_TOKEN env var to avoid /proc cmdline exposure; otherwise an ephemeral 256-bit token is generated on stderr)."
                );
                return Ok(());
            }
            _ => i += 1,
        }
    }

    let addr: SocketAddr = format!("{host}:{port}").parse()?;
    let is_loopback_bind = addr.ip().is_loopback();
    if !is_loopback_bind && (!allow_lan || auth_token.is_none()) {
        anyhow::bail!(
            "Security gate: non-loopback bind ({addr}) requires BOTH --allow-lan and explicit GMX_STUDIO_TOKEN / --token"
        );
    }

    let (resolved_token, generated_ephemeral) = match auth_token {
        Some(t) => (t, false),
        None => (generate_csprng_token_hex()?, true),
    };

    let raw_ws_root = match workspace_root {
        Some(p) => p,
        None => std::env::current_dir()?,
    };
    let canon_ws_root = std::fs::canonicalize(&raw_ws_root).map_err(|e| {
        anyhow::anyhow!(
            "Security gate: --workspace-root ({}) must be an existing directory: {e}",
            raw_ws_root.display()
        )
    })?;
    if !canon_ws_root.is_dir() {
        anyhow::bail!(
            "Security gate: --workspace-root ({}) must be a directory",
            canon_ws_root.display()
        );
    }

    let state = Arc::new(DaemonState {
        dist_dir,
        auth_token: resolved_token.clone(),
        is_loopback_bind,
        allow_lan,
        rpc: StudioRpcState {
            jobs: Jobs::with_shared_default(None),
            xtc: XtcSessionRegistry::default(),
            allow_shell_scripts,
            workspace_root: Some(canon_ws_root.clone()),
        },
    });
    let listener = TcpListener::bind(addr).await?;
    eprintln!(
        "DynaMol-Studio Headless Web Daemon listening on http://{addr} (workspace sandbox: {})",
        canon_ws_root.display()
    );
    if generated_ephemeral {
        eprintln!(
            "Ephemeral 256-bit Bearer Token (required for /api/*; prefer GMX_STUDIO_TOKEN env var): {resolved_token}"
        );
    }

    let conn_limiter = Arc::new(Semaphore::new(MAX_CONCURRENT_CONNS));
    loop {
        let (stream, _) = listener.accept().await?;
        let Ok(permit) = conn_limiter.clone().try_acquire_owned() else {
            let mut s = stream;
            let _ = write_http(
                &mut s,
                503,
                "application/json",
                b"{\"ok\":false,\"error\":\"too many concurrent connections\"}",
            )
            .await;
            continue;
        };
        let state_cl = state.clone();
        tokio::spawn(async move {
            let _permit = permit;
            let _ = handle_connection(stream, state_cl).await;
        });
    }
}

fn percent_decode_path(input: &str) -> String {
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
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn percent_decode_query(input: &str) -> String {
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
        map.insert(percent_decode_query(k), percent_decode_query(v));
    }
    map
}

enum ReadOutcome {
    EmptyEof,
    PayloadTooLarge(&'static [u8]),
    Complete {
        hdr_end: usize,
        expected_body_len: usize,
    },
    Incomplete,
}

async fn read_http_request(
    stream: &mut TcpStream,
    buf: &mut Vec<u8>,
) -> std::io::Result<ReadOutcome> {
    let mut chunk = [0u8; 32_768];
    let mut hdr_end_opt: Option<usize> = None;
    let mut expected_body_len: usize = 0;

    loop {
        let n = stream.read(&mut chunk).await?;
        if n == 0 {
            if buf.is_empty() {
                return Ok(ReadOutcome::EmptyEof);
            }
            break;
        }
        if buf.len() + n > MAX_HTTP_REQ_BYTES {
            return Ok(ReadOutcome::PayloadTooLarge(
                b"{\"error\":\"payload exceeds 8 MiB limit\"}",
            ));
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
                return Ok(ReadOutcome::PayloadTooLarge(
                    b"{\"error\":\"content-length exceeds 8 MiB limit\"}",
                ));
            }
            if buf.len() >= he + 4 + expected_body_len {
                return Ok(ReadOutcome::Complete {
                    hdr_end: he,
                    expected_body_len,
                });
            }
        }
    }

    match hdr_end_opt {
        Some(he) if buf.len() >= he + 4 + expected_body_len => Ok(ReadOutcome::Complete {
            hdr_end: he,
            expected_body_len,
        }),
        _ => Ok(ReadOutcome::Incomplete),
    }
}

async fn handle_connection(mut stream: TcpStream, state: Arc<DaemonState>) -> anyhow::Result<()> {
    let mut buf = Vec::with_capacity(65_536);
    let read_res =
        tokio::time::timeout(HTTP_READ_TIMEOUT, read_http_request(&mut stream, &mut buf)).await;
    let (hdr_end, expected_body_len) = match read_res {
        Err(_) => {
            return write_http(
                &mut stream,
                408,
                "application/json",
                b"{\"error\":\"HTTP request read timeout\"}",
            )
            .await;
        }
        Ok(Err(e)) => return Err(e.into()),
        Ok(Ok(ReadOutcome::EmptyEof)) => return Ok(()),
        Ok(Ok(ReadOutcome::PayloadTooLarge(msg))) => {
            return write_http(&mut stream, 400, "application/json", msg).await;
        }
        Ok(Ok(ReadOutcome::Incomplete)) => {
            return write_http(
                &mut stream,
                400,
                "application/json",
                b"{\"error\":\"malformed or truncated HTTP request\"}",
            )
            .await;
        }
        Ok(Ok(ReadOutcome::Complete {
            hdr_end,
            expected_body_len,
        })) => (hdr_end, expected_body_len),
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
    let (raw_url_path, query_str) = raw_target.split_once('?').unwrap_or((raw_target, ""));
    let decoded_path = percent_decode_path(raw_url_path);

    if decoded_path.contains('\0') || decoded_path.contains('\\') {
        return write_http(&mut stream, 403, "text/plain", b"Forbidden").await;
    }
    let url_path = decoded_path.as_str();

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

    // GATE-04 DNS-rebinding defense: loopback bind rejects non-loopback Host headers
    if state.is_loopback_bind && !state.allow_lan {
        let host_ok = host_hdr.map(is_loopback_host_header).unwrap_or(false);
        if !host_ok {
            return write_http(
                &mut stream,
                403,
                "application/json",
                b"{\"ok\":false,\"error\":\"Host header rejected (DNS rebinding guard)\"}",
            )
            .await;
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

    if url_path.starts_with("/api/") && url_path != "/api/health" {
        let authed = bearer_hdr
            .map(|b| constant_time_eq(b.as_bytes(), state.auth_token.as_bytes()))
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
            match (
                std::fs::canonicalize(&state.dist_dir),
                std::fs::canonicalize(&candidate),
            ) {
                (Ok(dist_canon), Ok(cand_canon)) if cand_canon.starts_with(&dist_canon) => {
                    cand_canon
                }
                _ => {
                    return write_http(&mut stream, 403, "text/plain", b"Forbidden").await;
                }
            }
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
        408 => "Request Timeout",
        415 => "Unsupported Media Type",
        503 => "Service Unavailable",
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
