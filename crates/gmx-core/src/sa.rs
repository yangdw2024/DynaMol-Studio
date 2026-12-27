use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::path::{Component, Path, PathBuf};

use crate::text::{read_text_file_bounded, validate_fs_path, MAX_TEXT_READ_BYTES};
use crate::CoreError;

const MAX_SA_ATOMS: usize = 5_000_000;

/// Roll back a file from its `.bak` backup copy if present (restores overwritten disk state).
pub fn rollback_backup_file(path: &Path) -> Result<bool, CoreError> {
    validate_fs_path(path)?;
    let mut bak_os = path.as_os_str().to_os_string();
    bak_os.push(".bak");
    let bak = Path::new(&bak_os);
    if !bak.is_file() {
        return Ok(false);
    }
    fs::copy(bak, path)?;
    Ok(true)
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SolventDeleteStrategy {
    ZTop,
    ZBottom,
    Bottom,
    Top,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SolventDeleteResult {
    pub removed_molecules: usize,
    pub remaining_solvent_molecules: usize,
    pub total_atoms_after: usize,
    pub strategy: SolventDeleteStrategy,
    pub output_gro: String,
    pub output_top: String,
}

/// 区分真实空间 Z 坐标 (`z_top`/`z_bottom`) 与 GRO 记录顺序 (`bottom`/`top`) 的事务级溶剂分子删除算法
pub fn delete_solvent_molecules_gro(
    in_gro: &Path,
    out_gro: &Path,
    in_top: &Path,
    out_top: &Path,
    solvent_resname: &str,
    delete_count: usize,
    strategy: SolventDeleteStrategy,
) -> Result<SolventDeleteResult, CoreError> {
    validate_fs_path(in_gro)?;
    validate_fs_path(out_gro)?;
    validate_fs_path(in_top)?;
    validate_fs_path(out_top)?;

    let target_res = solvent_resname.trim();
    if target_res.is_empty() {
        return Err(CoreError::Validation("SA 溶剂残基名称不能为空".into()));
    }
    if in_gro == out_gro || in_top == out_top {
        return Err(CoreError::Validation(
            "SA 输出路径不能与输入路径相同，禁止原地覆盖 GRO/TOP".into(),
        ));
    }
    if !in_gro.is_file() {
        return Err(CoreError::Validation(format!(
            "SA 输入 GRO 文件不存在: {}",
            in_gro.display()
        )));
    }
    if !in_top.is_file() {
        return Err(CoreError::Validation(format!(
            "SA 输入 TOP 拓扑文件不存在: {}（拒绝生成无配对拓扑的孤立 GRO）",
            in_top.display()
        )));
    }

    let content = read_text_file_bounded(in_gro, MAX_TEXT_READ_BYTES)?;
    let lines: Vec<&str> = content.lines().collect();
    if lines.len() < 3 {
        return Err(CoreError::Validation("GRO 文件行数不足".into()));
    }
    let title = lines[0];
    let total_atoms: usize = lines[1]
        .trim()
        .parse()
        .map_err(|_| CoreError::Validation("GRO 原子数无效".into()))?;
    if total_atoms > MAX_SA_ATOMS {
        return Err(CoreError::Validation(format!(
            "GRO 原子数超过安全上限 ({total_atoms} > {MAX_SA_ATOMS})"
        )));
    }
    let needed = total_atoms
        .checked_add(3)
        .ok_or_else(|| CoreError::Validation("GRO 原子数溢出".into()))?;
    if lines.len() < needed {
        return Err(CoreError::Validation("GRO 原子行数不足".into()));
    }
    let box_line = lines[total_atoms + 2];
    if box_line.trim().is_empty() {
        return Err(CoreError::Validation("GRO 末尾晶胞尺寸行为空".into()));
    }
    let atom_lines = &lines[2..total_atoms + 2];

    #[derive(Clone)]
    struct MolGroup<'a> {
        res_key: String,
        is_solvent: bool,
        mean_z: f64,
        lines: Vec<&'a str>,
    }

    let mut groups: Vec<MolGroup<'_>> = Vec::new();
    for (line_idx, line) in atom_lines.iter().enumerate() {
        if line.len() < 44 {
            return Err(CoreError::Validation(format!(
                "GRO 第 {} 行长度不足 44 字符，坐标字段不完整",
                line_idx + 3
            )));
        }
        let res_id_name = line[0..10].trim().to_string();
        let res_name = line[5..10].trim();
        let z_val = line[36..44].trim().parse::<f64>().map_err(|_| {
            CoreError::Validation(format!(
                "GRO 第 {} 行 Z 坐标解析失败: '{}'",
                line_idx + 3,
                &line[36..44]
            ))
        })?;
        if !z_val.is_finite() {
            return Err(CoreError::Validation(format!(
                "GRO 第 {} 行包含非有限 Z 坐标 (NaN/Inf)",
                line_idx + 3
            )));
        }
        let is_solv = res_name.eq_ignore_ascii_case(target_res);

        if let Some(last) = groups.last_mut() {
            if last.res_key == res_id_name && last.is_solvent == is_solv {
                let n = last.lines.len() as f64;
                last.mean_z = (last.mean_z * n + z_val) / (n + 1.0);
                last.lines.push(line);
                continue;
            }
        }
        groups.push(MolGroup {
            res_key: res_id_name,
            is_solvent: is_solv,
            mean_z: z_val,
            lines: vec![line],
        });
    }

    let mut solvent_indices: Vec<(usize, f64)> = groups
        .iter()
        .enumerate()
        .filter(|(_, g)| g.is_solvent)
        .map(|(idx, g)| (idx, g.mean_z))
        .collect();

    let total_solv = solvent_indices.len();
    if total_solv == 0 {
        return Err(CoreError::Validation(format!(
            "GRO 中未找到任何残基名为 '{target_res}' 的溶剂分子"
        )));
    }
    let to_remove = delete_count.min(total_solv);
    let remaining_solv = total_solv - to_remove;

    // 先完整校验并构建新 TOP 内容，确保 GRO 与 TOP 分子计数 100% 对齐后再写盘
    let top_raw = read_text_file_bounded(in_top, MAX_TEXT_READ_BYTES)?;
    let mol_name = resolve_topology_mol_name(&top_raw, in_top.parent(), target_res)?;
    let updated_top = validate_and_update_top_molecules(
        &top_raw,
        &mol_name,
        target_res,
        total_solv,
        remaining_solv,
    )?;

    match strategy {
        SolventDeleteStrategy::ZTop => {
            solvent_indices.sort_by(|a, b| b.1.total_cmp(&a.1));
        }
        SolventDeleteStrategy::ZBottom => {
            solvent_indices.sort_by(|a, b| a.1.total_cmp(&b.1));
        }
        SolventDeleteStrategy::Top => {}
        SolventDeleteStrategy::Bottom => {
            solvent_indices.reverse();
        }
    }

    let remove_set: HashSet<usize> = solvent_indices
        .into_iter()
        .take(to_remove)
        .map(|(i, _)| i)
        .collect();

    let mut kept_lines: Vec<String> = Vec::with_capacity(total_atoms);
    let mut atom_idx = 1usize;
    for (g_idx, grp) in groups.into_iter().enumerate() {
        if remove_set.contains(&g_idx) {
            continue;
        }
        for raw_line in grp.lines {
            let prefix = &raw_line[..15.min(raw_line.len())];
            let suffix = if raw_line.len() > 20 {
                &raw_line[20..]
            } else {
                ""
            };
            kept_lines.push(format!("{prefix}{:>5}{suffix}", atom_idx % 100_000));
            atom_idx += 1;
        }
    }

    let mut out_buf = String::with_capacity(content.len());
    out_buf.push_str(title);
    out_buf.push('\n');
    out_buf.push_str(&format!("{:>5}\n", kept_lines.len()));
    for l in &kept_lines {
        out_buf.push_str(l);
        out_buf.push('\n');
    }
    out_buf.push_str(box_line);
    out_buf.push('\n');

    atomic_commit_pair(out_gro, out_buf.as_bytes(), out_top, updated_top.as_bytes())?;

    Ok(SolventDeleteResult {
        removed_molecules: to_remove,
        remaining_solvent_molecules: remaining_solv,
        total_atoms_after: kept_lines.len(),
        strategy,
        output_gro: out_gro.display().to_string(),
        output_top: out_top.display().to_string(),
    })
}

fn temp_sibling_path(target: &Path, tag: &str) -> PathBuf {
    let mut os = target.as_os_str().to_os_string();
    os.push(format!(".{tag}-tmp-{}", std::process::id()));
    PathBuf::from(os)
}

fn atomic_commit_pair(
    out_gro: &Path,
    gro_bytes: &[u8],
    out_top: &Path,
    top_bytes: &[u8],
) -> Result<(), CoreError> {
    if let Some(parent) = out_gro.parent().filter(|p| !p.as_os_str().is_empty()) {
        fs::create_dir_all(parent)?;
    }
    if let Some(parent) = out_top.parent().filter(|p| !p.as_os_str().is_empty()) {
        fs::create_dir_all(parent)?;
    }

    let tmp_gro = temp_sibling_path(out_gro, "sa-gro");
    let tmp_top = temp_sibling_path(out_top, "sa-top");

    if let Err(e) = fs::write(&tmp_gro, gro_bytes) {
        let _ = fs::remove_file(&tmp_gro);
        return Err(CoreError::Io(e));
    }
    if let Err(e) = fs::write(&tmp_top, top_bytes) {
        let _ = fs::remove_file(&tmp_gro);
        let _ = fs::remove_file(&tmp_top);
        return Err(CoreError::Io(e));
    }

    for existing in [out_gro, out_top] {
        if existing.exists() {
            let mut bak = existing.as_os_str().to_os_string();
            bak.push(".bak");
            if let Err(e) = fs::copy(existing, Path::new(&bak)) {
                let _ = fs::remove_file(&tmp_gro);
                let _ = fs::remove_file(&tmp_top);
                return Err(CoreError::Io(e));
            }
        }
    }

    if let Err(e) = fs::rename(&tmp_gro, out_gro) {
        let _ = fs::remove_file(&tmp_gro);
        let _ = fs::remove_file(&tmp_top);
        return Err(CoreError::Io(e));
    }
    if let Err(e) = fs::rename(&tmp_top, out_top) {
        let _ = rollback_backup_file(out_gro);
        let _ = fs::remove_file(&tmp_top);
        return Err(CoreError::Io(e));
    }
    Ok(())
}

fn strip_top_comment(line: &str) -> &str {
    line.split(';').next().unwrap_or("").trim()
}

fn find_moltype_for_resname_in_text(text: &str, target_res: &str) -> Option<String> {
    let mut section = String::new();
    let mut current_moltype: Option<String> = None;

    for raw_line in text.lines() {
        let clean = strip_top_comment(raw_line);
        if clean.is_empty() || clean.starts_with('#') {
            continue;
        }
        if clean.starts_with('[') && clean.ends_with(']') {
            section = clean[1..clean.len() - 1].trim().to_ascii_lowercase();
            continue;
        }
        match section.as_str() {
            "moleculetype" => {
                if let Some(name) = clean.split_whitespace().next() {
                    current_moltype = Some(name.to_string());
                }
            }
            "atoms" => {
                let parts: Vec<&str> = clean.split_whitespace().collect();
                // GROMACS [ atoms ] columns: nr type resnr residue atom cgnr charge [mass]
                if parts.len() >= 5 && parts[3].eq_ignore_ascii_case(target_res) {
                    if let Some(ref mol) = current_moltype {
                        return Some(mol.clone());
                    }
                }
            }
            _ => {}
        }
    }
    None
}

fn resolve_topology_mol_name(
    top_raw: &str,
    top_dir: Option<&Path>,
    target_res: &str,
) -> Result<String, CoreError> {
    // 1. Direct match in [ molecules ]
    let mut in_molecules = false;
    for raw_line in top_raw.lines() {
        let clean = strip_top_comment(raw_line);
        if clean.is_empty() {
            continue;
        }
        if clean.starts_with('[') && clean.ends_with(']') {
            in_molecules = clean[1..clean.len() - 1]
                .trim()
                .eq_ignore_ascii_case("molecules");
            continue;
        }
        if in_molecules {
            let parts: Vec<&str> = clean.split_whitespace().collect();
            if parts.len() >= 2 && parts[0].eq_ignore_ascii_case(target_res) {
                return Ok(parts[0].to_string());
            }
        }
    }

    // 2. Inline [ moleculetype ] / [ atoms ] inside .top
    if let Some(alias) = find_moltype_for_resname_in_text(top_raw, target_res) {
        return Ok(alias);
    }

    // 3. Relative `#include "*.itp"` inside top_dir (confined, zero parent traversal)
    if let Some(base_dir) = top_dir {
        for raw_line in top_raw.lines() {
            let trimmed = raw_line.trim();
            if let Some(rest) = trimmed.strip_prefix("#include") {
                let inc = rest
                    .trim()
                    .trim_matches('"')
                    .trim_matches('<')
                    .trim_matches('>');
                let inc_path = Path::new(inc);
                if inc_path.is_absolute()
                    || inc_path
                        .components()
                        .any(|c| matches!(c, Component::ParentDir | Component::Prefix(_)))
                {
                    continue;
                }
                let full_itp = base_dir.join(inc_path);
                if full_itp.is_file() {
                    if let Ok(itp_text) = read_text_file_bounded(&full_itp, MAX_TEXT_READ_BYTES) {
                        if let Some(alias) = find_moltype_for_resname_in_text(&itp_text, target_res)
                        {
                            return Ok(alias);
                        }
                    }
                }
            }
        }
    }

    Err(CoreError::Validation(format!(
        "TOP [ molecules ] 及关联 ITP 中均未找到残基 '{target_res}' 对应的分子类型，已拒绝写入以防拓扑损坏"
    )))
}

fn validate_and_update_top_molecules(
    top_raw: &str,
    mol_name: &str,
    target_res: &str,
    expected_old_total: usize,
    new_count: usize,
) -> Result<String, CoreError> {
    let mut in_molecules = false;
    let mut matched_lines = 0usize;
    let mut top_sum = 0usize;
    let mut out = Vec::new();
    let mut primary_written = false;

    for line in top_raw.lines() {
        let clean = strip_top_comment(line);
        if clean.starts_with('[') && clean.ends_with(']') {
            in_molecules = clean[1..clean.len() - 1]
                .trim()
                .eq_ignore_ascii_case("molecules");
            out.push(line.to_string());
            continue;
        }
        if in_molecules && !clean.is_empty() && !clean.starts_with('#') {
            let parts: Vec<&str> = clean.split_whitespace().collect();
            if parts.len() >= 2 && parts[0].eq_ignore_ascii_case(mol_name) {
                let cnt: usize = parts[1].parse().map_err(|_| {
                    CoreError::Validation(format!(
                        "TOP [ molecules ] 中 '{}' 的数量 '{}' 不是有效非负整数",
                        parts[0], parts[1]
                    ))
                })?;
                matched_lines += 1;
                top_sum = top_sum.saturating_add(cnt);
                if !primary_written {
                    primary_written = true;
                    if new_count == 0 {
                        out.push(format!("; {line} (evaporated to 0)"));
                    } else {
                        out.push(format!("{:<12} {}", parts[0], new_count));
                    }
                } else {
                    out.push(format!("; {line} (consolidated into primary SA entry)"));
                }
                continue;
            }
        }
        out.push(line.to_string());
    }

    if matched_lines == 0 {
        return Err(CoreError::Validation(format!(
            "TOP [ molecules ] 段未找到分子类型 '{mol_name}'（对应残基 '{target_res}'）"
        )));
    }
    if top_sum != expected_old_total {
        return Err(CoreError::Validation(format!(
            "GRO 与 TOP 溶剂分子计数失配：GRO 实测含 {expected_old_total} 个 '{target_res}'，但 TOP [ molecules ] 合计声明 {top_sum} 个 '{mol_name}'"
        )));
    }

    Ok(out.join("\n") + "\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn z_top_removes_highest_z_molecules_regardless_of_record_order() {
        let dir = std::env::temp_dir().join("gmx_studio_sa_test");
        let _ = fs::remove_dir_all(&dir);
        let _ = fs::create_dir_all(&dir);
        let in_gro = dir.join("in.gro");
        let out_gro = dir.join("out.gro");
        let in_top = dir.join("in.top");
        let out_top = dir.join("out.top");

        let gro = "\
SA Test
4
    1SOL     OW    1   1.000   1.000   1.000
    2SOL     OW    2   1.000   1.000   9.500
    3SOL     OW    3   1.000   1.000   2.000
    4MOL      C    4   1.000   1.000   0.500
   5.00000   5.00000  10.00000
";
        let top = "[ molecules ]\nMOL 1\nSOL 3\n";
        fs::write(&in_gro, gro).unwrap();
        fs::write(&in_top, top).unwrap();

        let res = delete_solvent_molecules_gro(
            &in_gro,
            &out_gro,
            &in_top,
            &out_top,
            "SOL",
            1,
            SolventDeleteStrategy::ZTop,
        )
        .unwrap();

        assert_eq!(res.removed_molecules, 1);
        assert_eq!(res.remaining_solvent_molecules, 2);
        let out_content = fs::read_to_string(&out_gro).unwrap();
        assert!(!out_content.contains("9.500"));
        assert!(out_content.contains("1.000   1.000   1.000"));
        assert!(out_content.contains("1.000   1.000   2.000"));
        let top_out = fs::read_to_string(&out_top).unwrap();
        assert!(top_out.contains("SOL          2"));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn rejects_missing_top_or_count_mismatch_without_writing_gro() {
        let dir = std::env::temp_dir().join("gmx_studio_sa_atomic_reject");
        let _ = fs::remove_dir_all(&dir);
        let _ = fs::create_dir_all(&dir);
        let in_gro = dir.join("in.gro");
        let out_gro = dir.join("out.gro");
        let missing_top = dir.join("missing.top");
        let out_top = dir.join("out.top");

        let gro = "\
SA Test
2
    1SOL     OW    1   1.000   1.000   1.000
    2SOL     OW    2   1.000   1.000   5.000
   5.00000   5.00000  10.00000
";
        fs::write(&in_gro, gro).unwrap();

        assert!(delete_solvent_molecules_gro(
            &in_gro,
            &out_gro,
            &missing_top,
            &out_top,
            "SOL",
            1,
            SolventDeleteStrategy::ZTop,
        )
        .is_err());
        assert!(!out_gro.exists());

        let bad_top = dir.join("bad.top");
        fs::write(&bad_top, "[ molecules ]\nSOL 5\n").unwrap();
        assert!(delete_solvent_molecules_gro(
            &in_gro,
            &out_gro,
            &bad_top,
            &out_top,
            "SOL",
            1,
            SolventDeleteStrategy::ZTop,
        )
        .is_err());
        assert!(!out_gro.exists());
        assert!(!out_top.exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn resolves_itp_moleculetype_alias_and_consolidates_duplicate_entries() {
        let dir = std::env::temp_dir().join("gmx_studio_sa_itp_alias");
        let _ = fs::remove_dir_all(&dir);
        let _ = fs::create_dir_all(&dir);
        let in_gro = dir.join("opv.gro");
        let out_gro = dir.join("opv_sa1.gro");
        let itp = dir.join("chcl3.itp");
        let in_top = dir.join("topol.top");
        let out_top = dir.join("topol_sa1.top");

        fs::write(
            &itp,
            "[ moleculetype ]\nCHCl3 3\n[ atoms ]\n1 opls_1 1 CF C1 1 0.10 12.011\n",
        )
        .unwrap();
        fs::write(
            &in_top,
            "#include \"chcl3.itp\"\n[ molecules ]\nCHCl3 2\nCHCl3 1\n",
        )
        .unwrap();
        fs::write(
            &in_gro,
            "\
OPV CF Test
3
    1CF      C1    1   1.000   1.000   1.500
    2CF      C1    2   1.000   1.000   8.200
    3CF      C1    3   1.000   1.000   3.400
   4.00000   4.00000  10.00000
",
        )
        .unwrap();

        let res = delete_solvent_molecules_gro(
            &in_gro,
            &out_gro,
            &in_top,
            &out_top,
            "CF",
            1,
            SolventDeleteStrategy::ZTop,
        )
        .unwrap();
        assert_eq!(res.removed_molecules, 1);
        assert_eq!(res.remaining_solvent_molecules, 2);
        let top_out = fs::read_to_string(&out_top).unwrap();
        assert!(top_out.contains("CHCl3        2"));
        assert!(top_out.contains("; CHCl3 1 (consolidated into primary SA entry)"));
        let _ = fs::remove_dir_all(&dir);
    }
}
