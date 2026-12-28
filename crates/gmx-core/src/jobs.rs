use crate::runner::CommandSpec;
use crate::targets::{build_ssh_command, build_wsl_command, ExecutionTarget};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet, VecDeque};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::UNIX_EPOCH;

fn lock_unpoisoned<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

fn is_safe_job_id(id: &str) -> bool {
    !id.is_empty()
        && !id.contains("..")
        && !id.contains('/')
        && !id.contains('\\')
        && !id.contains('\0')
}

/// RAII guard for a cross-process atomic workdir lock file (`O_CREAT | O_EXCL`).
struct WorkdirLockGuard(Option<PathBuf>);

impl Drop for WorkdirLockGuard {
    fn drop(&mut self) {
        if let Some(ref p) = self.0 {
            let _ = std::fs::remove_file(p);
        }
    }
}

fn acquire_workdir_lock(state_dir: &Path, workdir_key: &str) -> Result<WorkdirLockGuard, String> {
    let locks_dir = state_dir.join("locks");
    std::fs::create_dir_all(&locks_dir).map_err(|e| format!("创建目录锁文件夹失败: {e}"))?;
    let digest = Sha256::digest(workdir_key.as_bytes());
    let mut hex_prefix = String::with_capacity(32);
    for b in &digest[..16] {
        hex_prefix.push_str(&format!("{b:02x}"));
    }
    let lock_path = locks_dir.join(format!("wd_{hex_prefix}.lock"));

    for attempt in 0..2 {
        match std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&lock_path)
        {
            Ok(mut f) => {
                let _ = writeln!(f, "{}", std::process::id());
                let _ = writeln!(f, "{}", Utc::now().to_rfc3339());
                return Ok(WorkdirLockGuard(Some(lock_path)));
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                let stale = std::fs::read_to_string(&lock_path)
                    .ok()
                    .map(|txt| {
                        let mut lines = txt.lines();
                        let pid = lines.next().and_then(|s| s.trim().parse::<u32>().ok());
                        let started = lines
                            .next()
                            .and_then(|s| DateTime::parse_from_rfc3339(s.trim()).ok())
                            .map(|dt| dt.timestamp_millis().saturating_add(5_000));
                        match pid {
                            Some(p) => !is_os_pid_alive_not_after(p, started),
                            None => true,
                        }
                    })
                    .unwrap_or(false);
                if stale && attempt == 0 {
                    let _ = std::fs::remove_file(&lock_path);
                    continue;
                }
                return Err(
                    "安全互斥拦截：跨进程原子目录锁生效，同一工作目录正在被另一活动作业占用，请等待其完成或先停止后再提交。"
                        .into(),
                );
            }
            Err(e) => return Err(format!("获取跨进程工作目录锁失败: {e}")),
        }
    }
    Err("安全互斥拦截：无法获取跨进程工作目录原子锁。".into())
}

/// RAII guard guaranteeing a running job transitions out of `Running`/`Cancelling` even on panic.
struct ActiveRunGuard {
    job: Arc<Mutex<Job>>,
    finished: bool,
    _workdir_lock: WorkdirLockGuard,
}

