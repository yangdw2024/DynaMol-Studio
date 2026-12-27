use serde::{Deserialize, Serialize};
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

use crate::CoreError;

/// Default maximum bytes loaded into memory for text parsing/validation (64 MiB).
pub const MAX_TEXT_READ_BYTES: u64 = 64 * 1024 * 1024;
/// Default maximum bytes read from file head for quick inspection (128 KiB).
pub const MAX_HEAD_READ_BYTES: usize = 128 * 1024;
/// Maximum bytes scanned from tail of huge MD logs (16 MiB).
pub const MAX_LOG_TAIL_BYTES: u64 = 16 * 1024 * 1024;

/// Decode raw file bytes with BOM awareness:
/// UTF-16LE BOM -> UTF-16BE BOM -> UTF-8 BOM -> strict UTF-8 -> GBK (CP936 on Windows) -> lossy UTF-8 fallback.
pub fn decode_text_bytes(bytes: &[u8]) -> String {
    if bytes.starts_with(&[0xFF, 0xFE]) {
        let units: Vec<u16> = bytes[2..]
            .as_chunks::<2>()
            .0
            .iter()
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        return String::from_utf16_lossy(&units);
    }
    if bytes.starts_with(&[0xFE, 0xFF]) {
        let units: Vec<u16> = bytes[2..]
            .as_chunks::<2>()
            .0
            .iter()
            .map(|c| u16::from_be_bytes([c[0], c[1]]))
            .collect();
        return String::from_utf16_lossy(&units);
    }
    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        return String::from_utf8_lossy(&bytes[3..]).into_owned();
    }
    match std::str::from_utf8(bytes) {
        Ok(s) => s.to_string(),
        Err(_) => {
            try_decode_gbk(bytes).unwrap_or_else(|| String::from_utf8_lossy(bytes).into_owned())
        }
    }
}

#[cfg(windows)]
fn try_decode_gbk(bytes: &[u8]) -> Option<String> {
    const CP_GBK: u32 = 936;
    const MB_ERR_INVALID_CHARS: u32 = 0x0000_0008;

    #[link(name = "kernel32")]
    extern "system" {
        fn MultiByteToWideChar(
            code_page: u32,
            flags: u32,
            multi_byte_str: *const u8,
            cb_multi_byte: i32,
            wide_char_str: *mut u16,
            cch_wide_char: i32,
        ) -> i32;
    }

    if bytes.is_empty() {
        return Some(String::new());
    }
    let len = i32::try_from(bytes.len()).ok()?;
    // SAFETY: pointer/length match `bytes` for query call with null output buffer.
    let required = unsafe {
        MultiByteToWideChar(
            CP_GBK,
            MB_ERR_INVALID_CHARS,
            bytes.as_ptr(),
            len,
            std::ptr::null_mut(),
            0,
        )
    };
    if required <= 0 {
        return None;
    }
    let mut wide = vec![0u16; required as usize];
    // SAFETY: `wide` has exact capacity `required` UTF-16 code units.
    let written = unsafe {
        MultiByteToWideChar(
            CP_GBK,
            MB_ERR_INVALID_CHARS,
            bytes.as_ptr(),
            len,
            wide.as_mut_ptr(),
            required,
        )
    };
    if written <= 0 {
        return None;
    }
    wide.truncate(written as usize);
    Some(String::from_utf16_lossy(&wide))
}

#[cfg(not(windows))]
fn try_decode_gbk(_bytes: &[u8]) -> Option<String> {
    None
}

/// Reject NUL or control newlines in CLI arguments/paths.
pub fn validate_cli_arg(arg: &str, label: &str) -> Result<(), CoreError> {
    if arg.contains('\0') || arg.contains('\r') || arg.contains('\n') {
        return Err(CoreError::Validation(format!(
            "{label} 包含非法的空字节或换行符，已拒绝执行"
        )));
    }
    Ok(())
}

/// Reject NUL bytes in filesystem paths.
pub fn validate_fs_path(path: &Path) -> Result<(), CoreError> {
    let s = path.to_string_lossy();
    if s.contains('\0') || s.contains('\r') || s.contains('\n') {
        return Err(CoreError::Validation("文件路径包含非法控制字符".into()));
    }
    Ok(())
}

