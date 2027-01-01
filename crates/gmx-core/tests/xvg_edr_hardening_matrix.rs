//! Regression & edge-case hardening matrix for GROMACS XVG, DynaMol OPV CSV,
//! and binary XDR EDR parsers (`gmx_core::xvg` & `gmx_core::edr`).

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use gmx_core::edr::{parse_edr_with_summary, write_enx_v5_edr};
use gmx_core::xvg::{format_scientific_axis_label, parse_csv_as_xvg, parse_xvg_file};

static TMP_SEQ: AtomicU64 = AtomicU64::new(1);

struct TempDirGuard {
    path: PathBuf,
}

impl TempDirGuard {
    fn new(tag: &str) -> Self {
        let id = TMP_SEQ.fetch_add(1, Ordering::Relaxed);
        let path = std::env::temp_dir().join(format!(
            "dynamol_studio_xvg_edr_{}_{}_{}",
            tag,
            std::process::id(),
            id
        ));
        let _ = fs::remove_dir_all(&path);
        fs::create_dir_all(&path).expect("create temp dir");
        Self { path }
    }

    fn join(&self, rel: &str) -> PathBuf {
        self.path.join(rel)
    }
}

impl Drop for TempDirGuard {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.path);
    }
}

fn push_xdr_string(out: &mut Vec<u8>, s: &str) {
    let bytes = s.as_bytes();
    out.extend_from_slice(&(bytes.len() as i32).to_be_bytes());
    out.extend_from_slice(bytes);
    let pad = (4 - (bytes.len() % 4)) % 4;
    out.extend_from_slice(&[0u8; 4][..pad]);
}

#[test]
fn xvg_subtitle_does_not_overwrite_title_and_malformed_directives_ignored() {
    let dir = TempDirGuard::new("xvg_subtitle");
    let p = dir.join("rmsd_sub.xvg");
    let content = r#"
# GROMACS rmsd output
@    title "Backbone RMSD"
@    subtitle "Backbone after lsq fit to Backbone"
@    xaxis  label "Time (ns)"
@    yaxis  label "RMSD (nm)"
@    title "unclosed quote should be ignored
@    s0 legend "Replica A"
@    s0 subtitle "ignored series subtitle"
@TYPE xy
0.0 0.12
1.0 0.24
"#;
    fs::write(&p, content).expect("write xvg");
    let data = parse_xvg_file(&p, 500).expect("parse xvg");
    assert_eq!(data.title, "Backbone RMSD");
    assert_eq!(data.x_label, "Time (ns)");
    assert_eq!(data.y_label, "RMSD (nm)");
    assert_eq!(data.series.len(), 1);
    assert_eq!(data.series[0].label, "Replica A");
    assert_eq!(data.series[0].points.len(), 2);
}

#[test]
fn xvg_out_of_order_and_sparse_grace_legends_map_to_exact_series() {
    let dir = TempDirGuard::new("xvg_legends");
    let p = dir.join("multi.xvg");
    let content = r#"
@ title "Multi-Component Energy"
@ s2 legend "Guest"
@ s0 legend "Donor"
@ sNotANum legend "Ignored"
0.0  10.0  20.0  30.0
1.0  11.0  21.0  31.0
"#;
    fs::write(&p, content).expect("write xvg");
    let data = parse_xvg_file(&p, 500).expect("parse xvg");
    assert_eq!(data.series.len(), 3);
    assert_eq!(data.series[0].label, "Donor");
    assert_eq!(data.series[1].label, "Series 2");
    assert_eq!(data.series[2].label, "Guest");
}

#[test]
fn xvg_nan_and_inf_cells_preserve_column_alignment_without_shifting() {
    let dir = TempDirGuard::new("xvg_nan_align");
    let p = dir.join("nan_cols.xvg");
    let content = r#"
@ s0 legend "ColA"
@ s1 legend "ColB"
0.0   NaN     42.5
1.0   12.0    inf
2.0   15.5    44.0
NaN   99.0    99.0
"#;
    fs::write(&p, content).expect("write xvg");
    let data = parse_xvg_file(&p, 500).expect("parse xvg");
    assert_eq!(data.series.len(), 2);
    assert_eq!(data.series[0].points, vec![[1.0, 12.0], [2.0, 15.5]]);
    assert_eq!(data.series[1].points, vec![[0.0, 42.5], [2.0, 44.0]]);
}

