//! Reproducible pure-Rust core micro-benchmark for DynaMol-Studio (`gmx-core`).
//! Run via: `cargo run --release -p gmx-core --example bench_core`
//!
//! Measures wall-clock latency of pure-Rust scientific kernels on deterministic synthetic fixtures:
//! 1. `.edr` (ENX v5) binary energy parsing & series extraction (500 frames x 5 terms)
//! 2. `.dmtj` v2 variable-atom trajectory sparse indexing & 72-byte `GMXF` frame streaming (100 frames x 1,000 atoms)
//! 3. `#include` + `#ifdef` topology preflight & net-charge audit (1,000 atoms)
//! 4. Incremental `md.log` telemetry parsing (1,000 energy blocks / ~10,000 lines)
//! 5. HITL MDP Performance Doctor + LCS Unified Diff generation

use gmx_core::{
    ai_bridge::build_mdp_hitl_diff_proposal,
    dmtj::{write_dmtj_v2_trajectory, DmtjWriteFrame},
    edr::{inspect_edr_summary, write_enx_v5_edr},
    telemetry::read_md_telemetry_incremental,
    topology_lint::audit_topology_preflight_with_includes,
    xtc::XtcSessionRegistry,
    xvg::parse_xvg_file,
};
use std::path::PathBuf;
use std::time::Instant;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let base: PathBuf = std::env::temp_dir().join(format!("dynamol_bench_{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&base);
    std::fs::create_dir_all(&base)?;

    // 1. EDR ENX v5 (500 frames x 5 thermodynamic terms)
    let edr_path = base.join("bench_500f.edr");
    let terms: [(&str, &str); 5] = [
        ("Potential", "kJ/mol"),
        ("Kinetic En.", "kJ/mol"),
        ("Total Energy", "kJ/mol"),
        ("Temperature", "K"),
        ("Density", "kg/m^3"),
    ];
    let frame_vals: Vec<[f32; 5]> = (0..500usize)
        .map(|i| {
            [
                (-18500.0 + (i as f64 * 0.1).sin() * 45.0) as f32,
                (3200.0 + (i as f64 * 0.2).cos() * 18.0) as f32,
                (-15300.0 + (i as f64 * 0.1).sin() * 20.0) as f32,
                (300.0 + (i as f64 * 0.15).cos() * 2.5) as f32,
                (1015.0 + (i as f64 * 0.05).sin() * 4.0) as f32,
            ]
        })
        .collect();
    let frame_refs: Vec<(f64, i64, &[f32])> = frame_vals
        .iter()
        .enumerate()
        .map(|(i, vals)| (i as f64 * 2.0, (i as i64) * 1000, vals.as_slice()))
        .collect();
    write_enx_v5_edr(&edr_path, &terms, &frame_refs)?;
    let edr_bytes = std::fs::metadata(&edr_path)?.len();

    let t0 = Instant::now();
    let mut sum_frames = 0usize;
    for _ in 0..20 {
        let s = inspect_edr_summary(&edr_path)?;
        let xvg = parse_xvg_file(&edr_path, 2000)?;
        sum_frames += s.total_frames + xvg.series.len();
    }
    let edr_ms = t0.elapsed().as_secs_f64() * 1000.0 / 20.0;

    // 2. Variable-atom .dmtj v2 trajectory (100 frames, 1,000 -> 505 atoms)
    let gro_path = base.join("bench_1000a.gro");
    let mut gro = String::from("Benchmark 1000 atoms\n 1000\n");
    for i in 0..1000usize {
        let res = (i / 10) + 1;
        let x = (i % 10) as f64 * 0.35;
        let y = ((i / 10) % 10) as f64 * 0.35;
        let z = (i / 100) as f64 * 0.35;
        gro.push_str(&format!(
            "{res:>5}{resname:<5}{atom:>5}{aid:>5}{x:>8.3}{y:>8.3}{z:>8.3}\n",
            resname = "MOL",
            atom = format!("C{}", i % 10),
            aid = i + 1
        ));
    }
    gro.push_str("   5.00000   5.00000   5.00000\n");
    std::fs::write(&gro_path, gro)?;

    let dmtj_path = base.join("bench_100f_1000a.dmtj");
    let dmtj_coords: Vec<Vec<[f32; 3]>> = (0..100usize)
        .map(|f| {
            let nat = 1000 - (f * 5);
            (0..nat)
                .map(|a| {
                    [
                        (a % 10) as f32 * 0.35 + f as f32 * 0.001,
                        ((a / 10) % 10) as f32 * 0.35,
                        (a / 100) as f32 * 0.35,
                    ]
                })
                .collect()
        })
        .collect();
    let dmtj_frames: Vec<DmtjWriteFrame<'_>> = dmtj_coords
        .iter()
        .enumerate()
        .map(|(f, pts)| {
            (
                f as u64,
                (f as u64) * 500,
                f as f64 * 1.0,
                [5.0, 5.0, 5.0, 0.0, 0.0, 0.0],
                pts.as_slice(),
            )
        })
        .collect();
    write_dmtj_v2_trajectory(&dmtj_path, &dmtj_frames)?;
    let dmtj_bytes = std::fs::metadata(&dmtj_path)?.len();

    let reg = XtcSessionRegistry::default();
    let t1 = Instant::now();
    let sess = reg.open_session(&dmtj_path, Some(&gro_path), 4500)?;
    let dmtj_index_ms = t1.elapsed().as_secs_f64() * 1000.0;

    let t2 = Instant::now();
    let mut pkt_bytes = 0usize;
    for idx in 0..100u32 {
        let pkt = reg.get_frame_binary(&sess.session_id, idx, true)?;
        assert!(pkt.len() > 72, "GMXF frame packet must contain coordinates");
        pkt_bytes += pkt.len();
    }
    let dmtj_frame_ms = t2.elapsed().as_secs_f64() * 1000.0 / 100.0;

    // 3. Pure-Rust #include / #ifdef topology preflight & net-charge audit
    let itp_path = base.join("mol.itp");
    let mut itp = String::from("[ moleculetype ]\nMOL 3\n[ atoms ]\n");
    for i in 1..=100 {
        let q = if i % 2 == 0 { 0.15 } else { -0.15 };
        itp.push_str(&format!("{i} CT 1 MOL C{i} {i} {q:.4} 12.011\n"));
    }
    itp.push_str("#ifdef POSRES\n[ position_restraints ]\n1 1 1000 1000 1000\n#endif\n");
    std::fs::write(&itp_path, itp)?;
    let top_path = base.join("topol.top");
    std::fs::write(
        &top_path,
        "[ atomtypes ]\nCT 6 12.011 0.0 A 0.35 0.27\n#include \"mol.itp\"\n[ system ]\nBench\n[ molecules ]\nMOL 10\n",
    )?;
    let t3 = Instant::now();
    let mut top_passed = 0usize;
    for _ in 0..50 {
        let rep = audit_topology_preflight_with_includes(
            &top_path,
            Some(&gro_path),
            &["POSRES".into()],
            &[],
        )?;
        if rep.passed {
            top_passed += 1;
        }
    }
    let top_ms = t3.elapsed().as_secs_f64() * 1000.0 / 50.0;

    // 4. Incremental md.log telemetry parser (~10,000 lines)
    let log_path = base.join("md_10k.log");
    let mut log = String::with_capacity(600_000);
    for i in 0..1000usize {
        let step = i * 500;
        let time = i as f64 * 1.0;
        log.push_str(&format!(
            "           Step           Time\n{:>15}{:>15.5}\n\n   Energies (kJ/mol)\n      Potential    Kinetic En.   Total Energy    Temperature Pres. DC (bar)\n  -1.85000e+04    3.20000e+03   -1.53000e+04    3.00100e+02    1.05000e+00\n        Volume        Density\n   6.40000e+01    1.01500e+03\n\n",
            step, time
        ));
    }
    log.push_str("Performance:      148.500        0.162\nFinished mdrun on rank 0\n");
    std::fs::write(&log_path, &log)?;
    let log_bytes = std::fs::metadata(&log_path)?.len();
    let t4 = Instant::now();
    let mut tel_steps = 0u64;
    for _ in 0..20 {
        let snap = read_md_telemetry_incremental(&log_path, 0, Some(300.0))?;
        tel_steps += snap.latest_step.unwrap_or(0);
    }
    let log_ms = t4.elapsed().as_secs_f64() * 1000.0 / 20.0;

    // 5. HITL MDP Performance Doctor + Unified Diff
    let mdp_sample = "integrator = md\ndt = 0.002\nnsteps = 50000\npcoupl = berendsen\ntau_p = 0.5\nnstcomm = 10\nnstxout = 1000\n";
    let t5 = Instant::now();
    let mut diff_bytes = 0usize;
    for _ in 0..200 {
        let prop = build_mdp_hitl_diff_proposal("npt.mdp", mdp_sample, 16, true)?;
        diff_bytes += prop.unified_diff.len();
    }
    let diff_ms = t5.elapsed().as_secs_f64() * 1000.0 / 200.0;

    let _ = std::fs::remove_dir_all(&base);

    println!("=== DynaMol-Studio Pure-Rust Core Benchmarks (release) ===");
    println!(
        "CPU logical threads: {}",
        std::thread::available_parallelism()?.get()
    );
    println!(
        "1. EDR ENX v5 (500 frames x 5 terms, {:.1} KiB): {:.3} ms / full decode+series (check={})",
        edr_bytes as f64 / 1024.0,
        edr_ms,
        sum_frames
    );
    println!(
        "2a. DMTJ v2 sparse index (100 frames, 1000->505 atoms, {:.1} KiB): {:.3} ms",
        dmtj_bytes as f64 / 1024.0,
        dmtj_index_ms
    );
    println!(
        "2b. DMTJ v2 GMXF frame stream + PBC unwrap (mean over 100 frames, total {} B): {:.3} ms / frame",
        pkt_bytes, dmtj_frame_ms
    );
    println!(
        "3. Topology #include/#ifdef + charge preflight (1000 atoms): {:.3} ms (passed={}/50)",
        top_ms, top_passed
    );
    println!(
        "4. Incremental md.log telemetry (1000 energy blocks / ~10k lines, {:.1} KiB): {:.3} ms (check={})",
        log_bytes as f64 / 1024.0,
        log_ms,
        tel_steps
    );
    println!(
        "5. HITL MDP Performance Doctor + LCS Unified Diff: {:.3} ms (check={})",
        diff_ms, diff_bytes
    );

    Ok(())
}
