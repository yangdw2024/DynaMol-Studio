import type {
  BenchmarkSuitePlan,
  BinaryIntegrityReport,
  CommandSpec,
  DualConcurrencyPlan,
  DualEngineRunRequest,
  DynamolRunBundle,
  EquilibrationGateVerdict,
  HostHardwareAudit,
  MdEngineKind,
  MdpAuditReport,
  MolnovaSceneRequest,
  MolnovaSceneV1,
  OpvMoleculeV1,
  OpvQcCouplingsV1,
  OpvWorkflowTemplate,
  ProvenanceVerifyReport,
  RunBundleExportRequest,
  RunBundleSummary,
  SmartResumePlan,
} from "../../types/gromacs";
import { invokeOrPreview } from "./transport";

export async function probeHostHardware(gmxBin?: string): Promise<HostHardwareAudit> {
  return invokeOrPreview<HostHardwareAudit>(
    "probe_host_hardware_cmd",
    { gmxBin: gmxBin ?? null },
    () => {
      const threads = typeof navigator !== "undefined" ? navigator.hardwareConcurrency || 16 : 16;
      return {
        cpu_logical_threads: threads,
        recommended_single_job_ntomp: Math.min(8, Math.max(4, Math.floor(threads / 2))),
        gpus: [
          {
            index: 0,
            name: "NVIDIA GeForce RTX 5060 Ti (浏览器预览示例)",
            compute_cap: "12.0",
            vram_total_mib: 8192,
            vram_used_mib: 1420,
            temperature_c: 54.0,
            power_draw_w: 62.5,
            is_blackwell_sm120: true,
          },
        ],
        gmx_version_line: "GROMACS version: 2026.3-AVX512-CUDA-sm120 (Preview)",
        gmx_cuda_targets: "CUDA targets: 89;90;120",
        gmx_has_plumed: true,
        sm120_ptx_compatible: true,
        alerts: [],
      };
    }
  );
}

export async function lintAndTuneMdp(
  mdpText: string,
  cpuThreads = 16,
  hasGpu = true
): Promise<MdpAuditReport> {
  return invokeOrPreview<MdpAuditReport>(
    "lint_and_tune_mdp_cmd",
    { mdpText, cpuThreads, hasGpu },
    () => {
      const hasSmallTauP = /tau[-_]p\s*=\s*0\.[0-9]+/i.test(mdpText);
      const findings: MdpAuditReport["findings"] = hasSmallTauP
        ? [
            {
              code: "HIGH_FREQ_PCOUPLE_CPU_GPU_SYNC",
              severity: "CRITICAL",
              key: "tau_p",
              current_value: "0.5",
              recommended_value: "2.0",
              rationale:
                "tau_p < 2.0 ps 会导致 nstpcouple=2 高频 CPU-GPU 维里同步，调至 2.0 ps 热力学等价且提速 1.5x–2.2x。",
            },
          ]
        : [];
      const patched = mdpText.replace(
        /tau([-_])p\s*=\s*0\.[0-9]+/gi,
        "tau$1p = 2.0 ; [AutoTuner]"
      );
      return {
        stage_detected: "npt",
        estimated_speedup_range: findings.length > 0 ? "1.55x – 2.25x" : "1.0x (已处于最优区间)",
        findings,
        patched_mdp: patched,
        recommended_mdrun_args: [
          "-ntmpi", "1", "-ntomp", "8", "-pin", "on", "-gpu_id", "0",
          "-nb", "gpu", "-pme", "gpu", "-bonded", "gpu", "-update", "gpu",
        ],
        recommend_cuda_graph: hasGpu,
      };
    }
  );
}

