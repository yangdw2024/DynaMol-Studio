pub fn build_simple_mdp(mdp_type: &str, dt: f64, nsteps: i64, temp: f64, press: f64) -> String {
    build_simple_mdp_with_opts(mdp_type, dt, nsteps, temp, press, 0.1, None)
}

pub fn build_simple_mdp_with_opts(
    mdp_type: &str,
    dt: f64,
    nsteps: i64,
    temp: f64,
    press: f64,
    tau_t: f64,
    tc_grps: Option<&str>,
) -> String {
    let safe_dt = if dt.is_finite() && dt > 0.0 {
        dt
    } else {
        0.002
    };
    let safe_tau_t = if tau_t.is_finite() && tau_t > 0.0 {
        tau_t
    } else {
        0.1
    };
    let groups: Vec<&str> = tc_grps
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("System")
        .split_whitespace()
        .collect();
    let group_count = groups.len().max(1);
    let tc_grps_str = if groups.is_empty() {
        "System".to_string()
    } else {
        groups.join(" ")
    };
    let tau_t_str = std::iter::repeat_n(format!("{safe_tau_t}"), group_count)
        .collect::<Vec<_>>()
        .join(" ");
    let ref_t_str = std::iter::repeat_n(format!("{temp}"), group_count)
        .collect::<Vec<_>>()
        .join(" ");

    match mdp_type {
        "ions" => {
            let steps = if nsteps > 0 && nsteps != 50_000 {
                nsteps
            } else {
                1_000
            };
            format!(
                "; ions.mdp\nintegrator    = steep\nnsteps        = {steps}\ncutoff-scheme = Verlet\ncoulombtype   = PME\nrcoulomb      = 1.0\nrvdw          = 1.0\npbc           = xyz\n"
            )
        }
        "em" => {
            let steps = if nsteps > 0 { nsteps } else { 50_000 };
            format!(
                "; em.mdp\nintegrator    = steep\nemtol         = 1000.0\nemstep        = 0.01\nnsteps        = {steps}\nnstlist       = 10\ncutoff-scheme = Verlet\ncoulombtype   = PME\nrcoulomb      = 1.0\nrvdw          = 1.0\npbc           = xyz\n"
            )
        }
        "nvt" => {
            let steps = if nsteps > 0 {
                nsteps
            } else {
                (100.0 / safe_dt).round() as i64
            };
            format!(
                "; nvt.mdp\ndefine             = -DPOSRES\nintegrator         = md\ndt                 = {safe_dt}\nnsteps             = {steps}\ncutoff-scheme      = Verlet\nnstlist            = 100\nnstcomm            = 100\ncoulombtype        = PME\nrcoulomb           = 1.0\nrvdw               = 1.0\npbc                = xyz\nconstraints        = h-bonds\ntcoupl             = V-rescale\ntc-grps            = {tc_grps_str}\ntau_t              = {tau_t_str}\nref_t              = {ref_t_str}\nnstxout-compressed = 5000\nnstenergy          = 1000\nnstlog             = 1000\n"
            )
        }
        "npt" => {
            let steps = if nsteps > 0 {
                nsteps
            } else {
                (100.0 / safe_dt).round() as i64
            };
            format!(
                "; npt.mdp\ndefine             = -DPOSRES\nintegrator         = md\ndt                 = {safe_dt}\nnsteps             = {steps}\ncutoff-scheme      = Verlet\nnstlist            = 100\nnstcomm            = 100\ncoulombtype        = PME\nrcoulomb           = 1.0\nrvdw               = 1.0\npbc                = xyz\nconstraints        = h-bonds\ntcoupl             = V-rescale\ntc-grps            = {tc_grps_str}\ntau_t              = {tau_t_str}\nref_t              = {ref_t_str}\npcoupl             = Parrinello-Rahman\npcoupltype         = isotropic\ntau_p              = 2.0\nref_p              = {press}\ncompressibility    = 4.5e-5\nnstxout-compressed = 5000\nnstenergy          = 1000\nnstlog             = 1000\n"
            )
        }
        _ => {
            let steps = if nsteps > 0 {
                nsteps
            } else {
                (1000.0 / safe_dt).round() as i64
            };
            format!(
                "; md.mdp\nintegrator         = md\ndt                 = {safe_dt}\nnsteps             = {steps}\ncutoff-scheme      = Verlet\nnstlist            = 100\nnstcomm            = 100\ncoulombtype        = PME\nrcoulomb           = 1.0\nrvdw               = 1.0\npbc                = xyz\nconstraints        = h-bonds\ntcoupl             = V-rescale\ntc-grps            = {tc_grps_str}\ntau_t              = {tau_t_str}\nref_t              = {ref_t_str}\npcoupl             = Parrinello-Rahman\npcoupltype         = isotropic\ntau_p              = 2.0\nref_p              = {press}\ncompressibility    = 4.5e-5\nnstxout-compressed = 5000\nnstenergy          = 1000\nnstlog             = 1000\n"
            )
        }
    }
}

