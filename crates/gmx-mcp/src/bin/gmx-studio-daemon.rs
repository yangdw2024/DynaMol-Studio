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
const MAX_HTTP_HEADER_BYTES: usize = 64 * 1024;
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

#[derive(Debug, PartialEq, Eq)]
enum HeaderParseError {
    BadRequest(&'static str),
    PayloadTooLarge(&'static [u8]),
    UnsupportedTransferEncoding,
}

#[derive(Debug, PartialEq, Eq)]
struct ParsedHeaders {
    method: String,
    raw_target: String,
    expected_body_len: usize,
    host: Option<String>,
    origin: Option<String>,
    sec_fetch_site: Option<String>,
    content_type: Option<String>,
    bearer: Option<String>,
}

fn parse_http_headers(header_str: &str) -> Result<ParsedHeaders, HeaderParseError> {
    let mut lines = header_str.lines();
    let req_line = lines
        .next()
        .ok_or(HeaderParseError::BadRequest("empty HTTP request line"))?;
    let mut parts = req_line.split_whitespace();
    let method = parts
        .next()
        .filter(|m| !m.is_empty())
        .ok_or(HeaderParseError::BadRequest("missing HTTP method"))?;
    let raw_target = parts
        .next()
        .filter(|t| !t.is_empty())
        .ok_or(HeaderParseError::BadRequest("missing HTTP request target"))?;
    let version = parts
        .next()
        .ok_or(HeaderParseError::BadRequest("missing HTTP version"))?;
    if !version.starts_with("HTTP/1.") || parts.next().is_some() {
        return Err(HeaderParseError::BadRequest(
            "invalid HTTP/1.x request line",
        ));
    }

    let mut expected_body_len: Option<usize> = None;
    let mut host: Option<String> = None;
    let mut origin: Option<String> = None;
    let mut sec_fetch_site: Option<String> = None;
    let mut content_type: Option<String> = None;
    let mut bearer: Option<String> = None;

    for line in lines {
        if line.is_empty() {
            continue;
        }
        let Some((k, v)) = line.split_once(':') else {
            return Err(HeaderParseError::BadRequest("malformed HTTP header line"));
        };
        let key = k.trim();
        let val = v.trim();
        if key.is_empty() {
            return Err(HeaderParseError::BadRequest("empty HTTP header name"));
        }
        if key.eq_ignore_ascii_case("transfer-encoding") {
            return Err(HeaderParseError::UnsupportedTransferEncoding);
        } else if key.eq_ignore_ascii_case("content-length") {
            if expected_body_len.is_some() {
                return Err(HeaderParseError::BadRequest(
                    "duplicate Content-Length header",
                ));
            }
            let parsed = val
                .parse::<usize>()
                .map_err(|_| HeaderParseError::BadRequest("invalid Content-Length header"))?;
            if parsed > MAX_HTTP_REQ_BYTES {
                return Err(HeaderParseError::PayloadTooLarge(
                    b"{\"error\":\"content-length exceeds 8 MiB limit\"}",
                ));
            }
            expected_body_len = Some(parsed);
        } else if key.eq_ignore_ascii_case("host") {
            if host.is_some() {
                return Err(HeaderParseError::BadRequest("duplicate Host header"));
            }
            host = Some(val.to_string());
        } else if key.eq_ignore_ascii_case("origin") {
            origin = Some(val.to_string());
        } else if key.eq_ignore_ascii_case("sec-fetch-site") {
            sec_fetch_site = Some(val.to_string());
        } else if key.eq_ignore_ascii_case("content-type") {
            content_type = Some(val.to_string());
        } else if key.eq_ignore_ascii_case("authorization") {
            bearer = val.strip_prefix("Bearer ").map(|t| t.trim().to_string());
        }
    }

    Ok(ParsedHeaders {
        method: method.to_string(),
        raw_target: raw_target.to_string(),
        expected_body_len: expected_body_len.unwrap_or(0),
        host,
        origin,
        sec_fetch_site,
        content_type,
        bearer,
    })
}

enum ReadOutcome {
    EmptyEof,
    HeadersTooLarge,
    UnsupportedTransferEncoding,
    BadRequest(&'static str),
    PayloadTooLarge(&'static [u8]),
    Complete {
        hdr_end: usize,
        headers: ParsedHeaders,
    },
    Incomplete,
}

async fn read_http_request(
    stream: &mut TcpStream,
    buf: &mut Vec<u8>,
) -> std::io::Result<ReadOutcome> {
    let mut chunk = [0u8; 32_768];
    let mut parsed_opt: Option<(usize, ParsedHeaders)> = None;

    loop {
        let n = stream.read(&mut chunk).await?;
        if n == 0 {
            if buf.is_empty() {
                return Ok(ReadOutcome::EmptyEof);
            }
            break;
        }
        if buf.len().saturating_add(n) > MAX_HTTP_REQ_BYTES {
            return Ok(ReadOutcome::PayloadTooLarge(
                b"{\"error\":\"payload exceeds 8 MiB limit\"}",
            ));
        }
        buf.extend_from_slice(&chunk[..n]);

        if parsed_opt.is_none() {
            if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                if pos > MAX_HTTP_HEADER_BYTES {
                    return Ok(ReadOutcome::HeadersTooLarge);
                }
                let hdrs = String::from_utf8_lossy(&buf[..pos]);
                let parsed = match parse_http_headers(&hdrs) {
                    Ok(p) => p,
                    Err(HeaderParseError::UnsupportedTransferEncoding) => {
                        return Ok(ReadOutcome::UnsupportedTransferEncoding);
                    }
                    Err(HeaderParseError::PayloadTooLarge(msg)) => {
                        return Ok(ReadOutcome::PayloadTooLarge(msg));
                    }
                    Err(HeaderParseError::BadRequest(msg)) => {
                        return Ok(ReadOutcome::BadRequest(msg));
                    }
                };
                let total_needed = pos
                    .checked_add(4)
                    .and_then(|v| v.checked_add(parsed.expected_body_len));
                match total_needed {
                    Some(total) if total <= MAX_HTTP_REQ_BYTES => {
                        parsed_opt = Some((pos, parsed));
                    }
                    _ => {
                        return Ok(ReadOutcome::PayloadTooLarge(
                            b"{\"error\":\"content-length exceeds 8 MiB limit\"}",
                        ));
                    }
                }
            } else if buf.len() > MAX_HTTP_HEADER_BYTES {
                return Ok(ReadOutcome::HeadersTooLarge);
            }
        }
        if let Some((he, ref parsed)) = parsed_opt {
            if buf.len() >= he + 4 + parsed.expected_body_len {
                if let Some((hdr_end, headers)) = parsed_opt.take() {
                    return Ok(ReadOutcome::Complete { hdr_end, headers });
                }
            }
        }
    }

    match parsed_opt {
        Some((he, parsed)) if buf.len() >= he + 4 + parsed.expected_body_len => {
            Ok(ReadOutcome::Complete {
                hdr_end: he,
                headers: parsed,
            })
        }
        _ => Ok(ReadOutcome::Incomplete),
    }
}

async fn handle_connection(mut stream: TcpStream, state: Arc<DaemonState>) -> anyhow::Result<()> {
    let mut buf = Vec::with_capacity(65_536);
    let read_res =
        tokio::time::timeout(HTTP_READ_TIMEOUT, read_http_request(&mut stream, &mut buf)).await;
    let (hdr_end, headers) = match read_res {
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
        Ok(Ok(ReadOutcome::HeadersTooLarge)) => {
            return write_http(
                &mut stream,
                431,
                "application/json",
                b"{\"error\":\"HTTP headers exceed 64 KiB limit\"}",
            )
            .await;
        }
        Ok(Ok(ReadOutcome::UnsupportedTransferEncoding)) => {
            return write_http(
                &mut stream,
                501,
                "application/json",
                b"{\"error\":\"Transfer-Encoding is not supported\"}",
            )
            .await;
        }
        Ok(Ok(ReadOutcome::BadRequest(msg))) => {
            let payload = serde_json::to_vec(&json!({ "ok": false, "error": msg }))?;
            return write_http(&mut stream, 400, "application/json", &payload).await;
        }
        Ok(Ok(ReadOutcome::PayloadTooLarge(msg))) => {
            return write_http(&mut stream, 413, "application/json", msg).await;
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
        Ok(Ok(ReadOutcome::Complete { hdr_end, headers })) => (hdr_end, headers),
    };

    let body_start = hdr_end + 4;
    let body_end = (body_start + headers.expected_body_len).min(buf.len());
    let body_bytes = &buf[body_start..body_end];

    let method = headers.method.as_str();
    let raw_target = headers.raw_target.as_str();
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

    let host_hdr = headers.host.as_deref();
    let origin_hdr = headers.origin.as_deref();
    let sec_fetch_site_hdr = headers.sec_fetch_site.as_deref();
    let content_type_hdr = headers.content_type.as_deref();
    let bearer_hdr = headers.bearer.as_deref();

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
        413 => "Payload Too Large",
        415 => "Unsupported Media Type",
        431 => "Request Header Fields Too Large",
        501 => "Not Implemented",
        503 => "Service Unavailable",
        _ => "Internal Server Error",
    };
    let hdr = format!(
        "HTTP/1.1 {status} {reason}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\nConnection: close\r\n\r\n",
        body.len()
    );
    stream.write_all(hdr.as_bytes()).await?;
    stream.write_all(body).await?;
    stream.flush().await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    async fn send_raw_request(state: Arc<DaemonState>, raw: &[u8]) -> String {
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind loopback");
        let addr = listener.local_addr().expect("local_addr");
        let server = tokio::spawn(async move {
            let (stream, _) = listener.accept().await.expect("accept");
            let _ = handle_connection(stream, state).await;
        });

        let mut client = TcpStream::connect(addr).await.expect("connect");
        client.write_all(raw).await.expect("write request");
        client.flush().await.expect("flush");
        let mut resp = Vec::new();
        client.read_to_end(&mut resp).await.expect("read response");
        let _ = server.await;
        String::from_utf8_lossy(&resp).into_owned()
    }

    fn make_test_state(dist_dir: PathBuf, ws_root: PathBuf, token: &str) -> Arc<DaemonState> {
        Arc::new(DaemonState {
            dist_dir,
            auth_token: token.to_string(),
            is_loopback_bind: true,
            allow_lan: false,
            rpc: StudioRpcState {
                jobs: Jobs::with_shared_default(None),
                xtc: XtcSessionRegistry::default(),
                allow_shell_scripts: false,
                workspace_root: Some(ws_root),
            },
        })
    }

    #[test]
    fn constant_time_eq_handles_matches_mismatches_and_lengths() {
        assert!(constant_time_eq(b"secret-token", b"secret-token"));
        assert!(constant_time_eq(b"", b""));
        assert!(!constant_time_eq(b"secret-token", b"secret-tokeN"));
        assert!(!constant_time_eq(b"short", b"longer"));
    }

    #[test]
    fn extract_origin_authority_parses_http_and_https_strictly() {
        assert_eq!(
            extract_origin_authority("http://127.0.0.1:18430/path"),
            Some("127.0.0.1:18430")
        );
        assert_eq!(
            extract_origin_authority("https://localhost:8443"),
            Some("localhost:8443")
        );
        assert_eq!(extract_origin_authority("ftp://127.0.0.1"), None);
        assert_eq!(extract_origin_authority("http:///no-host"), None);
    }

    #[test]
    fn is_loopback_host_header_accepts_only_loopback_variants() {
        assert!(is_loopback_host_header("127.0.0.1"));
        assert!(is_loopback_host_header("127.0.0.1:18430"));
        assert!(is_loopback_host_header("LOCALHOST:18430"));
        assert!(is_loopback_host_header("[::1]:18430"));
        assert!(is_loopback_host_header("[::1]"));
        assert!(!is_loopback_host_header("evil.example.com:18430"));
        assert!(!is_loopback_host_header("192.168.1.5:18430"));
        assert!(!is_loopback_host_header(""));
    }

    #[test]
    fn percent_decoding_and_query_parsing_handle_special_sequences() {
        assert_eq!(percent_decode_path("/%2e%2e/secret.txt"), "/../secret.txt");
        assert_eq!(percent_decode_path("/a+b%20c"), "/a+b c");
        assert_eq!(percent_decode_query("a+b%20c%ZZ"), "a b c%ZZ");
        let q = parse_query_params("session=s%2F1&frame=42&unwrap=true&empty=&flag");
        assert_eq!(q.get("session").map(String::as_str), Some("s/1"));
        assert_eq!(q.get("frame").map(String::as_str), Some("42"));
        assert_eq!(q.get("unwrap").map(String::as_str), Some("true"));
        assert_eq!(q.get("empty").map(String::as_str), Some(""));
        assert_eq!(q.get("flag").map(String::as_str), Some(""));
    }

    #[test]
    fn parse_http_headers_rejects_smuggling_and_malformed_inputs() {
        let ok = parse_http_headers(
            "POST /api/invoke HTTP/1.1\r\nHost: 127.0.0.1:18430\r\nContent-Length: 12\r\nAuthorization: Bearer tok123",
        )
        .expect("valid request");
        assert_eq!(ok.method, "POST");
        assert_eq!(ok.expected_body_len, 12);
        assert_eq!(ok.bearer.as_deref(), Some("tok123"));

        assert_eq!(
            parse_http_headers(
                "POST /api/invoke HTTP/1.1\r\nHost: 127.0.0.1\r\nTransfer-Encoding: chunked"
            ),
            Err(HeaderParseError::UnsupportedTransferEncoding)
        );
        assert_eq!(
            parse_http_headers(
                "POST /api/invoke HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Length: 5\r\nContent-Length: 5"
            ),
            Err(HeaderParseError::BadRequest("duplicate Content-Length header"))
        );
        assert_eq!(
            parse_http_headers(
                "POST /api/invoke HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Length: not-a-number"
            ),
            Err(HeaderParseError::BadRequest(
                "invalid Content-Length header"
            ))
        );
        assert_eq!(
            parse_http_headers("GET /api/health HTTP/1.1\r\nHost: 127.0.0.1\r\nHost: localhost"),
            Err(HeaderParseError::BadRequest("duplicate Host header"))
        );
        assert_eq!(
            parse_http_headers("GET /api/health HTTP/2.0\r\nHost: 127.0.0.1"),
            Err(HeaderParseError::BadRequest(
                "invalid HTTP/1.x request line"
            ))
        );
        assert!(matches!(
            parse_http_headers(
                "POST /api/invoke HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Length: 99999999"
            ),
            Err(HeaderParseError::PayloadTooLarge(_))
        ));
    }

    #[test]
    fn guess_mime_maps_expected_web_asset_types() {
        assert_eq!(
            guess_mime(Path::new("index.html")),
            "text/html; charset=utf-8"
        );
        assert_eq!(
            guess_mime(Path::new("bundle.mjs")),
            "application/javascript; charset=utf-8"
        );
        assert_eq!(
            guess_mime(Path::new("style.css")),
            "text/css; charset=utf-8"
        );
        assert_eq!(guess_mime(Path::new("icon.svg")), "image/svg+xml");
        assert_eq!(
            guess_mime(Path::new("data.bin")),
            "application/octet-stream"
        );
    }

    #[tokio::test]
    async fn live_health_and_security_headers_and_rebinding_guards() {
        let tmp =
            std::env::temp_dir().join(format!("gmx_daemon_test_health_{}", std::process::id()));
        let _ = std::fs::create_dir_all(&tmp);
        let state = make_test_state(tmp.clone(), tmp.clone(), "test-secret-token");

        let resp = send_raw_request(
            state.clone(),
            b"GET /api/health HTTP/1.1\r\nHost: 127.0.0.1:18430\r\n\r\n",
        )
        .await;
        assert!(resp.starts_with("HTTP/1.1 200 OK\r\n"), "got: {resp}");
        assert!(resp.contains("X-Content-Type-Options: nosniff\r\n"));
        assert!(resp.contains("Cache-Control: no-store\r\n"));
        assert!(resp.contains("\"headless_daemon\""));

        let rebind = send_raw_request(
            state.clone(),
            b"GET /api/health HTTP/1.1\r\nHost: attacker.evil:18430\r\n\r\n",
        )
        .await;
        assert!(
            rebind.starts_with("HTTP/1.1 403 Forbidden\r\n"),
            "got: {rebind}"
        );

        let cross_site = send_raw_request(
            state.clone(),
            b"GET /api/health HTTP/1.1\r\nHost: 127.0.0.1:18430\r\nSec-Fetch-Site: cross-site\r\n\r\n",
        )
        .await;
        assert!(
            cross_site.starts_with("HTTP/1.1 403 Forbidden\r\n"),
            "got: {cross_site}"
        );

        let cross_origin = send_raw_request(
            state.clone(),
            b"GET /api/health HTTP/1.1\r\nHost: 127.0.0.1:18430\r\nOrigin: http://evil.example\r\n\r\n",
        )
        .await;
        assert!(
            cross_origin.starts_with("HTTP/1.1 403 Forbidden\r\n"),
            "got: {cross_origin}"
        );

        let opts = send_raw_request(
            state,
            b"OPTIONS /api/invoke HTTP/1.1\r\nHost: 127.0.0.1:18430\r\n\r\n",
        )
        .await;
        assert!(
            opts.starts_with("HTTP/1.1 403 Forbidden\r\n"),
            "got: {opts}"
        );

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn live_api_invoke_auth_content_type_and_rpc_roundtrip() {
        let tmp = std::env::temp_dir().join(format!("gmx_daemon_test_rpc_{}", std::process::id()));
        let _ = std::fs::create_dir_all(&tmp);
        let state = make_test_state(tmp.clone(), tmp.clone(), "tok-abc-123");

        let unauth = send_raw_request(
            state.clone(),
            b"POST /api/invoke HTTP/1.1\r\nHost: 127.0.0.1:18430\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n{}",
        )
        .await;
        assert!(
            unauth.starts_with("HTTP/1.1 401 Unauthorized\r\n"),
            "got: {unauth}"
        );

        let wrong_ct = send_raw_request(
            state.clone(),
            b"POST /api/invoke HTTP/1.1\r\nHost: 127.0.0.1:18430\r\nAuthorization: Bearer tok-abc-123\r\nContent-Type: text/plain\r\nContent-Length: 2\r\n\r\n{}",
        )
        .await;
        assert!(
            wrong_ct.starts_with("HTTP/1.1 415 Unsupported Media Type\r\n"),
            "got: {wrong_ct}"
        );

        let body = br#"{"cmd":"list_opv_workflow_templates_cmd","args":{}}"#;
        let req = format!(
            "POST /api/invoke HTTP/1.1\r\nHost: 127.0.0.1:18430\r\nAuthorization: Bearer tok-abc-123\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: {}\r\n\r\n",
            body.len()
        );
        let mut raw = req.into_bytes();
        raw.extend_from_slice(body);
        let ok = send_raw_request(state, &raw).await;
        assert!(ok.starts_with("HTTP/1.1 200 OK\r\n"), "got: {ok}");
        assert!(ok.contains("\"ok\":true"), "got: {ok}");

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn live_http_smuggling_and_boundary_status_codes() {
        let tmp =
            std::env::temp_dir().join(format!("gmx_daemon_test_bounds_{}", std::process::id()));
        let _ = std::fs::create_dir_all(&tmp);
        let state = make_test_state(tmp.clone(), tmp.clone(), "tok-bounds");

        let te = send_raw_request(
            state.clone(),
            b"POST /api/invoke HTTP/1.1\r\nHost: 127.0.0.1:18430\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n",
        )
        .await;
        assert!(
            te.starts_with("HTTP/1.1 501 Not Implemented\r\n"),
            "got: {te}"
        );

        let dup_cl = send_raw_request(
            state.clone(),
            b"POST /api/invoke HTTP/1.1\r\nHost: 127.0.0.1:18430\r\nContent-Length: 2\r\nContent-Length: 2\r\n\r\n{}",
        )
        .await;
        assert!(
            dup_cl.starts_with("HTTP/1.1 400 Bad Request\r\n"),
            "got: {dup_cl}"
        );

        let huge_cl = send_raw_request(
            state.clone(),
            b"POST /api/invoke HTTP/1.1\r\nHost: 127.0.0.1:18430\r\nContent-Length: 99999999\r\n\r\n",
        )
        .await;
        assert!(
            huge_cl.starts_with("HTTP/1.1 413 Payload Too Large\r\n"),
            "got: {huge_cl}"
        );

        let big_hdr = format!(
            "GET /api/health HTTP/1.1\r\nHost: 127.0.0.1:18430\r\nX-Pad: {}\r\n\r\n",
            "A".repeat(MAX_HTTP_HEADER_BYTES + 256)
        );
        let hdr_too_large = send_raw_request(state, big_hdr.as_bytes()).await;
        assert!(
            hdr_too_large.starts_with("HTTP/1.1 431 Request Header Fields Too Large\r\n"),
            "got: {hdr_too_large}"
        );

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn live_static_serving_and_path_traversal_guards() {
        let tmp =
            std::env::temp_dir().join(format!("gmx_daemon_test_static_{}", std::process::id()));
        let dist = tmp.join("dist");
        let _ = std::fs::create_dir_all(&dist);
        std::fs::write(dist.join("index.html"), b"<html>DynaMol-Studio</html>")
            .expect("write index.html");
        std::fs::write(tmp.join("secret.txt"), b"TOP_SECRET").expect("write secret.txt");

        let state = make_test_state(dist.clone(), tmp.clone(), "tok-static");

        let index = send_raw_request(
            state.clone(),
            b"GET / HTTP/1.1\r\nHost: 127.0.0.1:18430\r\n\r\n",
        )
        .await;
        assert!(index.starts_with("HTTP/1.1 200 OK\r\n"), "got: {index}");
        assert!(index.contains("DynaMol-Studio"));

        let trav1 = send_raw_request(
            state.clone(),
            b"GET /../secret.txt HTTP/1.1\r\nHost: 127.0.0.1:18430\r\n\r\n",
        )
        .await;
        assert!(
            trav1.starts_with("HTTP/1.1 403 Forbidden\r\n"),
            "got: {trav1}"
        );

        let trav2 = send_raw_request(
            state.clone(),
            b"GET /%2e%2e/secret.txt HTTP/1.1\r\nHost: 127.0.0.1:18430\r\n\r\n",
        )
        .await;
        assert!(
            trav2.starts_with("HTTP/1.1 403 Forbidden\r\n"),
            "got: {trav2}"
        );

        let trav3 = send_raw_request(
            state,
            b"GET /..\\secret.txt HTTP/1.1\r\nHost: 127.0.0.1:18430\r\n\r\n",
        )
        .await;
        assert!(
            trav3.starts_with("HTTP/1.1 403 Forbidden\r\n"),
            "got: {trav3}"
        );

        let _ = std::fs::remove_dir_all(&tmp);
    }
}
