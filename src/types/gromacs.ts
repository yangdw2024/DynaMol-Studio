export type Language = "zh" | "en";
export type ThemeMode =
  | "light"
  | "ivory"
  | "cyan"
  | "graphite"
  | "nord"
  | "midnight"
  | "emerald"
  | "amber"
  | "obsidian";

export type TabId =
  | "md"
  | "ecosystem"
  | "tuner"
  | "structure"
  | "sampling"
  | "trajectory"
  | "analysis"
  | "mmpbsa"
  | "script"
  | "mcp";

export type MdEngineKind = "gromacs" | "dynamol";

export type SolventDeleteStrategy = "z_top" | "z_bottom" | "bottom" | "top";

export type SchedulerKind = "direct" | "slurm" | "sge" | "pbs";

export interface SshProfile {
  id: string;
  label: string;
  host: string;
  port: number;
  username: string;
  identity_file: string | null;
  remote_env_script: string | null;
  remote_workdir: string;
  scheduler: SchedulerKind;
}

export type ExecutionTarget =
  | { type: "Local" }
  | {
      type: "Wsl2";
      distro: string;
      gromacs_root: string;
      env_script: string | null;
    }
  | {
      type: "LinuxSsh";
      id?: string;
      label?: string;
      host: string;
      port: number;
      username: string;
      identity_file: string | null;
      remote_env_script: string | null;
      remote_workdir: string;
      scheduler?: SchedulerKind;
    };

export interface CommandSpec {
  program: string;
  args: string[];
  stdin: string | null;
  description: string;
  env?: [string, string][];
}

export interface MdPipelineConfig {
  gmx: string;
  ff: string;
  water: string;
  ion_conc: number;
  pdb: string;
  use_existing_top: boolean;
  se_gro: string;
  se_top: string;
  skip_editconf: boolean;
  skip_solvate: boolean;
  skip_genion: boolean;
  box_params: string[];
  extra_em: string[];
  extra_mdrun: string[];
  maxwarn: number | null;
}

export interface ValidationIssue {
  code: string;
  severity: "INFO" | "WARNING" | "BLOCKED";
  message: string;
  recommendation: string;
}

export interface ValidationResult {
  status: "PASS" | "WARNING" | "BLOCKED";
  issues: ValidationIssue[];
  summary: string;
}

export interface AtomPreview {
  res_name: string;
  atom_name: string;
  x: number;
  y: number;
  z: number;
}

export interface GroPreview {
  title: string;
  total_atoms: number;
  box_dims: [number, number, number];
  atoms: AtomPreview[];
  z_min: number;
  z_max: number;
}

export interface XvgSeries {
  label: string;
  points: [number, number][];
}

export interface XvgData {
  title: string;
  x_label: string;
  y_label: string;
  series: XvgSeries[];
}

export interface Structure3DData {
  file_name: string;
  format: string;
  title: string;
  total_atoms: number;
  shown_atoms: number;
  solute_atoms: number;
  solvent_atoms: number;
  box_dims: [number, number, number];
  z_min: number;
  z_max: number;
  residue_counts: [string, number][];
  pdb_data: string;
}

export interface WorkspaceOverview {
  workspace_dir: string;
  exists: boolean;
  pdb_files: string[];
  gro_files: string[];
  top_files: string[];
  itp_files: string[];
  mdp_files: string[];
  tpr_files: string[];
  xtc_files: string[];
  dmtj_files?: string[];
  edr_files: string[];
  ndx_files: string[];
  xvg_files: string[];
  csv_files?: string[];
  jsonl_files?: string[];
  log_files: string[];
  has_run_bundle?: boolean;
  has_molnova_scene?: boolean;
  next_sa_loop: number;
  last_completed_sa_loop: number | null;
}

export type MmpbsaFfPreset =
  | "gromacs_tpr_native"
  | "amber_ff14sb_gaff2"
  | "charmm36"
  | "legacy_ff99sb";

export interface MmpbsaConfig {
  startframe: number;
  endframe: number;
  interval: number;
  enable_gb: boolean;
  igb: number;
  saltcon: number;
  enable_pb: boolean;
  istrng: number;
  enable_decomp: boolean;
  enable_ie: boolean;
  ff_preset?: MmpbsaFfPreset;
  temperature?: number;
  sys_name?: string | null;
}

