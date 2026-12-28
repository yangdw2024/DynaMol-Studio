use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Component, Path, PathBuf};

use crate::runner::detect_existing_sa_loops;
use crate::targets::backup_before_overwrite;
use crate::text::{
    read_text_file_bounded, validate_cli_arg, validate_fs_path, MAX_TEXT_READ_BYTES,
};
use crate::CoreError;

pub const ALLOWED_LOCAL_WRITE_EXTENSIONS: &[&str] = &[
    ".xvg", ".gro", ".pdb", ".log", ".edr", ".top", ".itp", ".mdp", ".json", ".jsonl", ".sh",
    ".ps1", ".bat", ".md", ".txt", ".csv", ".dmtj", ".cub", ".in", ".inp", ".dat", ".ndx",
];

pub const SCRIPT_WRITE_EXTENSIONS: &[&str] = &[".sh", ".ps1", ".bat"];

fn is_sensitive_secret_filename(name_lower: &str) -> bool {
    name_lower == ".env"
        || name_lower.starts_with(".env.")
        || name_lower == "id_rsa"
        || name_lower == "id_ed25519"
        || name_lower == "id_ecdsa"
        || name_lower == "id_dsa"
        || name_lower == "authorized_keys"
        || name_lower.ends_with(".pem")
        || name_lower.ends_with(".key")
        || name_lower.ends_with(".ppk")
}

/// Fail-closed workspace root containment check (anti-traversal & anti-symlink escape).
/// When `workspace_root` is `Some(root)` (enforced in Headless Daemon mode), all reads/writes
/// must resolve strictly inside `canonicalize(root)`.
pub fn resolve_sandboxed_path(
    workspace_root: Option<&Path>,
    raw_path: &Path,
    is_write: bool,
) -> Result<PathBuf, String> {
    validate_fs_path(raw_path).map_err(|e| e.to_string())?;
    if raw_path
        .components()
        .any(|c| matches!(c, Component::ParentDir))
    {
        return Err("安全拦截：路径不允许包含 '..' 路径穿越段".into());
    }
    let Some(root) = workspace_root else {
        return Ok(raw_path.to_path_buf());
    };
    let canon_root = std::fs::canonicalize(root).map_err(|e| {
        format!(
            "安全拦截：无法规范化沙盒工作区根目录 ({}): {e}",
            root.display()
        )
    })?;
    if !canon_root.is_dir() {
        return Err("安全拦截：沙盒工作区根目录必须为已存在的目录".into());
    }
    let candidate = if raw_path.is_absolute() {
        raw_path.to_path_buf()
    } else {
        canon_root.join(raw_path)
    };

    if !is_write {
        let canon = std::fs::canonicalize(&candidate).map_err(|e| {
            format!(
                "安全拦截：目标路径不存在或无法解析 ({}): {e}",
                raw_path.display()
            )
        })?;
        if !canon.starts_with(&canon_root) {
            return Err(
                "安全拦截：目标路径越出沙盒工作区根目录（禁止越界读取或符号链接逃逸）".into(),
            );
        }
        let fname = canon
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("")
            .to_ascii_lowercase();
        if is_sensitive_secret_filename(&fname) {
            return Err(format!(
                "安全拦截：沙盒模式禁止读取敏感凭据/密钥文件 ({fname})"
            ));
        }
        return Ok(canon);
    }

    // Write path check: if target already exists (or is a symlink), canonicalize it;
    // otherwise verify its nearest existing ancestor resolves inside `canon_root`.
    if std::fs::symlink_metadata(&candidate).is_ok() {
        let canon = std::fs::canonicalize(&candidate)
            .map_err(|e| format!("安全拦截：目标写入路径包含悬空符号链接或无效路径: {e}"))?;
        if !canon.starts_with(&canon_root) {
            return Err("安全拦截：目标写入路径越出沙盒工作区根目录（拒绝符号链接逃逸）".into());
        }
        return Ok(canon);
    }

    let mut cur = candidate.parent();
    while let Some(anc) = cur {
        if anc.exists() {
            let canon_anc = std::fs::canonicalize(anc)
                .map_err(|e| format!("安全拦截：无法校验父目录 ({}): {e}", anc.display()))?;
            if !canon_anc.starts_with(&canon_root) {
                return Err("安全拦截：目标写入父目录越出沙盒工作区根目录".into());
            }
            return Ok(candidate);
        }
        cur = anc.parent();
    }
    Err("安全拦截：目标写入路径不位于沙盒工作区根目录内".into())
}