impl Drop for ActiveRunGuard {
    fn drop(&mut self) {
        if !self.finished {
            let mut job = lock_unpoisoned(&self.job);
            if matches!(
                job.snapshot.status,
                JobStatus::Running | JobStatus::Cancelling
            ) {
                job.snapshot.status = JobStatus::Failed;
                job.snapshot.finished_at = Some(Utc::now().to_rfc3339());
                if job.snapshot.error.is_none() {
                    job.snapshot.error = Some(
                        "Job task terminated unexpectedly; cleaned up by ActiveRunGuard.".into(),
                    );
                }
                job.cancel = None;
                if let Some(ref dir) = job.state_dir {
                    persist_snapshot(dir, &job.snapshot);
                }
            }
        }
    }
}
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWriteExt, BufReader};
use tokio::process::Command;
use tokio::sync::oneshot;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum JobStatus {
    Running,
    Cancelling,
    Succeeded,
    Failed,
    Cancelled,
    ConnectionLost,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct JobLog {
    pub sequence: u64,
    pub stream: String,
    pub text: String,
}

/// Maximum simultaneous active MD/analysis jobs across distinct working directories.
pub const MAX_CONCURRENT_JOBS: usize = 4;

fn infer_job_engine(commands: &[CommandSpec]) -> String {
    for spec in commands {
        let lower = spec.program.to_ascii_lowercase();
        if lower.contains("dynamol") {
            return "dynamol".into();
        }
    }
    "gromacs".into()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct JobSnapshot {
    pub id: String,
    pub status: JobStatus,
    pub target: String,
    pub work_dir: String,
    pub started_at: String,
    pub finished_at: Option<String>,
    pub stage: usize,
    pub steps: Vec<String>,
    pub exit_code: Option<i32>,
    pub error: Option<String>,
    pub latest_step: Option<u64>,
    pub convergence: Option<String>,
    pub log_tail: VecDeque<JobLog>,
    pub report_path: Option<PathBuf>,
    pub report_error: Option<String>,
    #[serde(default)]
    pub owner_pid: Option<u32>,
    #[serde(default)]
    pub child_pid: Option<u32>,
    #[serde(default)]
    pub engine: Option<String>,
    #[serde(default)]
    pub scheduler_job_id: Option<String>,
}

#[derive(Debug)]
struct Job {
    snapshot: JobSnapshot,
    cancel: Option<oneshot::Sender<()>>,
    sequence: u64,
    state_dir: Option<PathBuf>,
}

#[derive(Debug, Clone, Default)]
pub struct Jobs {
    registry: Arc<Mutex<BTreeMap<String, Arc<Mutex<Job>>>>>,
    report_dir: Option<PathBuf>,
    state_dir: Option<PathBuf>,
}

impl Jobs {
    pub fn with_report_dir(report_dir: Option<PathBuf>) -> Result<Self, String> {
        let report_dir = report_dir
            .map(|path| -> Result<PathBuf, String> {
                let path = path
                    .canonicalize()
                    .map_err(|e| format!("Report directory: {e}"))?;
                if !path.is_dir() {
                    return Err("Report path must be an existing directory".into());
                }
                Ok(path)
            })
            .transpose()?;
        let state_dir = report_dir.clone();
        Ok(Self {
            report_dir,
            state_dir,
            ..Self::default()
        })
    }

    pub fn with_dirs(
        report_dir: Option<PathBuf>,
        state_dir: Option<PathBuf>,
    ) -> Result<Self, String> {
        let mut jobs = Self::with_report_dir(report_dir)?;
        if let Some(dir) = state_dir {
            std::fs::create_dir_all(&dir).map_err(|e| format!("State directory: {e}"))?;
            jobs.state_dir = Some(dir);
        }
        Ok(jobs)
    }

    /// Create a `Jobs` manager backed by the shared local disk state directory so Tauri Desktop,
    /// Headless Daemon, and `gmx-mcp` stdio servers observe and control the exact same job ledger.
    pub fn with_shared_default(report_dir: Option<PathBuf>) -> Self {
        let shared_state = crate::workspace::app_state_base_dir().map(|b| b.join("jobs_state"));
        Self::with_dirs(report_dir, shared_state).unwrap_or_default()
    }

    pub fn submit(
        &self,
        target: ExecutionTarget,
        work_dir: String,
        commands: Vec<CommandSpec>,
    ) -> Result<String, String> {
        if commands.is_empty() {
            return Err("No job steps were provided".into());
        }
        let (kind, directory, local_dir) = match &target {
            ExecutionTarget::Local { .. } => {
                let path = std::path::absolute(&work_dir).map_err(|e| format!("Workspace: {e}"))?;
                if !path.is_dir() {
                    return Err("Workspace must be a directory".into());
                }
                ("local", work_dir.clone(), Some(path))
            }
            ExecutionTarget::Wsl2 { .. } => ("wsl", work_dir.clone(), None),
            ExecutionTarget::LinuxSsh { remote_workdir, .. } => {
                ("ssh", remote_workdir.clone(), None)
            }
        };
        if directory.trim().is_empty() {
            return Err("Select a workspace before submitting a job".into());
        }
        let steps = commands
            .iter()
            .map(|spec| spec.description.clone())
            .collect();
        let engine = infer_job_engine(&commands);
        let prepared: Vec<_> = commands
            .into_iter()
            .map(|spec| prepare(&target, &work_dir, spec))
            .collect::<Result<_, _>>()?;
        let req_key = normalize_workdir_key(kind, &directory);
        let mut registry = lock_unpoisoned(&self.registry);
        let mut active_ids: BTreeSet<String> = BTreeSet::new();
        for (jid, job) in registry.iter() {
            let snap = &lock_unpoisoned(job).snapshot;
            if matches!(snap.status, JobStatus::Running | JobStatus::Cancelling) {
                active_ids.insert(jid.clone());
                if normalize_workdir_key(&snap.target, &snap.work_dir) == req_key {
                    return Err(format!(
                        "安全互斥拦截：同一工作目录正在被另一活动作业 ({}) 占用，请等待其完成或先停止后再提交。",
                        snap.id
                    ));
                }
            }
        }
        let mut workdir_lock = WorkdirLockGuard(None);
        if let Some(ref sdir) = self.state_dir {
            if let Ok(entries) = std::fs::read_dir(sdir) {
                for entry in entries.flatten() {
                    if entry.path().is_dir() {
                        if let Some(jid) = entry.file_name().to_str() {
                            if jid == "locks" {
                                continue;
                            }
                            if let Some(snap) = load_snapshot_from_disk(sdir, jid) {
                                if matches!(snap.status, JobStatus::Running | JobStatus::Cancelling)
                                {
                                    active_ids.insert(snap.id.clone());
                                    if normalize_workdir_key(&snap.target, &snap.work_dir)
                                        == req_key
                                    {
                                        return Err(format!(
                                            "安全互斥拦截：同一工作目录正在被另一活动作业 ({jid}) 占用，请等待其完成或先停止后再提交。"
                                        ));
                                    }
                                }
                            }
                        }
                    }
                }
            }
            if active_ids.len() >= MAX_CONCURRENT_JOBS {
                return Err(format!(
                    "并发作业槽已满（跨进程最多同时运行 {MAX_CONCURRENT_JOBS} 个独立目录作业），请等待已有作业完成或取消后再提交。"
                ));
            }
            workdir_lock = acquire_workdir_lock(sdir, &req_key)?;
            prune_completed_disk_jobs(sdir, 64);
        } else if active_ids.len() >= MAX_CONCURRENT_JOBS {
            return Err(format!(
                "并发作业槽已满（最多同时运行 {MAX_CONCURRENT_JOBS} 个独立目录作业），请等待已有作业完成或取消后再提交。"
            ));
        }
        while registry.len() >= 32 {
            registry.pop_first();
        }
        let id = format!(
            "{}-{}",
            Utc::now().format("%Y%m%dT%H%M%S%.9f"),
            std::process::id()
        );
        let (sender, receiver) = oneshot::channel();
        let job = Arc::new(Mutex::new(Job {
            snapshot: JobSnapshot {
                id: id.clone(),
                status: JobStatus::Running,
                target: kind.into(),
                work_dir: directory,
                started_at: Utc::now().to_rfc3339(),
                finished_at: None,
                stage: 0,
                steps,
                exit_code: None,
                error: None,
                latest_step: None,
                convergence: None,
                log_tail: VecDeque::new(),
                report_path: None,
                report_error: None,
                owner_pid: Some(std::process::id()),
                child_pid: None,
                engine: Some(engine),
                scheduler_job_id: None,
            },
            cancel: Some(sender),
            sequence: 0,
            state_dir: self.state_dir.clone(),
        }));
        if let Some(ref dir) = self.state_dir {
            persist_snapshot(dir, &lock_unpoisoned(&job).snapshot);
        }
        registry.insert(id.clone(), job.clone());
        tokio::spawn(run(
            job,
            prepared,
            local_dir,
            receiver,
            kind,
            self.report_dir.clone(),
            workdir_lock,
        ));
        Ok(id)
    }

    pub fn status(&self, id: &str) -> Result<JobSnapshot, String> {
        if !is_safe_job_id(id) {
            return Err("Invalid job ID".into());
        }
        if let Ok(handle) = self.find(id) {
            return Ok(lock_unpoisoned(&handle).snapshot.clone());
        }
        if let Some(ref dir) = self.state_dir {
            if let Some(snapshot) = load_snapshot_from_disk(dir, id) {
                return Ok(snapshot);
            }
        }
        Err("Unknown job ID".into())
    }

    pub fn list(&self) -> Vec<JobSnapshot> {
        let mut map: BTreeMap<String, JobSnapshot> = BTreeMap::new();
        if let Some(ref dir) = self.state_dir {
            if let Ok(entries) = std::fs::read_dir(dir) {
                for entry in entries.flatten() {
                    if entry.path().is_dir() {
                        if let Some(id) = entry.file_name().to_str() {
                            if let Some(snap) = load_snapshot_from_disk(dir, id) {
                                map.insert(id.to_string(), snap);
                            }
                        }
                    }
                }
            }
        }
        let registry = lock_unpoisoned(&self.registry);
        for (id, job) in registry.iter() {
            map.insert(id.clone(), lock_unpoisoned(job).snapshot.clone());
        }
        map.into_values().collect()
    }

    pub fn logs_since(&self, id: &str, after_sequence: u64) -> Result<Vec<JobLog>, String> {
        if !is_safe_job_id(id) {
            return Err("Invalid job ID".into());
        }
        if let Some(ref dir) = self.state_dir {
            let log_path = dir.join(id).join("logs.jsonl");
            if log_path.is_file() {
                if let Ok(content) =
                    crate::text::read_text_file_bounded(&log_path, crate::text::MAX_TEXT_READ_BYTES)
                {
                    let logs: Vec<JobLog> = content
                        .lines()
                        .filter_map(|line| serde_json::from_str::<JobLog>(line).ok())
                        .filter(|entry| entry.sequence > after_sequence)
                        .collect();
                    return Ok(logs);
                }
            }
        }
        let handle = self.find(id)?;
        let job = lock_unpoisoned(&handle);
        Ok(job
            .snapshot
            .log_tail
            .iter()
            .filter(|entry| entry.sequence > after_sequence)
            .cloned()
            .collect())
    }

    pub fn cancel(&self, id: &str) -> Result<(), String> {
        if !is_safe_job_id(id) {
            return Err("Invalid job ID".into());
        }
        if let Ok(handle) = self.find(id) {
            let mut job = lock_unpoisoned(&handle);
            if let Some(ref dir) = job.state_dir {
                let _ = std::fs::write(dir.join(id).join("cancel.flag"), b"1");
            }
            let sender = job.cancel.take().ok_or("Job is no longer cancellable")?;
            sender.send(()).map_err(|_| "Job has already exited")?;
            job.snapshot.status = JobStatus::Cancelling;
            if let Some(ref dir) = job.state_dir {
                persist_snapshot(dir, &job.snapshot);
            }
            return Ok(());
        }
        // Cross-process cancellation via shared state_dir
        if let Some(ref dir) = self.state_dir {
            if let Some(mut snap) = load_snapshot_from_disk(dir, id) {
                if matches!(snap.status, JobStatus::Running | JobStatus::Cancelling) {
                    let _ = std::fs::write(dir.join(id).join("cancel.flag"), b"1");
                    if let Some(cpid) = snap.child_pid {
                        let snap_path = dir.join(id).join("snapshot.json");
                        let max_created_ms = std::fs::metadata(&snap_path)
                            .ok()
                            .and_then(|m| m.modified().ok())
                            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                            .map(|d| (d.as_millis() as i64).saturating_add(5_000));
                        if is_os_pid_alive_not_after(cpid, max_created_ms) {
                            kill_os_process_tree(cpid);
                        }
                    }
                    snap.status = JobStatus::Cancelled;
                    snap.finished_at = Some(Utc::now().to_rfc3339());
                    snap.error = Some("Cancelled across shared DynaMol-Studio session.".into());
                    persist_snapshot(dir, &snap);
                    return Ok(());
                }
                return Err("Job has already finished".into());
            }
        }
        Err("Unknown job ID".into())
    }

    fn find(&self, id: &str) -> Result<Arc<Mutex<Job>>, String> {
        lock_unpoisoned(&self.registry)
            .get(id)
            .cloned()
            .ok_or_else(|| "Unknown job ID".into())
    }
}

fn prepare(
    target: &ExecutionTarget,
    work_dir: &str,
    spec: CommandSpec,
) -> Result<CommandSpec, String> {
    match target {
        ExecutionTarget::Local { .. } => Ok(spec),
        ExecutionTarget::Wsl2 {
            distro,
            gromacs_root,
            env_script,
        } => build_wsl_command(
            distro,
            gromacs_root,
            env_script.as_deref(),
            &spec,
            Some(work_dir),
        )
        .map_err(|e| e.to_string()),
        ExecutionTarget::LinuxSsh {
            host,
            port,
            username,
            identity_file,
            remote_env_script,
            remote_workdir,
            scheduler,
            ..
        } => {
            if scheduler != "direct" {
                return Err("Only direct SSH execution is implemented".into());
            }
            build_ssh_command(
                host,
                *port,
                username,
                identity_file.as_deref(),
                remote_env_script.as_deref(),
                remote_workdir,
                &spec,
            )
            .map_err(|e| e.to_string())
        }
    }
}

async fn run(
    job: Arc<Mutex<Job>>,
    commands: Vec<CommandSpec>,
    local_dir: Option<PathBuf>,
    mut cancel: oneshot::Receiver<()>,
    kind: &str,
    report_dir: Option<PathBuf>,
    workdir_lock: WorkdirLockGuard,
) {
    let mut guard = ActiveRunGuard {
        job: job.clone(),
        finished: false,
        _workdir_lock: workdir_lock,
    };
    let mut result = (JobStatus::Succeeded, Some(0), None);
    for (index, spec) in commands.into_iter().enumerate() {
        let disk_cancelled = {
            let g = lock_unpoisoned(&job);
            g.state_dir
                .as_ref()
                .map(|d| d.join(&g.snapshot.id).join("cancel.flag").is_file())
                .unwrap_or(false)
        };
        if cancel.try_recv().is_ok() || disk_cancelled {
            let note = if kind == "local" {
                None
            } else {
                Some(
                    "已终止本地 WSL/SSH 代理进程；若远端已启动脱离会话的作业，请登录远端核查。"
                        .into(),
                )
            };
            result = (JobStatus::Cancelled, None, note);
            break;
        }
        {
            let mut state = lock_unpoisoned(&job);
            state.snapshot.stage = index + 1;
            state.snapshot.latest_step = None;
        }
        push_log(&job, "system", spec.description.clone());
        let mut command = Command::new(&spec.program);
        command
            .args(&spec.args)
            .stdin(if spec.stdin.is_some() {
                Stdio::piped()
            } else {
                Stdio::null()
            })
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        if let Some(dir) = &local_dir {
            command.current_dir(dir);
        }
        let mut custom_path_val: Option<&str> = None;
        for (k, v) in &spec.env {
            let up = k.to_ascii_uppercase();
            let forbidden_injector = up.starts_with("LD_")
                || up.starts_with("DYLD_")
                || matches!(
                    up.as_str(),
                    "BASH_ENV" | "ENV" | "GCONV_PATH" | "IFS" | "PROMPT_COMMAND"
                );
            if !forbidden_injector
                && !k.is_empty()
                && k.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
                && !v.contains('\0')
            {
                if k.eq_ignore_ascii_case("PATH") {
                    custom_path_val = Some(v.as_str());
                } else {
                    command.env(k, v);
                }
            }
        }
        if let Some(aug_path) = build_augmented_child_path(custom_path_val) {
            command.env("PATH", aug_path);
        }
        #[cfg(windows)]
        command.creation_flags(0x08000000);
        let mut child = match command.spawn() {
            Ok(child) => child,
            Err(error) => {
                result = (
                    JobStatus::Failed,
                    None,
                    Some(format!("{}: {error}", spec.program)),
                );
                break;
            }
        };
        {
            let mut state = lock_unpoisoned(&job);
            state.snapshot.child_pid = child.id();
            if let Some(ref dir) = state.state_dir {
                persist_snapshot(dir, &state.snapshot);
            }
        }
        if let (Some(mut stdin), Some(input)) = (child.stdin.take(), spec.stdin) {
            tokio::spawn(async move {
                let _ = stdin.write_all(input.as_bytes()).await;
            });
        }
        let mut readers = Vec::new();
        if let Some(pipe) = child.stdout.take() {
            readers.push(tokio::spawn(read_log(job.clone(), "stdout", pipe)));
        }
        if let Some(pipe) = child.stderr.take() {
            readers.push(tokio::spawn(read_log(job.clone(), "stderr", pipe)));
        }
        result = tokio::select! {
            biased;
            _ = &mut cancel => match child.kill().await {
                Ok(()) => (
                    JobStatus::Cancelled,
                    None,
                    if kind == "local" {
                        None
                    } else {
                        Some("已终止本地 WSL/SSH 代理进程；若远端已启动脱离会话的作业，请登录远端核查。".into())
                    },
                ),
                Err(e) => (JobStatus::Failed, None, Some(format!("Cancellation failed: {e}"))),
            },
            exit = child.wait() => match exit {
                Ok(status) if status.success() => (JobStatus::Succeeded, status.code(), None),
                Ok(status) if kind == "ssh" && status.code() == Some(255) => (
                    JobStatus::ConnectionLost, status.code(),
                    Some("SSH exited with code 255. Verify the job on the remote host.".into()),
                ),
                Ok(status) => {
                    let flagged = {
                        let g = lock_unpoisoned(&job);
                        g.state_dir
                            .as_ref()
                            .map(|d| d.join(&g.snapshot.id).join("cancel.flag").is_file())
                            .unwrap_or(false)
                    };
                    if flagged {
                        (JobStatus::Cancelled, None, None)
                    } else {
                        (JobStatus::Failed, status.code(), Some(format!("{}: {status}", spec.description)))
                    }
                }
                Err(e) => (JobStatus::Failed, None, Some(e.to_string())),
            },
        };
        for mut reader in readers {
            if tokio::time::timeout(Duration::from_secs(1), &mut reader)
                .await
                .is_err()
            {
                reader.abort();
                push_log(
                    &job,
                    "system",
                    "Log pipe remained open after process exit".into(),
                );
            }
        }
        if result.0 != JobStatus::Succeeded {
            break;
        }
    }
    let mut job_state = lock_unpoisoned(&job);
    job_state.snapshot.status = result.0;
    job_state.snapshot.exit_code = result.1;
    job_state.snapshot.error = result.2;
    job_state.snapshot.finished_at = Some(Utc::now().to_rfc3339());
    job_state.cancel = None;
    if let Some(dir) = report_dir {
        let path = dir.join(format!("{}.json", job_state.snapshot.id));
        job_state.snapshot.report_path = Some(path.clone());
        if let Err(error) = write_report(&job_state.snapshot, &path) {
            job_state.snapshot.report_path = None;
            job_state.snapshot.report_error = Some(error.to_string());
        }
    }
    if let Some(ref dir) = job_state.state_dir {
        persist_snapshot(dir, &job_state.snapshot);
    }
    guard.finished = true;
}

pub fn execution_report(job: &JobSnapshot) -> serde_json::Value {
    serde_json::json!({
        "execution": job,
        "scientific_validation": "not_performed",
        "log_scope": "bounded stdout/stderr tail; inspect the GROMACS output files for scientific analysis"
    })
}

fn write_report(job: &JobSnapshot, path: &std::path::Path) -> std::io::Result<()> {
    use std::io::Write;
    let bytes = serde_json::to_vec_pretty(&execution_report(job))?;
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)?;
    file.write_all(&bytes)?;
    file.sync_all()
}

async fn read_log(job: Arc<Mutex<Job>>, stream: &'static str, pipe: impl AsyncRead + Unpin) {
    let mut reader = BufReader::new(pipe);
    let mut bytes = Vec::new();
    while let Ok(chunk) = reader.fill_buf().await {
        if chunk.is_empty() {
            break;
        }
        let delimiter = chunk.iter().position(|byte| matches!(byte, b'\r' | b'\n'));
        let end = delimiter.unwrap_or(chunk.len());
        bytes.extend_from_slice(&chunk[..end.min(4096 - bytes.len())]);
        reader.consume(end + usize::from(delimiter.is_some()));
        if delimiter.is_some() {
            emit_log_line(&job, stream, &bytes);
            bytes.clear();
        }
    }
    emit_log_line(&job, stream, &bytes);
}

fn emit_log_line(job: &Mutex<Job>, stream: &'static str, bytes: &[u8]) {
    let line = String::from_utf8_lossy(bytes);
    if !line.trim().is_empty() {
        push_log(job, stream, line.into_owned());
    }
}

fn parse_gromacs_step(text: &str) -> Option<u64> {
    let trimmed = text.trim_start();
    if let Some(rest) = trimmed.strip_prefix("step ") {
        return rest
            .split_whitespace()
            .next()
            .and_then(|s| s.trim_end_matches([',', ':']).parse().ok());
    }
    if let Some(rest) = trimmed.strip_prefix("Step=") {
        return rest
            .split_whitespace()
            .next()
            .and_then(|s| s.trim_end_matches([',', ':']).parse().ok());
    }
    None
}

fn detect_convergence(text: &str) -> Option<String> {
    let trimmed = text.trim();
    if trimmed.contains("converged to Fmax") && !trimmed.contains("did not converge") {
        return Some(format!("converged: {trimmed}"));
    }
    if trimmed.contains("did not converge to Fmax")
        || trimmed.contains("reached the maximum number of steps before the forces")
    {
        return Some(format!("not_converged: {trimmed}"));
    }
    None
}

fn persist_snapshot(state_dir: &Path, snapshot: &JobSnapshot) {
    let job_dir = state_dir.join(&snapshot.id);
    if std::fs::create_dir_all(&job_dir).is_ok() {
        if let Ok(json) = serde_json::to_string_pretty(snapshot) {
            let tmp = job_dir.join(format!("snapshot.json.tmp-{}", std::process::id()));
            if std::fs::write(&tmp, json).is_ok() {
                let _ = std::fs::rename(&tmp, job_dir.join("snapshot.json"));
            }
        }
    }
}

fn append_log_line(state_dir: &Path, id: &str, entry: &JobLog) {
    let job_dir = state_dir.join(id);
    if std::fs::create_dir_all(&job_dir).is_ok() {
        if let Ok(mut file) = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(job_dir.join("logs.jsonl"))
        {
            if let Ok(line) = serde_json::to_string(entry) {
                let _ = writeln!(file, "{line}");
            }
        }
    }
}

fn normalize_workdir_key(target_kind: &str, dir: &str) -> String {
    if target_kind == "local" {
        let p = std::fs::canonicalize(dir)
            .or_else(|_| std::path::absolute(dir))
            .unwrap_or_else(|_| PathBuf::from(dir));
        let s = p.display().to_string();
        #[cfg(windows)]
        {
            return format!("local:{}", s.to_ascii_lowercase());
        }
        #[cfg(not(windows))]
        {
            return format!("local:{s}");
        }
    }
    format!("{target_kind}:{}", dir.trim())
}

fn prune_completed_disk_jobs(state_dir: &Path, keep_max: usize) {
    let Ok(entries) = std::fs::read_dir(state_dir) else {
        return;
    };
    let mut completed: Vec<(String, PathBuf)> = Vec::new();
    for entry in entries.flatten() {
        let p = entry.path();
        if !p.is_dir() {
            continue;
        }
        let Some(id) = entry.file_name().to_str().map(ToString::to_string) else {
            continue;
        };
        if let Some(snap) = load_snapshot_from_disk(state_dir, &id) {
            if !matches!(snap.status, JobStatus::Running | JobStatus::Cancelling) {
                completed.push((id, p));
            }
        }
    }
    if completed.len() <= keep_max {
        return;
    }
    completed.sort_by(|a, b| a.0.cmp(&b.0));
    let remove_count = completed.len() - keep_max;
    for (_, old_dir) in completed.into_iter().take(remove_count) {
        let _ = std::fs::remove_dir_all(old_dir);
    }
}

fn build_augmented_child_path(custom_path: Option<&str>) -> Option<std::ffi::OsString> {
    let mut dirs: Vec<PathBuf> = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            if parent.is_dir() {
                dirs.push(parent.to_path_buf());
            }
        }
    }
    if let Some(app_bin) = crate::workspace::app_state_base_dir().map(|b| b.join("bin")) {
        if app_bin.is_dir() {
            dirs.push(app_bin);
        }
    }
    let base_os = custom_path
        .map(std::ffi::OsString::from)
        .or_else(|| std::env::var_os("PATH"));
    if let Some(existing) = base_os {
        for p in std::env::split_paths(&existing) {
            if !dirs.iter().any(|d| d == &p) {
                dirs.push(p);
            }
        }
    }
    if dirs.is_empty() {
        None
    } else {
        std::env::join_paths(dirs).ok()
    }
}