/// Validate external GROMACS executable path:
/// - rejects control characters
/// - verifies executable basename matches known GROMACS names
/// - forbids pointing into the active workspace/upload directory
pub fn validate_gmx_executable_path(
    gmx_path: &str,
    forbidden_dir: Option<&Path>,
) -> Result<(), CoreError> {
    let trimmed = gmx_path.trim();
    if trimmed.is_empty() {
        return Err(CoreError::Validation(
            "GROMACS 可执行文件路径不能为空".into(),
        ));
    }
    validate_cli_arg(trimmed, "gmx 可执行路径")?;

    let p = Path::new(trimmed);
    let base = p
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let allowed = matches!(
        base.as_str(),
        "gmx"
            | "gmx.exe"
            | "gmx_d"
            | "gmx_d.exe"
            | "gmx_mpi"
            | "gmx_mpi.exe"
            | "gmx_mpi_d"
            | "gmx_mpi_d.exe"
            | "mdrun"
            | "mdrun.exe"
    );
    if !allowed {
        return Err(CoreError::Validation(format!(
            "外部引擎路径文件名不在白名单内: {base}（仅允许 gmx / gmx.exe / gmx_d / gmx_mpi）"
        )));
    }

    if let Some(dir) = forbidden_dir {
        if p.components().count() > 1 {
            if let (Ok(canon_exe), Ok(canon_dir)) = (p.canonicalize(), dir.canonicalize()) {
                if canon_exe.starts_with(&canon_dir) {
                    return Err(CoreError::Validation(
                        "安全拦截：禁止将外部引擎可执行文件指向工作目录内部".into(),
                    ));
                }
            }
        }
    }
    Ok(())
}

/// Unified allowlist validation for ecosystem engines (`gromacs`, `dynamol`, `molnova`).
pub fn validate_engine_executable_path(
    engine: &str,
    exe_path: &str,
    forbidden_dir: Option<&Path>,
) -> Result<(), CoreError> {
    let kind = engine.trim().to_ascii_lowercase();
    if kind == "gromacs" || kind == "gmx" {
        return validate_gmx_executable_path(exe_path, forbidden_dir);
    }
    let trimmed = exe_path.trim();
    if trimmed.is_empty() {
        return Err(CoreError::Validation(format!(
            "{engine} 可执行文件路径不能为空"
        )));
    }
    validate_cli_arg(trimmed, "外部引擎路径")?;
    let p = Path::new(trimmed);
    let base = p
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let allowed = match kind.as_str() {
        "dynamol" => matches!(base.as_str(), "dynamol" | "dynamol.exe"),
        "molnova" => matches!(base.as_str(), "molnova" | "molnova.exe"),
        "molforge" => matches!(
            base.as_str(),
            "molforge" | "molforge.exe" | "molforge-cli" | "molforge-cli.exe"
        ),
        "packmol" => matches!(base.as_str(), "packmol" | "packmol.exe"),
        "mmpbsa" => matches!(base.as_str(), "gmx_mmpbsa" | "gmx_mmpbsa.exe"),
        "sa_delete" => matches!(
            base.as_str(),
            "gmx-studio-sa-delete" | "gmx-studio-sa-delete.exe"
        ),
        "shell" => matches!(
            base.as_str(),
            "powershell"
                | "powershell.exe"
                | "pwsh"
                | "pwsh.exe"
                | "bash"
                | "sh"
                | "cmd"
                | "cmd.exe"
        ),
        _ => false,
    };
    if !allowed {
        return Err(CoreError::Validation(format!(
            "外部引擎路径文件名不在白名单内: {base}（{engine} 仅允许白名单科学工具可执行文件）"
        )));
    }
    if let Some(dir) = forbidden_dir {
        if p.components().count() > 1 {
            if let (Ok(canon_exe), Ok(canon_dir)) = (p.canonicalize(), dir.canonicalize()) {
                if canon_exe.starts_with(&canon_dir) {
                    return Err(CoreError::Validation(
                        "安全拦截：禁止将外部引擎可执行文件指向工作目录内部".into(),
                    ));
                }
            }
        }
    }
    Ok(())
}

/// Dispatch allowlist validation for any `CommandSpec.program` submitted by Desktop UI or Headless Daemon.
pub fn validate_studio_job_program(
    exe_path: &str,
    forbidden_dir: Option<&Path>,
    allow_shell: bool,
) -> Result<(), CoreError> {
    let base = Path::new(exe_path.trim())
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let kind = if base.starts_with("dynamol") {
        "dynamol"
    } else if base.starts_with("molnova") {
        "molnova"
    } else if base.starts_with("molforge") {
        "molforge"
    } else if base.starts_with("packmol") {
        "packmol"
    } else if base.starts_with("gmx_mmpbsa") {
        "mmpbsa"
    } else if base.starts_with("gmx-studio-sa-delete") {
        "sa_delete"
    } else if matches!(
        base.as_str(),
        "powershell" | "powershell.exe" | "pwsh" | "pwsh.exe" | "bash" | "sh" | "cmd" | "cmd.exe"
    ) {
        if !allow_shell {
            return Err(CoreError::Validation(
                "安全拦截：无头服务默认禁用通用 Shell 解释器执行，仅放行白名单科学计算引擎（受信任环境如需启用脚本直跑，请显式传入 --allow-shell-scripts）".into(),
            ));
        }
        "shell"
    } else {
        "gromacs"
    };
    validate_engine_executable_path(kind, exe_path, forbidden_dir)
}

