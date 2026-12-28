use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

use crate::runner::CommandSpec;
use crate::text::{validate_cli_arg, validate_engine_executable_path, validate_fs_path};
use crate::CoreError;

use super::validate_simple_rel_filename;

// ── Contract 3A: `ecofig.style.v1` ──────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EcofigStyleV1 {
    pub schema: String,
    pub preset: String, // "acs-bold" | "nature-clean" | "transparent-pub" | "cn-thesis"
    pub palette: String, // "okabe-ito" | "classic-br" | "opv-binary" | "opv-ternary"
    pub background: String,
    pub font_family: String,
    pub spine_width_pt: f64,
    pub line_width_pt: f64,
    pub inward_ticks: bool,
    pub show_grid: bool,
    pub width_in: f64,
    pub height_in: f64,
    pub dpi: u32,
}

impl Default for EcofigStyleV1 {
    fn default() -> Self {
        Self {
            schema: "ecofig.style.v1".into(),
            preset: "acs-bold".into(),
            palette: "okabe-ito".into(),
            background: "#FFFFFF".into(),
            font_family: "Arial, Helvetica, \"Times New Roman\", \"Microsoft YaHei\", sans-serif"
                .into(),
            spine_width_pt: 1.25,
            line_width_pt: 2.0,
            inward_ticks: true,
            show_grid: false,
            width_in: 3.25,
            height_in: 2.45,
            dpi: 600,
        }
    }
}