export async function build20psBenchmark(params: {
  gmxBin: string;
  mdpText: string;
  groFile: string;
  topFile: string;
  dtPs: number;
  cpuThreads: number;
  workDir?: string;
}): Promise<BenchmarkSuitePlan> {
  return invokeOrPreview<BenchmarkSuitePlan>(
    "build_20ps_benchmark_cmd",
    { ...params, workDir: params.workDir ?? null },
    () => {
      const steps = Math.round(20.0 / Math.max(params.dtPs, 0.001));
      return {
        steps_20ps: steps,
        tuned_mdp_filename: "bench_20ps_tuned.mdp",
        tuned_mdp_content: params.mdpText,
        commands: [
          {
            program: params.gmxBin,
            args: ["grompp", "-f", "bench_20ps_tuned.mdp", "-c", params.groFile, "-p", params.topFile, "-o", "bench_tuned.tpr", "-maxwarn", "0"],
            stdin: null,
            description: "20ps 基准编译 (Sync-Tuned MDP)",
          },
          {
            program: params.gmxBin,
            args: ["mdrun", "-s", "bench_tuned.tpr", "-deffnm", "bench_C_cudagraph", "-nsteps", String(steps), "-ntmpi", "1", "-ntomp", "8", "-pin", "on", "-nb", "gpu", "-pme", "gpu", "-bonded", "gpu", "-update", "gpu"],
            stdin: null,
            description: "Case C: 20ps Sync-Tuned + GMX_CUDA_GRAPH=1 基准",
            env: [["GMX_CUDA_GRAPH", "1"]],
          },
        ],
      };
    }
  );
}

export async function planDualGpuConcurrency(params: {
  gmxBin: string;
  deffnmA: string;
  deffnmB: string;
  cpuThreads: number;
  totalVramMib: number;
  singleJobVramMib: number;
  gpuTempC: number;
  workDir?: string;
}): Promise<DualConcurrencyPlan> {
  return invokeOrPreview<DualConcurrencyPlan>(
    "plan_dual_gpu_concurrency_cmd",
    { ...params, workDir: params.workDir ?? null },
    () => {
      const budget = Math.floor(params.totalVramMib * 0.8);
      const dual = params.singleJobVramMib * 2;
      const half = Math.max(1, Math.floor(params.cpuThreads / 2));
      const safe = dual <= budget && params.gpuTempC < 78.0 && params.cpuThreads >= 4;
      return {
        safe_to_run_dual: safe,
        vram_budget_mib: budget,
        projected_dual_vram_mib: dual,
        threads_per_job: half,
        pinoffset_job_a: 0,
        pinoffset_job_b: half,
        guard_reason: safe
          ? `通过显存与温控护栏 (${dual}/${budget} MiB)，物理核隔离 [0..${half - 1}] 与 [${half}..${half * 2 - 1}]。`
          : `超出安全护栏 (${dual}/${budget} MiB 或温度 >= 78°C)，建议单作业独占运行。`,
        job_a_command: {
          program: params.gmxBin,
          args: ["mdrun", "-deffnm", params.deffnmA, "-ntmpi", "1", "-ntomp", String(half), "-pin", "on", "-pinoffset", "0", "-gpu_id", "0", "-nb", "gpu", "-pme", "gpu", "-bonded", "gpu", "-update", "gpu"],
          stdin: null,
          description: "单卡双并发 Job A (pinoffset=0)",
          env: [["GMX_CUDA_GRAPH", "1"]],
        },
        job_b_command: {
          program: params.gmxBin,
          args: ["mdrun", "-deffnm", params.deffnmB, "-ntmpi", "1", "-ntomp", String(half), "-pin", "on", "-pinoffset", String(half), "-gpu_id", "0", "-nb", "gpu", "-pme", "gpu", "-bonded", "gpu", "-update", "gpu"],
          stdin: null,
          description: `单卡双并发 Job B (pinoffset=${half})`,
          env: [["GMX_CUDA_GRAPH", "1"]],
        },
      };
    }
  );
}

export async function checkBinaryIntegrity(filePath: string): Promise<BinaryIntegrityReport> {
  return invokeOrPreview<BinaryIntegrityReport>(
    "check_binary_integrity_cmd",
    { filePath },
    () => ({
      file_path: filePath,
      bytes_scanned: 1048576,
      crlf_pairs: 2,
      bare_lf_count: 4110,
      corrupted_ascii_transfer: false,
      summary: "二进制字节完整性检查通过（浏览器预览示例）。",
    })
  );
}

export async function buildSmartResume(params: {
  workDir: string;
  deffnm: string;
  engine: MdEngineKind;
  exePath: string;
  groFile?: string;
  topFile?: string;
}): Promise<SmartResumePlan> {
  return invokeOrPreview<SmartResumePlan>(
    "build_smart_resume_cmd",
    { ...params, groFile: params.groFile ?? null, topFile: params.topFile ?? null },
    () => ({
      checkpoint_found: true,
      checkpoint_file: `${params.deffnm}.cpt`,
      note: "已确认检查点存在，动态挂载续跑参数（预览示例）。",
      command: {
        program: params.exePath,
        args:
          params.engine === "dynamol"
            ? ["resume", "--gro", params.groFile || "frame.gro", "--top", params.topFile || "system.top", "--checkpoint-in", `${params.deffnm}.cpt`, "--device", "cuda", "--fast"]
            : ["mdrun", "-deffnm", params.deffnm, "-cpi", `${params.deffnm}.cpt`, "-append"],
        stdin: null,
        description: `${params.engine} 智能安全续跑 (${params.deffnm})`,
      },
    })
  );
}

