//! Hardening integration test matrix for gmx-core critical parsers & RPC surface:
//! - EDR binary XDR reader/writer (`gmx_core::edr`)
//! - Topology preprocessor & preflight linter (`gmx_core::topology_lint`)
//! - DMTJ variable-atom trajectory decoder/writer (`gmx_core::dmtj`)
//! - Unified Studio RPC dispatcher (`gmx_core::rpc`)

use std::fs::{self, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use gmx_core::dmtj::{
    read_dmtj_frame_angstrom, scan_dmtj_index, write_dmtj_v2_trajectory, DMTJ_FORMAT_V1,
    DMTJ_FORMAT_V2_QUANT16, DMTJ_MAGIC,
};
use gmx_core::edr::{
    inspect_edr_summary, parse_edr_file, parse_edr_with_summary, write_enx_v5_edr,
};
use gmx_core::rpc::{dispatch_studio_rpc, StudioRpcState};
use gmx_core::topology_lint::{audit_topology_preflight, audit_topology_preflight_with_includes};
use serde_json::json;

static TMP_SEQ: AtomicU64 = AtomicU64::new(1);

struct TestTempDir {
    path: PathBuf,
}

impl TestTempDir {
    fn new(tag: &str) -> Self {
        let id = TMP_SEQ.fetch_add(1, Ordering::Relaxed);
        let path = std::env::temp_dir().join(format!(
            "dynamol_studio_hardening_{}_{}_{}",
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

    fn path(&self) -> &Path {
        &self.path
    }
}

impl Drop for TestTempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.path);
    }
}

// ============================================================================
// 1. EDR XDR Parser & Writer Hardening Matrix
// ============================================================================

#[test]
fn edr_roundtrip_single_frame_exact_values() {
    let dir = TestTempDir::new("edr_single");
    let edr_path = dir.join("single.edr");
    let terms = [("Potential", "kJ/mol"), ("Temperature", "K")];
    let v0 = [-1234.5f32, 300.25f32];
    write_enx_v5_edr(&edr_path, &terms, &[(0.0, 0, &v0)]).expect("write edr");

    let (summary, xvg) = parse_edr_with_summary(&edr_path, 500).expect("parse edr");
    assert_eq!(summary.file_version, 5);
    assert!(!summary.double_precision);
    assert_eq!(summary.total_frames, 1);
    assert_eq!(summary.terms.len(), 2);
    assert_eq!(summary.terms[0].name, "Potential");
    assert_eq!(summary.terms[0].unit, "kJ/mol");
    assert_eq!(summary.terms[1].name, "Temperature");
    assert_eq!(summary.terms[1].unit, "K");
    assert_eq!(xvg.series.len(), 2);
    assert!((xvg.series[0].points[0][1] - (-1234.5)).abs() < 1e-2);
    assert!((xvg.series[1].points[0][1] - 300.25).abs() < 1e-2);
}

#[test]
fn edr_roundtrip_multi_frame_downsampling_respects_budget() {
    let dir = TestTempDir::new("edr_downsample");
    let edr_path = dir.join("multi.edr");
    let terms = [("Total Energy", "kJ/mol"), ("Pressure", "bar")];
    let raw_vals: Vec<[f32; 2]> = (0..250)
        .map(|i| [-5000.0 + i as f32 * 2.5, 1.0 + (i as f32) * 0.01])
        .collect();
    let frames: Vec<(f64, i64, &[f32])> = raw_vals
        .iter()
        .enumerate()
        .map(|(i, v)| (i as f64 * 2.0, (i as i64) * 1000, v.as_slice()))
        .collect();
    write_enx_v5_edr(&edr_path, &terms, &frames).expect("write multi edr");

    let (summary, xvg) = parse_edr_with_summary(&edr_path, 120).expect("parse downsampled");
    assert_eq!(summary.total_frames, 250);
    assert!((summary.start_time_ps - 0.0).abs() < 1e-6);
    assert!((summary.end_time_ps - 498.0).abs() < 1e-6);
    assert!(xvg.series[0].points.len() <= 130);
    assert!(xvg.series[0].points.len() >= 60);
}

#[test]
fn edr_inspect_summary_matches_full_parse() {
    let dir = TestTempDir::new("edr_summary");
    let edr_path = dir.join("sum.edr");
    let terms = [("Kinetic En.", "kJ/mol"), ("Density", "kg/m^3")];
    let v0 = [420.0f32, 1020.5f32];
    let v1 = [430.0f32, 1022.0f32];
    write_enx_v5_edr(&edr_path, &terms, &[(10.0, 5000, &v0), (20.0, 10000, &v1)])
        .expect("write edr");

    let summary = inspect_edr_summary(&edr_path).expect("inspect summary");
    assert_eq!(summary.total_frames, 2);
    assert!((summary.start_time_ps - 10.0).abs() < 1e-6);
    assert!((summary.end_time_ps - 20.0).abs() < 1e-6);

    let xvg = parse_edr_file(&edr_path, 100).expect("parse_edr_file");
    assert_eq!(xvg.series.len(), 2);
}

#[test]
fn edr_rejects_empty_terms_or_frames_on_write() {
    let dir = TestTempDir::new("edr_empty_write");
    let edr_path = dir.join("empty.edr");
    let v0 = [1.0f32];
    assert!(write_enx_v5_edr(&edr_path, &[], &[(0.0, 0, &v0)]).is_err());
    assert!(write_enx_v5_edr(&edr_path, &[("Potential", "kJ/mol")], &[]).is_err());
}

#[test]
fn edr_rejects_missing_file() {
    let dir = TestTempDir::new("edr_missing");
    let missing = dir.join("does_not_exist.edr");
    assert!(inspect_edr_summary(&missing).is_err());
    assert!(parse_edr_file(&missing, 100).is_err());
}

#[test]
fn edr_rejects_empty_file_eof() {
    let dir = TestTempDir::new("edr_eof");
    let p = dir.join("zero.edr");
    fs::write(&p, b"").expect("write zero");
    assert!(inspect_edr_summary(&p).is_err());
}

#[test]
fn edr_rejects_invalid_magic_header() {
    let dir = TestTempDir::new("edr_bad_magic");
    let p = dir.join("bad_magic.edr");
    let mut bytes = Vec::new();
    bytes.extend_from_slice(&12345i32.to_be_bytes());
    bytes.extend_from_slice(&5i32.to_be_bytes());
    bytes.extend_from_slice(&1i32.to_be_bytes());
    fs::write(&p, &bytes).expect("write bad magic");
    assert!(inspect_edr_summary(&p).is_err());
}

#[test]
fn edr_rejects_unsupported_future_version() {
    let dir = TestTempDir::new("edr_bad_ver");
    let p = dir.join("v99.edr");
    let mut bytes = Vec::new();
    bytes.extend_from_slice(&(-55555i32).to_be_bytes());
    bytes.extend_from_slice(&99i32.to_be_bytes());
    bytes.extend_from_slice(&1i32.to_be_bytes());
    fs::write(&p, &bytes).expect("write v99");
    assert!(inspect_edr_summary(&p).is_err());
}

#[test]
fn edr_rejects_excessive_term_count_dos_guard() {
    let dir = TestTempDir::new("edr_dos_nre");
    let p = dir.join("huge_nre.edr");
    let mut bytes = Vec::new();
    bytes.extend_from_slice(&(-55555i32).to_be_bytes());
    bytes.extend_from_slice(&5i32.to_be_bytes());
    bytes.extend_from_slice(&999_999i32.to_be_bytes());
    fs::write(&p, &bytes).expect("write huge nre");
    assert!(inspect_edr_summary(&p).is_err());
}

#[test]
fn edr_handles_truncated_trailing_frame_gracefully() {
    let dir = TestTempDir::new("edr_trunc");
    let p = dir.join("trunc.edr");
    let terms = [("Potential", "kJ/mol")];
    let v0 = [-100.0f32];
    let v1 = [-200.0f32];
    write_enx_v5_edr(&p, &terms, &[(0.0, 0, &v0), (1.0, 500, &v1)]).expect("write");

    let mut raw = fs::read(&p).expect("read");
    raw.truncate(raw.len().saturating_sub(10));
    fs::write(&p, &raw).expect("write truncated");

    let res = parse_edr_with_summary(&p, 100);
    if let Ok((summary, _)) = res {
        assert!(summary.total_frames >= 1);
    }
}

// ============================================================================
// 2. Topology Preprocessor & Preflight Linter Matrix
// ============================================================================

#[test]
fn topology_lint_neutral_single_molecule_passes() {
    let dir = TestTempDir::new("top_neutral");
    let top = dir.join("topol.top");
    fs::write(
        &top,
        r#"[ defaults ]
1 2 yes 0.5 0.8333

[ atomtypes ]
OW 15.9994 0.0 A 0.316557 0.650194
HW 1.00800 0.0 A 0.0 0.0

[ moleculetype ]
SOL 3

[ atoms ]
1 OW 1 SOL OW 1 -0.8476 15.9994
2 HW 1 SOL HW1 1 0.4238 1.0080
3 HW 1 SOL HW2 1 0.4238 1.0080

[ system ]
Pure water

[ molecules ]
SOL 2
"#,
    )
    .expect("write top");

    let report = audit_topology_preflight(&top, None, &[]).expect("audit");
    assert!(report.passed);
    assert!(report.directive_order_ok);
    assert_eq!(report.defined_atomtypes_count, 2);
    assert_eq!(report.total_topology_atoms, 6);
    assert!(report.is_charge_neutral);
    assert!(report.net_charge_e.abs() < 1e-6);
    assert!(report.counter_ion_hint.is_none());
}

#[test]
fn topology_lint_detects_nonzero_charge_and_emits_genion_hint() {
    let dir = TestTempDir::new("top_charge");
    let top = dir.join("charged.top");
    fs::write(
        &top,
        r#"[ atomtypes ]
CA 12.011 0.0 A 0.34 0.36

[ moleculetype ]
CAT 3

[ atoms ]
1 CA 1 CAT C1 1 1.000 12.011

[ system ]
Cation

[ molecules ]
CAT 3
"#,
    )
    .expect("write top");

    let report = audit_topology_preflight(&top, None, &[]).expect("audit");
    assert!(!report.is_charge_neutral);
    assert!((report.net_charge_e - 3.0).abs() < 1e-6);
    let hint = report.counter_ion_hint.expect("counter ion hint");
    assert!(hint.contains("CL") || hint.contains("nn") || hint.contains("genion"));
}

#[test]
fn topology_lint_detects_directive_order_violation() {
    let dir = TestTempDir::new("top_order");
    let top = dir.join("bad_order.top");
    fs::write(
        &top,
        r#"[ moleculetype ]
MOL 3
[ atoms ]
1 CA 1 MOL C1 1 0.0 12.011

[ atomtypes ]
CA 12.011 0.0 A 0.34 0.36

[ system ]
Bad order

[ molecules ]
MOL 1
"#,
    )
    .expect("write top");

    let report = audit_topology_preflight(&top, None, &[]).expect("audit");
    assert!(!report.directive_order_ok);
    assert!(!report.passed);
}

#[test]
fn topology_lint_handles_ifdef_ifndef_else_and_define() {
    let dir = TestTempDir::new("top_macros");
    let top = dir.join("macros.top");
    fs::write(
        &top,
        r#"[ atomtypes ]
C1 12.011 0.0 A 0.34 0.36

[ moleculetype ]
LIG 3
[ atoms ]
#ifdef EXTRA_ATOM
1 C1 1 LIG C1 1 0.0 12.011
2 C1 1 LIG C2 1 0.0 12.011
#else
1 C1 1 LIG C1 1 0.0 12.011
#endif

[ system ]
Macro test

[ molecules ]
LIG 2
"#,
    )
    .expect("write top");

    let r_without = audit_topology_preflight(&top, None, &[]).expect("without define");
    assert_eq!(r_without.total_topology_atoms, 2);

    let r_with =
        audit_topology_preflight(&top, None, &["EXTRA_ATOM".to_string()]).expect("with define");
    assert_eq!(r_with.total_topology_atoms, 4);
}

#[test]
fn topology_lint_resolves_local_and_custom_include_dirs() {
    let dir = TestTempDir::new("top_includes");
    let inc_dir = dir.join("itps");
    fs::create_dir_all(&inc_dir).expect("mkdir");
    fs::write(
        inc_dir.join("donor.itp"),
        r#"[ moleculetype ]
DONOR 3
[ atoms ]
1 C1 1 DON C1 1 0.0 12.011
2 C1 1 DON C2 1 0.0 12.011
"#,
    )
    .expect("write itp");

    let top = dir.join("system.top");
    fs::write(
        &top,
        r#"[ atomtypes ]
C1 12.011 0.0 A 0.34 0.36
#include "donor.itp"
[ system ]
Custom include
[ molecules ]
DONOR 3
"#,
    )
    .expect("write top");

    let report = audit_topology_preflight_with_includes(&top, None, &[], &[inc_dir])
        .expect("audit with include dir");
    assert!(report.passed);
    assert_eq!(report.total_topology_atoms, 6);
    assert!(report.missing_local_includes.is_empty());
    assert!(
        !report.resolved_local_includes.is_empty()
            || !report.external_forcefield_includes.is_empty()
    );
}

#[test]
fn topology_lint_detects_missing_local_include_and_undefined_molecule() {
    let dir = TestTempDir::new("top_missing_inc");
    let top = dir.join("broken.top");
    fs::write(
        &top,
        r#"[ atomtypes ]
C1 12.011 0.0 A 0.34 0.36
#include "nonexistent_ligand.itp"
[ system ]
Missing include
[ molecules ]
GHOST_MOL 1
"#,
    )
    .expect("write top");

    let report = audit_topology_preflight(&top, None, &[]).expect("audit");
    assert!(!report.passed);
    assert_eq!(report.missing_local_includes.len(), 1);
    assert!(report
        .undefined_molecules
        .contains(&"GHOST_MOL".to_string()));
}

#[test]
fn topology_lint_guards_against_circular_includes() {
    let dir = TestTempDir::new("top_circular");
    let a = dir.join("a.itp");
    let b = dir.join("b.itp");
    fs::write(&a, "#include \"b.itp\"\n").expect("write a");
    fs::write(&b, "#include \"a.itp\"\n").expect("write b");

    let top = dir.join("loop.top");
    fs::write(
        &top,
        r#"[ atomtypes ]
C1 12.011 0.0 A 0.34 0.36
#include "a.itp"
[ moleculetype ]
M 3
[ atoms ]
1 C1 1 M C1 1 0.0 12.011
[ system ]
Loop
[ molecules ]
M 1
"#,
    )
    .expect("write top");

    let res = audit_topology_preflight(&top, None, &[]);
    assert!(res.is_err(), "circular #include must be rejected cleanly");
}

#[test]
fn topology_lint_checks_gro_atom_count_match_and_mismatch() {
    let dir = TestTempDir::new("top_gro_parity");
    let top = dir.join("sys.top");
    fs::write(
        &top,
        r#"[ atomtypes ]
C1 12.011 0.0 A 0.34 0.36
[ moleculetype ]
M 3
[ atoms ]
1 C1 1 M C1 1 0.0 12.011
2 C1 1 M C2 1 0.0 12.011
[ system ]
Parity
[ molecules ]
M 1
"#,
    )
    .expect("write top");

    let gro_ok = dir.join("ok.gro");
    fs::write(
        &gro_ok,
        "Parity OK\n2\n    1M       C1    1   0.100   0.200   0.300\n    1M       C2    2   0.200   0.200   0.300\n   2.00000   2.00000   2.00000\n",
    )
    .expect("write gro ok");

    let gro_bad = dir.join("bad.gro");
    fs::write(
        &gro_bad,
        "Parity Bad\n1\n    1M       C1    1   0.100   0.200   0.300\n   2.00000   2.00000   2.00000\n",
    )
    .expect("write gro bad");

    let r_ok = audit_topology_preflight(&top, Some(&gro_ok), &[]).expect("ok");
    assert_eq!(r_ok.structure_atoms, Some(2));
    assert_eq!(r_ok.atom_count_matched, Some(true));
    assert!(r_ok.passed);

    let r_bad = audit_topology_preflight(&top, Some(&gro_bad), &[]).expect("bad");
    assert_eq!(r_bad.structure_atoms, Some(1));
    assert_eq!(r_bad.atom_count_matched, Some(false));
    assert!(!r_bad.passed);
}

#[test]
fn topology_lint_classifies_system_forcefield_includes_as_external() {
    let dir = TestTempDir::new("top_ext_ff");
    let top = dir.join("ext.top");
    fs::write(
        &top,
        r#"#include "amber99sb-ildn.ff/forcefield.itp"
#include "tip3p.itp"
[ atomtypes ]
C1 12.011 0.0 A 0.34 0.36
[ moleculetype ]
M 3
[ atoms ]
1 C1 1 M C1 1 0.0 12.011
[ system ]
Ext FF
[ molecules ]
M 1
"#,
    )
    .expect("write top");

    let report = audit_topology_preflight(&top, None, &[]).expect("audit");
    assert_eq!(report.external_forcefield_includes.len(), 2);
    assert!(report.missing_local_includes.is_empty());
}

// ============================================================================
// 3. DMTJ Variable-Atom Trajectory Matrix
// ============================================================================

#[test]
fn dmtj_v2_variable_atom_evaporation_roundtrip() {
    let dir = TestTempDir::new("dmtj_var");
    let path = dir.join("evap.dmtj");
    let cell = [5.0f64, 5.0, 10.0, 90.0, 90.0, 90.0];
    let f0 = [[0.1f32, 0.2, 0.3], [1.0, 1.5, 2.0], [2.5, 3.0, 4.0]];
    let f1 = [[0.2f32, 0.3, 0.4], [1.1, 1.6, 2.1]];

    write_dmtj_v2_trajectory(&path, &[(1, 0, 0.0, cell, &f0), (2, 1000, 2.0, cell, &f1)])
        .expect("write dmtj v2");

    let idx = scan_dmtj_index(&path).expect("scan dmtj");
    assert_eq!(idx.version, DMTJ_FORMAT_V2_QUANT16);
    assert_eq!(idx.initial_atoms, 3);
    assert_eq!(idx.min_atoms, 2);
    assert_eq!(idx.max_atoms, 3);
    assert!(idx.has_variable_atoms);
    assert_eq!(idx.frames.len(), 2);

    let mut file = File::open(&path).expect("open");
    let dec0 = read_dmtj_frame_angstrom(&mut file, idx.version, &idx.frames[0], &[0, 1, 2])
        .expect("decode f0");
    assert_eq!(dec0.atom_count, 3);
    assert_eq!(dec0.coords_a.len(), 9);
    assert!((dec0.coords_a[0] - 1.0).abs() < 0.05);

    let dec1 = read_dmtj_frame_angstrom(&mut file, idx.version, &idx.frames[1], &[1])
        .expect("decode f1 subset");
    assert_eq!(dec1.atom_count, 1);
    assert_eq!(dec1.coords_a.len(), 3);
    assert!((dec1.coords_a[0] - 11.0).abs() < 0.05);

    let empty = read_dmtj_frame_angstrom(&mut file, idx.version, &idx.frames[0], &[])
        .expect("empty selection");
    assert_eq!(empty.atom_count, 0);
}

#[test]
fn dmtj_v1_f32_decode_exact_angstrom() {
    let dir = TestTempDir::new("dmtj_v1");
    let path = dir.join("v1.dmtj");
    let mut w = File::create(&path).expect("create");
    w.write_all(DMTJ_MAGIC).expect("magic");
    w.write_all(&DMTJ_FORMAT_V1.to_le_bytes()).expect("ver");
    w.write_all(&1u64.to_le_bytes()).expect("topo");
    w.write_all(&50u64.to_le_bytes()).expect("step");
    w.write_all(&1.5f64.to_le_bytes()).expect("time");
    let cell = [3.0f64, 3.0, 3.0, 90.0, 90.0, 90.0];
    for c in cell {
        w.write_all(&c.to_le_bytes()).expect("cell");
    }
    w.write_all(&2u32.to_le_bytes()).expect("natoms");
    for val in [0.5f32, 1.0, 1.5, 2.0, 2.5, 3.0] {
        w.write_all(&val.to_le_bytes()).expect("coord");
    }
    drop(w);

    let idx = scan_dmtj_index(&path).expect("scan v1");
    assert_eq!(idx.version, DMTJ_FORMAT_V1);
    assert_eq!(idx.frames.len(), 1);
    assert!(!idx.has_variable_atoms);

    let mut f = File::open(&path).expect("open");
    let dec =
        read_dmtj_frame_angstrom(&mut f, idx.version, &idx.frames[0], &[0, 1]).expect("decode");
    assert_eq!(dec.step, 50);
    assert!((dec.time_ps - 1.5).abs() < 1e-5);
    assert_eq!(dec.atom_count, 2);
    assert!((dec.coords_a[0] - 5.0).abs() < 1e-4);
    assert!((dec.coords_a[5] - 30.0).abs() < 1e-4);
}

#[test]
fn dmtj_rejects_too_small_or_bad_magic_or_bad_version() {
    let dir = TestTempDir::new("dmtj_invalid");

    let small = dir.join("small.dmtj");
    fs::write(&small, b"DMTJ\x02\x00\x00\x00").expect("write small");
    assert!(scan_dmtj_index(&small).is_err());

    let bad_magic = dir.join("bad_magic.dmtj");
    let mut b = vec![0u8; 120];
    b[0..4].copy_from_slice(b"NOPE");
    fs::write(&bad_magic, &b).expect("write bad magic");
    assert!(scan_dmtj_index(&bad_magic).is_err());

    let bad_ver = dir.join("bad_ver.dmtj");
    let mut bv = vec![0u8; 120];
    bv[0..4].copy_from_slice(DMTJ_MAGIC);
    bv[4..8].copy_from_slice(&99u32.to_le_bytes());
    fs::write(&bad_ver, &bv).expect("write bad ver");
    assert!(scan_dmtj_index(&bad_ver).is_err());
}

#[test]
fn dmtj_rejects_nan_timestamp_frame() {
    let dir = TestTempDir::new("dmtj_nan");
    let path = dir.join("nan.dmtj");
    let cell = [2.0f64, 2.0, 2.0, 90.0, 90.0, 90.0];
    let atoms = [[0.1f32, 0.1, 0.1]];
    write_dmtj_v2_trajectory(&path, &[(1, 0, f64::NAN, cell, &atoms)]).expect("write nan");

    let idx = scan_dmtj_index(&path);
    match idx {
        Err(_) => {}
        Ok(summary) => {
            let mut f = File::open(&path).expect("open");
            assert!(
                read_dmtj_frame_angstrom(&mut f, summary.version, &summary.frames[0], &[0])
                    .is_err()
            );
        }
    }
}

#[test]
fn dmtj_handles_out_of_range_selection_indices_safely() {
    let dir = TestTempDir::new("dmtj_sel");
    let path = dir.join("sel.dmtj");
    let cell = [4.0f64, 4.0, 4.0, 90.0, 90.0, 90.0];
    let atoms = [[0.5f32, 0.5, 0.5], [1.0, 1.0, 1.0]];
    write_dmtj_v2_trajectory(&path, &[(1, 0, 0.0, cell, &atoms)]).expect("write");

    let idx = scan_dmtj_index(&path).expect("scan");
    let mut f = File::open(&path).expect("open");
    let dec = read_dmtj_frame_angstrom(&mut f, idx.version, &idx.frames[0], &[0, 99])
        .expect("decode filtered");
    assert_eq!(dec.atom_count, 1);
    assert_eq!(dec.coords_a.len(), 3);
}

// ============================================================================
// 4. Unified Studio RPC Dispatcher Matrix
// ============================================================================

#[tokio::test]
async fn rpc_rejects_unknown_command() {
    let state = StudioRpcState::default();
    let res = dispatch_studio_rpc(&state, "nonexistent_magic_cmd", &json!({})).await;
    assert!(res.is_err());
}

#[tokio::test]
async fn rpc_list_jobs_and_missing_job_status() {
    let state = StudioRpcState::default();
    let list = dispatch_studio_rpc(&state, "list_jobs", &json!({}))
        .await
        .expect("list_jobs");
    assert!(list.is_array());

    let missing =
        dispatch_studio_rpc(&state, "job_status", &json!({ "id": "job-missing-999" })).await;
    assert!(missing.is_err());
}

#[tokio::test]
async fn rpc_list_opv_workflow_templates_nonempty() {
    let state = StudioRpcState::default();
    let templates = dispatch_studio_rpc(&state, "list_opv_workflow_templates_cmd", &json!({}))
        .await
        .expect("templates");
    let arr = templates.as_array().expect("array");
    assert!(!arr.is_empty());
}

#[tokio::test]
async fn rpc_seed_demo_workspace_and_inspect_roundtrip() {
    let dir = TestTempDir::new("rpc_demo");
    let state = StudioRpcState::default();
    let base = dir.path().to_string_lossy().to_string();

    let seeded = dispatch_studio_rpc(
        &state,
        "seed_demo_workspace_cmd",
        &json!({ "baseDir": base }),
    )
    .await
    .expect("seed demo");
    let ws_dir = seeded["demo_dir"].as_str().expect("demo_dir");
    assert!(Path::new(ws_dir).is_dir());

    let overview = dispatch_studio_rpc(
        &state,
        "inspect_workspace",
        &json!({ "workspaceDir": ws_dir }),
    )
    .await
    .expect("inspect workspace");
    assert!(overview["gro_files"]
        .as_array()
        .is_some_and(|a| !a.is_empty()));
}

#[tokio::test]
async fn rpc_write_read_and_rollback_file_roundtrip() {
    let dir = TestTempDir::new("rpc_io");
    let state = StudioRpcState::default();
    let target = dir.join("notes.mdp");
    let target_str = target.to_string_lossy().to_string();

    dispatch_studio_rpc(
        &state,
        "write_file_cmd",
        &json!({ "path": target_str, "content": "integrator = md\n" }),
    )
    .await
    .expect("first write");

    dispatch_studio_rpc(
        &state,
        "write_file_cmd",
        &json!({ "path": target_str, "content": "integrator = steep\n" }),
    )
    .await
    .expect("second write");

    let read_val = dispatch_studio_rpc(&state, "read_file_cmd", &json!({ "path": target_str }))
        .await
        .expect("read");
    assert_eq!(read_val.as_str(), Some("integrator = steep\n"));

    dispatch_studio_rpc(
        &state,
        "rollback_backup_cmd",
        &json!({ "path": target_str }),
    )
    .await
    .expect("rollback");
    let rolled = dispatch_studio_rpc(&state, "read_file_cmd", &json!({ "path": target_str }))
        .await
        .expect("read rolled");
    assert_eq!(rolled.as_str(), Some("integrator = md\n"));
}

#[tokio::test]
async fn rpc_blocks_path_traversal_on_read_and_write() {
    let state = StudioRpcState::default();
    let evil = "../../etc/passwd";
    assert!(
        dispatch_studio_rpc(&state, "read_file_cmd", &json!({ "path": evil }))
            .await
            .is_err()
    );
    assert!(dispatch_studio_rpc(
        &state,
        "write_file_cmd",
        &json!({ "path": evil, "content": "nope" })
    )
    .await
    .is_err());
}

#[tokio::test]
async fn rpc_validate_ai_endpoint_rejects_non_http_and_ssrf() {
    let state = StudioRpcState::default();
    let bad_scheme = dispatch_studio_rpc(
        &state,
        "validate_ai_endpoint_cmd",
        &json!({ "endpointUrl": "file:///etc/passwd" }),
    )
    .await;
    assert!(bad_scheme.is_err());

    let bad_ssrf = dispatch_studio_rpc(
        &state,
        "validate_ai_endpoint_cmd",
        &json!({ "endpointUrl": "http://169.254.169.254/latest/meta-data" }),
    )
    .await;
    assert!(bad_ssrf.is_err());
}

#[tokio::test]
async fn rpc_build_mdp_and_lint_roundtrip() {
    let state = StudioRpcState::default();
    let mdp_val = dispatch_studio_rpc(
        &state,
        "build_mdp_file_cmd",
        &json!({
            "kind": "nvt",
            "nsteps": 50000,
            "dt": 0.002,
            "temperature": 300.0
        }),
    )
    .await
    .expect("build mdp");
    let mdp_text = mdp_val.as_str().expect("mdp string");
    assert!(mdp_text.contains("integrator"));

    let audit = dispatch_studio_rpc(
        &state,
        "lint_and_tune_mdp_cmd",
        &json!({ "mdpText": mdp_text }),
    )
    .await
    .expect("lint mdp");
    assert!(audit.is_object());
}

#[tokio::test]
async fn rpc_get_mcp_client_config_returns_valid_json_string() {
    let state = StudioRpcState::default();
    let cfg = dispatch_studio_rpc(
        &state,
        "get_mcp_client_config_cmd",
        &json!({ "client": "claude", "workDir": "." }),
    )
    .await
    .expect("mcp config");
    let text = cfg.as_str().expect("config string");
    assert!(text.contains("gmx-mcp"));
}

#[tokio::test]
async fn rpc_audit_topology_cmd_end_to_end() {
    let dir = TestTempDir::new("rpc_top");
    let top = dir.join("rpc.top");
    fs::write(
        &top,
        "[ atomtypes ]\nC1 12.011 0.0 A 0.34 0.36\n[ moleculetype ]\nM 3\n[ atoms ]\n1 C1 1 M C1 1 0.0 12.011\n[ system ]\nRPC\n[ molecules ]\nM 1\n",
    )
    .expect("write top");

    let state = StudioRpcState::default();
    let res = dispatch_studio_rpc(
        &state,
        "audit_topology_cmd",
        &json!({ "topPath": top.to_string_lossy() }),
    )
    .await
    .expect("audit_topology_cmd");
    assert_eq!(res["passed"], json!(true));
    assert_eq!(res["total_topology_atoms"], json!(1));
}