export interface MmpbsaEnergyTerm {
  component: string;
  average: number;
  sd_prop: number | null;
  sd: number;
  sem: number;
}

export interface MmpbsaResultSummary {
  source_path: string;
  terms: MmpbsaEnergyTerm[];
  delta_g_gas: number | null;
  delta_g_solv: number | null;
  delta_total: number | null;
  delta_total_sem: number | null;
}

export interface XtcTrajectorySummary {
  session_id: string;
  file_name: string;
  xtc_path: string;
  format?: "xtc" | "dmtj" | string;
  total_atoms_in_xtc: number;
  min_atoms_in_traj?: number;
  has_variable_atoms?: boolean;
  streamed_atoms: number;
  total_frames: number;
  start_time_ps: number;
  end_time_ps: number;
  median_dt_ps: number;
  match_mode: "full_matched" | "dry_solute_matched" | "raw_xtc" | "raw_dmtj" | string;
  matched_pdb_data: string | null;
}

export interface ParsedGmxfFrame {
  frameIdx: number;
  step: number;
  timePs: number;
  atomCount: number;
  flags: number;
  zMinAngstrom: number;
  zMaxAngstrom: number;
  box9Angstrom: Float32Array;
  coordsAngstrom: Float32Array;
}

export interface DemoWorkspaceSummary {
  demo_dir: string;
  structure_gro: string;
  trajectory_xtc: string;
  topology_top: string;
  files_created: string[];
}

export interface SlurmJobConfig {
  job_name: string;
  partition: string;
  nodes: number;
  ntasks_per_node: number;
  cpus_per_task: number;
  gpus: number;
  walltime: string;
  remote_env_script: string | null;
  remote_workdir: string;
  commands: CommandSpec[];
}

export interface BiomolPresetSummary {
  id: string;
  label: string;
  stage: string;
  description: string;
  default_nsteps: number;
  default_dt: number;
  recommended_tc_grps: string;
}

export interface PbsJobConfig {
  job_name: string;
  queue: string;
  select_nodes: number;
  ncpus: number;
  mpiprocs: number;
  gpus: number;
  walltime: string;
  remote_workdir: string;
  env_script: string | null;
  commands: CommandSpec[];
}

export interface SolventDeleteResult {
  removed_molecules: number;
  remaining_solvent_molecules: number;
  total_atoms_after: number;
  strategy: SolventDeleteStrategy;
  output_gro: string;
  output_top: string;
}

export interface LogEntry {
  id: string;
  timestamp: string;
  stream: "stdout" | "stderr" | "system";
  text: string;
}

export type TelemetrySeverity = "INFO" | "WARNING" | "CRITICAL";

export interface TelemetryAlert {
  code: string;
  severity: TelemetrySeverity;
  message: string;
  recommendation: string;
}

export interface TelemetryPoint {
  step: number;
  time_ps: number;
  potential: number | null;
  kinetic: number | null;
  total_energy: number | null;
  temperature: number | null;
  pressure: number | null;
  volume: number | null;
  density: number | null;
  vram_mib?: number | null;
  evap_count?: number | null;
}

export interface MdTelemetrySnapshot {
  file_path: string;
  file_size: number;
  read_from_offset: number;
  next_offset: number;
  truncated: boolean;
  reset_detected: boolean;
  engine?: string;
  mode: string;
  latest_step: number | null;
  latest_time_ps: number | null;
  potential: number | null;
  kinetic: number | null;
  total_energy: number | null;
  temperature: number | null;
  pressure: number | null;
  volume: number | null;
  density: number | null;
  fmax: number | null;
  performance_ns_per_day: number | null;
  performance_hours_per_ns: number | null;
  vram_mib?: number | null;
  evap_count?: number | null;
  eta_text: string | null;
  lincs_warning_count: number;
  has_non_finite: boolean;
  has_fatal_error: boolean;
  finished: boolean;
  converged: boolean | null;
  series: TelemetryPoint[];
  alerts: TelemetryAlert[];
}