#[cfg(windows)]
fn is_os_pid_alive_not_after(pid: u32, max_created_unix_ms: Option<i64>) -> bool {
    const PROCESS_QUERY_LIMITED_INFORMATION: u32 = 0x1000;
    const STILL_ACTIVE: u32 = 259;
    const WIN32_EPOCH_OFFSET_100NS: i128 = 116_444_736_000_000_000;

    #[repr(C)]
    #[derive(Default, Copy, Clone)]
    struct WinFileTime {
        low_date_time: u32,
        high_date_time: u32,
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn OpenProcess(
            desired_access: u32,
            inherit_handle: i32,
            process_id: u32,
        ) -> *mut core::ffi::c_void;
        fn GetExitCodeProcess(process: *mut core::ffi::c_void, exit_code: *mut u32) -> i32;
        fn GetProcessTimes(
            process: *mut core::ffi::c_void,
            creation_time: *mut WinFileTime,
            exit_time: *mut WinFileTime,
            kernel_time: *mut WinFileTime,
            user_time: *mut WinFileTime,
        ) -> i32;
        fn CloseHandle(object: *mut core::ffi::c_void) -> i32;
    }

    if pid == 0 {
        return false;
    }
    // SAFETY: Win32 handle query with immediate CloseHandle on non-null handle.
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if handle.is_null() {
            return false;
        }
        let mut code: u32 = 0;
        let ok = GetExitCodeProcess(handle, &mut code);
        let mut c_ft = WinFileTime::default();
        let mut e_ft = WinFileTime::default();
        let mut k_ft = WinFileTime::default();
        let mut u_ft = WinFileTime::default();
        let ft_ok = GetProcessTimes(handle, &mut c_ft, &mut e_ft, &mut k_ft, &mut u_ft);
        let _ = CloseHandle(handle);

        if ok == 0 || code != STILL_ACTIVE {
            return false;
        }
        if let Some(limit_ms) = max_created_unix_ms {
            if ft_ok != 0 {
                let ticks = ((c_ft.high_date_time as u64) << 32) | (c_ft.low_date_time as u64);
                let created_ms = ((ticks as i128 - WIN32_EPOCH_OFFSET_100NS) / 10_000) as i64;
                if created_ms > limit_ms {
                    return false;
                }
            }
        }
        true
    }
}

