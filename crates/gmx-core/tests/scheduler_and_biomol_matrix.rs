use gmx_core::autotuner::lint_and_tune_mdp;
use gmx_core::mdp::{build_biomolecular_mdp_preset, list_biomolecular_mdp_presets};
use gmx_core::rpc::{dispatch_studio_rpc, StudioRpcState};
use gmx_core::runner::CommandSpec;
use gmx_core::targets::{
    build_pbs_script, build_scheduler_cancel_cmd, build_scheduler_status_cmd,
    build_slurm_sbatch_script, PbsJobConfig, SlurmJobConfig,
};
use serde_json::json;

#[test]
fn slurm_script_emits_directives_gpus_and_posix_quoting() {
    let cfg = SlurmJobConfig {
        job_name: "prot_lig_md".into(),
        partition: "gpu_a100".into(),
        nodes: 2,
        ntasks_per_node: 4,
        cpus_per_task: 8,
        gpus: 2,
        walltime: "24:00:00".into(),
        remote_env_script: Some("/opt/gromacs 2025/bin/GMXRC".into()),
        remote_workdir: "/scratch/run 1; rm -rf /".into(),
        commands: vec![
            CommandSpec::new(
                "gmx_mpi",
                vec![
                    "grompp".into(),
                    "-f".into(),
                    "md.mdp".into(),
                    "-maxwarn".into(),
                    "0".into(),
                ],
                "grompp",
            ),
            CommandSpec::new(
                "gmx_mpi",
                vec!["mdrun".into(), "-deffnm".into(), "prod $(id)".into()],
                "mdrun",
            ),
        ],
    };

    let script = build_slurm_sbatch_script(&cfg);
    assert!(script.starts_with("#!/bin/bash\n"));
    assert!(script.contains("#SBATCH --job-name=prot_lig_md\n"));
    assert!(script.contains("#SBATCH --partition=gpu_a100\n"));
    assert!(script.contains("#SBATCH --nodes=2\n"));
    assert!(script.contains("#SBATCH --ntasks-per-node=4\n"));
    assert!(script.contains("#SBATCH --cpus-per-task=8\n"));
    assert!(script.contains("#SBATCH --time=24:00:00\n"));
    assert!(script.contains("#SBATCH --gres=gpu:2\n"));
    assert!(script.contains("set -euo pipefail\n"));
    assert!(script.contains("source '/opt/gromacs 2025/bin/GMXRC'\n"));
    assert!(script.contains("cd -- '/scratch/run 1; rm -rf /'\n"));
    assert!(script.contains("gmx_mpi mdrun -deffnm 'prod $(id)'\n"));
}

#[test]
fn slurm_script_clamps_zero_resources_omits_gres_and_blocks_directive_injection() {
    let cfg = SlurmJobConfig {
        job_name: "ok\n#SBATCH --account=stolen".into(),
        partition: "cpu\r\nwhoami".into(),
        nodes: 0,
        ntasks_per_node: 0,
        cpus_per_task: 0,
        gpus: 0,
        walltime: "01:00:00\0evil".into(),
        remote_env_script: None,
        remote_workdir: "".into(),
        commands: vec![],
    };

    let script = build_slurm_sbatch_script(&cfg);
    assert!(script.contains("#SBATCH --nodes=1\n"));
    assert!(script.contains("#SBATCH --ntasks-per-node=1\n"));
    assert!(script.contains("#SBATCH --cpus-per-task=1\n"));
    assert!(!script.contains("--gres=gpu:"));
    assert!(!script.contains("\n#SBATCH --account=stolen"));
    assert!(!script.contains("\nwhoami"));
    assert!(!script.contains('\0'));
}

#[test]
fn pbs_script_emits_select_ngpus_and_posix_quoting() {
    let cfg = PbsJobConfig {
        job_name: "membrane_npt".into(),
        queue: "gpuq".into(),
        nodes: 1,
        ncpus_per_node: 16,
        mpiprocs_per_node: 2,
        ngpus_per_node: 2,
        walltime: "48:00:00".into(),
        remote_env_script: Some("/opt/gromacs/bin/GMXRC".into()),
        remote_workdir: "/work/biolab/sim 01".into(),
        commands: vec![CommandSpec::new(
            "gmx",
            vec!["mdrun".into(), "-deffnm".into(), "memb;id".into()],
            "mdrun",
        )],
    };

    let script = build_pbs_script(&cfg);
    assert!(script.starts_with("#!/bin/bash\n"));
    assert!(script.contains("#PBS -N membrane_npt\n"));
    assert!(script.contains("#PBS -q gpuq\n"));
    assert!(script.contains("#PBS -l select=1:ncpus=16:mpiprocs=2:ngpus=2\n"));
    assert!(script.contains("#PBS -l walltime=48:00:00\n"));
    assert!(script.contains("#PBS -j oe\n"));
    assert!(script.contains("set -euo pipefail\n"));
    assert!(script.contains("source /opt/gromacs/bin/GMXRC\n"));
    assert!(script.contains("cd -- '/work/biolab/sim 01'\n"));
    assert!(script.contains("gmx mdrun -deffnm 'memb;id'\n"));
}

