import { describe, expect, it, vi } from "vitest";

vi.mock("../transport", () => ({
  invokeOrPreview: vi.fn(async (_cmd: string, _args: Record<string, unknown>, fallback: () => unknown) => fallback()),
  invokeStudioRpc: vi.fn(),
}));

import {
  buildBiomolecularMdpPreset,
  listBiomolecularMdpPresets,
} from "../simulation";
import { buildPbsScript, buildSlurmScript } from "../remoteAndAi";

describe("biomolecular and scheduler browser-preview bridges", () => {
  it("lists the five biomolecular presets in preview mode", async () => {
    const presets = await listBiomolecularMdpPresets();
    expect(presets).toHaveLength(5);
    expect(presets.map((preset) => preset.id)).toEqual([
      "protein_ligand_em",
      "protein_ligand_nvt",
      "protein_ligand_npt",
      "protein_ligand_md",
      "membrane_npt",
    ]);
  });

  it("builds a clean biomolecular MDP preview", async () => {
    const mdp = await buildBiomolecularMdpPreset({ presetId: "protein_ligand_npt" });
    expect(mdp).toContain("C-rescale");
    expect(mdp).toContain("Protein_LIG");
    await expect(buildBiomolecularMdpPreset({ presetId: "invalid" })).rejects.toThrow("未知生物分子预设");
  });

  it("builds Slurm and PBS scheduler previews", async () => {
    const slurm = await buildSlurmScript({
      job_name: "md",
      partition: "gpu",
      nodes: 1,
      ntasks_per_node: 1,
      cpus_per_task: 8,
      gpus: 1,
      walltime: "01:00:00",
      remote_env_script: null,
      remote_workdir: "/work/md",
      commands: [],
    });
    expect(slurm).toContain("#SBATCH --job-name=md");

    const pbs = await buildPbsScript({
      job_name: "md",
      queue: "gpuq",
      select_nodes: 1,
      ncpus: 8,
      mpiprocs: 1,
      gpus: 1,
      walltime: "01:00:00",
      remote_workdir: "/work/md",
      env_script: null,
      commands: [],
    });
    expect(pbs).toContain("#PBS -N md");
    expect(pbs).toContain("ngpus=1");
  });
});
