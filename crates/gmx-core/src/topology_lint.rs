//! Pure-Rust GROMACS / DynaMol topology preprocessor (`#include`, `#define`, `#ifdef`, `#ifndef`,
//! `#else`, `#endif`, backslash `\` line continuations, `$GMXLIB` / `-I` search paths, and macro
//! token substitution), directive-order checker, `.gro`/`.pdb` atom-count parity verifier, and
//! exact net-charge + `gmx genion` counter-ion pre-flight calculator.

use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Component, Path, PathBuf};

use crate::text::{read_text_file_bounded, validate_fs_path, MAX_TEXT_READ_BYTES};
use crate::validation::load_structure_for_3d;
use crate::CoreError;

const MAX_INCLUDE_DEPTH: usize = 16;
const MAX_MACRO_EXPAND_PASSES: usize = 8;
const MAX_EXPANDED_LINE_BYTES: usize = 64 * 1024;
const MAX_TOTAL_EXPANDED_LINES: usize = 2_000_000;
const MAX_TOTAL_EXPANDED_BYTES: usize = 64 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MoleculeChargeSummary {
    pub name: String,
    pub count: usize,
    pub atoms_per_mol: usize,
    pub charge_per_mol_e: f64,
    pub subtotal_atoms: usize,
    pub subtotal_charge_e: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TopologyPreflightReport {
    pub top_file: String,
    pub passed: bool,
    pub directive_order_ok: bool,
    pub defined_atomtypes_count: usize,
    pub total_topology_atoms: usize,
    pub structure_atoms: Option<usize>,
    pub atom_count_matched: Option<bool>,
    pub net_charge_e: f64,
    pub is_charge_neutral: bool,
    pub counter_ion_hint: Option<String>,
    pub resolved_local_includes: Vec<String>,
    pub external_forcefield_includes: Vec<String>,
    pub missing_local_includes: Vec<String>,
    pub undefined_molecules: Vec<String>,
    pub molecule_summaries: Vec<MoleculeChargeSummary>,
    pub warnings: Vec<String>,
}

fn strip_cpp_directive<'a>(code: &'a str, kw: &str) -> Option<&'a str> {
    let rest = code.strip_prefix(kw)?;
    if rest.is_empty() {
        Some("")
    } else if rest.starts_with(char::is_whitespace) {
        Some(rest.trim())
    } else {
        None
    }
}