pub fn app_state_base_dir() -> Option<PathBuf> {
    if let Ok(override_dir) = std::env::var("GMX_STUDIO_STATE_DIR") {
        let trimmed = override_dir.trim();
        if !trimmed.is_empty() {
            return Some(PathBuf::from(trimmed));
        }
    }
    #[cfg(windows)]
    {
        std::env::var_os("LOCALAPPDATA")
            .or_else(|| std::env::var_os("USERPROFILE"))
            .map(|base| PathBuf::from(base).join("DynaMol-Studio"))
    }
    #[cfg(not(windows))]
    {
        std::env::var_os("XDG_STATE_HOME")
            .map(|p| PathBuf::from(p).join("gromacs-studio"))
            .or_else(|| {
                std::env::var_os("HOME").map(|h| {
                    PathBuf::from(h)
                        .join(".local")
                        .join("state")
                        .join("gromacs-studio")
                })
            })
    }
}

pub fn validate_safe_write_path(path: &Path) -> Result<(), String> {
    validate_safe_write_path_with_policy(path, true)
}

pub fn validate_safe_write_path_with_policy(
    path: &Path,
    allow_shell_scripts: bool,
) -> Result<(), String> {
    validate_fs_path(path).map_err(|e| e.to_string())?;
    if path.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err("安全拦截：写入路径不允许包含 '..' 路径穿越段".into());
    }
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if name.is_empty()
        || !ALLOWED_LOCAL_WRITE_EXTENSIONS
            .iter()
            .any(|ext| name.ends_with(ext))
    {
        return Err(format!(
            "安全拦截：写入文件扩展名不在白名单内 ({name})，允许：{}",
            ALLOWED_LOCAL_WRITE_EXTENSIONS.join(", ")
        ));
    }
    if !allow_shell_scripts
        && SCRIPT_WRITE_EXTENSIONS
            .iter()
            .any(|ext| name.ends_with(ext))
    {
        return Err(format!(
            "安全拦截：当前策略禁用脚本执行 (allow_shell_scripts=false)，禁止写入可执行脚本文件 ({name})"
        ));
    }
    Ok(())
}

pub fn write_workspace_file_with_backup(
    path: &Path,
    content: &str,
) -> Result<Option<String>, String> {
    write_workspace_file_with_backup_policy(path, content, None, true)
}