/// Read a text file with a strict byte cap and BOM-aware decoding.
pub fn read_text_file_bounded(path: &Path, max_bytes: u64) -> Result<String, CoreError> {
    validate_fs_path(path)?;
    let meta = std::fs::metadata(path)?;
    if meta.len() > max_bytes {
        return Err(CoreError::Validation(format!(
            "文件过大 ({:.1} MiB > 上限 {:.1} MiB): {}",
            meta.len() as f64 / (1024.0 * 1024.0),
            max_bytes as f64 / (1024.0 * 1024.0),
            path.display()
        )));
    }
    let file = File::open(path)?;
    let mut buf = Vec::with_capacity(meta.len().min(max_bytes) as usize);
    file.take(max_bytes).read_to_end(&mut buf)?;
    Ok(decode_text_bytes(&buf))
}

/// Read at most `max_bytes` from the start of a file (early-stop header probe).
pub fn read_file_head_bounded(path: &Path, max_bytes: usize) -> Result<String, CoreError> {
    validate_fs_path(path)?;
    let file = File::open(path)?;
    let mut buf = Vec::with_capacity(max_bytes.min(MAX_HEAD_READ_BYTES));
    file.take(max_bytes as u64).read_to_end(&mut buf)?;
    Ok(decode_text_bytes(&buf))
}

/// Read the tail of a potentially huge log file without loading the entire file into RAM.
pub fn read_file_tail_bounded(path: &Path, max_bytes: u64) -> Result<(String, bool), CoreError> {
    validate_fs_path(path)?;
    let meta = std::fs::metadata(path)?;
    let file_len = meta.len();
    let mut file = File::open(path)?;
    let truncated = file_len > max_bytes;
    if truncated {
        file.seek(SeekFrom::Start(file_len - max_bytes))?;
    }
    let mut buf = Vec::with_capacity(file_len.min(max_bytes) as usize);
    file.take(max_bytes).read_to_end(&mut buf)?;
    Ok((decode_text_bytes(&buf), truncated))
}

/// Detected host/runtime environment metadata (zero hardcoded fake defaults).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EnvironmentProbe {
    pub os: String,
    pub arch: String,
    pub cpu_threads: usize,
    pub detected_gmx: Option<String>,
    #[serde(default)]
    pub detected_dynamol: Option<String>,
    #[serde(default)]
    pub detected_molnova: Option<String>,
    pub wsl_distros: Vec<String>,
    pub ssh_hosts: Vec<String>,
}

fn find_env_or_path_binary(env_var: &str, names: &[&str]) -> Option<String> {
    if let Some(val) = std::env::var_os(env_var) {
        let p = PathBuf::from(val);
        if p.is_file() {
            return Some(p.display().to_string());
        }
    }
    find_executable_in_path(names).map(|p| p.display().to_string())
}

/// Dynamically detect CPU parallelism, `gmx`/`dynamol`/`molnova` on PATH, WSL distros, and SSH config hosts.
pub fn probe_environment() -> EnvironmentProbe {
    let cpu_threads = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(1);
    let detected_gmx = find_env_or_path_binary(
        "GMX_BIN",
        if cfg!(windows) {
            &["gmx.exe", "gmx"]
        } else {
            &["gmx", "gmx_mpi", "gmx_d"]
        },
    );
    let detected_dynamol = find_env_or_path_binary(
        "DYNAMOL_BIN",
        if cfg!(windows) {
            &["dynamol.exe", "dynamol"]
        } else {
            &["dynamol"]
        },
    );
    let detected_molnova = find_env_or_path_binary(
        "MOLNOVA_BIN",
        if cfg!(windows) {
            &["molnova.exe", "molnova"]
        } else {
            &["molnova"]
        },
    );

    let wsl_distros = detect_wsl_distros();
    let ssh_hosts = parse_ssh_config_hosts();

    EnvironmentProbe {
        os: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        cpu_threads,
        detected_gmx,
        detected_dynamol,
        detected_molnova,
        wsl_distros,
        ssh_hosts,
    }
}

