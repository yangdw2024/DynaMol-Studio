use chrono::Utc;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use crate::text::{read_text_file_bounded, validate_fs_path, MAX_TEXT_READ_BYTES};
use crate::CoreError;

use super::validate_simple_rel_filename;

// ── Contract 1 & 4: `opv.molecule.v1` & `molforge.provenance.v1` (GATE-05 Parity) ──

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OpvMoleculeV1 {
    pub schema: String,
    pub name: String,
    #[serde(default)]
    pub role: Option<String>, // "donor" | "acceptor" | "guest" | "solvent"
    #[serde(default)]
    pub smiles: Option<String>,
    #[serde(default)]
    pub polymer_smiles_v2: Option<String>,
    #[serde(default)]
    pub charge_method: Option<String>,
    #[serde(default)]
    pub forcefield: Option<String>,
    #[serde(default)]
    pub atom_count: Option<usize>,
    #[serde(default)]
    pub net_charge: Option<i32>,
    #[serde(default)]
    pub rel_file: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MolforgeProvenanceV1 {
    pub schema: String,
    pub generator: String,
    pub smiles_or_2d_sha256: String,
    pub conformer_3d_xyz_sha256: String,
    pub forcefield_itp_sha256: String,
    pub mdp_sha256: String,
    pub topology_top_sha256: String,
    pub structure_file: String,
    pub topology_file: String,
    pub mdp_file: String,
    #[serde(default)]
    pub itp_file_hashes: BTreeMap<String, String>,
    pub created_at_utc: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProvenanceVerifyReport {
    pub provenance_path: String,
    pub passed: bool,
    pub checked_artifacts: usize,
    pub mismatches: Vec<String>,
    pub provenance: MolforgeProvenanceV1,
}

fn sha256_bytes_hex(bytes: &[u8]) -> String {
    let mut h = Sha256::new();
    h.update(bytes);
    format!("{:x}", h.finalize())
}

fn sha256_file_or_empty_tag(path: &Path) -> String {
    if let Ok(bytes) = fs::read(path) {
        sha256_bytes_hex(&bytes)
    } else {
        sha256_bytes_hex(b"missing")
    }
}

fn collect_itp_hashes(work_dir: &Path) -> (String, BTreeMap<String, String>) {
    let mut map = BTreeMap::new();
    for (prefix, dir) in [("", work_dir.to_path_buf()), ("itp/", work_dir.join("itp"))] {
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_file()
                && p.extension()
                    .and_then(|e| e.to_str())
                    .map(|s| s.eq_ignore_ascii_case("itp"))
                    .unwrap_or(false)
            {
                if let Some(fname) = p.file_name().and_then(|n| n.to_str()) {
                    if let Ok(bytes) = fs::read(&p) {
                        map.insert(format!("{prefix}{fname}"), sha256_bytes_hex(&bytes));
                    }
                }
            }
        }
    }
    let mut combined = Sha256::new();
    for (rel, digest) in &map {
        combined.update(rel.as_bytes());
        combined.update(b":");
        combined.update(digest.as_bytes());
        combined.update(b"\n");
    }
    (format!("{:x}", combined.finalize()), map)
}

pub fn write_molforge_provenance(
    work_dir: &Path,
    structure_rel: &str,
    topology_rel: &str,
    mdp_rel: &str,
    smiles_hint: Option<&str>,
) -> Result<(PathBuf, MolforgeProvenanceV1), CoreError> {
    validate_fs_path(work_dir)?;
    let s_rel = validate_simple_rel_filename(structure_rel, "structure_file")?;
    let t_rel = validate_simple_rel_filename(topology_rel, "topology_file")?;
    let m_rel = validate_simple_rel_filename(mdp_rel, "mdp_file")?;

    let smiles_seed = if let Some(sm) = smiles_hint.filter(|s| !s.trim().is_empty()) {
        sm.trim().to_string()
    } else {
        inspect_opv_molecules_dir(work_dir)
            .ok()
            .and_then(|v| v.into_iter().find_map(|m| m.polymer_smiles_v2.or(m.smiles)))
            .unwrap_or_else(|| format!("workspace:{s_rel}:{t_rel}"))
    };

    let smiles_sha = sha256_bytes_hex(smiles_seed.as_bytes());
    let struct_sha = sha256_file_or_empty_tag(&work_dir.join(&s_rel));
    let top_sha = sha256_file_or_empty_tag(&work_dir.join(&t_rel));
    let mdp_sha = sha256_file_or_empty_tag(&work_dir.join(&m_rel));
    let (itp_agg_sha, itp_map) = collect_itp_hashes(work_dir);

    let prov = MolforgeProvenanceV1 {
        schema: "molforge.provenance.v1".into(),
        generator: format!("DynaMol-Studio/{}", env!("CARGO_PKG_VERSION")),
        smiles_or_2d_sha256: smiles_sha,
        conformer_3d_xyz_sha256: struct_sha,
        forcefield_itp_sha256: itp_agg_sha,
        mdp_sha256: mdp_sha,
        topology_top_sha256: top_sha,
        structure_file: s_rel,
        topology_file: t_rel,
        mdp_file: m_rel,
        itp_file_hashes: itp_map,
        created_at_utc: Utc::now().to_rfc3339(),
    };
    let out_path = work_dir.join("provenance.json");
    fs::write(&out_path, serde_json::to_string_pretty(&prov)?)?;
    Ok((out_path, prov))
}

pub fn verify_molforge_provenance(work_dir: &Path) -> Result<ProvenanceVerifyReport, CoreError> {
    validate_fs_path(work_dir)?;
    let prov_path = work_dir.join("provenance.json");
    if !prov_path.is_file() {
        return Err(CoreError::Validation(format!(
            "未找到 provenance.json (molforge.provenance.v1): {}",
            prov_path.display()
        )));
    }
    let raw = read_text_file_bounded(&prov_path, MAX_TEXT_READ_BYTES)?;
    let prov: MolforgeProvenanceV1 = serde_json::from_str(&raw)?;
    if prov.schema != "molforge.provenance.v1" {
        return Err(CoreError::Validation(format!(
            "非法溯源契约 schema: {}（期望 molforge.provenance.v1）",
            prov.schema
        )));
    }

    let s_rel = validate_simple_rel_filename(&prov.structure_file, "structure_file")?;
    let t_rel = validate_simple_rel_filename(&prov.topology_file, "topology_file")?;
    let m_rel = validate_simple_rel_filename(&prov.mdp_file, "mdp_file")?;

    let mut mismatches = Vec::new();
    let mut checked = 3usize + prov.itp_file_hashes.len();

    let cur_struct = sha256_file_or_empty_tag(&work_dir.join(&s_rel));
    if cur_struct != prov.conformer_3d_xyz_sha256 {
        mismatches.push(format!(
            "3D 结构哈希不匹配 ({s_rel}): 期望 {}.. != 实际 {}..",
            &prov.conformer_3d_xyz_sha256[..12.min(prov.conformer_3d_xyz_sha256.len())],
            &cur_struct[..12.min(cur_struct.len())]
        ));
    }
    let cur_top = sha256_file_or_empty_tag(&work_dir.join(&t_rel));
    if cur_top != prov.topology_top_sha256 {
        mismatches.push(format!(
            "主拓扑哈希不匹配 ({t_rel}): 期望 {}.. != 实际 {}..",
            &prov.topology_top_sha256[..12.min(prov.topology_top_sha256.len())],
            &cur_top[..12.min(cur_top.len())]
        ));
    }
    let cur_mdp = sha256_file_or_empty_tag(&work_dir.join(&m_rel));
    if cur_mdp != prov.mdp_sha256 {
        mismatches.push(format!(
            "MDP 参数哈希不匹配 ({m_rel}): 期望 {}.. != 实际 {}..",
            &prov.mdp_sha256[..12.min(prov.mdp_sha256.len())],
            &cur_mdp[..12.min(cur_mdp.len())]
        ));
    }

    let (cur_itp_agg, cur_itp_map) = collect_itp_hashes(work_dir);
    if cur_itp_agg != prov.forcefield_itp_sha256 {
        checked = checked.max(3 + cur_itp_map.len());
        mismatches.push("力场 ITP 聚合 SHA-256 哈希链发生漂移或篡改".into());
    }

    Ok(ProvenanceVerifyReport {
        provenance_path: prov_path.display().to_string(),
        passed: mismatches.is_empty(),
        checked_artifacts: checked,
        mismatches,
        provenance: prov,
    })
}

pub fn inspect_opv_molecules_dir(work_dir: &Path) -> Result<Vec<OpvMoleculeV1>, CoreError> {
    validate_fs_path(work_dir)?;
    if !work_dir.is_dir() {
        return Ok(Vec::new());
    }
    let mut results = Vec::new();
    for (prefix, dir) in [
        ("", work_dir.to_path_buf()),
        ("itp/", work_dir.join("itp")),
        ("molecules/", work_dir.join("molecules")),
    ] {
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        let mut paths: Vec<PathBuf> = entries
            .flatten()
            .map(|e| e.path())
            .filter(|p| {
                p.is_file()
                    && p.extension()
                        .and_then(|x| x.to_str())
                        .map(|s| s.eq_ignore_ascii_case("json"))
                        .unwrap_or(false)
            })
            .collect();
        paths.sort();

        for p in paths {
            let fname = p
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("")
                .to_string();
            let Ok(raw) = read_text_file_bounded(&p, MAX_TEXT_READ_BYTES) else {
                continue;
            };
            let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) else {
                continue;
            };
            let is_mol = val
                .get("schema")
                .and_then(|v| v.as_str())
                .map(|s| s == "opv.molecule.v1")
                .unwrap_or(false);
            if !is_mol {
                continue;
            }
            let mut parsed: OpvMoleculeV1 = serde_json::from_value(val)?;
            parsed.rel_file = format!("{prefix}{fname}");
            results.push(parsed);
        }
    }
    Ok(results)
}