#[test]
fn xvg_utf16le_bom_and_windows_crlf_parse_cleanly() {
    let dir = TempDirGuard::new("xvg_utf16");
    let p = dir.join("utf16.xvg");
    let text = "@ title \"UTF16 Temp\"\r\n@ s0 legend \"T\"\r\n0.0 299.5\r\n2.0 300.5\r\n";
    let mut bytes = vec![0xFFu8, 0xFEu8];
    for unit in text.encode_utf16() {
        bytes.extend_from_slice(&unit.to_le_bytes());
    }
    fs::write(&p, &bytes).expect("write utf16 xvg");

    let data = parse_xvg_file(&p, 500).expect("parse utf16 xvg");
    assert_eq!(data.title, "UTF16 Temp");
    assert_eq!(data.series.len(), 1);
    assert_eq!(data.series[0].label, "T");
    assert_eq!(data.series[0].points, vec![[0.0, 299.5], [2.0, 300.5]]);
}

#[test]
fn xvg_downsampling_preserves_first_and_last_endpoints_within_cap() {
    let dir = TempDirGuard::new("xvg_downsample");
    let p = dir.join("long.xvg");
    let mut content = String::from("@ title \"Long Trace\"\n");
    for i in 0..351 {
        content.push_str(&format!("{:.1} {:.2}\n", i as f64, (i as f64) * 0.5));
    }
    fs::write(&p, content).expect("write long xvg");

    let data = parse_xvg_file(&p, 100).expect("parse downsampled xvg");
    let pts = &data.series[0].points;
    assert!(
        pts.len() <= 100,
        "downsampled len {} exceeded 100",
        pts.len()
    );
    assert_eq!(pts.first().copied(), Some([0.0, 0.0]));
    assert_eq!(pts.last().copied(), Some([350.0, 175.0]));
}

#[test]
fn csv_leading_nan_in_first_series_never_panics_and_preserves_columns() {
    let dir = TempDirGuard::new("csv_nan_panic_guard");
    let p = dir.join("transport_kpm.csv");
    let csv =
        "field_v_cm,mu_hole,mu_electron\n100.0,NaN,0.0042\n200.0,0.0018,inf\n300.0,0.0021,0.0048\n";
    fs::write(&p, csv).expect("write csv");

    let data = parse_csv_as_xvg(&p, 500).expect("parse csv without panic");
    assert_eq!(data.x_label, "E¹ᐟ² ((V cm⁻¹)¹ᐟ²)");
    assert_eq!(data.y_label, "μ (cm² V⁻¹ s⁻¹)");
    assert_eq!(data.series.len(), 2);
    assert_eq!(data.series[0].label, "μ (hole)");
    assert_eq!(data.series[1].label, "μ (electron)");
    assert_eq!(
        data.series[0].points,
        vec![[200.0, 0.0018], [300.0, 0.0021]]
    );
    assert_eq!(
        data.series[1].points,
        vec![[100.0, 0.0042], [300.0, 0.0048]]
    );
}

#[test]
fn csv_ecofig_typographic_labels_and_downsampling_cap() {
    assert_eq!(format_scientific_axis_label("g_r_PM6_BTP"), "g(r) PM6–BTP");
    assert_eq!(format_scientific_axis_label("herman_p2"), "Herman P₂");
    assert_eq!(format_scientific_axis_label("delta_e_tot"), "ΔE (kJ mol⁻¹)");

    let dir = TempDirGuard::new("csv_cap");
    let p = dir.join("rdf_pi_pi.csv");
    let mut csv = String::from("r_nm,g_r\n");
    for i in 0..275 {
        csv.push_str(&format!(
            "{:.3},{:.4}\n",
            i as f64 * 0.01,
            1.0 + i as f64 * 0.001
        ));
    }
    fs::write(&p, csv).expect("write rdf csv");

    let data = parse_xvg_file(&p, 100).expect("parse rdf csv");
    assert_eq!(data.x_label, "r (nm)");
    assert_eq!(data.y_label, "g(r)");
    let pts = &data.series[0].points;
    assert!(pts.len() <= 100);
    assert_eq!(pts.first().copied(), Some([0.0, 1.0]));
    assert!((pts.last().expect("last point")[0] - 2.74).abs() < 1e-9);
}

