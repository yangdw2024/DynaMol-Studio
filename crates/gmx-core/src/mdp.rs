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
tc-grps                 = System\n\
tau_t                   = 0.1\n\
ref_t                   = {first_temp}\n\
annealing               = {mode}\n\
annealing-npoints       = {npoints}\n\
annealing-time          = {time_str}\n\
annealing-temp          = {temp_str}\n\
gen-vel                 = no\n\
continuation            = yes\n"
    )
}

pub fn build_plumed_metad(biasfactor: f64, height: f64, sigma: f64) -> String {
    format!(
        "# PLUMED Metadynamics Input\n\
d1: DISTANCE ATOMS=1,100\n\
METAD ...\n\
  LABEL=metad\n\
  ARG=d1\n\
  PACE=500\n\
  HEIGHT={height}\n\
  SIGMA={sigma}\n\
  BIASFACTOR={biasfactor}\n\
  TEMP=300\n\
  FILE=HILLS\n\
... METAD\n\
PRINT ARG=d1,metad.bias STRIDE=100 FILE=COLVAR\n"
    )
}

pub fn build_plumed_abf(min_val: f64, max_val: f64, nbins: i32) -> String {
    format!(
        "# PLUMED ABF Input\n\
d1: DISTANCE ATOMS=1,100\n\
ABF ...\n\
  ARG=d1\n\
  GRID_MIN={min_val}\n\
  GRID_MAX={max_val}\n\
  GRID_BIN={nbins}\n\
... ABF\n\
PRINT ARG=d1 STRIDE=100 FILE=COLVAR\n"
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
