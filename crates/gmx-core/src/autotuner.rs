use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs::File;
use std::io::Read;
use std::path::Path;

use crate::ecosystem::MdEngineKind;
use crate::runner::CommandSpec;
use crate::telemetry::MdTelemetrySnapshot;
use crate::text::{
    decode_text_bytes, validate_cli_arg, validate_engine_executable_path, validate_fs_path,
};
use crate::CoreError;

// ── 1. Host GPU & GROMACS `sm_120` PTX Pre-flight Probe ─────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GpuDeviceSummary {
    pub index: usize,
    pub name: String,
    pub compute_cap: String,
    pub vram_total_mib: u64,
    pub vram_used_mib: u64,
    pub temperature_c: f64,
    pub power_draw_w: f64,
    pub is_blackwell_sm120: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HostHardwareAudit {
    pub cpu_logical_threads: usize,
    pub recommended_single_job_ntomp: usize,
    pub gpus: Vec<GpuDeviceSummary>,
    pub gmx_version_line: Option<String>,
    pub gmx_cuda_targets: Option<String>,
    pub gmx_has_plumed: bool,
    pub sm120_ptx_compatible: Option<bool>,
    pub alerts: Vec<String>,
}

pub fn probe_host_hardware_and_gmx(gmx_bin: Option<&str>) -> HostHardwareAudit {
    let cpu_logical_threads = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(1);
    // On 8C/16T CPUs (e.g. Ryzen 7 9700X), 8 physical cores (-ntomp 8 -pin on) beats 16 HT threads
    let recommended_single_job_ntomp = if cpu_logical_threads >= 16 {
        8
    } else if cpu_logical_threads >= 8 {
        (cpu_logical_threads / 2).max(4)
    } else {
        cpu_logical_threads.max(1)
    };

    let gpus = query_nvidia_smi_gpus();
    let mut gmx_version_line = None;
    let mut gmx_cuda_targets = None;
    let mut gmx_has_plumed = false;
    let mut alerts = Vec::new();

    if let Some(bin) = gmx_bin.map(str::trim).filter(|s| !s.is_empty()) {
        if validate_engine_executable_path("gromacs", bin, None).is_ok() {
            if let Some(ver_text) = run_short_probe(bin, &["--version"]) {
                for line in ver_text.lines() {
                    let t = line.trim();
                    if gmx_version_line.is_none()
                        && t.to_ascii_lowercase().contains("gromacs version")
                    {
                        gmx_version_line = Some(t.to_string());
                    }
                    if t.to_ascii_lowercase().contains("cuda targets")
                        || t.to_ascii_lowercase().contains("gpu support")
                    {
                        gmx_cuda_targets = Some(t.to_string());
                    }
                    if t.to_ascii_lowercase().contains("plumed") {
                        gmx_has_plumed = true;
                    }
                }
            }
        }
    }

    let has_sm120 = gpus.iter().any(|g| g.is_blackwell_sm120);
    let sm120_ptx_compatible = if !has_sm120 {
        None
    } else if let Some(ref targets) = gmx_cuda_targets {
        let lower = targets.to_ascii_lowercase();
        if lower.contains("cuda targets") {
            let ok = lower.contains("120");
            if !ok {
                alerts.push(
                    "检测到 Blackwell 架构 GPU (sm_120)，但当前 gmx 二进制 CUDA targets 未包含 120，启动将触发 CUDA error #218 (cudaErrorInvalidPtx)；请切换至 sm120 专用编译版或 DynaMol CUDA。".into(),
                );
            }
            Some(ok)
        } else {
            None
        }
    } else {
        None
    };

    for gpu in &gpus {
        if gpu.temperature_c >= 78.0 {
            alerts.push(format!(
                "GPU #{} ({}) 当前温度 {:.1}°C >= 78°C 安全上限，不建议开启单卡双作业并发。",
                gpu.index, gpu.name, gpu.temperature_c
            ));
        }
    }

    HostHardwareAudit {
        cpu_logical_threads,
        recommended_single_job_ntomp,
        gpus,
        gmx_version_line,
        gmx_cuda_targets,
        gmx_has_plumed,
        sm120_ptx_compatible,
        alerts,
    }
}

fn run_short_probe(program: &str, args: &[&str]) -> Option<String> {
    let mut cmd = std::process::Command::new(program);
    cmd.args(args);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    let out = cmd.output().ok()?;
    let mut combined = decode_text_bytes(&out.stdout);
    if !out.stderr.is_empty() {
        combined.push('\n');
        combined.push_str(&decode_text_bytes(&out.stderr));
    }
    Some(combined)
}

fn query_nvidia_smi_gpus() -> Vec<GpuDeviceSummary> {
    let Some(raw) = run_short_probe(
        "nvidia-smi",
        &[
            "--query-gpu=index,name,compute_cap,memory.total,memory.used,temperature.gpu,power.draw",
            "--format=csv,noheader,nounits",
        ],
    ) else {
        return Vec::new();
    };
    let mut list = Vec::new();
    for line in raw.lines() {
        let parts: Vec<&str> = line.split(',').map(str::trim).collect();
        if parts.len() < 7 {
            continue;
        }
        let Ok(index) = parts[0].parse::<usize>() else {
            continue;
        };
        let name = parts[1].to_string();
        let compute_cap = parts[2].to_string();
        let vram_total_mib = parts[3].parse::<f64>().unwrap_or(0.0).max(0.0) as u64;
        let vram_used_mib = parts[4].parse::<f64>().unwrap_or(0.0).max(0.0) as u64;
        let temperature_c = parts[5].parse::<f64>().unwrap_or(0.0);
        let power_draw_w = parts[6].parse::<f64>().unwrap_or(0.0);
        let is_blackwell_sm120 = compute_cap.starts_with("12.");
        list.push(GpuDeviceSummary {
            index,
            name,
            compute_cap,
            vram_total_mib,
            vram_used_mib,
            temperature_c,
            power_draw_w,
            is_blackwell_sm120,
        });
    }
    list
}