fn parse_include_path(code: &str) -> Option<String> {
    let rest = strip_cpp_directive(code, "#include")?;
    if rest.is_empty() {
        return None;
    }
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

fn is_likely_system_ff_include(inc: &str) -> bool {
    inc.contains(".ff/")
        || matches!(
            inc,
            "spc.itp"
                | "spce.itp"
                | "tip3p.itp"
                | "tip4p.itp"
                | "tip5p.itp"
                | "ions.itp"
                | "ffnonbonded.itp"
                | "ffbonded.itp"
        )
}

fn join_logical_lines(raw: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut acc = String::new();
    for raw_line in raw.lines() {
        let uncommented = raw_line.split(';').next().unwrap_or("").trim_end();
        if let Some(stem) = uncommented.strip_suffix('\\') {
            if !acc.is_empty() {
                acc.push(' ');
            }
            acc.push_str(stem.trim());
        } else {
            if !acc.is_empty() {
                if !uncommented.trim().is_empty() {
                    acc.push(' ');
                    acc.push_str(uncommented.trim());
                }
                let merged = std::mem::take(&mut acc);
                if !merged.is_empty() {
                    out.push(merged);
                }
            } else {
                let trimmed = uncommented.trim();
                if !trimmed.is_empty() {
                    out.push(trimmed.to_string());
                }
            }
        }
    }
    if !acc.trim().is_empty() {
        out.push(acc.trim().to_string());
    }
    out
}

fn is_ident_start(b: u8) -> bool {
    b.is_ascii_alphabetic() || b == b'_'
}

fn is_ident_continue(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

fn expand_macro_tokens(line: &str, macros: &BTreeMap<String, String>) -> Result<String, CoreError> {
    if macros.is_empty() {
        return Ok(line.to_string());
    }
    let mut cur = line.to_string();
    for _ in 0..MAX_MACRO_EXPAND_PASSES {
        let bytes = cur.as_bytes();
        let mut next = String::with_capacity(cur.len().min(MAX_EXPANDED_LINE_BYTES));
        let mut changed = false;
        let mut i = 0usize;
        while i < bytes.len() {
            if is_ident_start(bytes[i]) {
                let start = i;
                i += 1;
                while i < bytes.len() && is_ident_continue(bytes[i]) {
                    i += 1;
                }
                let tok = &cur[start..i];
                if let Some(rep) = macros.get(tok) {
                    if rep != tok {
                        if next.len().saturating_add(rep.len()) > MAX_EXPANDED_LINE_BYTES {
                            return Err(CoreError::Validation(format!(
                                "安全拦截：拓扑宏展开单行超过安全上限 ({MAX_EXPANDED_LINE_BYTES} B)，疑似 Billion Laughs 宏炸弹"
                            )));
                        }
                        next.push_str(rep);
                        changed = true;
                        continue;
                    }
                }
                if next.len().saturating_add(tok.len()) > MAX_EXPANDED_LINE_BYTES {
                    return Err(CoreError::Validation(format!(
                        "安全拦截：拓扑宏展开单行超过安全上限 ({MAX_EXPANDED_LINE_BYTES} B)"
                    )));
                }
                next.push_str(tok);
            } else if let Some(ch) = cur[i..].chars().next() {
                if next.len().saturating_add(ch.len_utf8()) > MAX_EXPANDED_LINE_BYTES {
                    return Err(CoreError::Validation(format!(
                        "安全拦截：拓扑宏展开单行超过安全上限 ({MAX_EXPANDED_LINE_BYTES} B)"
                    )));
                }
                next.push(ch);
                i += ch.len_utf8();
            } else {
                break;
            }
        }
        cur = next;
        if !changed {
            break;
        }
    }
    Ok(cur)
}

fn collect_search_dirs(extra_dirs: &[PathBuf]) -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = extra_dirs.iter().filter(|p| p.is_dir()).cloned().collect();
    if let Some(gmxlib) = std::env::var_os("GMXLIB") {
        for p in std::env::split_paths(&gmxlib) {
            if p.is_dir() && !dirs.contains(&p) {
                dirs.push(p);
            }
        }
    }
    dirs
}

#[allow(clippy::too_many_arguments)]
fn expand_topology_file(
    path: &Path,
    base_dir: &Path,
    search_dirs: &[PathBuf],
    depth: usize,
    active_stack: &mut Vec<PathBuf>,
    macros: &mut BTreeMap<String, String>,
    resolved_local: &mut Vec<String>,
    external_ff: &mut Vec<String>,
    missing_local: &mut Vec<String>,
    expanded_lines: &mut Vec<String>,
    total_expanded_bytes: &mut usize,
) -> Result<(), CoreError> {
    if depth > MAX_INCLUDE_DEPTH {
        return Err(CoreError::Validation(
            "拓扑 #include 嵌套层数超过 16 层，疑似存在循环引用".into(),
        ));
    }
    let canon = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    if active_stack.contains(&canon) {
        return Err(CoreError::Validation(format!(
            "检测到拓扑 #include 循环引用: {}",
            path.display()
        )));
    }
    active_stack.push(canon);

    let raw = read_text_file_bounded(path, MAX_TEXT_READ_BYTES)?;
    let cur_dir = path.parent().unwrap_or(base_dir);
    let mut cond_stack: Vec<bool> = Vec::new();

    for logical_line in join_logical_lines(&raw) {
        let code = logical_line.trim();
        if code.is_empty() {
            continue;
        }
        let parent_active = cond_stack.iter().all(|&b| b);

        if let Some(rest) = strip_cpp_directive(code, "#ifdef") {
            let sym = rest.split_whitespace().next().unwrap_or("");
            cond_stack.push(parent_active && !sym.is_empty() && macros.contains_key(sym));
            continue;
        }
        if let Some(rest) = strip_cpp_directive(code, "#ifndef") {
            let sym = rest.split_whitespace().next().unwrap_or("");
            cond_stack.push(parent_active && !sym.is_empty() && !macros.contains_key(sym));
            continue;
        }
        if strip_cpp_directive(code, "#else").is_some() {
            let n = cond_stack.len();
            if n > 0 {
                let outer_ok = cond_stack[..n - 1].iter().all(|&b| b);
                cond_stack[n - 1] = outer_ok && !cond_stack[n - 1];
            }
            continue;
        }
        if strip_cpp_directive(code, "#endif").is_some() {
            let _ = cond_stack.pop();
            continue;
        }
        if !parent_active {
            continue;
        }

        if let Some(rest) = strip_cpp_directive(code, "#define") {
            let mut parts = rest.split_whitespace();
            if let Some(name) = parts.next() {
                let val: Vec<&str> = parts.collect();
                macros.insert(name.to_string(), val.join(" "));
            }
            continue;
        }
        if let Some(rest) = strip_cpp_directive(code, "#undef") {
            if let Some(name) = rest.split_whitespace().next() {
                macros.remove(name);
            }
            continue;
        }
        if let Some(inc) = parse_include_path(code) {
            let inc_path = Path::new(&inc);
            if inc_path.is_absolute()
                || inc.contains(':')
                || inc_path
                    .components()
                    .any(|c| matches!(c, Component::ParentDir | Component::Prefix(_)))
            {
                return Err(CoreError::Validation(format!(
                    "安全拦截：拓扑 #include 禁止使用盘符绝对路径或 '..' 越界: {inc}"
                )));
            }
            let cand_cur = cur_dir.join(&inc);
            let cand_base = base_dir.join(&inc);
            let mut resolved_ext = false;
            let resolved = if cand_cur.is_file() {
                Some(cand_cur)
            } else if cand_base.is_file() {
                Some(cand_base)
            } else {
                let mut from_lib = None;
                for sdir in search_dirs {
                    let cand = sdir.join(&inc);
                    if cand.is_file() {
                        resolved_ext = true;
                        from_lib = Some(cand);
                        break;
                    }
                }
                from_lib
            };
            if let Some(found) = resolved {
                if resolved_ext {
                    if !external_ff.contains(&inc) {
                        external_ff.push(inc.clone());
                    }
                } else if !resolved_local.contains(&inc) {
                    resolved_local.push(inc.clone());
                }
                expand_topology_file(
                    &found,
                    base_dir,
                    search_dirs,
                    depth + 1,
                    active_stack,
                    macros,
                    resolved_local,
                    external_ff,
                    missing_local,
                    expanded_lines,
                    total_expanded_bytes,
                )?;
            } else if is_likely_system_ff_include(&inc) {
                if !external_ff.contains(&inc) {
                    external_ff.push(inc);
                }
            } else if !missing_local.contains(&inc) {
                missing_local.push(inc);
            }
            continue;
        }

        if code.starts_with('#') && strip_cpp_directive(code, "#pragma").is_none() {
            return Err(CoreError::Validation(format!(
                "非法拓扑预处理指令（缺少空格分隔或未知指令）: {code}"
            )));
        }

        let out_line = if code.starts_with('[') && code.ends_with(']') {
            code.to_string()
        } else {
            expand_macro_tokens(code, macros)?
        };
        if expanded_lines.len() >= MAX_TOTAL_EXPANDED_LINES
            || total_expanded_bytes.saturating_add(out_line.len()) > MAX_TOTAL_EXPANDED_BYTES
        {
            return Err(CoreError::Validation(format!(
                "安全拦截：拓扑展开总规模超出硬上限（上限 {MAX_TOTAL_EXPANDED_LINES} 行 / {} MiB），疑似 DAG 指数 #include 炸弹",
                MAX_TOTAL_EXPANDED_BYTES / (1024 * 1024)
            )));
        }
        *total_expanded_bytes = total_expanded_bytes.saturating_add(out_line.len());
        expanded_lines.push(out_line);
    }

    if !cond_stack.is_empty() {
        return Err(CoreError::Validation(format!(
            "拓扑文件包含未闭合的 #ifdef/#ifndef 条件块: {}",
            path.display()
        )));
    }

    active_stack.pop();
    Ok(())
}

pub fn audit_topology_preflight(
    top_path: &Path,
    structure_path: Option<&Path>,
    defines: &[String],
) -> Result<TopologyPreflightReport, CoreError> {
    audit_topology_preflight_with_includes(top_path, structure_path, defines, &[])
}

pub fn audit_topology_preflight_with_includes(
    top_path: &Path,
    structure_path: Option<&Path>,
    defines: &[String],
    include_dirs: &[PathBuf],
) -> Result<TopologyPreflightReport, CoreError> {
    validate_fs_path(top_path)?;
    if !top_path.is_file() {
        return Err(CoreError::Validation(format!(
            "拓扑文件不存在: {}",
            top_path.display()
        )));
    }
    let base_dir = top_path.parent().unwrap_or_else(|| Path::new("."));
    let search_dirs = collect_search_dirs(include_dirs);
    let mut macros: BTreeMap<String, String> = BTreeMap::new();
    for d in defines {
        let trimmed = d.trim();
        if !trimmed.is_empty() {
            if let Some((k, v)) = trimmed.split_once('=') {
                let key = k.trim();
                if !key.is_empty() {
                    macros.insert(key.to_string(), v.trim().to_string());
                }
            } else {
                macros.insert(trimmed.to_string(), "1".to_string());
            }
        }
    }

    let mut active_stack = Vec::new();
    let mut resolved_local = Vec::new();
    let mut external_ff = Vec::new();
    let mut missing_local = Vec::new();
    let mut expanded_lines = Vec::new();
    let mut total_expanded_bytes = 0usize;

    expand_topology_file(
        top_path,
        base_dir,
        &search_dirs,
        0,
        &mut active_stack,
        &mut macros,
        &mut resolved_local,
        &mut external_ff,
        &mut missing_local,
        &mut expanded_lines,
        &mut total_expanded_bytes,
    )?;

    #[derive(Default)]
    struct MolDef {
        atoms: usize,
        charge_e: f64,
    }

    let mut atomtypes: BTreeSet<String> = BTreeSet::new();
    let mut mol_defs: BTreeMap<String, MolDef> = BTreeMap::new();
    let mut mol_order_counts: Vec<(String, usize)> = Vec::new();
    let mut current_section = String::new();
    let mut current_mol_name: Option<String> = None;
    let mut awaiting_moltype_name = false;
    let mut seen_moleculetype = false;
    let mut directive_order_ok = true;
    let mut warnings = Vec::new();

    for line in &expanded_lines {
        if line.starts_with('[') && line.ends_with(']') {
            current_section = line[1..line.len() - 1].trim().to_ascii_lowercase();
            awaiting_moltype_name = current_section == "moleculetype";
            if current_section == "moleculetype" {
                seen_moleculetype = true;
            } else if current_section == "atomtypes" && seen_moleculetype {
                directive_order_ok = false;
                warnings.push(
                    "检测到 [ atomtypes ] 出现在 [ moleculetype ] 之后，gmx grompp 将报 Invalid order for directive atomtypes（可使用「一键合并小分子 ITP」自动提升去重）。".into(),
                );
            }
            continue;
        }
        if line.starts_with('#') {
            continue;
        }

        match current_section.as_str() {
            "atomtypes" => {
                if let Some(name) = line.split_whitespace().next() {
                    atomtypes.insert(name.to_string());
                }
            }
            "moleculetype" if awaiting_moltype_name => {
                if let Some(name) = line.split_whitespace().next() {
                    let key = name.to_string();
                    mol_defs.entry(key.clone()).or_default();
                    current_mol_name = Some(key);
                    awaiting_moltype_name = false;
                }
            }
            "atoms" => {
                if let Some(ref mname) = current_mol_name {
                    let toks: Vec<&str> = line.split_whitespace().collect();
                    // Standard GROMACS [ atoms ]: nr type resnr residue atom cgnr [charge [mass]]
                    if toks.len() >= 6 && toks[0].parse::<i64>().is_ok() {
                        let q = toks
                            .get(6)
                            .and_then(|s| s.parse::<f64>().ok())
                            .unwrap_or(0.0);
                        if let Some(def) = mol_defs.get_mut(mname) {
                            def.atoms += 1;
                            def.charge_e += q;
                        }
                    }
                }
            }
            "molecules" => {
                let toks: Vec<&str> = line.split_whitespace().collect();
                if toks.len() >= 2 {
                    if let Ok(cnt) = toks[1].parse::<usize>() {
                        if cnt > 0 {
                            mol_order_counts.push((toks[0].to_string(), cnt));
                        }
                    }
                }
            }
            _ => {}
        }
    }

    let mut total_topology_atoms = 0usize;
    let mut net_charge_e = 0.0f64;
    let mut undefined_molecules = Vec::new();
    let mut molecule_summaries = Vec::new();

    for (mname, count) in &mol_order_counts {
        let found = mol_defs
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case(mname))
            .map(|(_, v)| v);
        if let Some(def) = found {
            let sub_atoms = def.atoms.saturating_mul(*count);
            let sub_q = def.charge_e * (*count as f64);
            total_topology_atoms = total_topology_atoms.saturating_add(sub_atoms);
            net_charge_e += sub_q;
            molecule_summaries.push(MoleculeChargeSummary {
                name: mname.clone(),
                count: *count,
                atoms_per_mol: def.atoms,
                charge_per_mol_e: (def.charge_e * 1.0e6).round() / 1.0e6,
                subtotal_atoms: sub_atoms,
                subtotal_charge_e: (sub_q * 1.0e6).round() / 1.0e6,
            });
        } else {
            // Standard solvent/ions from external system forcefield includes (e.g. SOL, NA, CL)
            if !external_ff.is_empty()
                && matches!(
                    mname.to_ascii_uppercase().as_str(),
                    "SOL" | "WAT" | "HOH" | "NA" | "CL" | "K" | "MG" | "CA" | "ZN"
                )
            {
                let fallback_q = match mname.to_ascii_uppercase().as_str() {
                    "NA" | "K" => 1.0,
                    "CL" => -1.0,
                    "MG" | "CA" | "ZN" => 2.0,
                    _ => 0.0,
                };
                let fallback_atoms =
                    if matches!(mname.to_ascii_uppercase().as_str(), "SOL" | "WAT" | "HOH") {
                        3
                    } else {
                        1
                    };
                let sub_atoms = fallback_atoms * (*count);
                let sub_q = fallback_q * (*count as f64);
                total_topology_atoms = total_topology_atoms.saturating_add(sub_atoms);
                net_charge_e += sub_q;
                molecule_summaries.push(MoleculeChargeSummary {
                    name: format!("{mname} ($GMXLIB)"),
                    count: *count,
                    atoms_per_mol: fallback_atoms,
                    charge_per_mol_e: fallback_q,
                    subtotal_atoms: sub_atoms,
                    subtotal_charge_e: sub_q,
                });
            } else if !undefined_molecules.contains(mname) {
                undefined_molecules.push(mname.clone());
            }
        }
    }

    net_charge_e = (net_charge_e * 1.0e6).round() / 1.0e6;
    let is_charge_neutral = net_charge_e.abs() <= 1.0e-3;
    let counter_ion_hint = if !is_charge_neutral {
        let rounded = net_charge_e.round() as i64;
        let frac = (net_charge_e - (rounded as f64)).abs();
        if frac > 0.02 {
            let msg = format!(
                "体系净电荷为非整数 ({net_charge_e:+.4} e)，疑似部分原子电荷未归一化（建议使用 MolForge RESP/CM5 整数电荷归一化）。"
            );
            warnings.push(msg.clone());
            Some(msg)
        } else if rounded > 0 {
            let msg = format!(
                "体系带正电 ({net_charge_e:+.4} e)，启用 PME 前建议通过 gmx genion 添加 {rounded} 个 CL⁻ 阴离子中和。"
            );
            warnings.push(msg.clone());
            Some(msg)
        } else {
            let n_na = rounded.unsigned_abs();
            let msg = format!(
                "体系带负电 ({net_charge_e:+.4} e)，启用 PME 前建议通过 gmx genion 添加 {n_na} 个 NA⁺ 阳离子中和。"
            );
            warnings.push(msg.clone());
            Some(msg)
        }
    } else {
        None
    };

    let mut structure_atoms = None;
    let mut atom_count_matched = None;
    if let Some(sp) = structure_path.filter(|p| p.is_file()) {
        if let Ok(s3d) = load_structure_for_3d(sp, 500) {
            structure_atoms = Some(s3d.total_atoms);
            let ok = undefined_molecules.is_empty() && s3d.total_atoms == total_topology_atoms;
            atom_count_matched = Some(ok);
            if undefined_molecules.is_empty() && s3d.total_atoms != total_topology_atoms {
                warnings.push(format!(
                    "结构与拓扑总原子数不匹配：'{}' 含 {} 原子，而拓扑 [ molecules ] 展开共计 {} 原子。",
                    s3d.file_name, s3d.total_atoms, total_topology_atoms
                ));
            }
        }
    }

    if !missing_local.is_empty() {
        warnings.push(format!(
            "缺失本地 #include 拓扑文件: {}",
            missing_local.join(", ")
        ));
    }
    if !undefined_molecules.is_empty() {
        warnings.push(format!(
            "[ molecules ] 引用了未定义的分子类型: {}",
            undefined_molecules.join(", ")
        ));
    }

    let passed = directive_order_ok
        && missing_local.is_empty()
        && undefined_molecules.is_empty()
        && atom_count_matched.unwrap_or(true);

    Ok(TopologyPreflightReport {
        top_file: top_path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("topol.top")
            .to_string(),
        passed,
        directive_order_ok,
        defined_atomtypes_count: atomtypes.len(),
        total_topology_atoms,
        structure_atoms,
        atom_count_matched,
        net_charge_e,
        is_charge_neutral,
        counter_ion_hint,
        resolved_local_includes: resolved_local,
        external_forcefield_includes: external_ff,
        missing_local_includes: missing_local,
        undefined_molecules,
        molecule_summaries,
        warnings,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn evaluates_ifdef_macros_substitutes_define_values_and_resolves_gmxlib_dirs() {
        let dir = std::env::temp_dir().join(format!("gmx_top_lint_{}", std::process::id()));
        let ext_ff_dir = dir.join("custom_gmxlib");
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&ext_ff_dir).unwrap();

        // External forcefield file located only in include_dirs / $GMXLIB
        std::fs::write(
            ext_ff_dir.join("cf_solvent.itp"),
            "[ moleculetype ]\nCF 3\n[ atoms ]\n1 c3 1 CF C1 1 0.120 12.011\n2 cl 1 CF CL1 1 -0.120 35.453\n",
        )
        .unwrap();

        // Test #define value substitution, backslash line continuation, and self-referential macro safety
        std::fs::write(
            dir.join("lig.itp"),
            "#define SELF_REF SELF_REF\n#define Q_C1 0.600\n#define Q_C2 \\\n  0.400\n[ moleculetype ]\nLIG 3\n[ atoms ]\n1 ca 1 LIG C1 1  Q_C1 12.011\n2 ca 1 LIG C2 1  Q_C2 12.011\n#ifdef EXTRA_NEGATIVE\n3 cl 1 LIG CL 1 -1.000 35.453\n#endif\n",
        )
        .unwrap();
        let top = dir.join("topol.top");
        std::fs::write(
            &top,
            "[ defaults ]\n1 2 yes 0.5 0.8333\n[ atomtypes ]\nca 6 12.011 0.0 A 0.34 0.36\ncl 17 35.453 0.0 A 0.44 0.41\nc3 6 12.011 0.0 A 0.34 0.45\n#include \"lig.itp\"\n#include \"cf_solvent.itp\"\n[ system ]\nTest\n[ molecules ]\nLIG 2\nCF 3\n",
        )
        .unwrap();

        // Without EXTRA_NEGATIVE: LIG = 2 * 2 = 4 atoms (+2.0 e), CF = 3 * 2 = 6 atoms (0.0 e) -> 10 atoms, +2.0 e
        let rep1 = audit_topology_preflight_with_includes(
            &top,
            None,
            &[],
            std::slice::from_ref(&ext_ff_dir),
        )
        .unwrap();
        assert!(rep1.passed);
        assert_eq!(rep1.total_topology_atoms, 10);
        assert!((rep1.net_charge_e - 2.0).abs() < 1e-6);
        assert!(rep1
            .external_forcefield_includes
            .contains(&"cf_solvent.itp".to_string()));
        assert!(!rep1.is_charge_neutral);
        assert!(rep1
            .counter_ion_hint
            .as_deref()
            .unwrap()
            .contains("2 个 CL"));

        // With EXTRA_NEGATIVE defined: 12 atoms, 0.0 e (and #ifdefEXTRA_NEGATIVE must NOT trigger!)
        let rep2 = audit_topology_preflight_with_includes(
            &top,
            None,
            &["EXTRA_NEGATIVE".to_string()],
            &[ext_ff_dir],
        )
        .unwrap();
        assert_eq!(rep2.total_topology_atoms, 12);
        assert!(rep2.is_charge_neutral);

        // Malformed glued directive `#ifdefEXTRA_NEGATIVE` must be rejected cleanly
        let bad_top = dir.join("bad_glued.top");
        std::fs::write(&bad_top, "#ifdefEXTRA_NEGATIVE\n[ system ]\nBad\n#endif\n").unwrap();
        assert!(
            audit_topology_preflight(&bad_top, None, &["EXTRA_NEGATIVE".to_string()],).is_err()
        );

        // Billion-Laughs cascading macro expansion bomb must fail closed within 64 KiB line cap
        let bomb_top = dir.join("macro_bomb.top");
        std::fs::write(
            &bomb_top,
            "#define A XXXXXXXXXXXXXXXX\n\
             #define B A A A A A A A A\n\
             #define C B B B B B B B B\n\
             #define D C C C C C C C C\n\
             #define E D D D D D D D D\n\
             #define F E E E E E E E E\n\
             [ system ]\n\
             F F F F\n",
        )
        .unwrap();
        assert!(audit_topology_preflight(&bomb_top, None, &[]).is_err());

        let _ = std::fs::remove_dir_all(&dir);
    }
}