export async function buildScratchStagingScript(params: {
  jobName: string;
  deffnm: string;
  gmxBin: string;
}): Promise<string> {
  return invokeOrPreview<string>(
    "build_scratch_staging_script_cmd",
    params,
    () => `# NVMe Scratch Staging Preview (${params.jobName})\n& '${params.gmxBin}' mdrun -deffnm '${params.deffnm}' -pin on\n`
  );
}

export async function evaluateEquilibrationGate(params: {
  stage: string;
  logPath: string;
  targetTempK: number;
  maxFmax: number;
}): Promise<EquilibrationGateVerdict> {
  return invokeOrPreview<EquilibrationGateVerdict>("evaluate_equilibration_gate_cmd", params, () => ({
    stage: params.stage,
    passed: true,
    checks: [
      "数值有限性检查通过 (0 NaN/Inf)",
      "键约束稳定性通过 (0 LINCS warnings)",
      `热力学平衡判据满足 (目标 ${params.targetTempK} K ± 5%，浏览器预览示例)`,
    ],
    blockers: [],
    summary: `阶段 [${params.stage}] 物理平衡门禁通过（示例预览模式）。`,
  }));
}

export async function listOpvWorkflowTemplates(): Promise<OpvWorkflowTemplate[]> {
  return invokeOrPreview<OpvWorkflowTemplate[]>("list_opv_workflow_templates_cmd", {}, () => [
    {
      id: "opv_spincoat_evap",
      title: "OPV 二元/三元共混旋涂溶剂挥发与热退火成膜",
      scenario: "给体:受体:第三组分在 CF/CB/CN 溶剂中的气液界面挥发浓缩与热退火结晶",
      engines_supported: ["dynamol (--evap-z 单次驻留事务蒸发)", "gromacs (多轮 Z 轴空间删溶剂 SA)"],
      stages: ["1. EM 消碰", "2. NVT 300 K 预热", "3. 半各向同性 NPT 平衡", "4. 动态溶剂挥发", "5. 热退火成膜"],
      gate_criteria: ["Fmax <= 1000 kJ/(mol·nm)", "温度偏差 <= ±5% 且 0 LINCS warnings"],
      downstream_deliverables: ["ecofig.style.v1: ρ(z) / g(r) / Herman P₂", "molnova.scene.v1: 600 DPI 3D 形貌图"],
    },
    {
      id: "opv_dimer_pmf",
      title: "给受体 π-π 二聚体解离自由能曲线 (Umbrella + WHAM)",
      scenario: "定量表征 D-A / A-A / D-Guest 结合自由能 ΔG",
      engines_supported: ["gromacs (pull + wham)", "dynamol (--umbrella + wham/mbar)"],
      stages: ["1. 复合物平衡", "2. 牵引生成窗口", "3. 多窗口伞形采样", "4. WHAM / MBAR 重建 PMF"],
      gate_criteria: ["相邻窗口重叠度 >= 15%", "Bootstrap 误差 <= 1.0 kJ/mol"],
      downstream_deliverables: ["ecofig.style.v1: PMF ΔG(r) 矢量图 + LaTeX 三线表"],
    },
    {
      id: "opv_multiscale_transport",
      title: "薄膜形貌 → CalChem Vij → DynaMol KPM-TLT 电荷输运闭环",
      scenario: "打通 MolForge → CalChem → DynaMol → MolNova 跨尺度迁移率预测",
      engines_supported: ["dynamol (analyze + transport)"],
      stages: ["1. 干膜抽帧提取 π-π 对", "2. CalChem opv-params 计算 Vij/λ", "3. DynaMol transport (KPM-TLT / ToF)", "4. MolNova 3D 渗流通道渲染"],
      gate_criteria: ["相纯度无单调漂移", "opv.qc_couplings.v1 覆盖率 >= 95%"],
      downstream_deliverables: ["ecofig.style.v1: μ(E) 与 ToF 光电流图", "molnova.scene.v1: 渗流网络 600 DPI 大图"],
    },
  ]);
}

