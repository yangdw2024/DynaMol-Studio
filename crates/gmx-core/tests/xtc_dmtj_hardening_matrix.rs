use gmx_core::dmtj::{
    read_dmtj_frame_angstrom, scan_dmtj_index, write_dmtj_v2_trajectory, DmtjFrameMeta,
    DmtjWriteFrame, DMTJ_FORMAT_V1, DMTJ_FORMAT_V2_QUANT16, DMTJ_MAGIC,
};
use gmx_core::xtc::{scan_or_load_xtc_index, XtcSessionRegistry, GMXF_HEADER_BYTES, GMXF_MAGIC_LE};
use molly::{Frame, XTCWriter};
use std::fs::{self, File};
use std::io::Write;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};

static TEST_SEQ: AtomicU64 = AtomicU64::new(1);

fn temp_test_dir(tag: &str) -> PathBuf {
    let n = TEST_SEQ.fetch_add(1, Ordering::Relaxed);
    let dir = std::env::temp_dir().join(format!(
        "gmx_xtc_dmtj_matrix_{}_{}_{}",
        tag,
        std::process::id(),
        n
    ));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).expect("create temp dir");
    dir
}

fn parse_gmxf_header(pkt: &[u8]) -> (u32, u32, u32, f32, u32, u32, f32, f32, Vec<f32>) {
    assert!(pkt.len() >= GMXF_HEADER_BYTES);
    let magic = u32::from_le_bytes(pkt[0..4].try_into().unwrap());
    let frame_idx = u32::from_le_bytes(pkt[4..8].try_into().unwrap());
    let step = u32::from_le_bytes(pkt[8..12].try_into().unwrap());
    let time_ps = f32::from_le_bytes(pkt[12..16].try_into().unwrap());
    let atom_count = u32::from_le_bytes(pkt[16..20].try_into().unwrap());
    let flags = u32::from_le_bytes(pkt[20..24].try_into().unwrap());
    let z_min = f32::from_le_bytes(pkt[24..28].try_into().unwrap());
    let z_max = f32::from_le_bytes(pkt[28..32].try_into().unwrap());
    let mut coords = Vec::with_capacity((pkt.len() - GMXF_HEADER_BYTES) / 4);
    for c in pkt[GMXF_HEADER_BYTES..].as_chunks::<4>().0 {
        coords.push(f32::from_le_bytes(*c));
    }
    (
        magic, frame_idx, step, time_ps, atom_count, flags, z_min, z_max, coords,
    )
}

fn write_simple_gro(path: &PathBuf, natoms: usize, single_residue: bool) {
    let mut gro = format!("Test GRO\n{:>5}\n", natoms);
    for i in 0..natoms {
        let res_id = if single_residue { 1 } else { i + 1 };
        gro.push_str(&format!(
            "{:>5}{:<5}{:>5}{:>5}{:8.3}{:8.3}{:8.3}\n",
            res_id,
            "MOL",
            format!("C{}", i + 1),
            i + 1,
            0.5 + (i as f32) * 0.1,
            0.5,
            0.5
        ));
    }
    gro.push_str("   4.00000   4.00000   4.00000\n");
    fs::write(path, gro).expect("write gro");
}

