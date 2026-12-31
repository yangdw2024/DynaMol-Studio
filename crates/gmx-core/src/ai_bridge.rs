use regex::Regex;
use serde::{Deserialize, Serialize};
use std::io::Write;
use std::net::{IpAddr, Ipv4Addr, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::OnceLock;
use std::time::Duration;

use crate::text::validate_cli_arg;
use crate::CoreError;

/// Maximum prompt length allowed when calling local CLI or HTTP AI bridges (128 KiB).
pub const MAX_AI_PROMPT_BYTES: usize = 128 * 1024;
/// Maximum response bytes accepted from AI CLI or HTTP endpoints (512 KiB).
pub const MAX_AI_RESPONSE_BYTES: usize = 512 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiCliBridgeInfo {
    pub id: String,
    pub name: String,
    pub available: bool,
    pub bin_path: Option<String>,
    pub setup_commands: Vec<String>,
    pub notes: Vec<String>,
    pub warning: Option<String>,
}

/// Truncate a UTF-8 string to at most `max_bytes` without ever panicking on a multi-byte boundary.
pub fn truncate_utf8_safe(input: &str, max_bytes: usize) -> &str {
    if input.len() <= max_bytes {
        return input;
    }
    let mut end = max_bytes;
    while end > 0 && !input.is_char_boundary(end) {
        end -= 1;
    }
    &input[..end]
}

/// Strictly redact sensitive tokens, API keys, and local username/profile paths before prompt export.
pub fn redact_sensitive_text(input: &str) -> String {
    let mut out = input.to_string();
    if let Ok(user) = std::env::var("USERNAME").or_else(|_| std::env::var("USER")) {
        let u = user.trim();
        if u.len() >= 2 {
            out = out.replace(&format!("Users\\{u}"), "Users\\<USER>");
            out = out.replace(&format!("Users/{u}"), "Users/<USER>");
            out = out.replace(&format!("/Users/{u}"), "/Users/<USER>");
            out = out.replace(&format!("/home/{u}"), "/home/<USER>");
        }
    }
    static SECRET_RE: OnceLock<Regex> = OnceLock::new();
    let re = SECRET_RE.get_or_init(|| {
        Regex::new(
            r"(?i)(Bearer\s+[A-Za-z0-9._\-]{8,}|sk-[A-Za-z0-9_\-]{12,}|AIza[0-9A-Za-z_\-]{20,}|gh[po]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9\-]{10,}|(?-i:AKIA[0-9A-Z]{16}))",
        )
        .unwrap_or_else(|_| unreachable!())
    });
    re.replace_all(&out, "[REDACTED]").into_owned()
}

/// Build a zero-key structured Markdown diagnostic prompt for Prompt Handoff mode.
pub fn build_diagnostic_prompt(
    task_kind: &str,
    env_summary: &str,
    manifest_json: Option<&str>,
    telemetry_summary: &str,
    xvg_stats: Option<&str>,
    user_question: Option<&str>,
) -> String {
    let task_instruction = match task_kind {
        "lincs_nan" => "请重点排查 LINCS WARNING / NaN / Inf 数值爆炸的物理与参数成因，并按优先级给出修复建议（仅输出建议与参数修改预览，勿假设已自动执行）。",
        "optimize" => "请基于当前性能与收敛遥测给出下一阶段模拟参数优化建议（步长、控温/控压、输出频率、并行/GPU 参数与 `-cpi -append` 续跑策略）。",
        _ => "请诊断当前 GROMACS 模拟的执行状态、能量/温压/密度稳定性与异常告警；严格区分「退出码 0」与「物理收敛验证通过」。",
    };

    let mut sections = vec![
        "# DynaMol-Studio 模拟诊断请求".to_string(),
        String::new(),
        format!("## 诊断目标\n{task_instruction}"),
        String::new(),
        format!(
            "## 运行环境摘要\n```text\n{}\n```",
            redact_sensitive_text(env_summary.trim())
        ),
        String::new(),
        format!(
            "## 遥测与日志摘要\n```text\n{}\n```",
            redact_sensitive_text(telemetry_summary.trim())
        ),
    ];

    if let Some(stats) = xvg_stats.filter(|s| !s.trim().is_empty()) {
        sections.push(String::new());
        sections.push(format!(
            "## 当前 XVG 区间统计 (Mean / SD / Min / Max)\n```text\n{}\n```",
            redact_sensitive_text(stats.trim())
        ));
    }

    if let Some(manifest) = manifest_json.filter(|s| !s.trim().is_empty()) {
        sections.push(String::new());
        sections.push(format!(
            "## simulation_manifest.json 审计记录\n```json\n{}\n```",
            redact_sensitive_text(manifest.trim())
        ));
    }

    if let Some(q) = user_question.filter(|s| !s.trim().is_empty()) {
        sections.push(String::new());
        sections.push(format!(
            "## 用户补充问题\n{}",
            redact_sensitive_text(q.trim())
        ));
    }

    sections.push(String::new());
    sections.push(
        "## 输出格式要求\n1. 先给出明确结论（状态判定 + 是否可信任为科学收敛结果）。\n2. 列出发现的关键异常与可能物理/拓扑原因。\n3. 给出可审查的 `.mdp` 或命令行修改建议（人工确认后才会执行）。".to_string(),
    );

    sections.join("\n")
}

fn find_cli_in_path(names: &[&str]) -> Option<PathBuf> {
    let path_var = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path_var) {
        for name in names {
            let candidate = dir.join(name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

/// Strictly read-only detection of local AI CLI tools on `PATH` (zero hardcoded model names).
pub fn detect_ai_cli_bridges() -> Vec<AiCliBridgeInfo> {
    let codex_bin = find_cli_in_path(if cfg!(windows) {
        &["codex.exe", "codex.cmd", "codex"]
    } else {
        &["codex"]
    });
    let claude_bin = find_cli_in_path(if cfg!(windows) {
        &["claude.exe", "claude.cmd", "claude"]
    } else {
        &["claude"]
    });
    let gemini_bin = find_cli_in_path(if cfg!(windows) {
        &["gemini.exe", "gemini.cmd", "gemini"]
    } else {
        &["gemini"]
    });

    vec![
        AiCliBridgeInfo {
            id: "codex".into(),
            name: "OpenAI Codex CLI".into(),
            available: codex_bin.is_some(),
            bin_path: codex_bin.map(|p| p.display().to_string()),
            setup_commands: vec![
                "npm install -g @openai/codex".into(),
                "codex login".into(),
                "codex exec --skip-git-repo-check \"Reply OK only\"".into(),
            ],
            notes: vec![
                "直接以参数数组启动，不经 cmd.exe /C。".into(),
                "自动附加 --skip-git-repo-check 避免非交互退出。".into(),
            ],
            warning: None,
        },
        AiCliBridgeInfo {
            id: "claude".into(),
            name: "Anthropic Claude Code CLI".into(),
            available: claude_bin.is_some(),
            bin_path: claude_bin.map(|p| p.display().to_string()),
            setup_commands: vec![
                "npm install -g @anthropic-ai/claude-code".into(),
                "claude".into(),
                "claude -p \"Reply OK only\"".into(),
            ],
            notes: vec![
                "直接以参数数组启动，支持本地已登录会话或 ANTHROPIC_API_KEY。".into(),
            ],
            warning: None,
        },
        AiCliBridgeInfo {
            id: "gemini".into(),
            name: "Google Gemini CLI".into(),
            available: gemini_bin.is_some(),
            bin_path: gemini_bin.map(|p| p.display().to_string()),
            setup_commands: vec![
                "npm install -g @google/gemini-cli".into(),
                "gemini".into(),
                "gemini -p \"Reply OK only\"".into(),
            ],
            notes: vec![
                "注入 GEMINI_CLI_TRUST_WORKSPACE=true 避免非交互目录未信任退出。".into(),
            ],
            warning: Some(
                "部分个人 Google 账号的免 Key OAuth 通道可能受官方策略限制；若失败请改用 Codex / Claude / Prompt 接力。".into(),
            ),
        },
    ]
}

fn validate_cli_provider(provider: &str) -> Result<&'static str, CoreError> {
    match provider.trim().to_ascii_lowercase().as_str() {
        "codex" => Ok("codex"),
        "claude" => Ok("claude"),
        "gemini" => Ok("gemini"),
        other => Err(CoreError::Validation(format!(
            "不支持的本机 AI CLI: {other}（仅允许 codex / claude / gemini）"
        ))),
    }
}

#[cfg(windows)]
fn kill_process_tree(pid: u32) {
    use std::os::windows::process::CommandExt;
    let _ = std::process::Command::new("taskkill")
        .args(["/T", "/F", "/PID", &pid.to_string()])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(0x0800_0000)
        .status();
}

#[cfg(not(windows))]
fn kill_process_tree(_pid: u32) {}

/// Run a detected local AI CLI directly (NO shell / `cmd.exe /C`) with timeout & tree cleanup.
pub async fn run_ai_cli_bridge(
    provider: &str,
    prompt: &str,
    timeout_secs: u64,
) -> Result<String, CoreError> {
    let id = validate_cli_provider(provider)?;
    if prompt.contains('\0') {
        return Err(CoreError::Validation("提示词包含非法空字节".into()));
    }
    if prompt.len() > MAX_AI_PROMPT_BYTES {
        return Err(CoreError::Validation(format!(
            "提示词超出安全上限 ({} > {} 字节)",
            prompt.len(),
            MAX_AI_PROMPT_BYTES
        )));
    }
    let bridge = detect_ai_cli_bridges()
        .into_iter()
        .find(|b| b.id == id)
        .ok_or_else(|| CoreError::Validation("未知 CLI 桥接".into()))?;
    let bin_path = bridge.bin_path.ok_or_else(|| {
        CoreError::Validation(format!(
            "未在 PATH 中检测到 {id}。请先执行: {}",
            bridge.setup_commands.join(" && ")
        ))
    })?;

    let mut cmd = tokio::process::Command::new(&bin_path);
    match id {
        "codex" => {
            cmd.args(["exec", "--skip-git-repo-check", "-"]);
        }
        "claude" => {
            cmd.args(["-p"]);
        }
        "gemini" => {
            cmd.env("GEMINI_CLI_TRUST_WORKSPACE", "true");
            cmd.args(["-p", ""]);
        }
        _ => return Err(CoreError::Validation("非法 CLI 提供商".into())),
    }

    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000);

    let mut child = cmd
        .spawn()
        .map_err(|e| CoreError::Validation(format!("启动 {id} 失败: {e}")))?;
    let pid = child.id();

    if let Some(mut stdin) = child.stdin.take() {
        use tokio::io::AsyncWriteExt;
        let payload = prompt.to_string();
        tokio::spawn(async move {
            let _ = stdin.write_all(payload.as_bytes()).await;
        });
    }

    let timeout = Duration::from_secs(timeout_secs.clamp(5, 300));
    let output = match tokio::time::timeout(timeout, child.wait_with_output()).await {
        Ok(res) => res.map_err(|e| CoreError::Validation(format!("等待 {id} 输出失败: {e}")))?,
        Err(_) => {
            if let Some(p) = pid {
                kill_process_tree(p);
            }
            return Err(CoreError::Validation(format!(
                "{id} 执行超时 ({}s)，已尝试清理进程树",
                timeout.as_secs()
            )));
        }
    };

    let mut stdout = String::from_utf8_lossy(&output.stdout).into_owned();
    let stderr = String::from_utf8_lossy(&output.stderr).into_owned();
    if stdout.len() > MAX_AI_RESPONSE_BYTES {
        let safe_len = truncate_utf8_safe(&stdout, MAX_AI_RESPONSE_BYTES).len();
        stdout.truncate(safe_len);
        stdout.push_str("\n...[输出已截断至 512 KiB 安全上限]");
    }
    if !output.status.success() {
        return Err(CoreError::Validation(format!(
            "{id} 退出码 {:?}: {}",
            output.status.code(),
            redact_sensitive_text(if stderr.trim().is_empty() {
                stdout.trim()
            } else {
                stderr.trim()
            })
        )));
    }
    Ok(redact_sensitive_text(stdout.trim()))
}

/// Check if an IP address is private, loopback, link-local, metadata, unspecified, or multicast.
pub fn is_forbidden_ssrf_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let octets = v4.octets();
            v4.is_private()
                || v4.is_loopback()
                || v4.is_link_local() // covers 169.254.169.254 cloud metadata
                || v4.is_broadcast()
                || v4.is_documentation()
                || v4.is_multicast()
                || v4.is_unspecified()
                || octets[0] == 0 // 0.0.0.0/8 "this network"
                || (octets[0] == 100 && (octets[1] & 0b1100_0000) == 64) // CGNAT 100.64.0.0/10
                || (octets[0] == 198 && (octets[1] & 0xfe) == 18) // Benchmarking 198.18.0.0/15
        }
        IpAddr::V6(v6) => {
            let segs = v6.segments();
            let is_doc = segs[0] == 0x2001 && segs[1] == 0x0db8;
            let embedded_v4 = |s6: u16, s7: u16| {
                Ipv4Addr::new(
                    (s6 >> 8) as u8,
                    (s6 & 0xff) as u8,
                    (s7 >> 8) as u8,
                    (s7 & 0xff) as u8,
                )
            };
            let is_nat64_forbidden = segs[0] == 0x0064
                && segs[1] == 0xff9b
                && segs[2] == 0
                && segs[3] == 0
                && segs[4] == 0
                && segs[5] == 0
                && is_forbidden_ssrf_ip(IpAddr::V4(embedded_v4(segs[6], segs[7])));
            let is_v4_compat_forbidden = segs[0] == 0
                && segs[1] == 0
                && segs[2] == 0
                && segs[3] == 0
                && segs[4] == 0
                && segs[5] == 0
                && is_forbidden_ssrf_ip(IpAddr::V4(embedded_v4(segs[6], segs[7])));

            v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                || v6.is_unique_local() // fc00::/7
                || v6.is_unicast_link_local() // fe80::/10
                || is_doc // 2001:db8::/32
                || is_nat64_forbidden // 64:ff9b::/96 wrapping forbidden IPv4
                || is_v4_compat_forbidden // ::/96 deprecated IPv4-compatible wrapping forbidden IPv4
                || v6
                    .to_ipv4_mapped()
                    .is_some_and(|v4| is_forbidden_ssrf_ip(IpAddr::V4(v4)))
        }
    }
}