export async function exportRunBundle(
  workDir: string,
  req: RunBundleExportRequest
): Promise<RunBundleSummary> {
  return invokeOrPreview<RunBundleSummary>("export_run_bundle_cmd", { workDir, req }, () => {
    const bundle: DynamolRunBundle = {
      schema: "dynamol.run_bundle.v1",
      engine: req.engine,
      title: req.title,
      structure_gro: req.structure_gro,
      topology_top: req.topology_top,
      itp_dir: "itp",
      mdp_file: req.mdp_file,
      workflow_file: req.include_workflow ? "workflow.json" : null,
      telemetry_jsonl: "outputs/telemetry.jsonl",
      trajectory_out: req.evap_z !== null ? "outputs/traj.dmtj" : "outputs/traj.xtc",
      molnova_scene: "outputs/molnova_scene.json",
      created_at_utc: new Date().toISOString(),
    };
    return {
      bundle_dir: workDir,
      bundle_json_path: `${workDir}/bundle.json`,
      workflow_json_path: req.include_workflow ? `${workDir}/workflow.json` : null,
      included_itps: ["itp/pm6_resp.itp", "itp/btp_resp.itp"],
      bundle,
    };
  });
}

export async function inspectRunBundle(workDir: string): Promise<DynamolRunBundle | null> {
  return invokeOrPreview<DynamolRunBundle | null>("inspect_run_bundle_cmd", { workDir }, () => null);
}

export async function buildDualEngineMdCommands(
  req: DualEngineRunRequest,
  workDir?: string
): Promise<CommandSpec[]> {
  return invokeOrPreview<CommandSpec[]>(
    "build_dual_engine_md_cmd",
    { req, workDir: workDir ?? null },
    () => {
      if (req.engine === "dynamol") {
        const args = ["run", "--gro", req.gro, "--top", req.top, "--mdp", req.mdp, "--device", req.device, "--fast"];
        if (req.evap_z !== null) args.push("--3dc", "--z-walls", "--evap-z", String(req.evap_z));
        if (req.emit_telemetry_jsonl) args.push("--telemetry-jsonl", "outputs/telemetry.jsonl");
        return [{ program: req.executable, args, stdin: null, description: `DynaMol 模拟 (${req.deffnm})` }];
      }
      return [
        {
          program: req.executable,
          args: ["grompp", "-f", req.mdp, "-c", req.gro, "-p", req.top, "-o", `${req.deffnm}.tpr`, "-maxwarn", String(req.maxwarn ?? 0)],
          stdin: null,
          description: `GROMACS grompp (${req.deffnm}.tpr)`,
        },
        {
          program: req.executable,
          args: ["mdrun", "-deffnm", req.deffnm, "-ntmpi", "1", "-ntomp", String(req.ntomp), "-pin", "on"],
          stdin: null,
          description: `GROMACS mdrun (${req.deffnm})`,
        },
      ];
    }
  );
}

export async function buildDynamolAnalysis(params: {
  exe: string;
  task: "opv_analyze" | "opv_transport";
  trajFile: string;
  topFile: string;
  csvOutDir: string;
  kmcMode?: string;
  couplingJson?: string;
  workDir: string;
}): Promise<CommandSpec> {
  return invokeOrPreview<CommandSpec>(
    "build_dynamol_analysis_cmd",
    { ...params, kmcMode: params.kmcMode ?? null, couplingJson: params.couplingJson ?? null },
    () => ({
      program: params.exe,
      args:
        params.task === "opv_transport"
          ? ["transport", params.trajFile, "--top", params.topFile, "--kmc-mode", params.kmcMode || "all", "--csv-dir", params.csvOutDir]
          : ["analyze", params.trajFile, "--top", params.topFile, "--eq-skip", "0.2", "--csv-dir", params.csvOutDir],
      stdin: null,
      description: `DynaMol ${params.task} → ${params.csvOutDir}`,
    })
  );
}

export async function buildCloudMuseScript(params: {
  jobName: string;
  gpuTier: string;
  commands: CommandSpec[];
}): Promise<string> {
  return invokeOrPreview<string>(
    "build_cloud_muse_script_cmd",
    params,
    () =>
      `#!/usr/bin/env bash\n# Cloud-Ops-Muse (${params.gpuTier})\nset -euo pipefail\n` +
      params.commands.map((c) => `${c.program} ${c.args.join(" ")}`).join("\n") +
      "\n"
  );
}