#[test]
fn xtc_uncompressed_small_atom_count_and_compressed_3df_boundary_stream_cleanly() {
    let dir = temp_test_dir("small_vs_3df");
    for natoms in [4usize, 9usize, 10usize] {
        let xtc = dir.join(format!("n{natoms}.xtc"));
        let gro = dir.join(format!("n{natoms}.gro"));
        write_simple_gro(&gro, natoms, true);
        {
            let mut w = XTCWriter::create(&xtc).expect("create xtc");
            for f in 0..3u32 {
                let mut pos = Vec::with_capacity(natoms * 3);
                for a in 0..natoms {
                    pos.push(0.5 + (a as f32) * 0.12);
                    pos.push(1.0 + (f as f32) * 0.05);
                    pos.push(1.5 + (a as f32) * 0.02);
                }
                w.write_frame(&Frame {
                    step: f * 100,
                    time: (f as f32) * 2.0,
                    boxvec: [4.0, 0.0, 0.0, 0.0, 4.0, 0.0, 0.0, 0.0, 4.0],
                    precision: 1000.0,
                    positions: pos,
                })
                .expect("write frame");
            }
        }
        let reg = XtcSessionRegistry::default();
        let summary = reg
            .open_session(&xtc, Some(&gro), 500)
            .expect("open xtc session");
        assert_eq!(summary.total_atoms_in_xtc, natoms);
        assert_eq!(summary.total_frames, 3);
        assert_eq!(summary.match_mode, "full_matched");
        assert!((summary.median_dt_ps - 2.0).abs() < 1e-4);

        let pkt = reg
            .get_frame_binary(&summary.session_id, 2, false)
            .expect("get frame 2");
        let (magic, fidx, step, time_ps, atom_count, flags, _, _, coords) = parse_gmxf_header(&pkt);
        assert_eq!(magic, GMXF_MAGIC_LE);
        assert_eq!(fidx, 2);
        assert_eq!(step, 200);
        assert!((time_ps - 4.0).abs() < 1e-4);
        assert_eq!(atom_count as usize, natoms);
        assert_eq!(flags, 0);
        assert_eq!(coords.len(), natoms * 3);
    }
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn xtc_triclinic_pbc_unwrap_updates_gmxf_z_bounds_and_heals_wrapped_bond() {
    let dir = temp_test_dir("triclinic_unwrap");
    let xtc = dir.join("triclinic.xtc");
    let gro = dir.join("triclinic.gro");
    write_simple_gro(&gro, 2, true);

    {
        let mut w = XTCWriter::create(&xtc).expect("create xtc");
        w.write_frame(&Frame {
            step: 0,
            time: 0.0,
            boxvec: [4.0, 0.0, 0.0, 0.5, 4.0, 0.0, 0.4, 0.3, 4.0],
            precision: 1000.0,
            positions: vec![3.5, 3.6, 3.92, 3.2, 3.3, 0.06],
        })
        .expect("write triclinic frame");
    }

    let reg = XtcSessionRegistry::default();
    let summary = reg
        .open_session(&xtc, Some(&gro), 500)
        .expect("open session");

    let raw_pkt = reg
        .get_frame_binary(&summary.session_id, 0, false)
        .expect("raw frame");
    let (_, _, _, _, _, raw_flags, raw_zmin, raw_zmax, _) = parse_gmxf_header(&raw_pkt);
    assert_eq!(raw_flags, 0);
    assert!((raw_zmin - 0.6).abs() < 0.05);
    assert!((raw_zmax - 39.2).abs() < 0.05);

    let unwrapped_pkt = reg
        .get_frame_binary(&summary.session_id, 0, true)
        .expect("unwrapped frame");
    let (_, _, _, _, _, unwrap_flags, zmin, zmax, coords) = parse_gmxf_header(&unwrapped_pkt);
    assert_eq!(unwrap_flags & 1, 1);
    let dx = coords[3] - coords[0];
    let dy = coords[4] - coords[1];
    let dz = coords[5] - coords[2];
    let dist = (dx * dx + dy * dy + dz * dz).sqrt();
    assert!(dist < 2.0, "expected healed bond < 2.0 Å, got {dist}");
    assert!(
        (zmin - 39.2).abs() < 0.1 && (zmax - 40.6).abs() < 0.1,
        "GMXF header z bounds must reflect post-unwrap coords (got {zmin}..{zmax})"
    );
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn xtc_non_finite_box_vectors_never_poison_unwrapped_coordinates() {
    let dir = temp_test_dir("nan_box");
    let xtc = dir.join("nan_box.xtc");
    let gro = dir.join("nan_box.gro");
    write_simple_gro(&gro, 2, true);
    {
        let mut w = XTCWriter::create(&xtc).expect("create xtc");
        w.write_frame(&Frame {
            step: 0,
            time: 0.0,
            boxvec: [4.0, f32::NAN, 0.0, 0.0, 4.0, 0.0, 0.0, 0.0, 4.0],
            precision: 1000.0,
            positions: vec![1.0, 1.0, 1.0, 1.15, 1.0, 1.0],
        })
        .expect("write frame");
    }
    let reg = XtcSessionRegistry::default();
    let summary = reg
        .open_session(&xtc, Some(&gro), 500)
        .expect("open session");
    let pkt = reg
        .get_frame_binary(&summary.session_id, 0, true)
        .expect("unwrap with NaN box must not poison coords");
    let (_, _, _, _, _, _, zmin, zmax, coords) = parse_gmxf_header(&pkt);
    assert!(zmin.is_finite() && zmax.is_finite());
    assert!(coords.iter().all(|c| c.is_finite()));
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn xtc_truncated_trailing_frame_recovers_all_preceding_valid_frames() {
    let dir = temp_test_dir("truncated_tail");
    let xtc = dir.join("trunc.xtc");
    {
        let mut w = XTCWriter::create(&xtc).expect("create xtc");
        for f in 0..4u32 {
            w.write_frame(&Frame {
                step: f * 10,
                time: f as f32,
                boxvec: [3.0, 0.0, 0.0, 0.0, 3.0, 0.0, 0.0, 0.0, 3.0],
                precision: 1000.0,
                positions: vec![0.5, 0.5, 0.5, 0.7, 0.5, 0.5, 0.9, 0.5, 0.5],
            })
            .expect("write frame");
        }
    }
    let orig_len = fs::metadata(&xtc).unwrap().len();
    let f = fs::OpenOptions::new().write(true).open(&xtc).unwrap();
    f.set_len(orig_len - 12).unwrap();
    drop(f);

    let (natoms, frames) = scan_or_load_xtc_index(&xtc).expect("recover preceding frames");
    assert_eq!(natoms, 3);
    assert_eq!(frames.len(), 3);
    assert_eq!(frames[2].step, 20);
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn xtc_rejects_bad_magic_too_small_and_nan_timestamp_in_first_frame() {
    let dir = temp_test_dir("bad_xtc_headers");

    let tiny = dir.join("tiny.xtc");
    fs::write(&tiny, [0u8; 32]).unwrap();
    assert!(scan_or_load_xtc_index(&tiny).is_err());

    let bad_magic = dir.join("bad_magic.xtc");
    let mut hdr = [0u8; 80];
    hdr[0..4].copy_from_slice(&1234i32.to_be_bytes());
    fs::write(&bad_magic, hdr).unwrap();
    assert!(scan_or_load_xtc_index(&bad_magic).is_err());

    let nan_time = dir.join("nan_time.xtc");
    let mut buf = vec![0u8; 56 + 24];
    buf[0..4].copy_from_slice(&1995i32.to_be_bytes());
    buf[4..8].copy_from_slice(&2u32.to_be_bytes());
    buf[12..16].copy_from_slice(&f32::NAN.to_be_bytes());
    buf[52..56].copy_from_slice(&2u32.to_be_bytes());
    fs::write(&nan_time, &buf).unwrap();
    let err = scan_or_load_xtc_index(&nan_time).unwrap_err().to_string();
    assert!(err.contains("首帧参数校验失败"), "unexpected error: {err}");

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn xtc_registry_guards_oob_frame_close_session_and_max_open_session_eviction() {
    let dir = temp_test_dir("registry_eviction");
    let xtc = dir.join("evict.xtc");
    {
        let mut w = XTCWriter::create(&xtc).expect("create xtc");
        w.write_frame(&Frame {
            step: 0,
            time: 0.0,
            boxvec: [3.0, 0.0, 0.0, 0.0, 3.0, 0.0, 0.0, 0.0, 3.0],
            precision: 1000.0,
            positions: vec![0.5, 0.5, 0.5, 0.8, 0.5, 0.5],
        })
        .expect("write frame");
    }

    let reg = XtcSessionRegistry::default();
    let mut ids = Vec::new();
    for _ in 0..9 {
        let s = reg.open_session(&xtc, None, 500).expect("open raw_xtc");
        assert_eq!(s.match_mode, "raw_xtc");
        ids.push(s.session_id);
    }
    assert!(reg.get_frame_binary(&ids[0], 0, false).is_err());
    let latest = ids.last().unwrap();
    assert!(reg.get_frame_binary(latest, 0, false).is_ok());
    assert!(reg.get_frame_binary(latest, 1, false).is_err());
    assert!(reg.close_session(latest));
    assert!(!reg.close_session(latest));
    assert!(reg.get_frame_binary(latest, 0, false).is_err());

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn dmtj_writer_prevalidates_atomically_without_creating_corrupt_file_on_disk() {
    let dir = temp_test_dir("dmtj_prevalidate");
    let cell = [3.0, 3.0, 4.0, 0.0, 0.0, 0.0];
    let good_pts = [[0.5f32, 0.5, 0.5]];

    let p_empty = dir.join("empty.dmtj");
    assert!(write_dmtj_v2_trajectory(&p_empty, &[]).is_err());
    assert!(!p_empty.exists());

    let p_inf_cell = dir.join("inf_cell.dmtj");
    let f_inf_cell: Vec<DmtjWriteFrame<'_>> = vec![(
        1,
        0,
        0.0,
        [3.0, f64::INFINITY, 4.0, 0.0, 0.0, 0.0],
        &good_pts,
    )];
    assert!(write_dmtj_v2_trajectory(&p_inf_cell, &f_inf_cell).is_err());
    assert!(!p_inf_cell.exists());

    let p_nan_coord = dir.join("nan_coord.dmtj");
    let bad_pts = [[0.5f32, f32::NAN, 0.5]];
    let f_nan_coord: Vec<DmtjWriteFrame<'_>> = vec![(1, 0, 0.0, cell, &bad_pts)];
    assert!(write_dmtj_v2_trajectory(&p_nan_coord, &f_nan_coord).is_err());
    assert!(!p_nan_coord.exists());

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn dmtj_v2_variable_evaporation_down_to_zero_atoms_sets_shrunk_flag_and_finite_z() {
    let dir = temp_test_dir("dmtj_zero_evap");
    let dmtj = dir.join("evap.dmtj");
    let cell = [3.0, 3.0, 5.0, 0.0, 0.0, 0.0];
    let f0 = [[0.5f32, 0.5, 1.0], [1.0, 1.0, 2.0], [1.5, 1.5, 3.0]];
    let f1 = [[0.5f32, 0.5, 1.0]];
    let f2: [[f32; 3]; 0] = [];
    let frames: Vec<DmtjWriteFrame<'_>> = vec![
        (1, 0, 0.0, cell, &f0),
        (2, 100, 1.0, cell, &f1),
        (3, 200, 2.0, cell, &f2),
    ];
    write_dmtj_v2_trajectory(&dmtj, &frames).expect("write dmtj");

    let reg = XtcSessionRegistry::default();
    let summary = reg.open_session(&dmtj, None, 500).expect("open dmtj");
    assert_eq!(summary.format, "dmtj");
    assert_eq!(summary.match_mode, "raw_dmtj");
    assert_eq!(summary.total_atoms_in_xtc, 3);
    assert_eq!(summary.min_atoms_in_traj, 0);
    assert!(summary.has_variable_atoms);
    assert_eq!(summary.total_frames, 3);

    let pkt2 = reg
        .get_frame_binary(&summary.session_id, 2, false)
        .expect("get 0-atom frame");
    let (magic, fidx, step, time_ps, atom_count, flags, zmin, zmax, coords) =
        parse_gmxf_header(&pkt2);
    assert_eq!(magic, GMXF_MAGIC_LE);
    assert_eq!(fidx, 2);
    assert_eq!(step, 200);
    assert!((time_ps - 2.0).abs() < 1e-4);
    assert_eq!(atom_count, 0);
    assert_eq!(flags & 4, 4);
    assert_eq!(zmin, 0.0);
    assert_eq!(zmax, 0.0);
    assert!(coords.is_empty());

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn dmtj_scan_rejects_nan_cell_in_first_frame_and_recovers_before_truncated_tail() {
    let dir = temp_test_dir("dmtj_corrupt_cell_and_tail");

    let bad_cell = dir.join("bad_cell.dmtj");
    {
        let mut f = File::create(&bad_cell).unwrap();
        f.write_all(DMTJ_MAGIC).unwrap();
        f.write_all(&DMTJ_FORMAT_V1.to_le_bytes()).unwrap();
        f.write_all(&1u64.to_le_bytes()).unwrap();
        f.write_all(&0u64.to_le_bytes()).unwrap();
        f.write_all(&0.0f64.to_le_bytes()).unwrap();
        for c in [3.0f64, f64::NAN, 3.0, 0.0, 0.0, 0.0] {
            f.write_all(&c.to_le_bytes()).unwrap();
        }
        f.write_all(&1u32.to_le_bytes()).unwrap();
        for coord in [1.0f32, 1.0, 1.0] {
            f.write_all(&coord.to_le_bytes()).unwrap();
        }
    }
    let err = scan_dmtj_index(&bad_cell).unwrap_err().to_string();
    assert!(err.contains("cell_finite=false"), "unexpected error: {err}");

    let trunc = dir.join("trunc.dmtj");
    let cell = [3.0, 3.0, 3.0, 0.0, 0.0, 0.0];
    let pts = [[0.5f32, 0.5, 0.5], [1.0, 1.0, 1.0]];
    let frames: Vec<DmtjWriteFrame<'_>> = vec![
        (1, 0, 0.0, cell, &pts),
        (1, 10, 1.0, cell, &pts),
        (1, 20, 2.0, cell, &pts),
    ];
    write_dmtj_v2_trajectory(&trunc, &frames).expect("write valid dmtj");
    let orig_len = fs::metadata(&trunc).unwrap().len();
    let f = fs::OpenOptions::new().write(true).open(&trunc).unwrap();
    f.set_len(orig_len - 5).unwrap();
    drop(f);

    let summary = scan_dmtj_index(&trunc).expect("recover 2 valid frames");
    assert_eq!(summary.frames.len(), 2);
    assert_eq!(summary.frames[1].step, 10);

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn dmtj_v1_nan_coord_and_v2_negative_span_rejected_cleanly_on_decode() {
    let dir = temp_test_dir("dmtj_decode_guards");

    let v1_nan = dir.join("v1_nan.dmtj");
    {
        let mut f = File::create(&v1_nan).unwrap();
        f.write_all(DMTJ_MAGIC).unwrap();
        f.write_all(&DMTJ_FORMAT_V1.to_le_bytes()).unwrap();
        f.write_all(&1u64.to_le_bytes()).unwrap();
        f.write_all(&0u64.to_le_bytes()).unwrap();
        f.write_all(&0.0f64.to_le_bytes()).unwrap();
        for c in [3.0f64, 3.0, 3.0, 0.0, 0.0, 0.0] {
            f.write_all(&c.to_le_bytes()).unwrap();
        }
        f.write_all(&1u32.to_le_bytes()).unwrap();
        for coord in [1.0f32, f32::NAN, 1.0] {
            f.write_all(&coord.to_le_bytes()).unwrap();
        }
    }
    let idx = scan_dmtj_index(&v1_nan).expect("index v1");
    let mut fh = File::open(&v1_nan).unwrap();
    assert!(read_dmtj_frame_angstrom(&mut fh, DMTJ_FORMAT_V1, &idx.frames[0], &[0]).is_err());

    let v2_neg = dir.join("v2_neg.dmtj");
    {
        let mut f = File::create(&v2_neg).unwrap();
        f.write_all(DMTJ_MAGIC).unwrap();
        f.write_all(&DMTJ_FORMAT_V2_QUANT16.to_le_bytes()).unwrap();
        f.write_all(&1u64.to_le_bytes()).unwrap();
        f.write_all(&0u64.to_le_bytes()).unwrap();
        f.write_all(&0.0f64.to_le_bytes()).unwrap();
        for c in [3.0f64, 3.0, 3.0, 0.0, 0.0, 0.0] {
            f.write_all(&c.to_le_bytes()).unwrap();
        }
        f.write_all(&1u32.to_le_bytes()).unwrap();
        for &(mn, sp) in &[(0.0f32, -1.0f32), (0.0, 1.0), (0.0, 1.0)] {
            f.write_all(&mn.to_le_bytes()).unwrap();
            f.write_all(&sp.to_le_bytes()).unwrap();
        }
        f.write_all(&[0u8; 6]).unwrap();
    }
    let mut fh2 = File::open(&v2_neg).unwrap();
    let meta = DmtjFrameMeta {
        frame_idx: 0,
        topology_version: 1,
        step: 0,
        time_ps: 0.0,
        atom_count: 1,
        byte_offset: 8,
    };
    assert!(read_dmtj_frame_angstrom(&mut fh2, DMTJ_FORMAT_V2_QUANT16, &meta, &[0]).is_err());

    let _ = fs::remove_dir_all(&dir);
}