#[cfg(not(windows))]
fn is_os_pid_alive_not_after(pid: u32, _max_created_unix_ms: Option<i64>) -> bool {
    if pid == 0 {
        return false;
    }
    if Path::new(&format!("/proc/{pid}")).exists() {
        return true;
    }
    std::process::Command::new("kill")
        .args(["-0", &pid.to_string()])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

#[cfg(windows)]
fn kill_os_process_tree(pid: u32) {
    use std::os::windows::process::CommandExt;
    let _ = std::process::Command::new("taskkill")
        .args(["/T", "/F", "/PID", &pid.to_string()])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(0x0800_0000)
        .status();
}

#[cfg(not(windows))]
fn kill_os_process_tree(pid: u32) {
    let _ = std::process::Command::new("kill")
        .args(["-TERM", &pid.to_string()])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
}

fn load_snapshot_from_disk(state_dir: &Path, id: &str) -> Option<JobSnapshot> {
    let path = state_dir.join(id).join("snapshot.json");
    let content = std::fs::read_to_string(path).ok()?;
    let mut snap: JobSnapshot = serde_json::from_str(&content).ok()?;
    if matches!(snap.status, JobStatus::Running | JobStatus::Cancelling)
        && snap.finished_at.is_none()
    {
        let max_owner_created_ms = DateTime::parse_from_rfc3339(&snap.started_at)
            .ok()
            .map(|dt| dt.timestamp_millis().saturating_add(5_000));
        let owner_alive = snap
            .owner_pid
            .map(|pid| is_os_pid_alive_not_after(pid, max_owner_created_ms))
            .unwrap_or(false);
        if !owner_alive {
            snap.status = JobStatus::ConnectionLost;
            snap.finished_at = Some(Utc::now().to_rfc3339());
            if snap.error.is_none() {
                snap.error = Some(
                    "Process exited or restarted before job completion; reconciled from disk."
                        .into(),
                );
            }
            persist_snapshot(state_dir, &snap);
        }
    }
    Some(snap)
}

fn push_log(job: &Mutex<Job>, stream: &'static str, text: String) {
    let mut job = lock_unpoisoned(job);
    if let Some(step) = parse_gromacs_step(&text) {
        job.snapshot.latest_step = Some(step);
    }
    if let Some(conv) = detect_convergence(&text) {
        job.snapshot.convergence = Some(conv);
    }
    job.sequence += 1;
    let sequence = job.sequence;
    let entry = JobLog {
        sequence,
        stream: stream.to_string(),
        text,
    };
    if let Some(ref dir) = job.state_dir {
        append_log_line(dir, &job.snapshot.id, &entry);
    }
    let tail = &mut job.snapshot.log_tail;
    if tail.len() == 128 {
        tail.pop_front();
    }
    tail.push_back(entry);
    if let Some(ref dir) = job.state_dir {
        persist_snapshot(dir, &job.snapshot);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[tokio::test]
    async fn cancellation_stops_pipeline_and_preserves_live_output() {
        let jobs = Jobs::default();
        let cmd = CommandSpec::new(
            "powershell.exe",
            vec![
                "-NoProfile".into(),
                "-Command".into(),
                "[Console]::Error.Write('step 42' + [char]13); Start-Sleep -Seconds 25".into(),
            ],
            "long step",
        );
        let next = CommandSpec::new(
            "powershell.exe",
            vec!["-NoProfile".into()],
            "must not start",
        );
        let dir = std::env::current_dir().unwrap().display().to_string();
        let id = jobs
            .submit(
                ExecutionTarget::default(),
                dir.clone(),
                vec![cmd.clone(), next],
            )
            .unwrap();
        assert!(jobs
            .submit(ExecutionTarget::default(), dir, vec![cmd])
            .is_err());
        tokio::time::timeout(Duration::from_secs(10), async {
            while jobs.status(&id).unwrap().latest_step != Some(42) {
                tokio::time::sleep(Duration::from_millis(15)).await;
            }
            jobs.cancel(&id).unwrap();
            loop {
                let snapshot = jobs.status(&id).unwrap();
                if snapshot.finished_at.is_some() {
                    assert_eq!(snapshot.status, JobStatus::Cancelled);
                    assert_eq!(snapshot.stage, 1);
                    break;
                }
                tokio::time::sleep(Duration::from_millis(15)).await;
            }
        })
        .await
        .unwrap();
    }

    #[test]
    fn parses_md_and_em_step_progress_and_convergence() {
        assert_eq!(
            parse_gromacs_step("step 20, remaining wall clock time: 0 s"),
            Some(20)
        );
        assert_eq!(parse_gromacs_step("step 42"), Some(42));
        assert_eq!(
            parse_gromacs_step(
                "Step=   20, Dmax= 2.3e-02 nm, Epot= -1.86637e+04 Fmax= 8.08638e+03, atom= 7"
            ),
            Some(20)
        );
        assert_eq!(parse_gromacs_step("Reading file em.tpr"), None);

        assert!(
            detect_convergence("Steepest Descents converged to Fmax < 10 in 123 steps")
                .unwrap()
                .starts_with("converged:")
        );
        assert!(
            detect_convergence("Steepest Descents did not converge to Fmax < 10 in 21 steps.")
                .unwrap()
                .starts_with("not_converged:")
        );
    }

    #[test]
    fn persisted_jobs_reconcile_orphaned_running_state() {
        let dir = std::env::temp_dir().join(format!("gmx_jobs_test_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let jobs = Jobs::with_dirs(None, Some(dir.clone())).unwrap();
        let snap = JobSnapshot {
            id: "orphan-1".into(),
            status: JobStatus::Running,
            target: "local".into(),
            work_dir: ".".into(),
            started_at: Utc::now().to_rfc3339(),
            finished_at: None,
            stage: 1,
            steps: vec!["mdrun".into()],
            exit_code: None,
            error: None,
            latest_step: Some(10),
            convergence: None,
            log_tail: VecDeque::new(),
            report_path: None,
            report_error: None,
            owner_pid: Some(999_999_999),
            child_pid: None,
            engine: Some("gromacs".into()),
            scheduler_job_id: None,
        };
        persist_snapshot(&dir, &snap);
        let loaded = jobs.status("orphan-1").unwrap();
        assert_eq!(loaded.status, JobStatus::ConnectionLost);
        assert!(loaded.finished_at.is_some());

        let live_snap = JobSnapshot {
            id: "live-cross-proc-1".into(),
            status: JobStatus::Running,
            target: "local".into(),
            work_dir: ".".into(),
            started_at: Utc::now().to_rfc3339(),
            finished_at: None,
            stage: 1,
            steps: vec!["mdrun".into()],
            exit_code: None,
            error: None,
            latest_step: Some(25),
            convergence: None,
            log_tail: VecDeque::new(),
            report_path: None,
            report_error: None,
            owner_pid: Some(std::process::id()),
            child_pid: None,
            engine: Some("gromacs".into()),
            scheduler_job_id: None,
        };
        persist_snapshot(&dir, &live_snap);
        let live_loaded = jobs.status("live-cross-proc-1").unwrap();
        assert_eq!(live_loaded.status, JobStatus::Running);
        assert!(live_loaded.finished_at.is_none());
        assert_eq!(jobs.list().len(), 2);

        // Cross-process same-workdir guard blocks concurrent job on same directory
        let work_dir = std::env::temp_dir().join(format!("gmx_jobs_wd_{}", std::process::id()));
        let _ = std::fs::create_dir_all(&work_dir);
        let active_wd_snap = JobSnapshot {
            id: "live-same-wd-1".into(),
            status: JobStatus::Running,
            target: "local".into(),
            work_dir: work_dir.display().to_string(),
            started_at: Utc::now().to_rfc3339(),
            finished_at: None,
            stage: 1,
            steps: vec!["mdrun".into()],
            exit_code: None,
            error: None,
            latest_step: None,
            convergence: None,
            log_tail: VecDeque::new(),
            report_path: None,
            report_error: None,
            owner_pid: Some(std::process::id()),
            child_pid: None,
            engine: Some("gromacs".into()),
            scheduler_job_id: None,
        };
        persist_snapshot(&dir, &active_wd_snap);
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let dup_err = rt.block_on(async {
            jobs.submit(
                ExecutionTarget::Local {
                    gmx_path: "gmx".into(),
                },
                work_dir.display().to_string(),
                vec![CommandSpec::new("gmx", vec!["--version".into()], "ver")],
            )
        });
        assert!(dup_err.is_err());

        // Windows PID-reuse guard: if job.started_at predates the current OS process creation time,
        // it must be recognized as a recycled PID and reconciled to ConnectionLost.
        #[cfg(windows)]
        {
            let recycled_snap = JobSnapshot {
                id: "recycled-pid-1".into(),
                status: JobStatus::Running,
                target: "local".into(),
                work_dir: ".".into(),
                started_at: "2020-01-01T00:00:00Z".into(),
                finished_at: None,
                stage: 1,
                steps: vec!["mdrun".into()],
                exit_code: None,
                error: None,
                latest_step: None,
                convergence: None,
                log_tail: VecDeque::new(),
                report_path: None,
                report_error: None,
                owner_pid: Some(std::process::id()),
                child_pid: None,
                engine: Some("gromacs".into()),
                scheduler_job_id: None,
            };
            persist_snapshot(&dir, &recycled_snap);
            let rec_loaded = jobs.status("recycled-pid-1").unwrap();
            assert_eq!(rec_loaded.status, JobStatus::ConnectionLost);
        }

        let _ = std::fs::remove_dir_all(&work_dir);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn concurrent_jobs_across_distinct_workdirs_succeed_and_infer_engine() {
        assert_eq!(
            infer_job_engine(&[CommandSpec::new("dynamol", vec!["run".into()], "run")]),
            "dynamol"
        );
        assert_eq!(
            infer_job_engine(&[CommandSpec::new("gmx", vec!["mdrun".into()], "mdrun")]),
            "gromacs"
        );

        let base = std::env::temp_dir().join(format!("gmx_multi_job_{}", std::process::id()));
        let dir_a = base.join("slot_a");
        let dir_b = base.join("slot_b");
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(&dir_a).unwrap();
        std::fs::create_dir_all(&dir_b).unwrap();

        let jobs = Jobs::default();
        let make_sleep = || {
            #[cfg(windows)]
            {
                CommandSpec::new(
                    "powershell.exe",
                    vec![
                        "-NoProfile".into(),
                        "-Command".into(),
                        "Start-Sleep -Seconds 15".into(),
                    ],
                    "concurrent slot",
                )
            }
            #[cfg(not(windows))]
            {
                CommandSpec::new("sleep", vec!["15".into()], "concurrent slot")
            }
        };

        let id_a = jobs
            .submit(
                ExecutionTarget::default(),
                dir_a.display().to_string(),
                vec![make_sleep()],
            )
            .unwrap();
        // Same directory must still be blocked
        assert!(jobs
            .submit(
                ExecutionTarget::default(),
                dir_a.display().to_string(),
                vec![make_sleep()],
            )
            .is_err());
        // Distinct directory must succeed concurrently
        let id_b = jobs
            .submit(
                ExecutionTarget::default(),
                dir_b.display().to_string(),
                vec![make_sleep()],
            )
            .unwrap();
        assert_ne!(id_a, id_b);
        assert_eq!(
            jobs.status(&id_a).unwrap().engine.as_deref(),
            Some("gromacs")
        );

        let _ = jobs.cancel(&id_a);
        let _ = jobs.cancel(&id_b);
        tokio::time::sleep(Duration::from_millis(200)).await;
        let _ = std::fs::remove_dir_all(&base);
    }
}