#[test]
fn pbs_script_clamps_zeros_omits_ngpus_and_blocks_directive_injection() {
    let cfg = PbsJobConfig {
        job_name: "job\n#PBS -P hijacked".into(),
        queue: "std\rid".into(),
        nodes: 0,
        ncpus_per_node: 0,
        mpiprocs_per_node: 0,
        ngpus_per_node: 0,
        walltime: "12:00:00\0x".into(),
        remote_env_script: Some("   ".into()),
        remote_workdir: "   ".into(),
        commands: vec![],
    };

    let script = build_pbs_script(&cfg);
    assert!(script.contains("#PBS -l select=1:ncpus=1:mpiprocs=1\n"));
    assert!(!script.contains(":ngpus="));
    assert!(!script.contains("\n#PBS -P hijacked"));
    assert!(!script.contains("source "));
    assert!(!script.contains("cd -- "));
    assert!(!script.contains('\0'));
}

#[test]
fn scheduler_status_and_cancel_commands_cover_slurm_pbs_sge_and_block_injections() {
    let slurm_status =
        build_scheduler_status_cmd("hpc.edu", 22, "alice", None, "slurm", "98765_1").unwrap();
    assert!(slurm_status.stdin.unwrap().contains("squeue -j 98765_1"));

    let pbs_status =
        build_scheduler_status_cmd("hpc.edu", 22, "alice", None, "PBS", "42[1]").unwrap();
    assert!(pbs_status.stdin.unwrap().contains("qstat '42[1]'"));

    let sge_status =
        build_scheduler_status_cmd("hpc.edu", 22, "alice", None, "sge", "12345.1").unwrap();
    assert!(sge_status.stdin.unwrap().contains("qstat -j 12345.1"));

    let pbs_cancel =
        build_scheduler_cancel_cmd("hpc.edu", 22, "alice", None, "pbs", "42[1]").unwrap();
    assert!(pbs_cancel.stdin.unwrap().contains("qdel '42[1]'"));

    let slurm_cancel =
        build_scheduler_cancel_cmd("hpc.edu", 22, "alice", None, "slurm", "98765").unwrap();
    assert!(slurm_cancel.stdin.unwrap().contains("scancel 98765"));

    // Reject direct mode, unknown scheduler, and injection job IDs
    assert!(build_scheduler_status_cmd("hpc.edu", 22, "alice", None, "direct", "123").is_err());
    assert!(build_scheduler_status_cmd("hpc.edu", 22, "alice", None, "lsf", "123").is_err());
    assert!(
        build_scheduler_status_cmd("hpc.edu", 22, "alice", None, "slurm", "123 && id").is_err()
    );
    assert!(build_scheduler_cancel_cmd("hpc.edu", 22, "alice", None, "pbs", "$(whoami)").is_err());
    assert!(build_scheduler_cancel_cmd("hpc.edu", 22, "alice", None, "slurm", "-a").is_err());
}

#[test]
fn biomolecular_presets_catalog_and_mdp_doctor_cleanliness() {
    let catalog = list_biomolecular_mdp_presets();
    assert_eq!(catalog.len(), 5);

    for item in &catalog {
        let mdp = build_biomolecular_mdp_preset(&item.id, 0.002, 0, item.default_temp_k, 1.0, None)
            .unwrap_or_else(|e| panic!("preset {} failed: {e}", item.id));

        let audit = lint_and_tune_mdp(&mdp, 16, true);
        assert!(
            audit.findings.is_empty(),
            "preset {} triggered MDP Doctor findings: {:?}",
            item.id,
            audit.findings
        );
    }
}

