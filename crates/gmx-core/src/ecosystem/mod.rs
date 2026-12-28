use serde::{Deserialize, Serialize};
use std::path::{Component, Path};

use crate::text::validate_cli_arg;
use crate::CoreError;

pub mod bundle;
pub mod dual_engine;
pub mod molnova;
pub mod provenance;

pub use bundle::*;
pub use dual_engine::*;
pub use molnova::*;
pub use provenance::*;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum MdEngineKind {
    #[default]
    Gromacs,
    Dynamol,
}

impl MdEngineKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Gromacs => "gromacs",
            Self::Dynamol => "dynamol",
        }
    }

    pub fn parse_opt(raw: Option<&str>) -> Result<Self, CoreError> {
        match raw
            .unwrap_or("gromacs")
            .trim()
            .to_ascii_lowercase()
            .as_str()
        {
            "" | "gromacs" | "gmx" => Ok(Self::Gromacs),
            "dynamol" => Ok(Self::Dynamol),
            other => Err(CoreError::Validation(format!(
                "不支持的动力学引擎类型: {other}（仅允许 gromacs 或 dynamol）"
            ))),
        }
    }
}

pub(crate) fn validate_simple_rel_filename(name: &str, label: &str) -> Result<String, CoreError> {
    let clean = name.trim();
    validate_cli_arg(clean, label)?;
    if clean.is_empty() || clean.starts_with('-') {
        return Err(CoreError::Validation(format!("{label} 文件名无效")));
    }
    let p = Path::new(clean);
    if p.is_absolute()
        || clean.contains(':')
        || p.components()
            .any(|c| matches!(c, Component::ParentDir | Component::Prefix(_)))
    {
        return Err(CoreError::Validation(format!(
            "{label} 必须为相对路径且禁止包含盘符或 '..': {clean}"
        )));
    }
    Ok(clean.replace('\\', "/"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn portable_topology_rejects_drive_letters_and_parent_traversal() {
        let ok_top = "#include \"itp/pm6.itp\"\n#include \"itp/btp_resp.itp\"\n[ system ]\nOPV\n";
        let list = validate_portable_topology_includes(ok_top).unwrap();
        assert_eq!(list, vec!["itp/pm6.itp", "itp/btp_resp.itp"]);

        let bad_drive = format!("#include \"{}{}\\ff\\oplsaa.itp\"\n", 'C', ':');
        assert!(validate_portable_topology_includes(&bad_drive).is_err());

        let bad_parent = "#include \"../secret/ff.itp\"\n";
        assert!(validate_portable_topology_includes(bad_parent).is_err());
    }

    #[test]
    fn exports_and_inspects_run_bundle_and_molnova_scene() {
        let dir = std::env::temp_dir().join(format!("gmx_studio_bundle_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        fs::write(
            dir.join("system.top"),
            "#include \"itp/pm6.itp\"\n[ molecules ]\nPM6 10\n",
        )
        .unwrap();

        let req = RunBundleExportRequest {
            engine: MdEngineKind::Dynamol,
            title: "PM6:BTP Spin-Coating".into(),
            structure_gro: "frame.gro".into(),
            topology_top: "system.top".into(),
            mdp_file: "md.mdp".into(),
            device: "cuda".into(),
            temp_k: 300.0,
            pressure_bar: 1.0,
            nsteps: 100_000,
            dt_ps: 0.002,
            evap_z: Some(8.5),
            evap_every: Some(500),
            evap_templates: vec!["CF".into(), "CN".into()],
            include_workflow: true,
        };
        let summary = export_dynamol_run_bundle(&dir, &req).unwrap();
        assert_eq!(summary.bundle.schema, "dynamol.run_bundle.v1");
        assert_eq!(summary.bundle.trajectory_out, "outputs/traj.dmtj");

        let loaded = inspect_dynamol_run_bundle(&dir).unwrap().unwrap();
        assert_eq!(loaded.engine, "dynamol");

        let (scene_path, scene) = export_molnova_scene_file(
            &dir,
            &MolnovaSceneRequest {
                title: "PM6:BTP Blend".into(),
                structure_file: "frame.gro".into(),
                trajectory_file: Some("outputs/traj.dmtj".into()),
                topology_file: Some("system.top".into()),
                donor_resname: Some("PM6".into()),
                acceptor_resname: Some("BTP".into()),
                guest_resname: Some("HDO".into()),
                background: "transparent".into(),
                dpi: 600,
            },
        )
        .unwrap();
        assert!(scene_path.is_file());
        assert_eq!(scene.schema, "molnova.scene.v1");
        assert_eq!(scene.layers.len(), 3);

        // Verify 4-stage molforge.provenance.v1 SHA-256 chain passes untouched & catches tampering
        let prov_ok = verify_molforge_provenance(&dir).unwrap();
        assert!(prov_ok.passed);
        fs::write(
            dir.join("system.top"),
            "#include \"itp/pm6.itp\"\n[ molecules ]\nPM6 99\n",
        )
        .unwrap();
        let prov_tampered = verify_molforge_provenance(&dir).unwrap();
        assert!(!prov_tampered.passed);
        assert!(!prov_tampered.mismatches.is_empty());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn dual_engine_builder_enforces_em_gpu_safety_and_dynamol_evap_flags() {
        let em_req = DualEngineRunRequest {
            engine: MdEngineKind::Gromacs,
            executable: "gmx".into(),
            gro: "ions.gro".into(),
            top: "topol.top".into(),
            mdp: "em.mdp".into(),
            deffnm: "em".into(),
            is_em: true,
            maxwarn: Some(0),
            device: "cuda".into(),
            ntomp: 6,
            use_gpu_resident: true,
            enable_cuda_graph: true,
            evap_z: None,
            evap_every: None,
            evap_templates: vec![],
            use_workflow_json: None,
            emit_telemetry_jsonl: false,
        };
        let em_cmds = build_dual_engine_md_commands(&em_req, None).unwrap();
        assert_eq!(em_cmds.len(), 2);
        // EM must fallback PME & update to CPU and MUST NOT set GMX_CUDA_GRAPH
        assert!(em_cmds[1].args.windows(2).any(|w| w == ["-pme", "cpu"]));
        assert!(em_cmds[1].args.windows(2).any(|w| w == ["-update", "cpu"]));
        assert!(em_cmds[1].env.is_empty());

        let dm_req = DualEngineRunRequest {
            engine: MdEngineKind::Dynamol,
            executable: "dynamol".into(),
            gro: "film.gro".into(),
            top: "system.top".into(),
            mdp: "evap.mdp".into(),
            deffnm: "evap".into(),
            is_em: false,
            maxwarn: None,
            device: "cuda".into(),
            ntomp: 8,
            use_gpu_resident: true,
            enable_cuda_graph: false,
            evap_z: Some(9.2),
            evap_every: Some(400),
            evap_templates: vec!["CF".into()],
            use_workflow_json: None,
            emit_telemetry_jsonl: true,
        };
        let dm_cmds = build_dual_engine_md_commands(&dm_req, None).unwrap();
        assert_eq!(dm_cmds.len(), 1);
        assert!(dm_cmds[0].args.contains(&"--evap-z".to_string()));
        assert!(dm_cmds[0].args.contains(&"--telemetry-jsonl".to_string()));
    }

    #[test]
    fn inspects_opv_qc_couplings_v1_and_builds_end_to_end_pipeline() {
        let dir = std::env::temp_dir().join(format!("gmx_studio_qc_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("itp")).unwrap();

        let qc = serde_json::json!({
            "schema": "opv.qc_couplings.v1",
            "molecule_name": "BTP-eC9",
            "engine": "calchem",
            "method": "wB97X-D/def2-SVP",
            "charge_model": "resp",
            "atomic_charges": [0.15, -0.15, 0.22, -0.22],
            "homo_ev": -5.65,
            "lumo_ev": -3.88,
            "lambda_electron_ev": 0.135,
            "v_electron_mev": 52.4
        });
        fs::write(
            dir.join("itp/btp.qc_couplings.json"),
            serde_json::to_string_pretty(&qc).unwrap(),
        )
        .unwrap();

        let found = inspect_opv_qc_couplings_dir(&dir).unwrap();
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].molecule_name, "BTP-eC9");
        assert_eq!(found[0].rel_file, "itp/btp.qc_couplings.json");
        assert!(found[0].net_charge_e().abs() < 1e-6);

        let pipe = build_molforge_opv_pipeline(&dir, "dynamol", "cuda", 8).unwrap();
        assert_eq!(pipe.len(), 3);
        assert!(pipe[2]
            .args
            .contains(&"itp/btp.qc_couplings.json".to_string()));

        let _ = fs::remove_dir_all(&dir);
    }
}