#[derive(Debug, Clone)]
pub struct ValidatedEndpoint {
    pub url: String,
    pub host: String,
    pub port: u16,
    pub pinned_ip: IpAddr,
}

/// Strict Fail-Closed SSRF validation for optional OpenAI-compatible HTTPS endpoints.
/// Resolves DNS and rejects private/loopback/metadata IPs as well as DNS failures.
pub fn validate_openai_endpoint_url(raw_url: &str) -> Result<ValidatedEndpoint, CoreError> {
    let trimmed = raw_url.trim();
    validate_cli_arg(trimmed, "API 端点 URL")?;
    if !trimmed.starts_with("https://") {
        return Err(CoreError::Validation(
            "安全拦截：OpenAI 兼容端点必须使用 https:// 协议（拒绝明文 http:// 或非 HTTP 协议）"
                .into(),
        ));
    }
    let rest = &trimmed["https://".len()..];
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    if authority.is_empty() || authority.contains('@') {
        return Err(CoreError::Validation(
            "安全拦截：API 端点 URL 不得为空或包含内嵌账号凭据 (user:pass@)".into(),
        ));
    }

    let (host, port) = if authority.starts_with('[') {
        let end = authority
            .find(']')
            .ok_or_else(|| CoreError::Validation("IPv6 主机格式无效".into()))?;
        let h = &authority[1..end];
        let after = &authority[end + 1..];
        let p = if after.is_empty() {
            443u16
        } else if let Some(ps) = after.strip_prefix(':') {
            ps.parse::<u16>()
                .map_err(|_| CoreError::Validation("端口无效".into()))?
        } else {
            return Err(CoreError::Validation("主机端口格式无效".into()));
        };
        (h.to_string(), p)
    } else if let Some((h, ps)) = authority.rsplit_once(':') {
        let p = ps
            .parse::<u16>()
            .map_err(|_| CoreError::Validation("端口无效".into()))?;
        (h.to_string(), p)
    } else {
        (authority.to_string(), 443u16)
    };

    if host.is_empty() || port == 0 || host.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err(CoreError::Validation("API 主机名或端口无效".into()));
    }
    let host_lc = host.to_ascii_lowercase();
    let host_no_dot = host_lc.trim_end_matches('.');
    if host_no_dot == "localhost" || host_no_dot.ends_with(".localhost") {
        return Err(CoreError::Validation(
            "安全拦截：拒绝访问回环地址 localhost".into(),
        ));
    }

    // Resolve DNS (or parse literal IP) — Fail-Closed on DNS resolution error
    let lookup_target = if host.contains(':') {
        format!("[{host}]:{port}")
    } else {
        format!("{host}:{port}")
    };
    let addrs = lookup_target.to_socket_addrs().map_err(|e| {
        CoreError::Validation(format!("SSRF 防护 fail-closed：DNS 解析失败 ({host}): {e}"))
    })?;
    let mut first_public: Option<IpAddr> = None;
    for sock in addrs {
        let ip = sock.ip();
        if is_forbidden_ssrf_ip(ip) {
            return Err(CoreError::Validation(format!(
                "安全拦截：拒绝访问内网/回环/元数据地址 ({host} -> {ip})"
            )));
        }
        if first_public.is_none() {
            first_public = Some(ip);
        }
    }
    let pinned_ip = first_public.ok_or_else(|| {
        CoreError::Validation(format!("SSRF 防护 fail-closed：{host} 未解析到公网 IP"))
    })?;

    Ok(ValidatedEndpoint {
        url: trimmed.to_string(),
        host,
        port,
        pinned_ip,
    })
}