// ── Contract 3B: `molnova.scene.v1` ─────────────────────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MolnovaLighting {
    pub style: String,
    pub ao_samples: u32,
    pub ao_ambient: f64,
    pub ao_direct: f64,
    pub shadows: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MolnovaVolumetricCube {
    pub path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color_cube: Option<String>,
    pub isovalue: f64,
    pub colormap: String,
    pub range: [f64; 2],
    pub material: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MolnovaInputs {
    pub structure: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub trajectory: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub topology: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub volumetric_cubes: Vec<MolnovaVolumetricCube>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MolnovaLayer {
    pub selection: String,
    pub style: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub radius_ang: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ball_scale: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bond_radius: Option<f64>,
    pub color_mode: String,
    pub color: String,
    pub material: String,
    pub opacity: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MolnovaSceneV1 {
    pub schema: String,
    pub title: String,
    pub preset: String,
    pub background: String,
    pub projection: String,
    pub resolution: [u32; 2],
    pub dpi: u32,
    pub lighting: MolnovaLighting,
    pub inputs: MolnovaInputs,
    pub layers: Vec<MolnovaLayer>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MolnovaSceneRequest {
    pub title: String,
    pub structure_file: String,
    pub trajectory_file: Option<String>,
    pub topology_file: Option<String>,
    pub donor_resname: Option<String>,
    pub acceptor_resname: Option<String>,
    pub guest_resname: Option<String>,
    pub background: String, // "transparent" | "#FFFFFF"
    pub dpi: u32,
}

pub fn build_molnova_scene(req: &MolnovaSceneRequest) -> Result<MolnovaSceneV1, CoreError> {
    let structure = validate_simple_rel_filename(&req.structure_file, "structure_file")?;
    let trajectory = match req
        .trajectory_file
        .as_deref()
        .filter(|s| !s.trim().is_empty())
    {
        Some(t) => Some(validate_simple_rel_filename(t, "trajectory_file")?),
        None => None,
    };
    let topology = match req
        .topology_file
        .as_deref()
        .filter(|s| !s.trim().is_empty())
    {
        Some(tp) => Some(validate_simple_rel_filename(tp, "topology_file")?),
        None => None,
    };

    let mut layers = Vec::new();
    let donor = req.donor_resname.as_deref().unwrap_or("PM6").trim();
    if !donor.is_empty() {
        validate_cli_arg(donor, "donor_resname")?;
        layers.push(MolnovaLayer {
            selection: format!("resname {donor}"),
            style: "licorice".into(),
            radius_ang: Some(0.16),
            ball_scale: None,
            bond_radius: None,
            color_mode: "uniform".into(),
            color: "#0072B2".into(), // Okabe-Ito Blue
            material: "ao_chalky".into(),
            opacity: 0.88,
        });
    }
    let acceptor = req.acceptor_resname.as_deref().unwrap_or("BTP").trim();
    if !acceptor.is_empty() {
        validate_cli_arg(acceptor, "acceptor_resname")?;
        layers.push(MolnovaLayer {
            selection: format!("resname {acceptor}"),
            style: "cpk_ball_stick".into(),
            radius_ang: None,
            ball_scale: Some(0.85),
            bond_radius: Some(0.30),
            color_mode: "uniform".into(),
            color: "#D55E00".into(), // Okabe-Ito Vermilion
            material: "ao_chalky".into(),
            opacity: 1.0,
        });
    }
    if let Some(guest) = req
        .guest_resname
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        validate_cli_arg(guest, "guest_resname")?;
        layers.push(MolnovaLayer {
            selection: format!("resname {guest}"),
            style: "cpk_ball_stick".into(),
            radius_ang: None,
            ball_scale: Some(0.82),
            bond_radius: Some(0.28),
            color_mode: "uniform".into(),
            color: "#009E73".into(), // Okabe-Ito Bluish Green
            material: "glossy".into(),
            opacity: 0.95,
        });
    }

    Ok(MolnovaSceneV1 {
        schema: "molnova.scene.v1".into(),
        title: if req.title.trim().is_empty() {
            "OPV Active Layer Morphology & Stacking".into()
        } else {
            req.title.trim().to_string()
        },
        preset: "journal-glossy-cpk".into(),
        background: if req.background.trim().is_empty() {
            "transparent".into()
        } else {
            req.background.trim().to_string()
        },
        projection: "orthographic".into(),
        resolution: [3840, 2160],
        dpi: req.dpi.clamp(150, 1200),
        lighting: MolnovaLighting {
            style: "ao-glossy-tachyon".into(),
            ao_samples: 32,
            ao_ambient: 0.80,
            ao_direct: 0.42,
            shadows: "soft".into(),
        },
        inputs: MolnovaInputs {
            structure,
            trajectory,
            topology,
            volumetric_cubes: Vec::new(),
        },
        layers,
    })
}

pub fn export_molnova_scene_file(
    work_dir: &Path,
    req: &MolnovaSceneRequest,
) -> Result<(PathBuf, MolnovaSceneV1), CoreError> {
    validate_fs_path(work_dir)?;
    let scene = build_molnova_scene(req)?;
    let out_dir = work_dir.join("outputs");
    fs::create_dir_all(&out_dir)?;
    let scene_path = out_dir.join("molnova_scene.json");
    fs::write(&scene_path, serde_json::to_string_pretty(&scene)?)?;
    Ok((scene_path, scene))
}

pub fn build_molnova_command(
    molnova_bin: &str,
    scene_rel_path: &str,
    headless_out_png: Option<&str>,
    work_dir: Option<&Path>,
    dpi: u32,
) -> Result<CommandSpec, CoreError> {
    let bin = molnova_bin.trim();
    validate_engine_executable_path("molnova", bin, work_dir)?;
    let scene = validate_simple_rel_filename(scene_rel_path, "scene_json")?;
    if let Some(out_png) = headless_out_png.filter(|s| !s.trim().is_empty()) {
        let clean_png = validate_simple_rel_filename(out_png, "out_png")?;
        Ok(CommandSpec::new(
            bin,
            vec![
                "render".into(),
                scene,
                "--out".into(),
                clean_png.clone(),
                "--dpi".into(),
                dpi.clamp(150, 1200).to_string(),
            ],
            &format!("MolNova 无头 600 DPI 顶刊渲染 ({clean_png})"),
        ))
    } else {
        Ok(CommandSpec::new(
            bin,
            vec![scene],
            "唤起 MolNova 交互式 3D 渲染工作台",
        ))
    }
}