export async function exportMolnovaScene(
  workDir: string,
  req: MolnovaSceneRequest
): Promise<{ scene_path: string; scene: MolnovaSceneV1 }> {
  return invokeOrPreview<{ scene_path: string; scene: MolnovaSceneV1 }>(
    "export_molnova_scene_cmd",
    { workDir, req },
    () => ({
      scene_path: `${workDir}/outputs/molnova_scene.json`,
      scene: {
        schema: "molnova.scene.v1",
        title: req.title,
        preset: "journal-glossy-cpk",
        background: req.background,
        projection: "orthographic",
        resolution: [3840, 2160],
        dpi: req.dpi,
        lighting: {
          style: "ao-glossy-tachyon",
          ao_samples: 32,
          ao_ambient: 0.8,
          ao_direct: 0.42,
          shadows: "soft",
        },
        inputs: {
          structure: req.structure_file,
          trajectory: req.trajectory_file,
          topology: req.topology_file,
        },
        layers: [
          {
            selection: `resname ${req.donor_resname || "PM6"}`,
            style: "licorice",
            color_mode: "uniform",
            color: "#0072B2",
            material: "ao_chalky",
            opacity: 0.88,
          },
          {
            selection: `resname ${req.acceptor_resname || "BTP"}`,
            style: "cpk_ball_stick",
            color_mode: "uniform",
            color: "#D55E00",
            material: "ao_chalky",
            opacity: 1.0,
          },
        ],
      },
    })
  );
}

export async function buildMolnovaRenderCommand(params: {
  molnovaBin: string;
  sceneRelPath: string;
  headlessOutPng: string | null;
  workDir?: string;
  dpi: number;
}): Promise<CommandSpec> {
  return invokeOrPreview<CommandSpec>(
    "build_molnova_render_cmd",
    { ...params, workDir: params.workDir ?? null },
    () => ({
      program: params.molnovaBin,
      args: params.headlessOutPng
        ? ["render", params.sceneRelPath, "--out", params.headlessOutPng, "--dpi", String(params.dpi)]
        : [params.sceneRelPath],
      stdin: null,
      description: "MolNova 600 DPI 顶刊 3D 渲染",
    })
  );
}

export async function inspectQcCouplings(workDir: string): Promise<OpvQcCouplingsV1[]> {
  return invokeOrPreview<OpvQcCouplingsV1[]>("inspect_qc_couplings_cmd", { workDir }, () => []);
}

export async function verifyProvenance(workDir: string): Promise<ProvenanceVerifyReport> {
  return invokeOrPreview<ProvenanceVerifyReport>("verify_provenance_cmd", { workDir }, () => ({
    provenance_path: `${workDir}/provenance.json`,
    passed: true,
    checked_artifacts: 4,
    mismatches: [],
    provenance: {
      schema: "molforge.provenance.v1",
      generator: "DynaMol-Studio/0.5.0",
      smiles_or_2d_sha256: "demo",
      conformer_3d_xyz_sha256: "demo",
      forcefield_itp_sha256: "demo",
      mdp_sha256: "demo",
      topology_top_sha256: "demo",
      structure_file: "demo_md.gro",
      topology_file: "topol.top",
      mdp_file: "md.mdp",
      itp_file_hashes: {},
      created_at_utc: "2026-12-27T00:00:00Z",
    },
  }));
}

export async function inspectOpvMolecules(workDir: string): Promise<OpvMoleculeV1[]> {
  return invokeOrPreview<OpvMoleculeV1[]>("inspect_opv_molecules_cmd", { workDir }, () => []);
}

export async function buildMolforgePipeline(params: {
  workDir: string;
  dynamolExe: string;
  device?: string;
  ntomp?: number;
}): Promise<CommandSpec[]> {
  return invokeOrPreview<CommandSpec[]>(
    "build_molforge_pipeline_cmd",
    {
      workDir: params.workDir,
      dynamolExe: params.dynamolExe,
      device: params.device ?? "cuda",
      ntomp: params.ntomp ?? 8,
    },
    () => [
      {
        program: params.dynamolExe,
        args: ["run", "--gro", "demo_md.gro", "--top", "topol.top", "--mdp", "md.mdp", "--device", params.device || "cuda", "--fast"],
        stdin: null,
        description: "DynaMol GPU 薄膜动力学 (MolForge 契约包)",
      },
    ]
  );
}