/// Pure, inspectable `curl` invocation plan for an OpenAI-compatible HTTPS chat call.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CurlChatRequestPlan {
    pub args: Vec<String>,
    pub stdin_config: String,
    pub resolve_entry: String,
}

/// Build a hardened `curl` request plan that pins DNS via `--resolve`, forbids redirects and
/// protocol downgrade, and places the API key strictly in stdin `-K -` (never in argv).
pub fn build_openai_curl_request_plan(
    ep: &ValidatedEndpoint,
    api_key: &str,
    tmp_body_path: &Path,
    timeout_secs: u64,
) -> Result<CurlChatRequestPlan, CoreError> {
    validate_cli_arg(api_key, "API Key")?;
    if api_key.contains('"')
        || api_key.contains('\\')
        || api_key.contains('\r')
        || api_key.contains('\n')
    {
        return Err(CoreError::Validation(
            "API Key 包含非法引号、反斜杠或换行符".into(),
        ));
    }

    let ip_str = match ep.pinned_ip {
        IpAddr::V6(v6) => format!("[{v6}]"),
        IpAddr::V4(v4) => v4.to_string(),
    };
    let resolve_entry = format!("{}:{}:{ip_str}", ep.host, ep.port);
    let max_time = timeout_secs.clamp(5, 180).to_string();

    let mut stdin_config = String::new();
    stdin_config.push_str(&format!(
        "url = \"{}\"\n",
        ep.url.replace(['\\', '"', '\r', '\n'], "")
    ));
    stdin_config.push_str("header = \"Content-Type: application/json\"\n");
    if !api_key.trim().is_empty() {
        stdin_config.push_str(&format!(
            "header = \"Authorization: Bearer {}\"\n",
            api_key.trim()
        ));
    }

    let args = vec![
        "--silent".into(),
        "--show-error".into(),
        "--fail-with-body".into(),
        "--proto".into(),
        "=https".into(),
        "--max-redirs".into(),
        "0".into(),
        "--max-filesize".into(),
        "2097152".into(),
        "--max-time".into(),
        max_time,
        "--resolve".into(),
        resolve_entry.clone(),
        "--data-binary".into(),
        format!("@{}", tmp_body_path.display()),
        "-K".into(),
        "-".into(),
    ];

    Ok(CurlChatRequestPlan {
        args,
        stdin_config,
        resolve_entry,
    })
}