// ── 2. MDP Performance Doctor & Thermodynamic-Equivalent Patcher ────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MdpPerfFinding {
    pub code: String,
    pub severity: String, // "CRITICAL" | "WARNING" | "INFO"
    pub key: String,
    pub current_value: String,
    pub recommended_value: String,
    pub rationale: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MdpAuditReport {
    pub stage_detected: String, // "em" | "nvt" | "npt" | "production"
    pub estimated_speedup_range: String,
    pub findings: Vec<MdpPerfFinding>,
    pub patched_mdp: String,
    pub recommended_mdrun_args: Vec<String>,
    pub recommend_cuda_graph: bool,
}

fn norm_mdp_key(raw: &str) -> String {
    raw.trim().to_ascii_lowercase().replace('_', "-")
}

pub fn lint_and_tune_mdp(
    mdp_text: &str,
    cpu_logical_threads: usize,
    has_gpu: bool,
) -> MdpAuditReport {
    let mut kv: BTreeMap<String, String> = BTreeMap::new();
    for line in mdp_text.lines() {
        let code_part = line.split(';').next().unwrap_or("").trim();
        if let Some((k, v)) = code_part.split_once('=') {
            kv.insert(norm_mdp_key(k), v.trim().to_string());
        }
    }

    let integrator = kv
        .get("integrator")
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_else(|| "md".into());
    let is_em = matches!(integrator.as_str(), "steep" | "cg" | "l-bfgs");
    let pcoupl = kv
        .get("pcoupl")
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_else(|| "no".into());
    let has_barostat = !matches!(pcoupl.as_str(), "" | "no" | "none");

    let stage_detected = if is_em {
        "em".to_string()
    } else if has_barostat {
        "npt".to_string()
    } else {
        "nvt".to_string()
    };

    let mut findings = Vec::new();
    let mut patches: BTreeMap<String, String> = BTreeMap::new();
    let mut speedup_score = 1.0f64;

    if !is_em {
        // 1. Check Parrinello-Rahman + small tau_p -> nstpcouple=2 GPU pipeline killer
        let tau_p = kv
            .get("tau-p")
            .and_then(|v| v.split_whitespace().next())
            .and_then(|v| v.parse::<f64>().ok());
        if has_barostat {
            if pcoupl == "berendsen" {
                findings.push(MdpPerfFinding {
                    code: "NON_CANONICAL_BERENDSEN_BAROSTAT".into(),
                    severity: "WARNING".into(),
                    key: "pcoupl".into(),
                    current_value: "Berendsen".into(),
                    recommended_value: "C-rescale".into(),
                    rationale: "Berendsen 控压不产生严格等温等压 (NPT) 涨落系综；GROMACS 2021+ 推荐一阶随机同构 C-rescale。".into(),
                });
                patches.insert("pcoupl".into(), "C-rescale".into());
            }
            if let Some(tp) = tau_p {
                if tp < 2.0 {
                    findings.push(MdpPerfFinding {
                        code: "HIGH_FREQ_PCOUPLE_CPU_GPU_SYNC".into(),
                        severity: "CRITICAL".into(),
                        key: "tau-p".into(),
                        current_value: format!("{tp}"),
                        recommended_value: "2.0".into(),
                        rationale: "tau_p < 2.0 ps（尤其配 Parrinello-Rahman 与 dt=0.001）会迫使 GROMACS 将 nstpcouple 压低至 2，每 2 步强制把维里张量同步回 CPU 缩放盒子，彻底打碎 GPU 驻留流水线！调至 2.0 ps 严格保持 300 K / 1 bar NPT 热力学性质不变，且减少 5–10 倍同步开销。".into(),
                    });
                    patches.insert("tau-p".into(), "2.0".into());
                    speedup_score += 0.75;
                }
            }
        }

        // 2. Check tcoupl Berendsen
        if let Some(tc) = kv.get("tcoupl") {
            if tc.eq_ignore_ascii_case("berendsen") {
                findings.push(MdpPerfFinding {
                    code: "NON_CANONICAL_BERENDSEN_THERMOSTAT".into(),
                    severity: "WARNING".into(),
                    key: "tcoupl".into(),
                    current_value: tc.clone(),
                    recommended_value: "V-rescale".into(),
                    rationale: "V-rescale 具备严格正则系综动能分布，且完全支持 GPU update 驻留。"
                        .into(),
                });
                patches.insert("tcoupl".into(), "V-rescale".into());
            }
        }

        // 3. Check nstcomm
        let nstcomm = kv
            .get("nstcomm")
            .and_then(|v| v.parse::<i64>().ok())
            .unwrap_or(100);
        if nstcomm > 0 && nstcomm < 100 {
            findings.push(MdpPerfFinding {
                code: "HIGH_FREQ_NSTCOMM_SYNC".into(),
                severity: "WARNING".into(),
                key: "nstcomm".into(),
                current_value: nstcomm.to_string(),
                recommended_value: "100".into(),
                rationale: "nstcomm = 10 沿袭自早期 CPU 模板，每 10 步将全体系速度传回 CPU 消除质心平动，频繁打断 CUDA Graph 与 GPU update。调至 100 物理完全等价。".into(),
            });
            patches.insert("nstcomm".into(), "100".into());
            speedup_score += 0.25;
        } else if !kv.contains_key("nstcomm") {
            patches.insert("nstcomm".into(), "100".into());
        }

        // 4. Check nstlist
        if let Some(nl_raw) = kv.get("nstlist") {
            if let Ok(nl) = nl_raw.parse::<i64>() {
                if nl > 0 && nl < 100 {
                    findings.push(MdpPerfFinding {
                        code: "LOW_NSTLIST_PAIRSEARCH_OVERHEAD".into(),
                        severity: "WARNING".into(),
                        key: "nstlist".into(),
                        current_value: nl.to_string(),
                        recommended_value: "100".into(),
                        rationale: "Verlet 缓冲方案会自动调整 rlist 保证能量守恒精度；nstlist < 100 会导致高频邻域表重建拖慢 GPU。".into(),
                    });
                    patches.insert("nstlist".into(), "100".into());
                    speedup_score += 0.25;
                }
            }
        } else {
            patches.insert("nstlist".into(), "100".into());
        }

        // 5. Check uncompressed .trr output flood (nstxout / nstvout / nstfout)
        for trr_key in ["nstxout", "nstvout", "nstfout"] {
            if let Some(val_str) = kv.get(trr_key) {
                if let Ok(v) = val_str.parse::<i64>() {
                    if v > 0 {
                        findings.push(MdpPerfFinding {
                            code: "UNCOMPRESSED_TRR_IO_BOTTLENECK".into(),
                            severity: "WARNING".into(),
                            key: trr_key.into(),
                            current_value: v.to_string(),
                            recommended_value: "0".into(),
                            rationale: format!(
                                "{trr_key} = {v} 会持续写出数十 GB 未压缩 .trr 阻塞磁盘与 PCIe；建议置 0 并仅保留 nstxout-compressed (.xtc)。"
                            ),
                        });
                        patches.insert(trr_key.into(), "0".into());
                        speedup_score += 0.20;
                    }
                }
            }
        }
        if !kv.contains_key("nstxout-compressed") && !kv.contains_key("nstxtcout") {
            patches.insert("nstxout-compressed".into(), "5000".into());
        }
    }

    // Apply patches line-by-line preserving user comments & ordering
    let mut applied_keys = std::collections::BTreeSet::new();
    let mut out_lines = Vec::new();
    for line in mdp_text.lines() {
        let (code_part, comment_part) = match line.split_once(';') {
            Some((c, cm)) => (c, Some(cm)),
            None => (line, None),
        };
        if let Some((raw_k, _)) = code_part.split_once('=') {
            let nk = norm_mdp_key(raw_k);
            if let Some(new_val) = patches.get(&nk) {
                applied_keys.insert(nk);
                let suffix = match comment_part {
                    Some(cm) => format!(" ; {cm}"),
                    None => " ; [AutoTuner GPU sync-tuned]".into(),
                };
                out_lines.push(format!("{:<23} = {new_val}{suffix}", raw_k.trim()));
                continue;
            }
        }
        out_lines.push(line.to_string());
    }
    for (k, v) in &patches {
        if !applied_keys.contains(k) {
            out_lines.push(format!(
                "{:<23} = {v} ; [AutoTuner added]",
                k.replace('-', "_")
            ));
        }
    }

    let ntomp = if cpu_logical_threads >= 16 {
        8
    } else if cpu_logical_threads >= 8 {
        (cpu_logical_threads / 2).max(4)
    } else {
        cpu_logical_threads.max(1)
    };

    let recommended_mdrun_args = if is_em {
        let mut a = vec![
            "-ntmpi".into(),
            "1".into(),
            "-ntomp".into(),
            ntomp.min(6).to_string(),
            "-pin".into(),
            "on".into(),
        ];
        if has_gpu {
            a.extend([
                "-gpu_id".into(),
                "0".into(),
                "-nb".into(),
                "gpu".into(),
                "-pme".into(),
                "cpu".into(),
                "-bonded".into(),
                "gpu".into(),
                "-update".into(),
                "cpu".into(),
            ]);
        }
        a
    } else {
        let mut a = vec![
            "-ntmpi".into(),
            "1".into(),
            "-ntomp".into(),
            ntomp.to_string(),
            "-pin".into(),
            "on".into(),
        ];
        if has_gpu {
            a.extend([
                "-gpu_id".into(),
                "0".into(),
                "-nb".into(),
                "gpu".into(),
                "-pme".into(),
                "gpu".into(),
                "-bonded".into(),
                "gpu".into(),
                "-update".into(),
                "gpu".into(),
            ]);
        }
        a
    };

    let estimated_speedup_range = if is_em || findings.is_empty() {
        "1.0x (已处于最优区间)".into()
    } else {
        let low = (speedup_score * 0.9).max(1.15);
        let high = (speedup_score * 1.35).min(2.60);
        format!("{low:.2}x – {high:.2}x")
    };

    MdpAuditReport {
        stage_detected,
        estimated_speedup_range,
        findings,
        patched_mdp: out_lines.join("\n") + "\n",
        recommended_mdrun_args,
        recommend_cuda_graph: has_gpu && !is_em,
    }
}