#[test]
fn biomolecular_protein_ligand_and_membrane_contracts() {
    let nvt = build_biomolecular_mdp_preset("protein_ligand_nvt", 0.002, 50_000, 310.0, 1.0, None)
        .unwrap();
    assert!(nvt.contains("define                  = -DPOSRES -DPOSRES_LIG\n"));
    assert!(nvt.contains("tc-grps                 = Protein_LIG Water_and_ions\n"));
    assert!(nvt.contains("tau_t                   = 0.1 0.1\n"));
    assert!(nvt.contains("ref_t                   = 310 310\n"));
    assert!(nvt.contains("gen_vel                 = yes\n"));

    let npt = build_biomolecular_mdp_preset("protein_ligand_npt", 0.002, 100_000, 310.0, 1.0, None)
        .unwrap();
    assert!(npt.contains("pcoupl                  = C-rescale\n"));
    assert!(npt.contains("refcoord_scaling        = com\n"));
    assert!(npt.contains("continuation            = yes\n"));
    assert!(npt.contains("gen_vel                 = no\n"));

    let prod = build_biomolecular_mdp_preset(
        "protein_ligand_md",
        0.002,
        500_000,
        300.0,
        1.0,
        Some("Protein LIG Water_and_ions"),
    )
    .unwrap();
    assert!(!prod.contains("-DPOSRES"));
    assert!(prod.contains("pcoupl                  = Parrinello-Rahman\n"));
    assert!(prod.contains("tc-grps                 = Protein LIG Water_and_ions\n"));
    assert!(prod.contains("tau_t                   = 0.1 0.1 0.1\n"));
    assert!(prod.contains("ref_t                   = 300 300 300\n"));

    let memb =
        build_biomolecular_mdp_preset("membrane_npt", 0.002, 250_000, 310.0, 1.0, None).unwrap();
    assert!(memb.contains("pcoupltype              = semiisotropic\n"));
    assert!(memb.contains("tau_p                   = 5.0\n"));
    assert!(memb.contains("ref_p                   = 1 1\n"));
    assert!(memb.contains("compressibility         = 4.5e-5 4.5e-5\n"));
    assert!(memb.contains("tc-grps                 = Protein_MEMB Water_and_ions\n"));
}

#[test]
fn biomolecular_presets_sanitize_invalid_numbers_and_reject_unknown_id() {
    let fallback = build_biomolecular_mdp_preset(
        "protein_ligand_md",
        f64::NAN,
        -10,
        -50.0,
        f64::INFINITY,
        None,
    )
    .unwrap();
    assert!(fallback.contains("dt                      = 0.002\n"));
    assert!(fallback.contains("ref_t                   = 310 310\n"));
    assert!(fallback.contains("ref_p                   = 1\n"));

    assert!(
        build_biomolecular_mdp_preset("unknown_preset", 0.002, 1000, 300.0, 1.0, None).is_err()
    );
}

#[tokio::test]
async fn biomolecular_preset_rpc_roundtrip_exposes_five_presets() {
    let value = dispatch_studio_rpc(
        &StudioRpcState::default(),
        "list_biomolecular_mdp_presets_cmd",
        &json!({}),
    )
    .await
    .expect("list RPC should succeed");
    assert_eq!(value.as_array().map(Vec::len), Some(5));
}

#[tokio::test]
async fn biomolecular_preset_rpc_roundtrip_builds_and_rejects_unknown() {
    let state = StudioRpcState::default();
    let value = dispatch_studio_rpc(
        &state,
        "build_biomolecular_mdp_preset_cmd",
        &json!({ "presetId": "protein_ligand_npt", "tempK": 310.0, "nsteps": 50000, "dt": 0.002, "pressBar": 1.0 }),
    )
    .await
    .expect("valid preset RPC should succeed");
    let mdp = value.as_str().expect("MDP RPC should return a string");
    assert!(mdp.contains("C-rescale"));
    assert!(mdp.contains("Protein_LIG"));

    let error = dispatch_studio_rpc(
        &state,
        "build_biomolecular_mdp_preset_cmd",
        &json!({ "preset_id": "not_a_preset" }),
    )
    .await;
    assert!(error.is_err());
}

#[tokio::test]
async fn pbs_script_rpc_roundtrip_accepts_frontend_aliases() {
    let value = dispatch_studio_rpc(
        &StudioRpcState::default(),
        "build_pbs_script_cmd",
        &json!({
            "cfg": {
                "job_name": "protein_md",
                "queue": "gpuq",
                "select_nodes": 1,
                "ncpus": 16,
                "mpiprocs": 2,
                "gpus": 1,
                "walltime": "12:00:00",
                "remote_workdir": "/scratch/protein_md",
                "env_script": null,
                "commands": [{ "program": "gmx", "args": ["mdrun"], "stdin": null, "description": "mdrun" }]
            }
        }),
    )
    .await
    .expect("PBS RPC should succeed");
    let script = value.as_str().expect("PBS RPC should return a string");
    assert!(script.contains("#PBS -N protein_md"));
    assert!(script.contains("ngpus=1"));
}