pub fn build_annealing_mdp(prefix: &str, times: &[f64], temps: &[f64], mode: &str) -> String {
    build_annealing_mdp_with_groups(prefix, times, temps, mode, None)
}

pub fn build_annealing_mdp_with_groups(
    prefix: &str,
    times: &[f64],
    temps: &[f64],
    mode: &str,
    tc_grps: Option<&str>,
) -> String {
    let pair_len = times.len().min(temps.len());
    let (clean_times, clean_temps): (Vec<f64>, Vec<f64>) = if pair_len >= 2 {
        (times[..pair_len].to_vec(), temps[..pair_len].to_vec())
    } else {
        (vec![0.0, 500.0, 1000.0], vec![300.0, 450.0, 300.0])
    };
    let npoints = clean_times.len();
    let total_time_ps = clean_times.last().copied().unwrap_or(1000.0).max(1.0);
    let nsteps = (total_time_ps / 0.002).round() as i64;
    let time_str = clean_times
        .iter()
        .map(|v| format!("{v}"))
        .collect::<Vec<_>>()
        .join(" ");
    let temp_str = clean_temps
        .iter()
        .map(|v| format!("{v}"))
        .collect::<Vec<_>>()
        .join(" ");
    let first_temp = clean_temps.first().copied().unwrap_or(300.0);

    let groups: Vec<&str> = tc_grps
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("System")
        .split_whitespace()
        .collect();
    let group_count = groups.len().max(1);
    let tc_grps_str = groups.join(" ");
    let tau_t_str = std::iter::repeat_n("0.1", group_count)
        .collect::<Vec<_>>()
        .join(" ");
    let ref_t_str = std::iter::repeat_n(format!("{first_temp}"), group_count)
        .collect::<Vec<_>>()
        .join(" ");
    let safe_mode = match mode.trim() {
        "periodic" => "periodic",
        "no" => "no",
        _ => "single",
    };
    let mode_str = std::iter::repeat_n(safe_mode, group_count)
        .collect::<Vec<_>>()
        .join(" ");
    let npoints_str = std::iter::repeat_n(format!("{npoints}"), group_count)
        .collect::<Vec<_>>()
        .join(" ");
    let all_times_str = std::iter::repeat_n(time_str, group_count)
        .collect::<Vec<_>>()
        .join(" ");
    let all_temps_str = std::iter::repeat_n(temp_str, group_count)
        .collect::<Vec<_>>()
        .join(" ");

    format!(
        "; 退火模拟 MDP 参数文件 ({prefix})\n\
integrator              = md\n\
dt                      = 0.002\n\
nsteps                  = {nsteps}\n\
nstxout-compressed      = 5000\n\
nstenergy               = 1000\n\
nstlog                  = 1000\n\
nstlist                 = 100\n\
nstcomm                 = 100\n\
cutoff-scheme           = Verlet\n\
coulombtype             = PME\n\
rcoulomb                = 1.0\n\
rvdw                    = 1.0\n\
pbc                     = xyz\n\
constraints             = h-bonds\n\
tcoupl                  = V-rescale\n\
tc-grps                 = {tc_grps_str}\n\
tau_t                   = {tau_t_str}\n\
ref_t                   = {ref_t_str}\n\
annealing               = {mode_str}\n\
annealing-npoints       = {npoints_str}\n\
annealing-time          = {all_times_str}\n\
annealing-temp          = {all_temps_str}\n\
gen-vel                 = no\n\
continuation            = yes\n"
    )
}