/// Execute an optional OpenAI-compatible chat request via OS-native `curl`:
/// - strict SSRF check + `--resolve` IP pinning (blocks DNS rebinding)
/// - `--max-redirs 0` (blocks `30x` redirects to private/metadata IPs)
/// - `--proto =https` (blocks protocol downgrade)
/// - API key passed ONLY via stdin `-K -` (never in argv, never persisted, never logged)
pub async fn run_openai_compatible_chat(
    endpoint_url: &str,
    api_key: &str,
    model: &str,
    prompt: &str,
    timeout_secs: u64,
) -> Result<String, CoreError> {
    let ep = validate_openai_endpoint_url(endpoint_url)?;
    validate_cli_arg(model, "模型名称")?;
    if model.trim().is_empty() {
        return Err(CoreError::Validation(
            "请手动填写模型名称（禁止伪造默认模型）".into(),
        ));
    }
    if prompt.contains('\0') {
        return Err(CoreError::Validation("提示词包含非法空字节".into()));
    }
    if prompt.len() > MAX_AI_PROMPT_BYTES {
        return Err(CoreError::Validation("提示词超出安全上限".into()));
    }

    let body = serde_json::json!({
        "model": model.trim(),
        "messages": [
            { "role": "user", "content": prompt }
        ],
        "temperature": 0.2
    })
    .to_string();

    // Keep BOTH API key AND large body out of argv: write body to an ephemeral temp file with RAII Drop guard.
    struct TempBodyGuard(PathBuf);
    impl Drop for TempBodyGuard {
        fn drop(&mut self) {
            let _ = std::fs::remove_file(&self.0);
        }
    }
    let tmp_path = std::env::temp_dir().join(format!(
        "gmx_ai_body_{}_{}.json",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0)
    ));
    let plan = build_openai_curl_request_plan(&ep, api_key, &tmp_path, timeout_secs)?;

    let _body_guard = TempBodyGuard(tmp_path.clone());
    {
        let mut opts = std::fs::OpenOptions::new();
        opts.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        let mut f = opts.open(&tmp_path)?;
        f.write_all(body.as_bytes())?;
    }

    let curl_bin = if cfg!(windows) { "curl.exe" } else { "curl" };
    let mut cmd = tokio::process::Command::new(curl_bin);
    cmd.args(&plan.args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000);

    let header_cfg = plan.stdin_config;

    let mut child = cmd
        .spawn()
        .map_err(|e| CoreError::Validation(format!("启动 {curl_bin} 失败: {e}")))?;
    if let Some(mut stdin) = child.stdin.take() {
        use tokio::io::AsyncWriteExt;
        tokio::spawn(async move {
            let _ = stdin.write_all(header_cfg.as_bytes()).await;
        });
    }
    let output = child
        .wait_with_output()
        .await
        .map_err(|e| CoreError::Validation(format!("请求端点失败: {e}")))?;
    let stdout = String::from_utf8_lossy(&output.stdout).into_owned();
    let stderr = String::from_utf8_lossy(&output.stderr).into_owned();
    if !output.status.success() {
        return Err(CoreError::Validation(format!(
            "端点调用失败 (code={:?}，已禁用重定向): {}",
            output.status.code(),
            redact_sensitive_text(if stderr.trim().is_empty() {
                stdout.trim()
            } else {
                stderr.trim()
            })
        )));
    }
    let parsed: serde_json::Value = serde_json::from_str(&stdout)
        .map_err(|e| CoreError::Validation(format!("响应 JSON 解析失败: {e}")))?;
    let reply = parsed
        .pointer("/choices/0/message/content")
        .and_then(|v| v.as_str())
        .ok_or_else(|| CoreError::Validation("响应中未找到 choices[0].message.content".into()))?;
    Ok(redact_sensitive_text(reply))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MdpDiffProposal {
    pub file_path: String,
    pub stage_detected: String,
    pub estimated_speedup_range: String,
    pub has_changes: bool,
    pub findings_count: usize,
    pub unified_diff: String,
    pub patched_mdp: String,
    pub summary: String,
}

