pub mod ai_bridge;
pub mod autotuner;
pub mod dmtj;
pub mod ecosystem;
pub mod edr;
pub mod jobs;
pub mod mdp;
pub mod mmpbsa;
pub mod rpc;
pub mod runner;
pub mod sa;
pub mod targets;
pub mod telemetry;
pub mod text;
pub mod topology_lint;
pub mod validation;
pub mod workspace;
pub mod xtc;
pub mod xvg;

use thiserror::Error;

#[derive(Debug, Error)]
pub enum CoreError {
    #[error("{0}")]
    Validation(String),
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
    #[error("JSON error: {0}")]
    Json(#[from] serde_json::Error),
}