// ── 3. 20 ps Micro-Benchmark & Single-GPU Dual-Job `-pinoffset` Concurrency ─

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BenchmarkSuitePlan {
    pub steps_20ps: u64,
    pub tuned_mdp_filename: String,
    pub tuned_mdp_content: String,
    pub commands: Vec<CommandSpec>,
}

pub fn build_20ps_benchmark_plan(
    gmx_bin: &str,
    mdp_text: &str,
    gro_file: &str,
    top_file: &str,
    dt_ps: f64,
    cpu_logical_threads: usize,
    work_dir: Option<&Path>,
) -> Result<BenchmarkSuitePlan, CoreError> {
    validate_engine_executable_path("gromacs", gmx_bin, work_dir)?;
    validate_cli_arg(gro_file, "gro_file")?;
    validate_cli_arg(top_file, "top_file")?;
    let clean_dt = if dt_ps > 0.0 && dt_ps <= 0.02 {
        dt_ps
    } else {
        0.002
    };
    let steps_20ps = ((20.0 / clean_dt).round() as u64).clamp(1000, 100_000);
    let audit = lint_and_tune_mdp(mdp_text, cpu_logical_threads, true);
    let tuned_mdp_filename = "bench_20ps_tuned.mdp".to_string();

    let ntomp = audit
        .recommended_mdrun_args
        .windows(2)
        .find(|w| w[0] == "-ntomp")
        .map(|w| w[1].clone())
        .unwrap_or_else(|| "8".into());

    let gpu_flags: Vec<String> = vec![
        "-ntmpi".into(),
        "1".into(),
        "-ntomp".into(),
        ntomp,
        "-pin".into(),
        "on".into(),
        "-gpu_id".into(),
        "0".into(),
        "-nb".into(),
        "gpu".into(),
        "-pme".into(),
        "gpu".into(),
        "-bonded".into(),
        "gpu".into(),
        "-update".into(),
        "gpu".into(),
        "-nsteps".into(),
        steps_20ps.to_string(),
    ];

    let grompp_tuned = CommandSpec::new(
        gmx_bin,
        vec![
            "grompp".into(),
            "-f".into(),
            tuned_mdp_filename.clone(),
            "-c".into(),
            gro_file.trim().into(),
            "-p".into(),
            top_file.trim().into(),
            "-o".into(),
            "bench_tuned.tpr".into(),
            "-maxwarn".into(),
            "0".into(),
        ],
        "20ps 基准编译 (Sync-Tuned MDP, -maxwarn 0)",
    );

    let mut args_b = vec![
        "mdrun".into(),
        "-s".into(),
        "bench_tuned.tpr".into(),
        "-deffnm".into(),
        "bench_B_synced".into(),
    ];
    args_b.extend(gpu_flags.clone());
    let run_b = CommandSpec::new(gmx_bin, args_b, "Case B: 20ps 消除高频 CPU-GPU 同步基准");

    let mut args_c = vec![
        "mdrun".into(),
        "-s".into(),
        "bench_tuned.tpr".into(),
        "-deffnm".into(),
        "bench_C_cudagraph".into(),
    ];
    args_c.extend(gpu_flags);
    let run_c = CommandSpec::new(
        gmx_bin,
        args_c,
        "Case C: 20ps Sync-Tuned + GMX_CUDA_GRAPH=1 基准",
    )
    .with_env("GMX_CUDA_GRAPH", "1");

    Ok(BenchmarkSuitePlan {
        steps_20ps,
        tuned_mdp_filename,
        tuned_mdp_content: audit.patched_mdp,
        commands: vec![grompp_tuned, run_b, run_c],
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DualConcurrencyPlan {
    pub safe_to_run_dual: bool,
    pub vram_budget_mib: u64,
    pub projected_dual_vram_mib: u64,
    pub threads_per_job: usize,
    pub pinoffset_job_a: usize,
    pub pinoffset_job_b: usize,
    pub guard_reason: String,
    pub job_a_command: CommandSpec,
    pub job_b_command: CommandSpec,
}

#[allow(clippy::too_many_arguments)]
pub fn plan_dual_gpu_concurrency(
    gmx_bin: &str,
    deffnm_a: &str,
    deffnm_b: &str,
    cpu_logical_threads: usize,
    total_vram_mib: u64,
    single_job_vram_mib: u64,
    gpu_temp_c: f64,
    work_dir: Option<&Path>,
) -> Result<DualConcurrencyPlan, CoreError> {
    validate_engine_executable_path("gromacs", gmx_bin, work_dir)?;
    validate_cli_arg(deffnm_a, "deffnm_a")?;
    validate_cli_arg(deffnm_b, "deffnm_b")?;

    let vram_budget_mib = ((total_vram_mib as f64) * 0.80).floor() as u64;
    let projected_dual_vram_mib = single_job_vram_mib.saturating_mul(2);
    let half_threads = (cpu_logical_threads / 2).clamp(1, 16);
    let pinoffset_job_a = 0usize;
    let pinoffset_job_b = half_threads;

    let (safe_to_run_dual, guard_reason) = if cpu_logical_threads < 4 {
        (false, "CPU 逻辑线程少于 4，双并发会导致严重核争用。".into())
    } else if projected_dual_vram_mib > vram_budget_mib {
        (
            false,
            format!(
                "双作业预计显存 ({projected_dual_vram_mib} MiB) 超过 80% 安全水位 ({vram_budget_mib} MiB)，请保持单作业独占运行。"
            ),
        )
    } else if gpu_temp_c >= 78.0 {
        (
            false,
            format!("当前 GPU 温度 {gpu_temp_c:.1}°C >= 78.0°C 安全阈值，已阻断双并发。"),
        )
    } else {
        (
            true,
            format!(
                "通过安全护栏：双作业显存 {projected_dual_vram_mib}/{vram_budget_mib} MiB，物理核严格隔离 [0..{}] 与 [{}..{}]，预计总吞吐提升 1.5x–1.8x。",
                half_threads - 1,
                half_threads,
                half_threads * 2 - 1
            ),
        )
    };

    let build_one = |deffnm: &str, offset: usize, label: &str| {
        CommandSpec::new(
            gmx_bin,
            vec![
                "mdrun".into(),
                "-deffnm".into(),
                deffnm.trim().into(),
                "-ntmpi".into(),
                "1".into(),
                "-ntomp".into(),
                half_threads.to_string(),
                "-pin".into(),
                "on".into(),
                "-pinoffset".into(),
                offset.to_string(),
                "-gpu_id".into(),
                "0".into(),
                "-nb".into(),
                "gpu".into(),
                "-pme".into(),
                "gpu".into(),
                "-bonded".into(),
                "gpu".into(),
                "-update".into(),
                "gpu".into(),
                "-cpt".into(),
                "10".into(),
            ],
            label,
        )
        .with_env("GMX_CUDA_GRAPH", "1")
    };

    Ok(DualConcurrencyPlan {
        safe_to_run_dual,
        vram_budget_mib,
        projected_dual_vram_mib,
        threads_per_job: half_threads,
        pinoffset_job_a,
        pinoffset_job_b,
        guard_reason,
        job_a_command: build_one(deffnm_a, pinoffset_job_a, "单卡双并发 Job A (pinoffset=0)"),
        job_b_command: build_one(
            deffnm_b,
            pinoffset_job_b,
            &format!("单卡双并发 Job B (pinoffset={pinoffset_job_b})"),
        ),
    })
}

// ── 4. Binary Trajectory CRLF Corruption Guard & Smart `.cpt` Resume ────────

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BinaryIntegrityReport {
    pub file_path: String,
    pub bytes_scanned: usize,
    pub crlf_pairs: usize,
    pub bare_lf_count: usize,
    pub corrupted_ascii_transfer: bool,
    pub summary: String,
}

pub fn check_binary_trajectory_integrity(path: &Path) -> Result<BinaryIntegrityReport, CoreError> {
    validate_fs_path(path)?;
    let f = File::open(path)?;
    let mut buf = Vec::with_capacity(1024 * 1024);
    f.take(1024 * 1024).read_to_end(&mut buf)?;

    let mut crlf_pairs = 0usize;
    let mut bare_lf_count = 0usize;
    for i in 0..buf.len() {
        if buf[i] == b'\n' {
            if i > 0 && buf[i - 1] == b'\r' {
                crlf_pairs += 1;
            } else {
                bare_lf_count += 1;
            }
        }
    }
    let corrupted = crlf_pairs >= 16 && bare_lf_count == 0;
    let summary = if corrupted {
        format!(
            "严重警告：首 1 MiB 检出 {crlf_pairs} 处 CRLF 且 bare_LF = 0，该二进制轨迹/拓扑遭遇了 ASCII 模式传输损坏（不可逆），请以二进制重新拉取或从完好 .gro 续跑！"
        )
    } else {
        format!(
            "二进制字节完整性通过（扫描 {} 字节，bare_LF={}，CRLF={}）。",
            buf.len(),
            bare_lf_count,
            crlf_pairs
        )
    };
    Ok(BinaryIntegrityReport {
        file_path: path.display().to_string(),
        bytes_scanned: buf.len(),
        crlf_pairs,
        bare_lf_count,
        corrupted_ascii_transfer: corrupted,
        summary,
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SmartResumePlan {
    pub checkpoint_found: bool,
    pub checkpoint_file: String,
    pub note: String,
    pub command: CommandSpec,
}

pub fn build_smart_resume_command(
    work_dir: &Path,
    deffnm: &str,
    engine: MdEngineKind,
    exe_path: &str,
    gro_file: Option<&str>,
    top_file: Option<&str>,
) -> Result<SmartResumePlan, CoreError> {
    validate_fs_path(work_dir)?;
    let clean_name = deffnm.trim();
    validate_cli_arg(clean_name, "deffnm")?;
    if clean_name.is_empty()
        || clean_name.starts_with(['-', '.'])
        || clean_name.contains("..")
        || clean_name.contains('/')
        || clean_name.contains('\\')
    {
        return Err(CoreError::Validation(
            "deffnm 必须为当前工作区内的安全前缀名".into(),
        ));
    }
    validate_engine_executable_path(engine.as_str(), exe_path, Some(work_dir))?;

    let cpt_name = format!("{clean_name}.cpt");
    let cpt_exists = work_dir.join(&cpt_name).is_file();

    match engine {
        MdEngineKind::Gromacs => {
            let mut args = vec!["mdrun".into(), "-deffnm".into(), clean_name.to_string()];
            let note = if cpt_exists {
                args.extend(["-cpi".into(), cpt_name.clone(), "-append".into()]);
                format!("已确认 {cpt_name} 存在，启用 -cpi -append 无缝续跑追加。")
            } else {
                format!(
                    "未检测到 {cpt_name}：已自动省略 -cpi -append，避免 GROMACS 2026.3 报 'Could not do a restart with appending' 直接崩溃退出。"
                )
            };
            Ok(SmartResumePlan {
                checkpoint_found: cpt_exists,
                checkpoint_file: cpt_name,
                note,
                command: CommandSpec::new(
                    exe_path.trim(),
                    args,
                    &format!("GROMACS 安全智能续跑 ({clean_name})"),
                ),
            })
        }
        MdEngineKind::Dynamol => {
            let gro = gro_file.unwrap_or("frame.gro").trim();
            let top = top_file.unwrap_or("system.top").trim();
            validate_cli_arg(gro, "gro")?;
            validate_cli_arg(top, "top")?;
            let (args, note) = if cpt_exists {
                (
                    vec![
                        "resume".into(),
                        "--gro".into(),
                        gro.into(),
                        "--top".into(),
                        top.into(),
                        "--checkpoint-in".into(),
                        cpt_name.clone(),
                        "--device".into(),
                        "cuda".into(),
                        "--fast".into(),
                    ],
                    format!("已确认 DynaMol 原子级校验检查点 {cpt_name} 存在，启动精确续跑。"),
                )
            } else {
                (
                    vec![
                        "run".into(),
                        "--gro".into(),
                        gro.into(),
                        "--top".into(),
                        top.into(),
                        "--checkpoint-out".into(),
                        cpt_name.clone(),
                        "--device".into(),
                        "cuda".into(),
                        "--fast".into(),
                    ],
                    format!("未检测到 {cpt_name}，自动回退为全新启动并写出检查点。"),
                )
            };
            Ok(SmartResumePlan {
                checkpoint_found: cpt_exists,
                checkpoint_file: cpt_name,
                note,
                command: CommandSpec::new(
                    exe_path.trim(),
                    args,
                    &format!("DynaMol 智能检查点续跑 ({clean_name})"),
                ),
            })
        }
    }
}

/// Generate a Windows Low-Integrity-safe NVMe scratch staging PowerShell script.
pub fn build_windows_scratch_staging_script(
    job_name: &str,
    deffnm: &str,
    gmx_bin: &str,
) -> Result<String, CoreError> {
    validate_cli_arg(job_name, "job_name")?;
    validate_cli_arg(deffnm, "deffnm")?;
    validate_engine_executable_path("gromacs", gmx_bin, None)?;

    Ok(format!(
        "# GROMACS-Studio NVMe Scratch Staging Runner (规避 Windows fopen error 13 权限隔离与保护原始数据)\n\
$ErrorActionPreference = 'Stop'\n\
$SourceDir = (Get-Location).Path\n\
$ScratchDir = Join-Path $env:TEMP \"gmx_studio_scratch_{job_name}\"\n\
New-Item -ItemType Directory -Force -Path $ScratchDir | Out-Null\n\
Copy-Item -Path (Join-Path $SourceDir '*') -Destination $ScratchDir -Recurse -Force\n\
Push-Location $ScratchDir\n\
try {{\n\
  $mdArgs = @('mdrun', '-deffnm', '{deffnm}', '-ntmpi', '1', '-ntomp', '8', '-pin', 'on', '-nb', 'gpu', '-pme', 'gpu', '-bonded', 'gpu', '-update', 'gpu', '-cpt', '10')\n\
  if (Test-Path '{deffnm}.cpt') {{ $mdArgs += @('-cpi', '{deffnm}.cpt', '-append') }}\n\
  $env:GMX_CUDA_GRAPH = '1'\n\
  & '{gmx_bin}' @mdArgs\n\
  if (Test-Path '{deffnm}.xtc') {{ & '{gmx_bin}' check -f '{deffnm}.xtc' }}\n\
  Get-ChildItem -File | ForEach-Object {{ Get-FileHash $_.FullName -Algorithm SHA256 }} | Export-Csv -NoTypeInformation 'SHA256_MANIFEST.csv'\n\
  $ArchiveDir = Join-Path $SourceDir 'archived_verified_{job_name}'\n\
  New-Item -ItemType Directory -Force -Path $ArchiveDir | Out-Null\n\
  Move-Item -Path (Join-Path $ScratchDir '*') -Destination $ArchiveDir -Force\n\
}} finally {{\n\
  Pop-Location\n\
}}\n"
    ))
}

// ── 5. Physical Equilibration Gatekeeper & Reproducible OPV Workflow DAG ────

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EquilibrationGateVerdict {
    pub stage: String,
    pub passed: bool,
    pub checks: Vec<String>,
    pub blockers: Vec<String>,
    pub summary: String,
}

pub fn evaluate_equilibration_gate(
    stage: &str,
    snap: &MdTelemetrySnapshot,
    target_temp_k: f64,
    max_fmax_threshold: f64,
) -> EquilibrationGateVerdict {
    let mut checks = Vec::new();
    let mut blockers = Vec::new();

    if snap.has_non_finite {
        blockers.push("检出 NaN / Inf 非有限数值爆炸，严禁放行进入下一阶段。".into());
    } else {
        checks.push("数值有限性检查通过 (0 NaN/Inf)".into());
    }

    if snap.has_fatal_error {
        blockers.push("日志包含 Fatal error / 进程崩溃记录。".into());
    }

    if snap.lincs_warning_count > 0 {
        blockers.push(format!(
            "检出 {} 次 LINCS 键约束告警（目标门禁为 0），需减小步长或充分弛豫。",
            snap.lincs_warning_count
        ));
    } else {
        checks.push("键约束稳定性通过 (0 LINCS warnings)".into());
    }

    let st = stage.trim().to_ascii_lowercase();
    match st.as_str() {
        "em" | "minimize" => {
            if let Some(fmax) = snap.fmax {
                if fmax <= max_fmax_threshold {
                    checks.push(format!(
                        "最大原子受力收敛: Fmax = {fmax:.2} <= {max_fmax_threshold:.1} kJ/(mol·nm)"
                    ));
                } else {
                    blockers.push(format!(
                        "能量最小化未达标: Fmax = {fmax:.2} > {max_fmax_threshold:.1} kJ/(mol·nm)"
                    ));
                }
            } else if snap.converged == Some(true) {
                checks.push("日志已确认 Steepest Descents Fmax 收敛".into());
            } else {
                blockers.push("尚未读取到 Fmax 收敛记录。".into());
            }
        }
        "nvt" | "npt" | "evaporation" | "production" => {
            if let Some(temp) = snap.temperature {
                let rel_err = ((temp - target_temp_k).abs()) / target_temp_k.max(1.0);
                if rel_err <= 0.05 {
                    checks.push(format!(
                        "体系温度已平衡: {temp:.2} K（目标 {target_temp_k:.1} K，偏差 {:.2}% <= 5%）",
                        rel_err * 100.0
                    ));
                } else {
                    blockers.push(format!(
                        "体系温度偏离目标过大: {temp:.2} K（目标 {target_temp_k:.1} K，偏差 {:.1}% > 5%）",
                        rel_err * 100.0
                    ));
                }
            } else {
                blockers.push("尚未采集到温度热力学样本。".into());
            }
            if st == "npt" && snap.alerts.iter().any(|a| a.code == "VOLUME_COLLAPSE") {
                blockers.push("检出盒子体积持续单调坍缩，密度尚未平衡。".into());
            }
        }
        _ => {}
    }

    let passed = blockers.is_empty();
    let summary = if passed {
        format!("阶段 [{stage}] 物理平衡门禁全部通过，允许推进下一阶段。")
    } else {
        format!(
            "阶段 [{stage}] 物理平衡门禁拦截（{} 项未达标），已阻止盲目跑生产轨迹。",
            blockers.len()
        )
    };

    EquilibrationGateVerdict {
        stage: stage.to_string(),
        passed,
        checks,
        blockers,
        summary,
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OpvWorkflowTemplate {
    pub id: String,
    pub title: String,
    pub scenario: String,
    pub engines_supported: Vec<String>,
    pub stages: Vec<String>,
    pub gate_criteria: Vec<String>,
    pub downstream_deliverables: Vec<String>,
}

pub fn list_opv_workflow_templates() -> Vec<OpvWorkflowTemplate> {
    vec![
        OpvWorkflowTemplate {
            id: "opv_spincoat_evap".into(),
            title: "OPV 二元/三元共混旋涂溶剂挥发与热退火成膜".into(),
            scenario:
                "模拟给体:受体:第三组分在 CF/CB/CN 溶剂中的气液界面挥发浓缩、微相分离与热退火结晶"
                    .into(),
            engines_supported: vec![
                "dynamol (--evap-z 单次驻留事务蒸发)".into(),
                "gromacs (多轮 Z 轴空间删溶剂 SA)".into(),
            ],
            stages: vec![
                "1. EM 软核/最速下降消碰 (Fmax < 1000)".into(),
                "2. NVT 300 K 等容预热 (tau_t=0.1, V-rescale)".into(),
                "3. 半各向同性 NPT 溶液平衡 (C-rescale, tau_p=2.0)".into(),
                "4. 3dc + 9-3 墙气液界面动态溶剂挥发 (.dmtj / 多轮 .gro)".into(),
                "5. 300 K → 420 K → 300 K 热退火与干膜平衡采样".into(),
            ],
            gate_criteria: vec![
                "Fmax <= 1000 kJ/(mol·nm) 且 0 NaN/Inf".into(),
                "温度偏差 <= ±5% 且 0 LINCS warnings".into(),
                "残余溶剂比例降至目标阈值且薄膜 Z 轴密度 ρ(z) 收敛".into(),
            ],
            downstream_deliverables: vec![
                "ecofig.style.v1: 垂直组分密度 ρ(z)、π-π 堆积 g(r)、Herman P₂ 取向度 600 DPI 组图"
                    .into(),
                "molnova.scene.v1: 给受体双色互穿网络 600 DPI AO 离线渲染大图".into(),
            ],
        },
        OpvWorkflowTemplate {
            id: "opv_dimer_pmf".into(),
            title: "给受体 π-π 二聚体解离自由能曲线 (Umbrella / Pull + WHAM)".into(),
            scenario: "定量表征 D-A / A-A / D-Guest 分子间结合自由能 ΔG 与最佳堆叠间距".into(),
            engines_supported: vec![
                "gromacs (pull + wham)".into(),
                "dynamol (--umbrella + wham/mbar)".into(),
            ],
            stages: vec![
                "1. 复合物盒子消碰与溶剂化平衡".into(),
                "2. 恒速牵引 SMD 生成 0.32–2.20 nm 反应坐标窗口".into(),
                "3. 多窗口伞形采样 (Umbrella Sampling, 20ps 基准调优并发)".into(),
                "4. WHAM / MBAR 重建 PMF 自由能剖面与 Bootstrap 误差棒".into(),
            ],
            gate_criteria: vec![
                "相邻伞形窗口直方图重叠度 >= 15%".into(),
                "Bootstrap 统计不确定度 <= 1.0 kJ/mol".into(),
            ],
            downstream_deliverables: vec![
                "ecofig.style.v1: 带误差阴影的 PMF ΔG(r) 出版级矢量 SVG + LaTeX 三线表".into(),
            ],
        },
        OpvWorkflowTemplate {
            id: "opv_multiscale_transport".into(),
            title: "薄膜形貌 → CalChem 转移积分 Vij → DynaMol KPM-TLT 电荷输运闭环".into(),
            scenario:
                "打通 MolForge → CalChem → DynaMol → MolNova 跨尺度载流子迁移率与 ToF 光电流预测"
                    .into(),
            engines_supported: vec!["dynamol (analyze + transport)".into()],
            stages: vec![
                "1. 干膜平衡轨迹抽帧提取共轭骨架 π-π 邻接对".into(),
                "2. 联动 CalChem opv-params 计算 opv.qc_couplings.v1 (Vij, λh/λe)".into(),
                "3. DynaMol transport 执行 3D 相纯度、渗流网络与 KPM-TLT / Marcus kMC".into(),
                "4. 导出迁移率场依赖曲线与 MolNova 3D 渗流通道场景包".into(),
            ],
            gate_criteria: vec![
                "干膜最后 20% 采样窗口势能与相纯度无单调漂移".into(),
                "opv.qc_couplings.v1 分子对映射覆盖率 >= 95%".into(),
            ],
            downstream_deliverables: vec![
                "ecofig.style.v1: μ(E) Poole-Frenkel 曲线、ToF 瞬态光电流与相纯度图".into(),
                "molnova.scene.v1: 3D 渗流网络与 IGMH 等值面 600 DPI 顶刊图".into(),
            ],
        },
    ]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mdp_doctor_catches_parrinello_small_taup_nstcomm_and_trr_flood() {
        let legacy_mdp = "\
integrator = md
dt = 0.001
nsteps = 1000000
tcoupl = Berendsen
pcoupl = Parrinello-Rahman
tau_p = 0.5
nstcomm = 10
nstlist = 20
nstxout = 2000
nstvout = 2000
";
        let report = lint_and_tune_mdp(legacy_mdp, 16, true);
        assert_eq!(report.stage_detected, "npt");
        assert!(report
            .findings
            .iter()
            .any(|f| f.code == "HIGH_FREQ_PCOUPLE_CPU_GPU_SYNC"));
        assert!(report
            .findings
            .iter()
            .any(|f| f.code == "HIGH_FREQ_NSTCOMM_SYNC"));
        assert!(report
            .findings
            .iter()
            .any(|f| f.code == "UNCOMPRESSED_TRR_IO_BOTTLENECK"));
        assert!(report.patched_mdp.contains("2.0"));
        assert!(report.patched_mdp.contains("100"));
        assert!(report.recommend_cuda_graph);
        assert!(report
            .recommended_mdrun_args
            .windows(2)
            .any(|w| w == ["-ntomp", "8"]));
    }

    #[test]
    fn dual_concurrency_enforces_vram_and_temp_guardrails() {
        // RTX 5060 Ti 8192 MiB, single job 1500 MiB, 62°C -> SAFE
        let ok_plan =
            plan_dual_gpu_concurrency("gmx", "md1", "md2", 16, 8192, 1500, 62.0, None).unwrap();
        assert!(ok_plan.safe_to_run_dual);
        assert_eq!(ok_plan.threads_per_job, 8);
        assert_eq!(ok_plan.pinoffset_job_a, 0);
        assert_eq!(ok_plan.pinoffset_job_b, 8);

        // Over VRAM budget (2 * 3800 = 7600 > 6553) -> BLOCKED
        let over_vram =
            plan_dual_gpu_concurrency("gmx", "md1", "md2", 16, 8192, 3800, 62.0, None).unwrap();
        assert!(!over_vram.safe_to_run_dual);
    }

    #[test]
    fn detects_ascii_crlf_binary_corruption_and_smart_cpt_resume() {
        let dir = std::env::temp_dir().join(format!("gmx_autotuner_test_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        let bad_xtc = dir.join("corrupted.xtc");
        std::fs::write(&bad_xtc, b"header\r\nframe1\r\n".repeat(20)).unwrap();
        let rep = check_binary_trajectory_integrity(&bad_xtc).unwrap();
        assert!(rep.corrupted_ascii_transfer);

        let good_xtc = dir.join("good.xtc");
        std::fs::write(&good_xtc, [0x00u8, 0x0A, 0xFF, 0x0D, 0x0A, 0x0A, 0x42]).unwrap();
        let rep_ok = check_binary_trajectory_integrity(&good_xtc).unwrap();
        assert!(!rep_ok.corrupted_ascii_transfer);

        // Smart resume WITHOUT .cpt -> must NOT contain -cpi / -append
        let r1 =
            build_smart_resume_command(&dir, "md_prod", MdEngineKind::Gromacs, "gmx", None, None)
                .unwrap();
        assert!(!r1.checkpoint_found);
        assert!(!r1.command.args.contains(&"-cpi".to_string()));

        // Create md_prod.cpt -> must include -cpi md_prod.cpt -append
        std::fs::write(dir.join("md_prod.cpt"), b"cpt").unwrap();
        let r2 =
            build_smart_resume_command(&dir, "md_prod", MdEngineKind::Gromacs, "gmx", None, None)
                .unwrap();
        assert!(r2.checkpoint_found);
        assert!(r2.command.args.contains(&"-cpi".to_string()));
        assert!(r2.command.args.contains(&"-append".to_string()));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn equilibration_gatekeeper_blocks_unconverged_and_passes_clean() {
        let mut snap = MdTelemetrySnapshot::empty("nvt.log");
        snap.temperature = Some(299.4);
        snap.lincs_warning_count = 0;
        let pass = evaluate_equilibration_gate("nvt", &snap, 300.0, 1000.0);
        assert!(pass.passed);

        snap.lincs_warning_count = 3;
        let fail = evaluate_equilibration_gate("nvt", &snap, 300.0, 1000.0);
        assert!(!fail.passed);
    }
}
