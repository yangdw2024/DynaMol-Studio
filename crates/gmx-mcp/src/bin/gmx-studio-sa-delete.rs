//! Standalone transactional solvent evaporation CLI (`gmx-studio-sa-delete`).
//! Performs spatial Z-axis (`z_top` / `z_bottom`) or record-order (`top` / `bottom`) solvent
//! deletion on `.gro` + `.top` pairs with `.itp` residue alias resolution and atomic rollback.

use std::path::Path;

use gmx_core::sa::{delete_solvent_molecules_gro, SolventDeleteStrategy};

fn print_help() {
    println!(
        "gmx-studio-sa-delete {} — Transactional Spatial Solvent Evaporation Tool\n\
         Usage:\n\
           gmx-studio-sa-delete --gro <IN.gro> --top <IN.top> --solvent <RESNAME> \\\n\
             [--count <N>] [--strategy z_top|z_bottom|top|bottom] \\\n\
             --out-gro <OUT.gro> --out-top <OUT.top> [--json]\n\
         Notes:\n\
           - Omit --count (or pass --all) to evaporate ALL remaining molecules of --solvent.\n\
           - Resolves [ atoms ] residue -> [ moleculetype ] name aliases across #include .itp files.",
        env!("CARGO_PKG_VERSION")
    );
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.is_empty() || args.iter().any(|a| a == "-h" || a == "--help") {
        print_help();
        return;
    }
    if args.iter().any(|a| a == "-V" || a == "--version") {
        println!("gmx-studio-sa-delete {}", env!("CARGO_PKG_VERSION"));
        return;
    }

    let mut in_gro = String::new();
    let mut in_top = String::new();
    let mut out_gro = String::new();
    let mut out_top = String::new();
    let mut solvent = String::new();
    let mut count: Option<usize> = None;
    let mut strategy_str = "z_top".to_string();
    let mut emit_json = false;

    let mut i = 0usize;
    while i < args.len() {
        match args[i].as_str() {
            "--gro" | "--in-gro" if i + 1 < args.len() => {
                in_gro = args[i + 1].clone();
                i += 2;
            }
            "--top" | "--in-top" if i + 1 < args.len() => {
                in_top = args[i + 1].clone();
                i += 2;
            }
            "--out-gro" if i + 1 < args.len() => {
                out_gro = args[i + 1].clone();
                i += 2;
            }
            "--out-top" if i + 1 < args.len() => {
                out_top = args[i + 1].clone();
                i += 2;
            }
            "--solvent" | "--resname" if i + 1 < args.len() => {
                solvent = args[i + 1].clone();
                i += 2;
            }
            "--count" if i + 1 < args.len() => {
                match args[i + 1].parse::<usize>() {
                    Ok(v) if v > 0 => count = Some(v),
                    _ => {
                        eprintln!("Error: --count must be a positive integer");
                        std::process::exit(2);
                    }
                }
                i += 2;
            }
            "--all" => {
                count = None;
                i += 1;
            }
            "--strategy" if i + 1 < args.len() => {
                strategy_str = args[i + 1].clone();
                i += 2;
            }
            "--json" => {
                emit_json = true;
                i += 1;
            }
            other => {
                eprintln!("Error: unrecognized or incomplete option '{other}'");
                std::process::exit(2);
            }
        }
    }

    if in_gro.is_empty()
        || in_top.is_empty()
        || out_gro.is_empty()
        || out_top.is_empty()
        || solvent.is_empty()
    {
        eprintln!(
            "Error: --gro, --top, --solvent, --out-gro, and --out-top are all required.\nRun with --help for usage."
        );
        std::process::exit(2);
    }

    let strategy = match strategy_str.to_ascii_lowercase().as_str() {
        "z_top" | "ztop" => SolventDeleteStrategy::ZTop,
        "z_bottom" | "zbottom" => SolventDeleteStrategy::ZBottom,
        "top" => SolventDeleteStrategy::Top,
        "bottom" => SolventDeleteStrategy::Bottom,
        other => {
            eprintln!("Error: unsupported --strategy '{other}' (expected z_top, z_bottom, top, or bottom)");
            std::process::exit(2);
        }
    };

    match delete_solvent_molecules_gro(
        Path::new(&in_gro),
        Path::new(&out_gro),
        Path::new(&in_top),
        Path::new(&out_top),
        &solvent,
        count.unwrap_or(usize::MAX),
        strategy,
    ) {
        Ok(res) => {
            if emit_json {
                println!("{}", serde_json::to_string_pretty(&res).unwrap_or_default());
            } else {
                println!(
                    "[OK] Removed {} '{}' molecule(s) via {:?} -> remaining={}, atoms={} ({}, {})",
                    res.removed_molecules,
                    solvent,
                    res.strategy,
                    res.remaining_solvent_molecules,
                    res.total_atoms_after,
                    res.output_gro,
                    res.output_top
                );
            }
        }
        Err(err) => {
            eprintln!("[ERROR] {err}");
            std::process::exit(1);
        }
    }
}