#[test]
fn edr_v1_legacy_single_precision_header_and_frame_decode() {
    let dir = TempDirGuard::new("edr_v1_legacy");
    let p = dir.join("legacy_v1.edr");
    let mut w = Vec::new();
    // v1 header: positive magic == nre (1), followed by name only (no unit string)
    w.extend_from_slice(&1i32.to_be_bytes());
    push_xdr_string(&mut w, "Potential");
    // v1 frame 0: first_real = time_ps (> -1e10), step (i32), fr_nre, ndisre, nblock, e_size, dum1, dum2
    w.extend_from_slice(&5.0f32.to_be_bytes());
    w.extend_from_slice(&2500i32.to_be_bytes());
    w.extend_from_slice(&1i32.to_be_bytes()); // fr_nre
    w.extend_from_slice(&0i32.to_be_bytes()); // ndisre
    w.extend_from_slice(&0i32.to_be_bytes()); // nblock
    w.extend_from_slice(&(16i32).to_be_bytes()); // e_size = 1 * 4 * 4
    w.extend_from_slice(&0i32.to_be_bytes());
    w.extend_from_slice(&0i32.to_be_bytes());
    // v1 always stores 4 reals per term (e, eav, esum, e2sum)
    w.extend_from_slice(&(-9876.5f32).to_be_bytes());
    w.extend_from_slice(&0.0f32.to_be_bytes());
    w.extend_from_slice(&0.0f32.to_be_bytes());
    w.extend_from_slice(&0.0f32.to_be_bytes());
    fs::write(&p, &w).expect("write v1 edr");

    let (summary, xvg) = parse_edr_with_summary(&p, 200).expect("parse v1 edr");
    assert_eq!(summary.file_version, 1);
    assert!(!summary.double_precision);
    assert_eq!(summary.total_frames, 1);
    assert_eq!(summary.terms[0].name, "Potential");
    assert_eq!(summary.terms[0].unit, "kJ/mol");
    assert!((xvg.series[0].points[0][0] - 5.0).abs() < 1e-5);
    assert!((xvg.series[0].points[0][1] - (-9876.5)).abs() < 1e-1);
}

#[test]
fn edr_auxiliary_zero_nre_histogram_frame_skipped_without_corrupting_stats() {
    let dir = TempDirGuard::new("edr_aux_frame");
    let p = dir.join("aux_hist.edr");
    let mut w = Vec::new();
    // v5 header with 1 term
    w.extend_from_slice(&(-55555i32).to_be_bytes());
    w.extend_from_slice(&5i32.to_be_bytes());
    w.extend_from_slice(&1i32.to_be_bytes());
    push_xdr_string(&mut w, "Temperature");
    push_xdr_string(&mut w, "K");

    // Frame 0: auxiliary histogram frame with fr_nre = 0 and 1 Int subblock (2 i32s)
    w.extend_from_slice(&(-2.0e10f32).to_be_bytes());
    w.extend_from_slice(&(-7777777i32).to_be_bytes());
    w.extend_from_slice(&5i32.to_be_bytes());
    w.extend_from_slice(&0.5f64.to_be_bytes());
    w.extend_from_slice(&250i64.to_be_bytes());
    w.extend_from_slice(&0i32.to_be_bytes());
    w.extend_from_slice(&1i64.to_be_bytes());
    w.extend_from_slice(&0.002f64.to_be_bytes());
    w.extend_from_slice(&0i32.to_be_bytes()); // fr_nre = 0
    w.extend_from_slice(&0i32.to_be_bytes());
    w.extend_from_slice(&1i32.to_be_bytes()); // nblock = 1
    w.extend_from_slice(&2i32.to_be_bytes()); // block_id
    w.extend_from_slice(&1i32.to_be_bytes()); // nsub = 1
    w.extend_from_slice(&2i32.to_be_bytes()); // typenr = 2 (i32)
    w.extend_from_slice(&2i32.to_be_bytes()); // nr = 2
    w.extend_from_slice(&0i32.to_be_bytes()); // e_size = 0
    w.extend_from_slice(&0i32.to_be_bytes());
    w.extend_from_slice(&0i32.to_be_bytes());
    w.extend_from_slice(&42i32.to_be_bytes());
    w.extend_from_slice(&99i32.to_be_bytes());

    // Frame 1: real thermodynamic scalar frame
    w.extend_from_slice(&(-2.0e10f32).to_be_bytes());
    w.extend_from_slice(&(-7777777i32).to_be_bytes());
    w.extend_from_slice(&5i32.to_be_bytes());
    w.extend_from_slice(&10.0f64.to_be_bytes());
    w.extend_from_slice(&5000i64.to_be_bytes());
    w.extend_from_slice(&0i32.to_be_bytes());
    w.extend_from_slice(&1i64.to_be_bytes());
    w.extend_from_slice(&0.002f64.to_be_bytes());
    w.extend_from_slice(&1i32.to_be_bytes()); // fr_nre = 1
    w.extend_from_slice(&0i32.to_be_bytes());
    w.extend_from_slice(&0i32.to_be_bytes()); // nblock = 0
    w.extend_from_slice(&16i32.to_be_bytes()); // e_size = 16
    w.extend_from_slice(&0i32.to_be_bytes());
    w.extend_from_slice(&0i32.to_be_bytes());
    w.extend_from_slice(&300.75f32.to_be_bytes());
    fs::write(&p, &w).expect("write aux edr");

    let (summary, xvg) = parse_edr_with_summary(&p, 200).expect("parse aux edr");
    assert_eq!(summary.total_frames, 1);
    assert!((summary.start_time_ps - 10.0).abs() < 1e-6);
    assert!((summary.end_time_ps - 10.0).abs() < 1e-6);
    assert_eq!(xvg.series.len(), 1);
    assert!((xvg.series[0].points[0][1] - 300.75).abs() < 1e-2);
}

