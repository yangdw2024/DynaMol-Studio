import { describe, expect, it } from "vitest";
import {
  buildDefaultPbsJobConfig,
  buildDefaultSlurmJobConfig,
  buildExecutionTargetFromForm,
  DEFAULT_BATCH_SCRIPT_FORM,
  isAllowedPullArtifact,
  removeSshProfile,
  upsertSshProfile,
  type ServerChannelFormState,
} from "../serverChannelHelpers";
import type { SshProfile } from "../../../types/gromacs";

const BASE_FORM: ServerChannelFormState = {
  mode: "Local",
  distro: "",
  gromacsRoot: "",
  wslEnv: "",
  selectedProfileId: "",
  label: "",
  host: "",
  port: 22,
  username: "",
  identityFile: "",
  remoteEnv: "",
  remoteWorkdir: "",
  scheduler: "direct",
};

describe("serverChannelHelpers", () => {
  it("validates allowed remote pull artifact extensions and blocks traversal", () => {
    expect(isAllowedPullArtifact("rmsd.xvg")).toBe(true);
    expect(isAllowedPullArtifact("md.gro")).toBe(true);
    expect(isAllowedPullArtifact("ENER.EDR")).toBe(true);
    expect(isAllowedPullArtifact("topol.top")).toBe(true);
    expect(isAllowedPullArtifact("../secret.xvg")).toBe(false);
    expect(isAllowedPullArtifact("sub/md.log")).toBe(false);
    expect(isAllowedPullArtifact("payload.sh")).toBe(false);
    expect(isAllowedPullArtifact("runner.exe")).toBe(false);
    expect(isAllowedPullArtifact("")).toBe(false);
  });

  it("builds Local, Wsl2, and LinuxSsh execution targets with fail-closed validation", () => {
    expect(buildExecutionTargetFromForm(BASE_FORM, "zh")).toEqual({ target: { type: "Local" } });

    const wslErr = buildExecutionTargetFromForm({ ...BASE_FORM, mode: "Wsl2", distro: "  " }, "en");
    expect("error" in wslErr).toBe(true);

    const wslOk = buildExecutionTargetFromForm(
      { ...BASE_FORM, mode: "Wsl2", distro: "Ubuntu-24.04", gromacsRoot: "/usr/local/gromacs", wslEnv: "" },
      "zh"
    );
    expect(wslOk).toEqual({
      target: {
        type: "Wsl2",
        distro: "Ubuntu-24.04",
        gromacs_root: "/usr/local/gromacs",
        env_script: null,
      },
    });

    const sshErr = buildExecutionTargetFromForm({ ...BASE_FORM, mode: "LinuxSsh", host: "hpc", username: "" }, "zh");
    expect("error" in sshErr).toBe(true);

    const sshOk = buildExecutionTargetFromForm(
      {
        ...BASE_FORM,
        mode: "LinuxSsh",
        host: "hpc.uni.edu",
        port: 2222,
        username: "ydw",
        remoteWorkdir: "~/md_runs",
        scheduler: "pbs",
      },
      "en"
    );
    expect(sshOk).toEqual({
      target: {
        type: "LinuxSsh",
        id: "ydw@hpc.uni.edu",
        label: "ydw@hpc.uni.edu",
        host: "hpc.uni.edu",
        port: 2222,
        username: "ydw",
        identity_file: null,
        remote_env_script: null,
        remote_workdir: "~/md_runs",
        scheduler: "pbs",
      },
    });
  });

  it("upserts and removes saved SSH profiles immutably", () => {
    const p1: SshProfile = {
      id: "node-1",
      label: "Cluster A",
      host: "a.edu",
      port: 22,
      username: "u1",
      identity_file: null,
      remote_env_script: null,
      remote_workdir: "~",
      scheduler: "slurm",
    };
    const p1Updated: SshProfile = { ...p1, label: "Cluster A GPU", scheduler: "pbs" };
    const added = upsertSshProfile([], p1);
    expect(added).toHaveLength(1);
    const updated = upsertSshProfile(added, p1Updated);
    expect(updated).toHaveLength(1);
    expect(updated[0].label).toBe("Cluster A GPU");
    expect(updated[0].scheduler).toBe("pbs");
    expect(removeSshProfile(updated, "node-1")).toEqual([]);
  });

  it("builds clamped Slurm and PBS job configs with fallback workdir and env", () => {
    const slurm = buildDefaultSlurmJobConfig(
      { ...DEFAULT_BATCH_SCRIPT_FORM, jobName: "  ", nodes: 0, cpus: -4, gpus: -1 },
      "",
      "/opt/gmx/bin/GMXRC"
    );
    expect(slurm.job_name).toBe("dynamol_md");
    expect(slurm.nodes).toBe(1);
    expect(slurm.cpus_per_task).toBe(1);
    expect(slurm.gpus).toBe(0);
    expect(slurm.remote_workdir).toBe("~/gromacs_runs");
    expect(slurm.remote_env_script).toBe("/opt/gmx/bin/GMXRC");

    const pbs = buildDefaultPbsJobConfig(
      { ...DEFAULT_BATCH_SCRIPT_FORM, partitionOrQueue: "gpu_q", nodes: 2, cpus: 16, gpus: 2 },
      "/scratch/opv",
      ""
    );
    expect(pbs.queue).toBe("gpu_q");
    expect(pbs.select_nodes).toBe(2);
    expect(pbs.ncpus).toBe(16);
    expect(pbs.gpus).toBe(2);
    expect(pbs.remote_workdir).toBe("/scratch/opv");
    expect(pbs.env_script).toBeNull();
  });
});