fn sanitize_plumed_atoms(atoms_spec: &str, cv_kind: &str) -> (String, String) {
    let kind_clean = match cv_kind.trim().to_ascii_uppercase().as_str() {
        "TORSION" => "TORSION",
        "GYRATION" => "GYRATION",
        "ANGLE" => "ANGLE",
        _ => "DISTANCE",
    };
    let clean_atoms: String = atoms_spec
        .chars()
        .filter(|c| c.is_ascii_digit() || matches!(c, ',' | '-'))
        .collect();
    let fallback = match kind_clean {
        "TORSION" => "1,2,3,4",
        "ANGLE" => "1,2,3",
        "GYRATION" => "1-8",
        _ => "1,8",
    };
    let atoms = if clean_atoms.trim_matches(',').is_empty() {
        fallback.to_string()
    } else {
        clean_atoms
    };
    let cv_line = if kind_clean == "GYRATION" {
        format!("cv1: GYRATION TYPE=RADIUS ATOMS={atoms}")
    } else {
        format!("cv1: {kind_clean} ATOMS={atoms}")
    };
    (cv_line, "cv1".to_string())
}

pub fn build_plumed_metad(biasfactor: f64, height: f64, sigma: f64) -> String {
    build_plumed_metad_with_cv("DISTANCE", "1,8", biasfactor, height, sigma, 300.0, 500)
}

pub fn build_plumed_metad_with_cv(
    cv_kind: &str,
    atoms_spec: &str,
    biasfactor: f64,
    height: f64,
    sigma: f64,
    temp_k: f64,
    pace: u32,
) -> String {
    let (cv_line, label) = sanitize_plumed_atoms(atoms_spec, cv_kind);
    let safe_pace = pace.max(10);
    let safe_temp = if temp_k.is_finite() && temp_k > 10.0 {
        temp_k
    } else {
        300.0
    };
    format!(
        "# PLUMED Well-Tempered Metadynamics Input\n\
{cv_line}\n\
METAD ...\n\
  LABEL=metad\n\
  ARG={label}\n\
  PACE={safe_pace}\n\
  HEIGHT={height}\n\
  SIGMA={sigma}\n\
  BIASFACTOR={biasfactor}\n\
  TEMP={safe_temp}\n\
  FILE=HILLS\n\
... METAD\n\
PRINT ARG={label},metad.bias STRIDE=100 FILE=COLVAR\n"
    )
}

pub fn build_plumed_abf(min_val: f64, max_val: f64, nbins: i32) -> String {
    build_plumed_abf_with_cv("DISTANCE", "1,8", min_val, max_val, nbins)
}

pub fn build_plumed_abf_with_cv(
    cv_kind: &str,
    atoms_spec: &str,
    min_val: f64,
    max_val: f64,
    nbins: i32,
) -> String {
    let (cv_line, label) = sanitize_plumed_atoms(atoms_spec, cv_kind);
    let safe_bins = nbins.clamp(10, 2000);
    format!(
        "# PLUMED Extended-System ABF / DRR Input\n\
{cv_line}\n\
DRR ...\n\
  LABEL=abf\n\
  ARG={label}\n\
  FULLSAMPLES=500\n\
  GRID_MIN={min_val}\n\
  GRID_MAX={max_val}\n\
  GRID_BIN={safe_bins}\n\
... DRR\n\
PRINT ARG={label},abf.{label}_fict STRIDE=100 FILE=COLVAR\n"
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::autotuner::lint_and_tune_mdp;

    #[test]
    fn nvt_and_npt_honor_nsteps_and_use_universal_system_group() {
        let nvt = build_simple_mdp("nvt", 0.002, 50_000, 300.0, 1.0);
        assert!(nvt.contains("nsteps             = 50000\n"));
        assert!(!nvt.contains("500000000"));
        assert!(nvt.contains("tc-grps            = System\n"));
        assert!(!nvt.contains("Protein Non-Protein"));

        let fallback_npt = build_simple_mdp("npt", 0.002, 0, 310.0, 1.0);
        assert!(fallback_npt.contains("nsteps             = 50000\n"));
        let audit = lint_and_tune_mdp(&fallback_npt, 16, true);
        assert!(
            audit.findings.is_empty(),
            "unexpected MDP Doctor findings: {:?}",
            audit.findings
        );
    }

    #[test]
    fn custom_multi_group_thermostat_aligns_tau_and_ref_counts() {
        let md = build_simple_mdp_with_opts(
            "md",
            0.002,
            250_000,
            298.15,
            1.0,
            0.2,
            Some("Protein Non-Protein"),
        );
        assert!(md.contains("tc-grps            = Protein Non-Protein\n"));
        assert!(md.contains("tau_t              = 0.2 0.2\n"));
        assert!(md.contains("ref_t              = 298.15 298.15\n"));
    }
}
