import type {
  DemoWorkspaceSummary,
  TopologyPreflightReport,
  ValidationResult,
  WorkspaceOverview,
} from "../../types/gromacs";
import { invokeOrPreview, invokeTauriNative, isTauriRuntime } from "./transport";

export interface EnvironmentProbe {
  os: string;
  arch: string;
  cpu_threads: number;
  detected_gmx: string | null;
  detected_dynamol?: string | null;
  detected_molnova?: string | null;
  wsl_distros: string[];
  ssh_hosts: string[];
}

export async function inspectWorkspace(workspaceDir: string): Promise<WorkspaceOverview> {
  return invokeOrPreview<WorkspaceOverview>("inspect_workspace", { workspaceDir }, () => ({
    workspace_dir: workspaceDir,
    exists: true,
    pdb_files: ["protein.pdb"],
    gro_files: [
      "demo_md.gro",
      "processed.gro",
      "newbox.gro",
      "solv.gro",
      "ions.gro",
      "em.gro",
      "nvt.gro",
      "npt.gro",
      "md.gro",
    ],
    top_files: ["topol.top", "system.top"],
    itp_files: ["posre.itp", "chcl3.itp", "pm6_resp.itp", "btp_resp.itp"],
    mdp_files: ["ions.mdp", "em.mdp", "nvt.mdp", "npt.mdp", "md.mdp"],
    tpr_files: ["em.tpr", "nvt.tpr", "npt.tpr", "md.tpr"],
    xtc_files: ["demo_md.xtc", "md.xtc", "md_center.xtc"],
    dmtj_files: ["outputs/evap_film.dmtj"],
    edr_files: ["em.edr", "nvt.edr", "npt.edr", "md.edr"],
    ndx_files: ["index.ndx"],
    xvg_files: ["potential.xvg", "temperature.xvg", "rmsd.xvg", "gyrate.xvg"],
    csv_files: [
      "analysis_csv/rho_z.csv",
      "analysis_csv/rdf_pipi.csv",
      "transport_csv/kpm_tlt_mobility.csv",
    ],
    jsonl_files: ["outputs/telemetry.jsonl"],
    log_files: ["em.log", "md.log"],
    has_run_bundle: true,
    has_molnova_scene: true,
    next_sa_loop: 1,
    last_completed_sa_loop: null,
  }));
}

export async function validateGro(groPath: string): Promise<ValidationResult> {
  return invokeOrPreview<ValidationResult>("validate_gro_cmd", { groPath }, () => ({
    status: "PASS",
    issues: [],
    summary: "GRO 结构与盒子矢量校验通过（示例预览模式）",
  }));
}

export async function validateLog(logPath: string): Promise<ValidationResult> {
  return invokeOrPreview<ValidationResult>("validate_log_cmd", { logPath }, () => ({
    status: "PASS",
    issues: [],
    summary: "md.log 物理收敛与 LINCS 检查通过（示例预览模式）",
  }));
}

export async function probeEnvironment(): Promise<EnvironmentProbe> {
  return invokeOrPreview<EnvironmentProbe>("probe_environment_cmd", {}, () => ({
    os: "browser",
    arch: "web",
    cpu_threads: typeof navigator !== "undefined" ? navigator.hardwareConcurrency || 1 : 1,
    detected_gmx: null,
    detected_dynamol: null,
    detected_molnova: null,
    wsl_distros: [],
    ssh_hosts: [],
  }));
}

export async function rollbackBackup(path: string): Promise<boolean> {
  return invokeOrPreview<boolean>("rollback_backup_cmd", { path }, () => false);
}

export async function readManifest(workDir: string): Promise<string | null> {
  return invokeOrPreview<string | null>("read_manifest_cmd", { workDir }, () => null);
}

export async function pickFolder(initialPath?: string): Promise<string | null> {
  if (!isTauriRuntime()) {
    return window.prompt("请输入或选择工作目录路径:", initialPath || "./demo_run");
  }
  return invokeTauriNative<string | null>("pick_folder", { initialPath: initialPath ?? null });
}

export async function pickFile(params: {
  initialPath?: string;
  filterName?: string;
  extensions?: string[];
}): Promise<string | null> {
  if (!isTauriRuntime()) {
    return window.prompt("请输入文件路径:", params.initialPath || "");
  }
  return invokeTauriNative<string | null>("pick_file", {
    initialPath: params.initialPath ?? null,
    filterName: params.filterName ?? null,
    extensions: params.extensions ?? null,
  });
}

export async function writeFile(path: string, content: string): Promise<void> {
  await invokeOrPreview<null>("write_file_cmd", { path, content }, () => null);
}

export async function readFile(path: string): Promise<string> {
  return invokeOrPreview<string>("read_file_cmd", { path }, () => "");
}

export async function seedDemoWorkspace(baseDir: string): Promise<DemoWorkspaceSummary> {
  return invokeOrPreview<DemoWorkspaceSummary>("seed_demo_workspace_cmd", { baseDir }, () => ({
    demo_dir: `${baseDir.replace(/[/\\]+$/, "")}/demo_box`,
    structure_gro: "demo_md.gro",
    trajectory_xtc: "demo_md.xtc",
    topology_top: "topol.top",
    files_created: [
      "demo_md.gro",
      "demo_md.xtc",
      "topol.top",
      "chcl3.itp",
      "em.mdp",
      "nvt.mdp",
      "npt.mdp",
      "md.mdp",
      "potential.xvg",
      "rmsd.xvg",
      "md.log",
      "FINAL_RESULTS_MMPBSA.dat",
    ],
  }));
}

export async function integrateItpIntoTop(params: {
  topPath: string;
  itpRelPath: string;
  molName: string;
  molCount: number;
}): Promise<string> {
  return invokeOrPreview<string>(
    "integrate_itp_into_top_cmd",
    params,
    () => `#include "${params.itpRelPath}"\n\n[ molecules ]\n${params.molName}   ${params.molCount}\n`
  );
}

export async function auditTopologyPreflight(params: {
  topPath: string;
  structurePath?: string | null;
  defines?: string[];
}): Promise<TopologyPreflightReport> {
  return invokeOrPreview<TopologyPreflightReport>(
    "audit_topology_cmd",
    {
      topPath: params.topPath,
      structurePath: params.structurePath ?? null,
      defines: params.defines ?? [],
    },
    () => ({
      top_file: params.topPath.split(/[/\\]/).pop() || "topol.top",
      passed: true,
      directive_order_ok: true,
      defined_atomtypes_count: 7,
      total_topology_atoms: 24,
      structure_atoms: 24,
      atom_count_matched: true,
      net_charge_e: 0.0,
      is_charge_neutral: true,
      counter_ion_hint: null,
      resolved_local_includes: ["chcl3.itp"],
      external_forcefield_includes: [],
      missing_local_includes: [],
      undefined_molecules: [],
      molecule_summaries: [
        {
          name: "PM6",
          count: 1,
          atoms_per_mol: 8,
          charge_per_mol_e: 0,
          subtotal_atoms: 8,
          subtotal_charge_e: 0,
        },
        {
          name: "CHCl3",
          count: 4,
          atoms_per_mol: 4,
          charge_per_mol_e: 0,
          subtotal_atoms: 16,
          subtotal_charge_e: 0,
        },
      ],
      warnings: [],
    })
  );
}