fn find_executable_in_path(names: &[&str]) -> Option<PathBuf> {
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

#[cfg(windows)]
fn detect_wsl_distros() -> Vec<String> {
    use std::os::windows::process::CommandExt;
    let out = std::process::Command::new("wsl")
        .args(["-l", "-q"])
        .creation_flags(0x0800_0000)
        .output();
    let Ok(output) = out else {
        return Vec::new();
    };
    if !output.status.success() {
        return Vec::new();
    }
    // `wsl -l -q` commonly emits UTF-16LE without BOM on Windows
    let text = if output.stdout.contains(&0u8) && !output.stdout.starts_with(&[0xFF, 0xFE]) {
        let units: Vec<u16> = output
            .stdout
            .as_chunks::<2>()
            .0
            .iter()
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        String::from_utf16_lossy(&units)
    } else {
        decode_text_bytes(&output.stdout)
    };
    text.lines()
        .map(|l| l.trim().trim_matches('\0').to_string())
        .filter(|l| !l.is_empty())
        .collect()
}

#[cfg(not(windows))]
fn detect_wsl_distros() -> Vec<String> {
    Vec::new()
}

fn parse_ssh_config_hosts() -> Vec<String> {
    let home = std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME"));
    let Some(home_dir) = home else {
        return Vec::new();
    };
    let config_path = PathBuf::from(home_dir).join(".ssh").join("config");
    let Ok(content) = read_file_head_bounded(&config_path, MAX_HEAD_READ_BYTES) else {
        return Vec::new();
    };
    let mut hosts = Vec::new();
    for line in content.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let mut parts = trimmed.split_whitespace();
        if let Some(key) = parts.next() {
            if key.eq_ignore_ascii_case("host") {
                for alias in parts {
                    if !alias.contains('*')
                        && !alias.contains('?')
                        && !alias.starts_with('!')
                        && !hosts.iter().any(|h| h == alias)
                    {
                        hosts.push(alias.to_string());
                    }
                }
            }
        }
    }
    hosts
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_utf16le_utf16be_utf8_bom_and_plain() {
        // UTF-16LE BOM + "OK"
        let le = [0xFF, 0xFE, b'O', 0x00, b'K', 0x00];
        assert_eq!(decode_text_bytes(&le), "OK");
        // UTF-16BE BOM + "OK"
        let be = [0xFE, 0xFF, 0x00, b'O', 0x00, b'K'];
        assert_eq!(decode_text_bytes(&be), "OK");
        // UTF-8 BOM + "Hi"
        let u8b = [0xEF, 0xBB, 0xBF, b'H', b'i'];
        assert_eq!(decode_text_bytes(&u8b), "Hi");
        assert_eq!(decode_text_bytes(b"plain"), "plain");
        #[cfg(windows)]
        {
            // GBK bytes for "中文"
            let gbk = [0xD6, 0xD0, 0xCE, 0xC4];
            assert_eq!(decode_text_bytes(&gbk), "中文");
        }
    }

    #[test]
    fn rejects_invalid_gmx_names_and_control_chars() {
        assert!(validate_gmx_executable_path("gmx", None).is_ok());
        assert!(validate_gmx_executable_path("gmx.exe", None).is_ok());
        assert!(validate_gmx_executable_path("evil.bat", None).is_err());
        assert!(validate_gmx_executable_path("gmx\nrm -rf /", None).is_err());
        assert!(validate_cli_arg("ok_arg", "test").is_ok());
        assert!(validate_cli_arg("bad\0arg", "test").is_err());
    }

    #[test]
    fn blocks_gmx_inside_workdir() {
        let dir = std::env::temp_dir().join(format!("gmx_exec_guard_{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let fake = dir.join("gmx.exe");
        let _ = std::fs::write(&fake, b"");
        let res = validate_gmx_executable_path(&fake.to_string_lossy(), Some(&dir));
        assert!(res.is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn reads_tail_without_full_load() {
        let dir = std::env::temp_dir().join(format!("gmx_tail_test_{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let p = dir.join("huge.log");
        let data = format!("{}\nFinished mdrun on rank 0\n", "A".repeat(2048));
        let _ = std::fs::write(&p, &data);
        let (tail, truncated) = read_file_tail_bounded(&p, 128).unwrap();
        assert!(truncated);
        assert!(tail.contains("Finished mdrun on rank 0"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn gates_shell_interpreters_unless_explicitly_allowed() {
        assert!(validate_studio_job_program("gmx", None, false).is_ok());
        assert!(validate_studio_job_program("gmx-studio-sa-delete", None, false).is_ok());
        assert!(validate_studio_job_program("powershell", None, false).is_err());
        assert!(validate_studio_job_program("bash", None, false).is_err());
        assert!(validate_studio_job_program("cmd.exe", None, false).is_err());
        assert!(validate_studio_job_program("powershell", None, true).is_ok());
        assert!(validate_studio_job_program("bash", None, true).is_ok());
    }
}