#[test]
fn edr_nan_and_inf_energy_values_filtered_cleanly_while_finite_terms_kept() {
    let dir = TempDirGuard::new("edr_nan_filter");
    let p = dir.join("nan_vals.edr");
    let terms = [("Potential", "kJ/mol"), ("Temperature", "K")];
    let f0 = [f32::NAN, 300.0f32];
    let f1 = [-1200.0f32, f32::INFINITY];
    write_enx_v5_edr(&p, &terms, &[(0.0, 0, &f0), (2.0, 1000, &f1)]).expect("write nan edr");

    let (summary, xvg) = parse_edr_with_summary(&p, 200).expect("parse nan edr");
    assert_eq!(summary.total_frames, 2);
    assert_eq!(xvg.series.len(), 2);
    assert_eq!(xvg.series[0].points.len(), 1);
    assert!((xvg.series[0].points[0][0] - 2.0).abs() < 1e-6);
    assert_eq!(xvg.series[1].points.len(), 1);
    assert!((xvg.series[1].points[0][0] - 0.0).abs() < 1e-6);
}

#[test]
fn edr_writer_rejects_excessive_terms_and_mismatched_frame_widths() {
    let dir = TempDirGuard::new("edr_writer_bounds");
    let p = dir.join("bounds.edr");

    let too_many_terms: Vec<(&str, &str)> = vec![("E", "kJ/mol"); 513];
    let row = vec![0.0f32; 513];
    assert!(write_enx_v5_edr(&p, &too_many_terms, &[(0.0, 0, row.as_slice())]).is_err());

    let terms = [("Potential", "kJ/mol"), ("Temperature", "K")];
    let bad_row = [1.0f32];
    assert!(write_enx_v5_edr(&p, &terms, &[(0.0, 0, &bad_row)]).is_err());
    assert!(!Path::new(&p).exists() || fs::metadata(&p).map(|m| m.len()).unwrap_or(0) == 0);
}

#[test]
fn edr_downsampling_preserves_exact_end_time_point_within_budget() {
    let dir = TempDirGuard::new("edr_end_point");
    let p = dir.join("long.edr");
    let terms = [("Potential", "kJ/mol")];
    let raw_vals: Vec<[f32; 1]> = (0..333).map(|i| [-1000.0 - i as f32]).collect();
    let frames: Vec<(f64, i64, &[f32])> = raw_vals
        .iter()
        .enumerate()
        .map(|(i, v)| (i as f64 * 1.5, i as i64 * 750, v.as_slice()))
        .collect();
    write_enx_v5_edr(&p, &terms, &frames).expect("write long edr");

    let (summary, xvg) = parse_edr_with_summary(&p, 100).expect("parse long edr");
    assert_eq!(summary.total_frames, 333);
    let pts = &xvg.series[0].points;
    assert!(pts.len() <= 100);
    assert!((pts.first().expect("first")[0] - 0.0).abs() < 1e-6);
    assert!((pts.last().expect("last")[0] - 498.0).abs() < 1e-6);
    assert!((pts.last().expect("last")[1] - (-1332.0)).abs() < 1e-2);
}