export interface AiCliBridgeInfo {
  id: string;
  name: string;
  available: boolean;
  bin_path: string | null;
  setup_commands: string[];
  notes: string[];
  warning: string | null;
}

// ── Phase D: Dual-Engine Ecosystem & GPU Hardware AutoTuner Types ─────────

export interface DynamolRunBundle {
  schema: string;
  engine: string;
  title: string;
  structure_gro: string;
  topology_top: string;
  itp_dir: string;
  mdp_file: string;
  workflow_file: string | null;
  telemetry_jsonl: string;
  trajectory_out: string;
  molnova_scene: string;
  created_at_utc: string;
}

export interface RunBundleExportRequest {
  engine: MdEngineKind;
  title: string;
  structure_gro: string;
  topology_top: string;
  mdp_file: string;
  device: string;
  temp_k: number;
  pressure_bar: number;
  nsteps: number;
  dt_ps: number;
  evap_z: number | null;
  evap_every: number | null;
  evap_templates: string[];
  include_workflow: boolean;
}

export interface RunBundleSummary {
  bundle_dir: string;
  bundle_json_path: string;
  provenance_json_path?: string;
  workflow_json_path: string | null;
  included_itps: string[];
  bundle: DynamolRunBundle;
}

export interface OpvMoleculeV1 {
  schema: string;
  name: string;
  role?: string | null;
  smiles?: string | null;
  polymer_smiles_v2?: string | null;
  charge_method?: string | null;
  forcefield?: string | null;
  atom_count?: number | null;
  net_charge?: number | null;
  rel_file: string;
}

export interface MolforgeProvenanceV1 {
  schema: string;
  generator: string;
  smiles_or_2d_sha256: string;
  conformer_3d_xyz_sha256: string;
  forcefield_itp_sha256: string;
  mdp_sha256: string;
  topology_top_sha256: string;
  structure_file: string;
  topology_file: string;
  mdp_file: string;
  itp_file_hashes: Record<string, string>;
  created_at_utc: string;
}

export interface ProvenanceVerifyReport {
  provenance_path: string;
  passed: boolean;
  checked_artifacts: number;
  mismatches: string[];
  provenance: MolforgeProvenanceV1;
}

export interface DualEngineRunRequest {
  engine: MdEngineKind;
  executable: string;
  gro: string;
  top: string;
  mdp: string;
  deffnm: string;
  is_em: boolean;
  maxwarn: number | null;
  device: string;
  ntomp: number;
  use_gpu_resident: boolean;
  enable_cuda_graph: boolean;
  evap_z: number | null;
  evap_every: number | null;
  evap_templates: string[];
  use_workflow_json: string | null;
  emit_telemetry_jsonl: boolean;
}

export interface MolnovaSceneRequest {
  title: string;
  structure_file: string;
  trajectory_file: string | null;
  topology_file: string | null;
  donor_resname: string | null;
  acceptor_resname: string | null;
  guest_resname: string | null;
  background: string;
  dpi: number;
}

export interface MolnovaSceneV1 {
  schema: string;
  title: string;
  preset: string;
  background: string;
  projection: string;
  resolution: [number, number];
  dpi: number;
  lighting: {
    style: string;
    ao_samples: number;
    ao_ambient: number;
    ao_direct: number;
    shadows: string;
  };
  inputs: {
    structure: string;
    trajectory?: string | null;
    topology?: string | null;
  };
  layers: Array<{
    selection: string;
    style: string;
    color_mode: string;
    color: string;
    material: string;
    opacity: number;
  }>;
}

export interface GpuDeviceSummary {
  index: number;
  name: string;
  compute_cap: string;
  vram_total_mib: number;
  vram_used_mib: number;
  temperature_c: number;
  power_draw_w: number;
  is_blackwell_sm120: boolean;
}

export interface HostHardwareAudit {
  cpu_logical_threads: number;
  recommended_single_job_ntomp: number;
  gpus: GpuDeviceSummary[];
  gmx_version_line: string | null;
  gmx_cuda_targets: string | null;
  gmx_has_plumed: boolean;
  sm120_ptx_compatible: boolean | null;
  alerts: string[];
}