fn compute_unified_diff(file_label: &str, original: &str, patched: &str) -> String {
    let a: Vec<&str> = original.lines().collect();
    let b: Vec<&str> = patched.lines().collect();
    if a == b {
        return String::new();
    }
    let clean_label = file_label.replace(['\r', '\n', '\0'], "_");
    let mut out = String::new();
    out.push_str(&format!("--- a/{clean_label}\n+++ b/{clean_label}\n"));

    // Bounded LCS for typical MDP files (<= 800 lines); fallback to full hunk for huge inputs.
    if a.len() <= 800 && b.len() <= 800 {
        let n = a.len();
        let m = b.len();
        let mut dp = vec![vec![0u32; m + 1]; n + 1];
        for i in (0..n).rev() {
            for j in (0..m).rev() {
                dp[i][j] = if a[i] == b[j] {
                    dp[i + 1][j + 1] + 1
                } else {
                    dp[i + 1][j].max(dp[i][j + 1])
                };
            }
        }
        let mut ops: Vec<(char, &str)> = Vec::with_capacity(n + m);
        let (mut i, mut j) = (0usize, 0usize);
        while i < n && j < m {
            if a[i] == b[j] {
                ops.push((' ', a[i]));
                i += 1;
                j += 1;
            } else if dp[i + 1][j] >= dp[i][j + 1] {
                ops.push(('-', a[i]));
                i += 1;
            } else {
                ops.push(('+', b[j]));
                j += 1;
            }
        }
        while i < n {
            ops.push(('-', a[i]));
            i += 1;
        }
        while j < m {
            ops.push(('+', b[j]));
            j += 1;
        }
        out.push_str(&format!("@@ -1,{} +1,{} @@\n", a.len(), b.len()));
        for (tag, line) in ops {
            out.push(tag);
            out.push_str(line);
            out.push('\n');
        }
    } else {
        out.push_str(&format!("@@ -1,{} +1,{} @@\n", a.len(), b.len()));
        for line in &a {
            out.push('-');
            out.push_str(line);
            out.push('\n');
        }
        for line in &b {
            out.push('+');
            out.push_str(line);
            out.push('\n');
        }
    }
    out
}