pub fn write_workspace_file_with_backup_policy(
    path: &Path,
    content: &str,
    workspace_root: Option<&Path>,
    allow_shell_scripts: bool,
) -> Result<Option<String>, String> {
    let safe_path = resolve_sandboxed_path(workspace_root, path, true)?;
    validate_safe_write_path_with_policy(&safe_path, allow_shell_scripts)?;
    if let Some(parent) = safe_path.parent().filter(|p| !p.as_os_str().is_empty()) {
        fs::create_dir_all(parent).map_err(|e| format!("创建父目录失败: {e}"))?;
        // Re-verify canonicalized parent stays inside sandbox after dir creation
        if let Some(root) = workspace_root {
            let canon_root = std::fs::canonicalize(root)
                .map_err(|e| format!("安全拦截：无法校验沙盒根目录: {e}"))?;
            let canon_parent = std::fs::canonicalize(parent)
                .map_err(|e| format!("安全拦截：无法校验写入父目录: {e}"))?;
            if !canon_parent.starts_with(&canon_root) {
                return Err("安全拦截：写入父目录越出沙盒根目录".into());
            }
        }
    }
    let bak = backup_before_overwrite(&safe_path)
        .map_err(|e| format!("覆盖前创建 .bak 备份失败（已中止写入）: {e}"))?
        .map(|b| b.display().to_string());
    fs::write(&safe_path, content.as_bytes()).map_err(|e| format!("写入文件失败: {e}"))?;
    Ok(bak)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WorkspaceOverview {
    pub workspace_dir: String,
    pub exists: bool,
    pub pdb_files: Vec<String>,
    pub gro_files: Vec<String>,
    pub top_files: Vec<String>,
    pub itp_files: Vec<String>,
    pub mdp_files: Vec<String>,
    pub tpr_files: Vec<String>,
    pub xtc_files: Vec<String>,
    pub dmtj_files: Vec<String>,
    pub edr_files: Vec<String>,
    pub ndx_files: Vec<String>,
    pub xvg_files: Vec<String>,
    pub csv_files: Vec<String>,
    pub jsonl_files: Vec<String>,
    pub log_files: Vec<String>,
    pub has_run_bundle: bool,
    pub has_molnova_scene: bool,
    pub next_sa_loop: usize,
    pub last_completed_sa_loop: Option<usize>,
}

pub fn inspect_workspace_dir(workspace_dir: &str) -> WorkspaceOverview {
    let dir = Path::new(workspace_dir);
    let is_dir = dir.is_dir();
    let (next_sa_loop, last_completed_sa_loop) = if is_dir {
        detect_existing_sa_loops(dir, "sa_loop")
    } else {
        (1, None)
    };
    let mut overview = WorkspaceOverview {
        workspace_dir: workspace_dir.to_string(),
        exists: is_dir,
        pdb_files: Vec::new(),
        gro_files: Vec::new(),
        top_files: Vec::new(),
        itp_files: Vec::new(),
        mdp_files: Vec::new(),
        tpr_files: Vec::new(),
        xtc_files: Vec::new(),
        dmtj_files: Vec::new(),
        edr_files: Vec::new(),
        ndx_files: Vec::new(),
        xvg_files: Vec::new(),
        csv_files: Vec::new(),
        jsonl_files: Vec::new(),
        log_files: Vec::new(),
        has_run_bundle: is_dir && dir.join("bundle.json").is_file(),
        has_molnova_scene: is_dir
            && (dir.join("molnova_scene.json").is_file()
                || dir.join("outputs").join("molnova_scene.json").is_file()),
        next_sa_loop,
        last_completed_sa_loop,
    };
    if is_dir {
        if let Ok(entries) = fs::read_dir(dir) {
            for entry in entries.flatten() {
                if let Some(name) = entry.file_name().to_str() {
                    let lower = name.to_ascii_lowercase();
                    if lower.ends_with(".pdb") {
                        overview.pdb_files.push(name.to_string());
                    } else if lower.ends_with(".gro") {
                        overview.gro_files.push(name.to_string());
                    } else if lower.ends_with(".top") {
                        overview.top_files.push(name.to_string());
                    } else if lower.ends_with(".itp") {
                        overview.itp_files.push(name.to_string());
                    } else if lower.ends_with(".mdp") {
                        overview.mdp_files.push(name.to_string());
                    } else if lower.ends_with(".tpr") {
                        overview.tpr_files.push(name.to_string());
                    } else if lower.ends_with(".xtc") || lower.ends_with(".trr") {
                        overview.xtc_files.push(name.to_string());
                    } else if lower.ends_with(".dmtj") {
                        overview.dmtj_files.push(name.to_string());
                    } else if lower.ends_with(".edr") {
                        overview.edr_files.push(name.to_string());
                    } else if lower.ends_with(".ndx") {
                        overview.ndx_files.push(name.to_string());
                    } else if lower.ends_with(".xvg") {
                        overview.xvg_files.push(name.to_string());
                    } else if lower.ends_with(".csv") {
                        overview.csv_files.push(name.to_string());
                    } else if lower.ends_with(".jsonl") {
                        overview.jsonl_files.push(name.to_string());
                    } else if lower.ends_with(".log") {
                        overview.log_files.push(name.to_string());
                    }
                }
            }
        }
        for sub in ["outputs", "analysis_csv", "transport_csv"] {
            let sub_dir = dir.join(sub);
            if sub_dir.is_dir() {
                if let Ok(entries) = fs::read_dir(&sub_dir) {
                    for entry in entries.flatten() {
                        if let Some(name) = entry.file_name().to_str() {
                            let rel = format!("{sub}/{name}");
                            let lower = name.to_ascii_lowercase();
                            if lower.ends_with(".csv") {
                                overview.csv_files.push(rel);
                            } else if lower.ends_with(".jsonl") {
                                overview.jsonl_files.push(rel);
                            } else if lower.ends_with(".dmtj") {
                                overview.dmtj_files.push(rel);
                            } else if lower.ends_with(".xtc") {
                                overview.xtc_files.push(rel);
                            }
                        }
                    }
                }
            }
        }
        overview.pdb_files.sort();
        overview.gro_files.sort();
        overview.top_files.sort();
        overview.itp_files.sort();
        overview.mdp_files.sort();
        overview.tpr_files.sort();
        overview.xtc_files.sort();
        overview.dmtj_files.sort();
        overview.edr_files.sort();
        overview.ndx_files.sort();
        overview.xvg_files.sort();
        overview.csv_files.sort();
        overview.jsonl_files.sort();
        overview.log_files.sort();
    }
    overview
}

fn extract_include_target(line: &str) -> Option<String> {
    let code = line.split(';').next().unwrap_or("").trim();
    let rest = code.strip_prefix("#include")?.trim();
    if let Some(inner) = rest.strip_prefix('"') {
        let end = inner.find('"')?;
        return Some(inner[..end].trim().replace('\\', "/"));
    }
    if let Some(inner) = rest.strip_prefix('<') {
        let end = inner.find('>')?;
        return Some(inner[..end].trim().replace('\\', "/"));
    }
    rest.split_whitespace()
        .next()
        .filter(|s| !s.is_empty())
        .map(|s| s.replace('\\', "/"))
}

fn hoist_itp_atomtypes_if_mixed(top_dir: &Path, itp_rel_clean: &str) -> Result<bool, CoreError> {
    let itp_full = top_dir.join(itp_rel_clean);
    if !itp_full.is_file() {
        return Ok(false);
    }
    let itp_raw = read_text_file_bounded(&itp_full, MAX_TEXT_READ_BYTES)?;
    let mut has_atomtypes = false;
    let mut has_moleculetype = false;
    let mut cur_sec = String::new();
    let mut extracted_atomtypes: Vec<String> = Vec::new();
    let mut stripped_lines: Vec<String> = Vec::new();
    let mut inserted_hoist_note = false;

    for raw_line in itp_raw.lines() {
        let code = raw_line.split(';').next().unwrap_or("").trim();
        if code.starts_with('[') && code.ends_with(']') {
            cur_sec = code[1..code.len() - 1].trim().to_ascii_lowercase();
            if cur_sec == "atomtypes" {
                has_atomtypes = true;
                if !inserted_hoist_note {
                    stripped_lines.push(
                        "; [ atomtypes ] automatically hoisted to studio_atomtypes.itp by DynaMol-Studio"
                            .to_string(),
                    );
                    inserted_hoist_note = true;
                }
                continue;
            }
            if cur_sec == "moleculetype" {
                has_moleculetype = true;
            }
        }
        if cur_sec == "atomtypes" {
            if !code.is_empty() && !code.starts_with('#') {
                extracted_atomtypes.push(raw_line.trim().to_string());
            }
            continue;
        }
        stripped_lines.push(raw_line.to_string());
    }

    if !(has_atomtypes && has_moleculetype) || extracted_atomtypes.is_empty() {
        return Ok(false);
    }

    let shared_path = top_dir.join("studio_atomtypes.itp");
    let mut seen_names: std::collections::BTreeSet<String> = std::collections::BTreeSet::new();
    let mut shared_entries: Vec<String> = Vec::new();

    if shared_path.is_file() {
        let existing = read_text_file_bounded(&shared_path, MAX_TEXT_READ_BYTES)?;
        let mut in_at = false;
        for ln in existing.lines() {
            let code = ln.split(';').next().unwrap_or("").trim();
            if code.starts_with('[') && code.ends_with(']') {
                in_at = code[1..code.len() - 1]
                    .trim()
                    .eq_ignore_ascii_case("atomtypes");
                continue;
            }
            if in_at && !code.is_empty() && !code.starts_with('#') {
                if let Some(name) = code.split_whitespace().next() {
                    if seen_names.insert(name.to_string()) {
                        shared_entries.push(ln.trim().to_string());
                    }
                }
            }
        }
    }

    for entry in extracted_atomtypes {
        let code = entry.split(';').next().unwrap_or("").trim();
        if let Some(name) = code.split_whitespace().next() {
            if seen_names.insert(name.to_string()) {
                shared_entries.push(entry);
            }
        }
    }

    let mut shared_out = String::from(
        "; Consolidated ligand/polymer [ atomtypes ] managed by DynaMol-Studio\n[ atomtypes ]\n",
    );
    for e in shared_entries {
        shared_out.push_str(&e);
        shared_out.push('\n');
    }
    write_workspace_file_with_backup(&shared_path, &shared_out).map_err(CoreError::Validation)?;
    let stripped_out = stripped_lines.join("\n") + "\n";
    write_workspace_file_with_backup(&itp_full, &stripped_out).map_err(CoreError::Validation)?;
    Ok(true)
}

/// Safely integrate an external small-molecule / polymer `.itp` (from ACPYPE, Sobtop, OpenFF, CGenFF)
/// into a GROMACS `.top` file, guaranteeing `#include "<itp>"` is inserted BEFORE the first
/// `[ moleculetype ]` / `[ system ]` directive and automatically hoisting mixed `[ atomtypes ]`
/// into `studio_atomtypes.itp` so multi-ligand merges never trigger `Invalid order for directive`.
pub fn integrate_ligand_itp_into_top(
    top_path: &Path,
    itp_rel_path: &str,
    mol_name: &str,
    mol_count: usize,
) -> Result<String, CoreError> {
    validate_fs_path(top_path)?;
    validate_cli_arg(itp_rel_path, "itp_rel_path")?;
    validate_cli_arg(mol_name, "mol_name")?;
    let itp_clean = itp_rel_path.trim().replace('\\', "/");
    let mol_clean = mol_name.trim();
    if itp_clean.is_empty() || itp_clean.contains("..") || Path::new(&itp_clean).is_absolute() {
        return Err(CoreError::Validation(
            "小分子 ITP 必须为工作区内的相对路径，禁止包含 '..' 或盘符绝对路径".into(),
        ));
    }
    if mol_clean.is_empty() || mol_count == 0 {
        return Err(CoreError::Validation(
            "分子类型名称不能为空且分子数量必须 >= 1".into(),
        ));
    }
    if !top_path.is_file() {
        return Err(CoreError::Validation(format!(
            "目标拓扑文件不存在: {}",
            top_path.display()
        )));
    }

    let top_dir = top_path.parent().unwrap_or_else(|| Path::new("."));
    let hoisted_atomtypes = hoist_itp_atomtypes_if_mixed(top_dir, &itp_clean)?;

    let raw = read_text_file_bounded(top_path, MAX_TEXT_READ_BYTES)?;
    let include_stmt = format!("#include \"{itp_clean}\"");
    let already_included = raw
        .lines()
        .any(|l| extract_include_target(l).as_deref() == Some(itp_clean.as_str()));
    let has_shared_atomtypes_inc = raw
        .lines()
        .any(|l| extract_include_target(l).as_deref() == Some("studio_atomtypes.itp"));

    let mut lines: Vec<String> = raw.lines().map(ToString::to_string).collect();

    if (hoisted_atomtypes || top_dir.join("studio_atomtypes.itp").is_file())
        && !has_shared_atomtypes_inc
    {
        // Insert studio_atomtypes.itp right after base forcefield.itp if present, else at top before any non-ff .itp or [ moleculetype ]
        let ff_pos = lines
            .iter()
            .position(|l| {
                extract_include_target(l)
                    .map(|t| t.contains("forcefield.itp") || t.ends_with(".ff/forcefield.itp"))
                    .unwrap_or(false)
            })
            .map(|idx| idx + 1);
        let at_insert_pos = ff_pos.unwrap_or_else(|| {
            lines
                .iter()
                .position(|l| {
                    if extract_include_target(l).is_some() {
                        return true;
                    }
                    let code = l
                        .split(';')
                        .next()
                        .unwrap_or("")
                        .trim()
                        .to_ascii_lowercase();
                    code.starts_with('[')
                        && (code.contains("moleculetype")
                            || code.contains("system")
                            || code.contains("molecules"))
                })
                .unwrap_or(0)
        });
        lines.insert(
            at_insert_pos,
            "#include \"studio_atomtypes.itp\"".to_string(),
        );
    }

    if !already_included {
        // Insert right before the first `[ moleculetype ]` or `[ system ]` or `[ molecules ]`
        let insert_pos = lines
            .iter()
            .position(|l| {
                let code = l
                    .split(';')
                    .next()
                    .unwrap_or("")
                    .trim()
                    .to_ascii_lowercase();
                code.starts_with('[')
                    && (code.contains("moleculetype")
                        || code.contains("system")
                        || code.contains("molecules"))
            })
            .unwrap_or(lines.len());
        lines.insert(insert_pos, String::new());
        lines.insert(insert_pos, include_stmt);
    }

    // Update or append in `[ molecules ]`
    let mut in_molecules = false;
    let mut found_molecules_section = false;
    let mut updated_mol = false;
    for line in &mut lines {
        let code = line.split(';').next().unwrap_or("").trim();
        if code.starts_with('[') && code.ends_with(']') {
            in_molecules = code[1..code.len() - 1]
                .trim()
                .eq_ignore_ascii_case("molecules");
            if in_molecules {
                found_molecules_section = true;
            }
            continue;
        }
        if in_molecules && !code.is_empty() && !code.starts_with('#') {
            let parts: Vec<&str> = code.split_whitespace().collect();
            if parts.len() >= 2 && parts[0].eq_ignore_ascii_case(mol_clean) {
                *line = format!("{:<12} {}", parts[0], mol_count);
                updated_mol = true;
                break;
            }
        }
    }

    if !found_molecules_section {
        lines.push(String::new());
        lines.push("[ molecules ]".into());
        lines.push(format!("{:<12} {}", mol_clean, mol_count));
    } else if !updated_mol {
        lines.push(format!("{:<12} {}", mol_clean, mol_count));
    }

    let final_text = lines.join("\n") + "\n";
    write_workspace_file_with_backup(top_path, &final_text).map_err(CoreError::Validation)?;
    Ok(final_text)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn itp_integration_places_include_before_moleculetype_and_updates_molecules() {
        let dir = std::env::temp_dir().join("gmx_studio_itp_merge_test");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let top = dir.join("topol.top");
        fs::write(
            &top,
            "#include \"amber99sb-ildn.ff/forcefield.itp\"\n\n[ moleculetype ]\nProtein 3\n\n[ system ]\nComplex\n\n[ molecules ]\nProtein 1\n",
        )
        .unwrap();

        let merged = integrate_ligand_itp_into_top(&top, "ligands/y6.itp", "Y6", 12).unwrap();
        let inc_idx = merged.find("#include \"ligands/y6.itp\"").unwrap();
        let moltype_idx = merged.find("[ moleculetype ]").unwrap();
        assert!(inc_idx < moltype_idx);
        assert!(merged.contains("Y6           12"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn exact_include_match_and_multi_ligand_atomtypes_hoisting_prevent_grompp_directive_errors() {
        let dir =
            std::env::temp_dir().join(format!("gmx_studio_itp_hoist_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let top = dir.join("topol.top");
        fs::write(
            &top,
            "#include \"amber99sb-ildn.ff/forcefield.itp\"\n#include \"pm6_y6.itp\"\n\n[ system ]\nBlend\n\n[ molecules ]\nPM6_Y6 1\n",
        )
        .unwrap();

        fs::write(
            dir.join("pm6.itp"),
            "[ atomtypes ]\nca   6   12.011   0.000   A   0.339967   0.359824\nha   1    1.008   0.000   A   0.259964   0.062760\n\n[ moleculetype ]\nPM6 3\n\n[ atoms ]\n1 ca 1 PM6 C1 1 0.0 12.011\n",
        )
        .unwrap();
        fs::write(
            dir.join("y6.itp"),
            "[ atomtypes ]\nca   6   12.011   0.000   A   0.339967   0.359824\nn2   7   14.007   0.000   A   0.325000   0.711280\n\n[ moleculetype ]\nY6 3\n\n[ atoms ]\n1 n2 1 Y6 N1 1 0.0 14.007\n",
        )
        .unwrap();

        // Merging "y6.itp" must NOT be fooled by "#include \"pm6_y6.itp\""
        let _ = integrate_ligand_itp_into_top(&top, "pm6.itp", "PM6", 4).unwrap();
        let merged = integrate_ligand_itp_into_top(&top, "y6.itp", "Y6", 6).unwrap();

        assert!(merged.contains("#include \"studio_atomtypes.itp\""));
        assert!(merged.contains("#include \"pm6.itp\""));
        assert!(merged.contains("#include \"y6.itp\""));
        let at_idx = merged.find("#include \"studio_atomtypes.itp\"").unwrap();
        let pm6_idx = merged.find("#include \"pm6.itp\"").unwrap();
        let y6_idx = merged.find("#include \"y6.itp\"").unwrap();
        assert!(at_idx < pm6_idx && at_idx < y6_idx);

        let shared_at = fs::read_to_string(dir.join("studio_atomtypes.itp")).unwrap();
        assert_eq!(shared_at.matches("\nca ").count(), 1);
        assert!(shared_at.contains("ha "));
        assert!(shared_at.contains("n2 "));
        assert!(!fs::read_to_string(dir.join("pm6.itp"))
            .unwrap()
            .contains("\n[ atomtypes ]"));
        assert!(!fs::read_to_string(dir.join("y6.itp"))
            .unwrap()
            .contains("\n[ atomtypes ]"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn sandbox_blocks_out_of_root_access_secrets_and_script_writes_when_disabled() {
        let base = std::env::temp_dir().join(format!("gmx_sandbox_test_{}", std::process::id()));
        let root = base.join("ws");
        let outside = base.join("outside.mdp");
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(&root).unwrap();
        fs::write(&outside, "integrator = steep\n").unwrap();
        fs::write(root.join("ok.mdp"), "integrator = steep\n").unwrap();
        fs::write(root.join(".env"), "SECRET=1\n").unwrap();

        // Reading inside root succeeds; outside root and `.env` fail closed
        assert!(resolve_sandboxed_path(Some(&root), &root.join("ok.mdp"), false).is_ok());
        assert!(resolve_sandboxed_path(Some(&root), &outside, false).is_err());
        assert!(resolve_sandboxed_path(Some(&root), &root.join(".env"), false).is_err());

        // Writing .mdp inside root succeeds; writing outside root or writing .bat/.sh when allow_shell_scripts=false fails closed
        assert!(write_workspace_file_with_backup_policy(
            &root.join("new.mdp"),
            "integrator = md\n",
            Some(&root),
            false
        )
        .is_ok());
        assert!(write_workspace_file_with_backup_policy(
            &outside,
            "integrator = md\n",
            Some(&root),
            false
        )
        .is_err());
        assert!(write_workspace_file_with_backup_policy(
            &root.join("run.bat"),
            "echo hi\n",
            Some(&root),
            false
        )
        .is_err());
        assert!(write_workspace_file_with_backup_policy(
            &root.join("run.sh"),
            "#!/bin/sh\n",
            Some(&root),
            false
        )
        .is_err());

        let _ = fs::remove_dir_all(&base);
    }
}