export interface MdpPerfFinding {
  code: string;
  severity: "CRITICAL" | "WARNING" | "INFO";
  key: string;
  current_value: string;
  recommended_value: string;
  rationale: string;
}

export interface MdpAuditReport {
  stage_detected: string;
  estimated_speedup_range: string;
  findings: MdpPerfFinding[];
  patched_mdp: string;
  recommended_mdrun_args: string[];
  recommend_cuda_graph: boolean;
}

export interface BenchmarkSuitePlan {
  steps_20ps: number;
  tuned_mdp_filename: string;
  tuned_mdp_content: string;
  commands: CommandSpec[];
}

export interface DualConcurrencyPlan {
  safe_to_run_dual: boolean;
  vram_budget_mib: number;
  projected_dual_vram_mib: number;
  threads_per_job: number;
  pinoffset_job_a: number;
  pinoffset_job_b: number;
  guard_reason: string;
  job_a_command: CommandSpec;
  job_b_command: CommandSpec;
}

export interface BinaryIntegrityReport {
  file_path: string;
  bytes_scanned: number;
  crlf_pairs: number;
  bare_lf_count: number;
  corrupted_ascii_transfer: boolean;
  summary: string;
}

export interface SmartResumePlan {
  checkpoint_found: boolean;
  checkpoint_file: string;
  note: string;
  command: CommandSpec;
}

export interface EquilibrationGateVerdict {
  stage: string;
  passed: boolean;
  checks: string[];
  blockers: string[];
  summary: string;
}

export interface OpvWorkflowTemplate {
  id: string;
  title: string;
  scenario: string;
  engines_supported: string[];
  stages: string[];
  gate_criteria: string[];
  downstream_deliverables: string[];
}

export interface EdrTermMeta {
  index: number;
  name: string;
  unit: string;
}

export interface EdrFileSummary {
  file_name: string;
  file_version: number;
  double_precision: boolean;
  total_frames: number;
  start_time_ps: number;
  end_time_ps: number;
  terms: EdrTermMeta[];
}

export interface MoleculeChargeSummary {
  name: string;
  count: number;
  atoms_per_mol: number;
  charge_per_mol_e: number;
  subtotal_atoms: number;
  subtotal_charge_e: number;
}

export interface TopologyPreflightReport {
  top_file: string;
  passed: boolean;
  directive_order_ok: boolean;
  defined_atomtypes_count: number;
  total_topology_atoms: number;
  structure_atoms: number | null;
  atom_count_matched: boolean | null;
  net_charge_e: number;
  is_charge_neutral: boolean;
  counter_ion_hint: string | null;
  resolved_local_includes: string[];
  external_forcefield_includes: string[];
  missing_local_includes: string[];
  undefined_molecules: string[];
  molecule_summaries: MoleculeChargeSummary[];
  warnings: string[];
}

export interface OpvDihedralFit {
  ai: number;
  aj: number;
  ak: number;
  al: number;
  rb_coeffs_kj_mol: number[];
  rmse_kj_mol?: number | null;
  source?: string | null;
}

export interface OpvQcCouplingsV1 {
  schema: string;
  molecule_name: string;
  engine: string;
  engine_version?: string | null;
  method: string;
  charge_model: string;
  atomic_charges: number[];
  dihedral_fits: OpvDihedralFit[];
  total_energy_hartree?: number | null;
  homo_ev?: number | null;
  lumo_ev?: number | null;
  gap_ev?: number | null;
  dipole_debye?: number | null;
  lambda_hole_ev?: number | null;
  lambda_electron_ev?: number | null;
  v_hole_mev?: number | null;
  v_electron_mev?: number | null;
  fchk_path?: string | null;
  notes?: string | null;
  rel_file: string;
}

export interface SshTunnelPlan {
  tunnel_command: CommandSpec;
  tunnel_cli_preview: string;
  remote_daemon_command: string;
  local_url: string;
  note: string;
}

export interface MdpDiffProposal {
  file_path: string;
  stage_detected: string;
  estimated_speedup_range: string;
  has_changes: boolean;
  findings_count: number;
  unified_diff: string;
  patched_mdp: string;
  summary: string;
}