/// Generate a pure read-only Human-in-the-Loop (HITL) Unified Diff patch proposal for a `.mdp` file
/// using `autotuner::lint_and_tune_mdp`. Never writes to disk; user must explicitly review and apply.
pub fn build_mdp_hitl_diff_proposal(
    mdp_path: &str,
    mdp_text: &str,
    cpu_logical_threads: usize,
    has_gpu: bool,
) -> Result<MdpDiffProposal, CoreError> {
    validate_cli_arg(mdp_path, "MDP 文件路径")?;
    if mdp_text.len() > MAX_AI_PROMPT_BYTES * 8 {
        return Err(CoreError::Validation("MDP 文件内容超出安全解析上限".into()));
    }
    let report = crate::autotuner::lint_and_tune_mdp(mdp_text, cpu_logical_threads.max(1), has_gpu);
    let label = Path::new(mdp_path)
        .file_name()
        .and_then(|s| s.to_str())
        .filter(|s| !s.is_empty())
        .unwrap_or("parameters.mdp");
    let unified_diff = compute_unified_diff(label, mdp_text, &report.patched_mdp);
    let has_changes = !unified_diff.is_empty();
    let findings_count = report.findings.len();
    let summary = if has_changes {
        format!(
            "检测到 {} 阶段 {} 项可优化参数（预估加速 {}），已生成 Unified Diff 补丁预览；需人工点击确认后才会带 .bak 备份写入磁盘。",
            report.stage_detected.to_ascii_uppercase(),
            findings_count,
            report.estimated_speedup_range
        )
    } else {
        format!(
            "当前 {} 阶段 MDP 参数已符合推荐基线，无需修改。",
            report.stage_detected.to_ascii_uppercase()
        )
    };
    Ok(MdpDiffProposal {
        file_path: mdp_path.to_string(),
        stage_detected: report.stage_detected,
        estimated_speedup_range: report.estimated_speedup_range,
        has_changes,
        findings_count,
        unified_diff,
        patched_mdp: report.patched_mdp,
        summary,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redacts_secrets_and_username_in_diagnostic_prompt() {
        let prompt = build_diagnostic_prompt(
            "lincs_nan",
            "OS=windows Bearer sk_test_secret1234567890 sk-abcdefghij123456",
            Some("{\"maxwarn_overrides\":[]}"),
            "Step=100 LINCS WARNING",
            Some("RMSD Mean=0.23 SD=0.04"),
            Some("请分析原因"),
        );
        assert!(prompt.contains("LINCS WARNING"));
        assert!(prompt.contains("RMSD Mean=0.23"));
        assert!(!prompt.contains("sk-abcdefghij123456"));
        assert!(prompt.contains("[REDACTED]"));
    }

    #[test]
    fn rejects_invalid_cli_providers() {
        assert!(validate_cli_provider("codex").is_ok());
        assert!(validate_cli_provider("claude").is_ok());
        assert!(validate_cli_provider("gemini").is_ok());
        assert!(validate_cli_provider("cmd.exe").is_err());
        assert!(validate_cli_provider("bash").is_err());
    }

    #[test]
    fn ssrf_guard_blocks_private_loopback_metadata_and_http() {
        assert!(validate_openai_endpoint_url("http://api.openai.com/v1/chat/completions").is_err());
        assert!(validate_openai_endpoint_url("https://user:pass@api.example.com/v1").is_err());
        assert!(validate_openai_endpoint_url("https://169.254.169.254/latest/meta-data").is_err());
        assert!(validate_openai_endpoint_url("https://127.0.0.1/v1/chat/completions").is_err());
        assert!(validate_openai_endpoint_url("https://localhost/v1/chat/completions").is_err());
        assert!(validate_openai_endpoint_url("https://10.0.0.1/v1/chat/completions").is_err());
        assert!(validate_openai_endpoint_url("https://192.168.1.1/v1/chat/completions").is_err());
        assert!(validate_openai_endpoint_url("https://[::1]/v1/chat/completions").is_err());
        assert!(is_forbidden_ssrf_ip("172.16.0.5".parse().unwrap()));
        assert!(is_forbidden_ssrf_ip("100.64.0.1".parse().unwrap()));
        assert!(is_forbidden_ssrf_ip("0.0.0.1".parse().unwrap()));
        assert!(!is_forbidden_ssrf_ip("93.184.216.34".parse().unwrap()));
    }

    #[test]
    fn detect_ai_cli_bridges_returns_three_providers_without_fake_models() {
        let bridges = detect_ai_cli_bridges();
        assert_eq!(bridges.len(), 3);
        let ids: Vec<_> = bridges.iter().map(|b| b.id.as_str()).collect();
        assert_eq!(ids, vec!["codex", "claude", "gemini"]);
    }

    #[test]
    fn hitl_mdp_diff_proposal_emits_unified_diff_without_disk_writes() {
        let unoptimized =
            "integrator = md\ndt = 0.002\npcoupl = berendsen\ntau_p = 0.5\nnstcomm = 10\n";
        let prop = build_mdp_hitl_diff_proposal("npt.mdp", unoptimized, 16, true).unwrap();
        assert!(prop.has_changes);
        assert!(prop.findings_count >= 1);
        assert!(prop.unified_diff.contains("--- a/npt.mdp"));
        assert!(prop.unified_diff.contains("+++ b/npt.mdp"));
        assert!(prop.unified_diff.contains("-pcoupl = berendsen"));
        assert!(prop.unified_diff.contains("C-rescale"));
        assert!(prop.patched_mdp.contains("C-rescale"));

        let clean_em = "integrator = steep\nnsteps = 5000\nemtol = 1000.0\n";
        let prop_clean = build_mdp_hitl_diff_proposal("em.mdp", clean_em, 8, false).unwrap();
        assert!(!prop_clean.has_changes);
        assert!(prop_clean.unified_diff.is_empty());
    }
}
