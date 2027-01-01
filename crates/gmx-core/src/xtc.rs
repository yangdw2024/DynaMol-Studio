use molly::{selection::AtomSelection, Frame, Magic, XTCReader, XTCWriter};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, VecDeque};
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::UNIX_EPOCH;

use crate::dmtj::{
    read_dmtj_frame_angstrom, scan_dmtj_index, write_dmtj_v2_trajectory, DmtjFrameMeta,
    DmtjWriteFrame, DMTJ_MAGIC,
};
use crate::edr::write_enx_v5_edr;
use crate::mdp::build_simple_mdp;
use crate::text::validate_fs_path;
use crate::validation::load_structure_for_3d;
use crate::workspace::app_state_base_dir;
use crate::CoreError;

pub const GMXF_MAGIC_LE: u32 = 0x4658_4D47; // "GMXF" in little-endian
pub const GMXF_HEADER_BYTES: usize = 72;
pub const MAX_XTC_ATOMS: usize = 5_000_000;
pub const MAX_XTC_CACHE_BYTES: usize = 64 * 1024 * 1024;
const MAX_OPEN_XTC_SESSIONS: usize = 8;

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct XtcFrameMeta {
    pub frame_idx: u32,
    pub step: u32,
    pub time_ps: f32,
    pub byte_offset: u64,
    pub payload_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct CachedXtcIndex {
    pub canonical_path: String,
    pub file_size: u64,
    pub mtime_secs: u64,
    pub natoms: usize,
    #[serde(default)]
    pub first_hdr_sha256: String,
    #[serde(default)]
    pub last_hdr_sha256: String,
    pub frames: Vec<XtcFrameMeta>,
}

fn default_traj_format() -> String {
    "xtc".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct XtcTrajectorySummary {
    pub session_id: String,
    pub file_name: String,
    pub xtc_path: String,
    #[serde(default = "default_traj_format")]
    pub format: String, // "xtc" | "dmtj"
    pub total_atoms_in_xtc: usize,
    #[serde(default)]
    pub min_atoms_in_traj: usize,
    #[serde(default)]
    pub has_variable_atoms: bool,
    pub streamed_atoms: usize,
    pub total_frames: usize,
    pub start_time_ps: f32,
    pub end_time_ps: f32,
    pub median_dt_ps: f32,
    pub match_mode: String, // "full_matched" | "dry_solute_matched" | "raw_xtc" | "raw_dmtj"
    pub matched_pdb_data: Option<String>,
}

#[derive(Clone)]
enum SessionBackend {
    Xtc(Arc<Mutex<XTCReader<File>>>),
    Dmtj {
        version: u32,
        file: Arc<Mutex<File>>,
        dmtj_frames: Vec<DmtjFrameMeta>,
    },
}

#[derive(Clone)]
struct XtcSession {
    #[allow(dead_code)]
    id: String,
    #[allow(dead_code)]
    xtc_path: PathBuf,
    backend: SessionBackend,
    natoms: usize,
    frames: Vec<XtcFrameMeta>,
    selected_indices: Vec<u32>,
    residue_spans: Vec<[u32; 2]>,
    dry_solute_matched: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
struct FrameCacheKey {
    session_id: String,
    frame_idx: u32,
    unwrap_pbc: bool,
}

struct XtcRegistryInner {
    next_id: u64,
    session_order: VecDeque<String>,
    sessions: BTreeMap<String, XtcSession>,
    cache_order: VecDeque<FrameCacheKey>,
    cache_map: BTreeMap<FrameCacheKey, Vec<u8>>,
    cache_bytes: usize,
}

impl Default for XtcRegistryInner {
    fn default() -> Self {
        Self {
            next_id: 1,
            session_order: VecDeque::new(),
            sessions: BTreeMap::new(),
            cache_order: VecDeque::new(),
            cache_map: BTreeMap::new(),
            cache_bytes: 0,
        }
    }
}

#[derive(Clone, Default)]
pub struct XtcSessionRegistry {
    inner: Arc<Mutex<XtcRegistryInner>>,
}

fn read_exact_or_eof(file: &mut File, buf: &mut [u8]) -> Result<bool, CoreError> {
    let mut read_total = 0usize;
    while read_total < buf.len() {
        match file.read(&mut buf[read_total..]) {
            Ok(0) => {
                return Ok(false);
            }
            Ok(n) => read_total += n,
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(e) => return Err(CoreError::Io(e)),
        }
    }
    Ok(true)
}

fn xdr_pad(n: u64) -> u64 {
    (4 - (n % 4)) % 4
}

fn xtc_index_cache_path(canonical_str: &str) -> Option<PathBuf> {
    let base = app_state_base_dir()?.join("cache").join("xtc_index");
    let mut hasher = Sha256::new();
    hasher.update(canonical_str.as_bytes());
    let hex = format!("{:x}", hasher.finalize());
    Some(base.join(format!("{}.gmxidx.json", &hex[..24])))
}

fn sha256_56_at(file: &mut File, offset: u64) -> Result<Option<String>, CoreError> {
    if file.seek(SeekFrom::Start(offset)).is_err() {
        return Ok(None);
    }
    let mut buf = [0u8; 56];
    if !read_exact_or_eof(file, &mut buf)? {
        return Ok(None);
    }
    let mut hasher = Sha256::new();
    hasher.update(buf);
    Ok(Some(format!("{:x}", hasher.finalize())))
}

/// Pure-Rust sparse XDR header scanner: indexes arbitrary multi-GB `.xtc` files without
/// decompressing 3DF coordinate payloads, and supports safe header-fingerprinted incremental tail updates.
pub fn scan_or_load_xtc_index(xtc_path: &Path) -> Result<(usize, Vec<XtcFrameMeta>), CoreError> {
    validate_fs_path(xtc_path)?;
    if !xtc_path.is_file() {
        return Err(CoreError::Validation(format!(
            "XTC 轨迹文件不存在: {}",
            xtc_path.display()
        )));
    }
    let meta = fs::metadata(xtc_path)?;
    let file_size = meta.len();
    if file_size < 56 {
        return Err(CoreError::Validation(
            "XTC 轨迹文件过小 (< 56 字节)，不包含完整 XDR 帧头".into(),
        ));
    }
    let mtime_secs = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let canonical = fs::canonicalize(xtc_path)
        .unwrap_or_else(|_| xtc_path.to_path_buf())
        .display()
        .to_string();

    let mut file = File::open(xtc_path)?;
    let disk_first_sha = sha256_56_at(&mut file, 0)?.unwrap_or_default();

    let cache_file = xtc_index_cache_path(&canonical);
    let mut frames: Vec<XtcFrameMeta> = Vec::new();
    let mut start_offset = 0u64;
    let mut expected_natoms: Option<usize> = None;

    if let Some(ref cp) = cache_file {
        if let Ok(raw) = fs::read_to_string(cp) {
            if let Ok(cached) = serde_json::from_str::<CachedXtcIndex>(&raw) {
                let first_matches = !cached.first_hdr_sha256.is_empty()
                    && cached.first_hdr_sha256 == disk_first_sha;
                if cached.canonical_path == canonical
                    && cached.natoms > 0
                    && !cached.frames.is_empty()
                    && first_matches
                {
                    if cached.file_size == file_size && cached.mtime_secs == mtime_secs {
                        if let Some(last) = cached.frames.last() {
                            if !cached.last_hdr_sha256.is_empty()
                                && sha256_56_at(&mut file, last.byte_offset)?.as_deref()
                                    == Some(cached.last_hdr_sha256.as_str())
                            {
                                return Ok((cached.natoms, cached.frames));
                            }
                        }
                    }
                    // Incremental tail scan ONLY if first AND cached-last XDR headers match byte-for-byte
                    if file_size > cached.file_size && !cached.last_hdr_sha256.is_empty() {
                        if let Some(last) = cached.frames.last() {
                            let tail_end = last.byte_offset.saturating_add(last.payload_bytes);
                            if tail_end <= file_size
                                && sha256_56_at(&mut file, last.byte_offset)?.as_deref()
                                    == Some(cached.last_hdr_sha256.as_str())
                            {
                                start_offset = tail_end;
                                expected_natoms = Some(cached.natoms);
                                frames = cached.frames;
                            }
                        }
                    }
                }
            }
        }
    }

    file.seek(SeekFrom::Start(start_offset))?;
    let mut hdr_buf = [0u8; 56];

    loop {
        let frame_offset = file.stream_position()?;
        if frame_offset >= file_size {
            break;
        }
        if !read_exact_or_eof(&mut file, &mut hdr_buf)? {
            if frames.is_empty() {
                return Err(CoreError::Validation(
                    "XTC 首帧头部被截断，文件可能未写完或已损坏".into(),
                ));
            }
            break;
        }

        let magic_raw = i32::from_be_bytes([hdr_buf[0], hdr_buf[1], hdr_buf[2], hdr_buf[3]]);
        let magic = match magic_raw {
            1995 => Magic::Xtc1995,
            2023 => Magic::Xtc2023,
            other => {
                if frames.is_empty() {
                    return Err(CoreError::Validation(format!(
                        "非法 XTC 魔数 ({other})，仅支持 GROMACS 标准 1995 / 2023 XDR 轨迹格式"
                    )));
                }
                break;
            }
        };

        let natoms = u32::from_be_bytes([hdr_buf[4], hdr_buf[5], hdr_buf[6], hdr_buf[7]]) as usize;
        let step = u32::from_be_bytes([hdr_buf[8], hdr_buf[9], hdr_buf[10], hdr_buf[11]]);
        let time_ps = f32::from_be_bytes([hdr_buf[12], hdr_buf[13], hdr_buf[14], hdr_buf[15]]);
        let natoms_rep =
            u32::from_be_bytes([hdr_buf[52], hdr_buf[53], hdr_buf[54], hdr_buf[55]]) as usize;

        if natoms == 0 || natoms > MAX_XTC_ATOMS || natoms != natoms_rep || !time_ps.is_finite() {
            if frames.is_empty() {
                return Err(CoreError::Validation(format!(
                    "XTC 首帧参数校验失败 (natoms={natoms}, repeated={natoms_rep}, time_ps={time_ps})"
                )));
            }
            break;
        }
        if let Some(exp) = expected_natoms {
            if natoms != exp {
                break;
            }
        } else {
            expected_natoms = Some(natoms);
        }

        let body_skip = if natoms <= 9 {
            (natoms as u64) * 12
        } else {
            let mut meta32 = [0u8; 32];
            if !read_exact_or_eof(&mut file, &mut meta32)? {
                break;
            }
            let nbytes = match magic {
                Magic::Xtc1995 => {
                    let mut nb4 = [0u8; 4];
                    if !read_exact_or_eof(&mut file, &mut nb4)? {
                        break;
                    }
                    u32::from_be_bytes(nb4) as u64
                }
                Magic::Xtc2023 => {
                    let mut nb8 = [0u8; 8];
                    if !read_exact_or_eof(&mut file, &mut nb8)? {
                        break;
                    }
                    u64::from_be_bytes(nb8)
                }
            };
            nbytes.saturating_add(xdr_pad(nbytes))
        };

        let cur = file.stream_position()?;
        let next_frame_offset = match cur.checked_add(body_skip) {
            Some(pos) if pos <= file_size => pos,
            _ => {
                if frames.is_empty() {
                    return Err(CoreError::Validation(
                        "XTC 首帧压缩坐标数据被截断，可能正在传输或发生二进制损坏".into(),
                    ));
                }
                break;
            }
        };

        file.seek(SeekFrom::Start(next_frame_offset))?;
        let idx = frames.len() as u32;
        frames.push(XtcFrameMeta {
            frame_idx: idx,
            step,
            time_ps,
            byte_offset: frame_offset,
            payload_bytes: next_frame_offset - frame_offset,
        });
    }

    let natoms = expected_natoms
        .ok_or_else(|| CoreError::Validation("XTC 文件未解析出任何有效帧".into()))?;
    if frames.is_empty() {
        return Err(CoreError::Validation("XTC 文件不包含任何完整轨迹帧".into()));
    }

    if let Some(cp) = cache_file {
        if let Some(parent) = cp.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let last_off = frames.last().map(|f| f.byte_offset).unwrap_or(0);
        let last_sha = sha256_56_at(&mut file, last_off)?.unwrap_or_default();
        let cache_obj = CachedXtcIndex {
            canonical_path: canonical,
            file_size,
            mtime_secs,
            natoms,
            first_hdr_sha256: disk_first_sha,
            last_hdr_sha256: last_sha,
            frames: frames.clone(),
        };
        if let Ok(js) = serde_json::to_string(&cache_obj) {
            let _ = fs::write(&cp, js);
        }
    }

    Ok((natoms, frames))
}

fn build_solute_only_pdb(full_pdb: &str) -> (String, Vec<[u32; 2]>) {
    let mut out = String::with_capacity(full_pdb.len() / 2);
    let mut spans: Vec<[u32; 2]> = Vec::new();
    let mut cur_res_key = String::new();
    let mut span_start = 0u32;
    let mut count = 0u32;

    for line in full_pdb.lines() {
        if line.starts_with("TITLE") || line.starts_with("CRYST1") {
            out.push_str(line);
            out.push('\n');
        } else if line.starts_with("ATOM  ") || line.starts_with("HETATM") {
            let res_name = line.get(17..20).unwrap_or("UNK").trim();
            if crate::validation::is_solvent_res(res_name) {
                continue;
            }
            let res_key = line.get(17..26).unwrap_or("").trim().to_string();
            if cur_res_key.is_empty() {
                cur_res_key = res_key;
                span_start = count;
            } else if res_key != cur_res_key {
                spans.push([span_start, count]);
                cur_res_key = res_key;
                span_start = count;
            }
            out.push_str(line);
            out.push('\n');
            count += 1;
        }
    }
    if count > 0 {
        spans.push([span_start, count]);
    }
    out.push_str("END\n");
    (out, spans)
}

/// Full 3D triclinic lattice minimum-image unwrapping (`v_c -> v_b -> v_a`) anchored to the
/// closest already-placed atom in the residue window so orthorhombic, monoclinic, dodecahedron,
/// and branched/ring residues unwrap without stretched-bond artifacts.
fn unwrap_pbc_spans_angstrom(coords: &mut [f32], box9_a: &[f32; 9], spans: &[[u32; 2]]) {
    let (ax, ay, az) = (box9_a[0], box9_a[1], box9_a[2]);
    let (bx, by, bz) = (box9_a[3], box9_a[4], box9_a[5]);
    let (cx, cy, cz) = (box9_a[6], box9_a[7], box9_a[8]);
    if !box9_a.iter().all(|v| v.is_finite()) || ax <= 2.0 || by <= 2.0 || cz <= 2.0 {
        return;
    }
    let min_image_delta =
        |x: f32, y: f32, z: f32, rx: f32, ry: f32, rz: f32| -> (f32, f32, f32, f32) {
            let mut dx = x - rx;
            let mut dy = y - ry;
            let mut dz = z - rz;
            let nc = (dz / cz).round();
            dx -= nc * cx;
            dy -= nc * cy;
            dz -= nc * cz;
            let nb = (dy / by).round();
            dx -= nb * bx;
            dy -= nb * by;
            dz -= nb * bz;
            let na = (dx / ax).round();
            dx -= na * ax;
            dy -= na * ay;
            dz -= na * az;
            (dx, dy, dz, dx * dx + dy * dy + dz * dz)
        };

    let natoms = coords.len() / 3;
    for &[start, end] in spans {
        let s = start as usize;
        let e = (end as usize).min(natoms);
        if e <= s + 1 {
            continue;
        }
        for i in (s + 1)..e {
            let cur = i * 3;
            let (x, y, z) = (coords[cur], coords[cur + 1], coords[cur + 2]);
            if !x.is_finite() || !y.is_finite() || !z.is_finite() {
                continue;
            }
            let win_start = i.saturating_sub(32).max(s);
            let mut best_pos = (x, y, z);
            let mut best_d2 = f32::INFINITY;

            for r in std::iter::once(s).chain(win_start..i) {
                let rp = r * 3;
                let (rx, ry, rz) = (coords[rp], coords[rp + 1], coords[rp + 2]);
                if !rx.is_finite() || !ry.is_finite() || !rz.is_finite() {
                    continue;
                }
                let (dx, dy, dz, d2) = min_image_delta(x, y, z, rx, ry, rz);
                if d2 < best_d2 {
                    best_d2 = d2;
                    best_pos = (rx + dx, ry + dy, rz + dz);
                }
            }
            coords[cur] = best_pos.0;
            coords[cur + 1] = best_pos.1;
            coords[cur + 2] = best_pos.2;
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn pack_gmxf_binary_packet(
    frame_idx: u32,
    step: u32,
    time_ps: f32,
    flags: u32,
    z_min_a: f32,
    z_max_a: f32,
    box9_a: &[f32; 9],
    coords_a: &[f32],
) -> Vec<u8> {
    let atom_count = (coords_a.len() / 3) as u32;
    let mut buf = Vec::with_capacity(GMXF_HEADER_BYTES + coords_a.len() * 4);
    buf.extend_from_slice(&GMXF_MAGIC_LE.to_le_bytes());
    buf.extend_from_slice(&frame_idx.to_le_bytes());
    buf.extend_from_slice(&step.to_le_bytes());
    buf.extend_from_slice(&time_ps.to_le_bytes());
    buf.extend_from_slice(&atom_count.to_le_bytes());
    buf.extend_from_slice(&flags.to_le_bytes());
    buf.extend_from_slice(&z_min_a.to_le_bytes());
    buf.extend_from_slice(&z_max_a.to_le_bytes());
    for &b in box9_a {
        buf.extend_from_slice(&b.to_le_bytes());
    }
    buf.extend_from_slice(&0u32.to_le_bytes()); // pad to exact 72 bytes
    debug_assert_eq!(buf.len(), GMXF_HEADER_BYTES);
    for &c in coords_a {
        buf.extend_from_slice(&c.to_le_bytes());
    }
    buf
}

fn is_dmtj_file(path: &Path) -> bool {
    if path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.eq_ignore_ascii_case("dmtj"))
        .unwrap_or(false)
    {
        return true;
    }
    if let Ok(mut f) = File::open(path) {
        let mut magic = [0u8; 4];
        if f.read_exact(&mut magic).is_ok() && &magic == DMTJ_MAGIC {
            return true;
        }
    }
    false
}

impl XtcSessionRegistry {
    pub fn open_session(
        &self,
        xtc_path: &Path,
        topology_path: Option<&Path>,
        max_solvent_atoms: usize,
    ) -> Result<XtcTrajectorySummary, CoreError> {
        validate_fs_path(xtc_path)?;
        if let Some(tp) = topology_path {
            validate_fs_path(tp)?;
        }
        let is_dmtj = is_dmtj_file(xtc_path);
        let (format, xtc_natoms, min_atoms_in_traj, has_variable_atoms, frames, backend) =
            if is_dmtj {
                let dmtj = scan_dmtj_index(xtc_path)?;
                let mapped_frames: Vec<XtcFrameMeta> = dmtj
                    .frames
                    .iter()
                    .map(|f| XtcFrameMeta {
                        frame_idx: f.frame_idx,
                        step: f.step,
                        time_ps: f.time_ps,
                        byte_offset: f.byte_offset,
                        payload_bytes: 0,
                    })
                    .collect();
                let f_handle = File::open(xtc_path)?;
                (
                    "dmtj".to_string(),
                    dmtj.initial_atoms,
                    dmtj.min_atoms,
                    dmtj.has_variable_atoms,
                    mapped_frames,
                    SessionBackend::Dmtj {
                        version: dmtj.version,
                        file: Arc::new(Mutex::new(f_handle)),
                        dmtj_frames: dmtj.frames,
                    },
                )
            } else {
                let (n, frs) = scan_or_load_xtc_index(xtc_path)?;
                let pooled_reader = Arc::new(Mutex::new(XTCReader::open(xtc_path)?));
                (
                    "xtc".to_string(),
                    n,
                    n,
                    false,
                    frs,
                    SessionBackend::Xtc(pooled_reader),
                )
            };

        let (selected_indices, residue_spans, match_mode, matched_pdb_data, dry_solute_matched) =
            if let Some(topo) = topology_path.filter(|p| p.is_file()) {
                let s3d = load_structure_for_3d(topo, max_solvent_atoms)?;
                if xtc_natoms == s3d.total_atoms {
                    (
                        s3d.kept_atom_indices,
                        s3d.residue_spans,
                        "full_matched".to_string(),
                        None,
                        false,
                    )
                } else if s3d.solute_atoms > 0 && xtc_natoms == s3d.solute_atoms {
                    let (solute_pdb, solute_spans) = build_solute_only_pdb(&s3d.pdb_data);
                    (
                        s3d.solute_atom_indices,
                        solute_spans,
                        "dry_solute_matched".to_string(),
                        Some(solute_pdb),
                        true,
                    )
                } else {
                    return Err(CoreError::Validation(format!(
                        "轨迹与结构拓扑原子数不匹配：'{}' 首帧含 {xtc_natoms} 原子，而 '{}' 总原子数为 {}（非水溶质 {}）。请先切换至对应的 .gro/.pdb 结构文件。",
                        xtc_path
                            .file_name()
                            .and_then(|s| s.to_str())
                            .unwrap_or("trajectory"),
                        s3d.file_name,
                        s3d.total_atoms,
                        s3d.solute_atoms
                    )));
                }
            } else {
                let stride = (xtc_natoms / 25_000).max(1);
                let indices: Vec<u32> = (0..xtc_natoms).step_by(stride).map(|i| i as u32).collect();
                let raw_label = if is_dmtj { "raw_dmtj" } else { "raw_xtc" };
                (indices, Vec::new(), raw_label.to_string(), None, false)
            };

        let streamed_atoms = selected_indices.len();
        let start_time_ps = frames.first().map(|f| f.time_ps).unwrap_or(0.0);
        let end_time_ps = frames.last().map(|f| f.time_ps).unwrap_or(0.0);
        let median_dt_ps = if frames.len() >= 2 {
            let mut diffs: Vec<f32> = frames
                .windows(2)
                .take(32)
                .map(|w| (w[1].time_ps - w[0].time_ps).max(0.0))
                .collect();
            diffs.sort_by(|a, b| a.total_cmp(b));
            diffs[diffs.len() / 2]
        } else {
            0.0
        };

        let mut guard = self
            .inner
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let prefix = if is_dmtj { "dmtj" } else { "xtc" };
        let session_id = format!("{prefix}-{}-{}", std::process::id(), guard.next_id);
        guard.next_id += 1;

        while guard.session_order.len() >= MAX_OPEN_XTC_SESSIONS {
            if let Some(old_id) = guard.session_order.pop_front() {
                guard.sessions.remove(&old_id);
                Self::evict_session_cache(&mut guard, &old_id);
            }
        }

        let file_name = xtc_path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("trajectory.xtc")
            .to_string();

        guard.session_order.push_back(session_id.clone());
        guard.sessions.insert(
            session_id.clone(),
            XtcSession {
                id: session_id.clone(),
                xtc_path: xtc_path.to_path_buf(),
                backend,
                natoms: xtc_natoms,
                frames: frames.clone(),
                selected_indices,
                residue_spans,
                dry_solute_matched,
            },
        );

        Ok(XtcTrajectorySummary {
            session_id,
            file_name,
            xtc_path: xtc_path.display().to_string(),
            format,
            total_atoms_in_xtc: xtc_natoms,
            min_atoms_in_traj,
            has_variable_atoms,
            streamed_atoms,
            total_frames: frames.len(),
            start_time_ps,
            end_time_ps,
            median_dt_ps,
            match_mode,
            matched_pdb_data,
        })
    }

    pub fn close_session(&self, session_id: &str) -> bool {
        let mut guard = self
            .inner
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let existed = guard.sessions.remove(session_id).is_some();
        guard.session_order.retain(|s| s != session_id);
        Self::evict_session_cache(&mut guard, session_id);
        existed
    }

    fn evict_session_cache(inner: &mut XtcRegistryInner, session_id: &str) {
        let keys: Vec<FrameCacheKey> = inner
            .cache_map
            .keys()
            .filter(|k| k.session_id == session_id)
            .cloned()
            .collect();
        for k in keys {
            if let Some(removed) = inner.cache_map.remove(&k) {
                inner.cache_bytes = inner.cache_bytes.saturating_sub(removed.len());
            }
        }
        inner.cache_order.retain(|k| k.session_id != session_id);
    }

    pub fn get_frame_binary(
        &self,
        session_id: &str,
        frame_idx: u32,
        unwrap_pbc: bool,
    ) -> Result<Vec<u8>, CoreError> {
        let key = FrameCacheKey {
            session_id: session_id.to_string(),
            frame_idx,
            unwrap_pbc,
        };

        let session_snapshot = {
            let mut guard = self
                .inner
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            if let Some(cached) = guard.cache_map.get(&key).cloned() {
                guard.cache_order.retain(|k| k != &key);
                guard.cache_order.push_back(key);
                return Ok(cached);
            }
            guard.sessions.get(session_id).cloned().ok_or_else(|| {
                CoreError::Validation(format!("XTC 会话不存在或已释放: {session_id}"))
            })?
        };

        let (step, time_ps, box9_a, mut z_min_a, mut z_max_a, mut coords_a, shrunk_atoms) =
            match &session_snapshot.backend {
                SessionBackend::Xtc(reader_arc) => {
                    let meta = session_snapshot
                        .frames
                        .get(frame_idx as usize)
                        .copied()
                        .ok_or_else(|| {
                            CoreError::Validation(format!(
                                "帧索引越界: 请求帧 {frame_idx}，总帧数 {}",
                                session_snapshot.frames.len()
                            ))
                        })?;

                    let mut frame = Frame::default();
                    {
                        let mut reader = reader_arc
                            .lock()
                            .unwrap_or_else(|poisoned| poisoned.into_inner());
                        reader.read_frame_at_offset::<false>(
                            &mut frame,
                            meta.byte_offset,
                            &AtomSelection::All,
                        )?;
                    }

                    if frame.natoms() != session_snapshot.natoms {
                        return Err(CoreError::Validation(format!(
                            "XTC 第 {frame_idx} 帧原子数 ({}) 与首帧 ({}) 不一致",
                            frame.natoms(),
                            session_snapshot.natoms
                        )));
                    }

                    let mut b9 = [0.0f32; 9];
                    for (dst, &src) in b9.iter_mut().zip(frame.boxvec.iter()) {
                        *dst = src * 10.0;
                    }

                    let mut ca = Vec::with_capacity(session_snapshot.selected_indices.len() * 3);
                    let mut zmin = f32::INFINITY;
                    let mut zmax = f32::NEG_INFINITY;

                    for &atom_idx in &session_snapshot.selected_indices {
                        let base = (atom_idx as usize) * 3;
                        if base + 2 >= frame.positions.len() {
                            break;
                        }
                        let xa = frame.positions[base] * 10.0;
                        let ya = frame.positions[base + 1] * 10.0;
                        let za = frame.positions[base + 2] * 10.0;
                        if za < zmin {
                            zmin = za;
                        }
                        if za > zmax {
                            zmax = za;
                        }
                        ca.push(xa);
                        ca.push(ya);
                        ca.push(za);
                    }
                    (frame.step, frame.time, b9, zmin, zmax, ca, false)
                }
                SessionBackend::Dmtj {
                    version,
                    file,
                    dmtj_frames,
                } => {
                    let dmeta = dmtj_frames
                        .get(frame_idx as usize)
                        .copied()
                        .ok_or_else(|| {
                            CoreError::Validation(format!(
                                "DMTJ 帧索引越界: 请求帧 {frame_idx}，总帧数 {}",
                                dmtj_frames.len()
                            ))
                        })?;
                    let decoded = {
                        let mut fh = file.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
                        read_dmtj_frame_angstrom(
                            &mut fh,
                            *version,
                            &dmeta,
                            &session_snapshot.selected_indices,
                        )?
                    };
                    let shrunk = decoded.atom_count < session_snapshot.selected_indices.len();
                    (
                        decoded.step,
                        decoded.time_ps,
                        decoded.box9_a,
                        decoded.z_min_a,
                        decoded.z_max_a,
                        decoded.coords_a,
                        shrunk,
                    )
                }
            };

        if unwrap_pbc && !session_snapshot.residue_spans.is_empty() {
            unwrap_pbc_spans_angstrom(&mut coords_a, &box9_a, &session_snapshot.residue_spans);
            let mut zmin = f32::INFINITY;
            let mut zmax = f32::NEG_INFINITY;
            for &[_, _, za] in coords_a.as_chunks::<3>().0 {
                if za.is_finite() {
                    zmin = zmin.min(za);
                    zmax = zmax.max(za);
                }
            }
            z_min_a = zmin;
            z_max_a = zmax;
        }

        if !z_min_a.is_finite() || !z_max_a.is_finite() {
            z_min_a = 0.0;
            z_max_a = 0.0;
        }

        let mut flags = 0u32;
        if unwrap_pbc {
            flags |= 1;
        }
        if session_snapshot.dry_solute_matched {
            flags |= 2;
        }
        if shrunk_atoms {
            flags |= 4;
        }

        let packet = pack_gmxf_binary_packet(
            frame_idx, step, time_ps, flags, z_min_a, z_max_a, &box9_a, &coords_a,
        );

        if packet.len() <= MAX_XTC_CACHE_BYTES / 2 {
            let mut guard = self
                .inner
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            if guard.sessions.contains_key(session_id) {
                if let Some(prev) = guard.cache_map.remove(&key) {
                    guard.cache_bytes = guard.cache_bytes.saturating_sub(prev.len());
                    guard.cache_order.retain(|k| k != &key);
                }
                while guard.cache_bytes + packet.len() > MAX_XTC_CACHE_BYTES {
                    let Some(oldest) = guard.cache_order.pop_front() else {
                        break;
                    };
                    if let Some(removed) = guard.cache_map.remove(&oldest) {
                        guard.cache_bytes = guard.cache_bytes.saturating_sub(removed.len());
                    }
                }
                guard.cache_bytes += packet.len();
                guard.cache_order.push_back(key.clone());
                guard.cache_map.insert(key, packet.clone());
            }
        }

        Ok(packet)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DemoWorkspaceSummary {
    pub demo_dir: String,
    pub structure_gro: String,
    pub trajectory_xtc: String,
    pub topology_top: String,
    pub files_created: Vec<String>,
}

/// Seed a complete, self-contained 24-atom organic donor-solvent mini-box with a real
/// 24-frame 3DF-compressed `.xtc` trajectory so users can verify 3D streaming, SA evaporation,
/// MDP Doctor, XVG 600 DPI plotting, MM-PBSA, and PLUMED immediately after installation.
pub fn seed_demo_workspace(base_dir: &Path) -> Result<DemoWorkspaceSummary, CoreError> {
    validate_fs_path(base_dir)?;
    let demo_dir = base_dir.join("demo_box");
    fs::create_dir_all(&demo_dir)?;

    // 24 atoms total (> 9 atoms so real 3DF XDR compression is used):
    // 1 conjugated donor core (resname PM6, 8 atoms) + 4 chloroform molecules (resname CF, 4 * 4 = 16 heavy atoms)
    let base_atoms: Vec<(i32, &str, &str, [f32; 3])> = vec![
        (1, "PM6", "C1", [1.320, 1.500, 1.420]),
        (1, "PM6", "C2", [1.460, 1.500, 1.420]),
        (1, "PM6", "S1", [1.540, 1.640, 1.420]),
        (1, "PM6", "C3", [1.420, 1.750, 1.420]),
        (1, "PM6", "C4", [1.280, 1.710, 1.420]),
        (1, "PM6", "F1", [1.180, 1.800, 1.420]),
        (1, "PM6", "O1", [1.560, 1.380, 1.420]),
        (1, "PM6", "N1", [1.460, 1.880, 1.420]),
        (2, "CF", "C1", [0.850, 0.900, 2.250]),
        (2, "CF", "CL1", [0.990, 0.980, 2.310]),
        (2, "CF", "CL2", [0.730, 0.990, 2.310]),
        (2, "CF", "CL3", [0.850, 0.740, 2.310]),
        (3, "CF", "C1", [2.150, 1.100, 2.650]),
        (3, "CF", "CL1", [2.290, 1.180, 2.710]),
        (3, "CF", "CL2", [2.030, 1.190, 2.710]),
        (3, "CF", "CL3", [2.150, 0.940, 2.710]),
        (4, "CF", "C1", [1.100, 2.250, 3.150]),
        (4, "CF", "CL1", [1.240, 2.330, 3.210]),
        (4, "CF", "CL2", [0.980, 2.340, 3.210]),
        (4, "CF", "CL3", [1.100, 2.090, 3.210]),
        (5, "CF", "C1", [2.050, 2.100, 3.750]),
        (5, "CF", "CL1", [2.190, 2.180, 3.810]),
        (5, "CF", "CL2", [1.930, 2.190, 3.810]),
        (5, "CF", "CL3", [2.050, 1.940, 3.810]),
    ];

    let mut gro_text = String::from("GROMACS Studio Built-in OPV PM6:CF Demo Box\n   24\n");
    for (idx, (res_id, res_name, atom_name, pos)) in base_atoms.iter().enumerate() {
        gro_text.push_str(&format!(
            "{:>5}{:<5}{:>5}{:>5}{:8.3}{:8.3}{:8.3}\n",
            res_id,
            res_name,
            atom_name,
            idx + 1,
            pos[0],
            pos[1],
            pos[2]
        ));
    }
    gro_text.push_str("   3.20000   3.20000   4.60000\n");
    fs::write(demo_dir.join("demo_md.gro"), &gro_text)?;

    let itp_text = "\
[ moleculetype ]
CHCl3   3

[ atoms ]
; nr  type  resnr residue atom cgnr charge   mass
   1  opls_c   1  CF      C1     1   0.180  13.019
   2  opls_cl  1  CF      CL1    1  -0.060  35.453
   3  opls_cl  1  CF      CL2    1  -0.060  35.453
   4  opls_cl  1  CF      CL3    1  -0.060  35.453

[ bonds ]
; ai  aj  funct   b0       kb
   1   2   1    0.1720  200000.0
   1   3   1    0.1720  200000.0
   1   4   1    0.1720  200000.0
";
    fs::write(demo_dir.join("chcl3.itp"), itp_text)?;

    let top_text = "\
; GROMACS Studio Self-Contained Portable Demo Topology (GROMACS + DynaMol compatible)
[ defaults ]
; nbfunc  comb-rule  gen-pairs  fudgeLJ  fudgeQQ
   1         3          yes       0.5      0.5

[ atomtypes ]
; name     at.num   mass     charge  ptype  sigma      epsilon
  opls_c   6        13.019   0.000   A      0.35000    0.27614
  opls_cl  17       35.453   0.000   A      0.34000    1.25520
  opls_ar  6        12.011   0.000   A      0.35500    0.29288
  opls_s   16       32.060   0.000   A      0.35500    1.04600
  opls_f   9        18.998   0.000   A      0.29500    0.22175
  opls_o   8        15.999   0.000   A      0.29600    0.87864
  opls_n   7        14.007   0.000   A      0.32500    0.71128

#include \"chcl3.itp\"

[ moleculetype ]
PM6   3

[ atoms ]
   1  opls_ar  1  PM6     C1     1   0.050  12.011
   2  opls_ar  1  PM6     C2     1   0.050  12.011
   3  opls_s   1  PM6     S1     1  -0.120  32.060
   4  opls_ar  1  PM6     C3     1   0.040  12.011
   5  opls_ar  1  PM6     C4     1   0.040  12.011
   6  opls_f   1  PM6     F1     1  -0.140  18.998
   7  opls_o   1  PM6     O1     1  -0.120  15.999
   8  opls_n   1  PM6     N1     1   0.200  14.007

[ bonds ]
; ai  aj  funct   b0       kb
   1   2   1    0.1400  300000.0
   2   3   1    0.1620  250000.0
   3   4   1    0.1630  250000.0
   4   5   1    0.1450  300000.0
   5   1   1    0.2100  200000.0
   5   6   1    0.1350  300000.0
   2   7   1    0.1560  280000.0
   4   8   1    0.1360  300000.0

#ifdef POSRES
[ position_restraints ]
; ai  funct  fcx    fcy    fcz
   1    1    500.0  500.0  500.0
   2    1    500.0  500.0  500.0
#endif

[ system ]
OPV PM6 + Chloroform Demo Film

[ molecules ]
PM6          1
CHCl3        4
";
    fs::write(demo_dir.join("topol.top"), top_text)?;

    // Write real 24-frame 3DF-compressed XTC trajectory
    let xtc_path = demo_dir.join("demo_md.xtc");
    {
        let mut writer = XTCWriter::create(&xtc_path)?;
        for f_idx in 0..24u32 {
            let t_ps = (f_idx as f32) * 10.0;
            let phase = (f_idx as f32) * 0.28;
            let box_z = 4.60 - (f_idx as f32) * 0.015;
            let boxvec = [3.20, 0.0, 0.0, 0.0, 3.20, 0.0, 0.0, 0.0, box_z];
            let mut positions = Vec::with_capacity(base_atoms.len() * 3);
            for (a_idx, (res_id, _res, _aname, base_p)) in base_atoms.iter().enumerate() {
                let wobble = 0.035 * (phase + (a_idx as f32) * 0.45).sin();
                let z_drift = if *res_id >= 2 {
                    (f_idx as f32) * 0.018 * ((*res_id - 1) as f32 * 0.35)
                } else {
                    0.012 * phase.cos()
                };
                positions.push((base_p[0] + wobble).clamp(0.15, 3.05));
                positions.push((base_p[1] - wobble * 0.8).clamp(0.15, 3.05));
                positions.push((base_p[2] + z_drift).clamp(0.20, box_z - 0.15));
            }
            let frame = Frame {
                step: f_idx * 5_000,
                time: t_ps,
                boxvec,
                precision: 1000.0,
                positions,
            };
            writer.write_frame(&frame)?;
        }
    }

    fs::write(
        demo_dir.join("em.mdp"),
        build_simple_mdp("em", 0.002, 50_000, 300.0, 1.0),
    )?;
    fs::write(
        demo_dir.join("nvt.mdp"),
        build_simple_mdp("nvt", 0.002, 50_000, 300.0, 1.0),
    )?;
    fs::write(
        demo_dir.join("npt.mdp"),
        build_simple_mdp("npt", 0.002, 50_000, 300.0, 1.0),
    )?;
    fs::write(
        demo_dir.join("md.mdp"),
        build_simple_mdp("md", 0.002, 250_000, 300.0, 1.0),
    )?;

    let mut pot_xvg = String::from(
        "@    title \"Potential Energy\"\n@    xaxis  label \"Time (ps)\"\n@    yaxis  label \"Potential (kJ/mol)\"\n@ s0 legend \"Potential\"\n",
    );
    let mut rmsd_xvg = String::from(
        "@    title \"Backbone RMSD\"\n@    xaxis  label \"Time (ps)\"\n@    yaxis  label \"RMSD (nm)\"\n@ s0 legend \"PM6 Core\"\n",
    );
    for i in 0..24 {
        let t = (i as f64) * 10.0;
        let epot = -14250.0 - 620.0 * (1.0 - (-t / 45.0).exp()) + 18.0 * (t * 0.15).sin();
        let rms = 0.04 + 0.14 * (1.0 - (-t / 55.0).exp()) + 0.006 * (t * 0.22).cos();
        pot_xvg.push_str(&format!("{t:8.2} {epot:12.3}\n"));
        rmsd_xvg.push_str(&format!("{t:8.2} {rms:10.4}\n"));
    }
    fs::write(demo_dir.join("potential.xvg"), pot_xvg)?;
    fs::write(demo_dir.join("rmsd.xvg"), rmsd_xvg)?;

    let md_log = "\
GROMACS:      gmx mdrun, version 2026.1-CUDA
           Step           Time
              0        0.00000
   Energies (kJ/mol)
        Potential    Kinetic En.   Total Energy  Conserved En.    Temperature
    -1.42500e+04    2.84500e+03   -1.14050e+04   -1.14020e+04    2.99400e+02
 Pressure (bar)
    1.12000e+00

           Step           Time
         115000      230.00000
   Energies (kJ/mol)
        Potential    Kinetic En.   Total Energy  Conserved En.    Temperature
    -1.48650e+04    2.85200e+03   -1.20130e+04   -1.20100e+04    3.00150e+02
 Pressure (bar)
    9.85000e-01

               Core t (s)   Wall t (s)        (%)
       Time:      112.400       14.050      800.0
                 (ns/day)    (hour/ns)
Performance:      1414.377        0.017
Finished mdrun on rank 0
";
    fs::write(demo_dir.join("md.log"), md_log)?;

    let mmpbsa_dat = "\
| Run on DynaMol-Studio Demo Trajectory
|Delta (Complex - Receptor - Ligand):
Energy Component            Average              SD(Prop.)         SD               SEM
-------------------------------------------------------------------------------
ΔVDWAALS                     -34.82                0.45           1.92             0.39
ΔEEL                         -18.64                0.62           2.41             0.49
ΔEGB                          24.15                0.51           1.85             0.38
ΔESURF                        -4.38                0.08           0.24             0.05

ΔGGAS                        -53.46                0.77           2.98             0.61
ΔGSOLV                        19.77                0.52           1.88             0.38

ΔTOTAL                       -33.69                0.93           3.12             0.64
";
    fs::write(demo_dir.join("FINAL_RESULTS_MMPBSA.dat"), mmpbsa_dat)?;

    let packmol_inp = "\
tolerance 2.0
filetype pdb
output packed.pdb

structure demo_md.gro
  number 1
  inside box 0. 0. 0. 32. 32. 46.
end structure
";
    fs::write(demo_dir.join("packmol.inp"), packmol_inp)?;

    // Write standard GROMACS enx v5 binary .edr energy trajectory (24 frames)
    let edr_terms = [
        ("Potential", "kJ/mol"),
        ("Kinetic En.", "kJ/mol"),
        ("Total Energy", "kJ/mol"),
        ("Temperature", "K"),
        ("Pressure", "bar"),
    ];
    let mut edr_vals: Vec<[f32; 5]> = Vec::with_capacity(24);
    for i in 0..24 {
        let t = (i as f64) * 10.0;
        let epot = (-14250.0 - 620.0 * (1.0 - (-t / 45.0).exp()) + 18.0 * (t * 0.15).sin()) as f32;
        let ekin = (2848.0 + 9.5 * (t * 0.19).cos()) as f32;
        let temp = (300.0 + 1.1 * (t * 0.21).sin()) as f32;
        let press = (1.0 + 0.35 * (t * 0.17).cos()) as f32;
        edr_vals.push([epot, ekin, epot + ekin, temp, press]);
    }
    let edr_frames: Vec<(f64, i64, &[f32])> = edr_vals
        .iter()
        .enumerate()
        .map(|(i, arr)| ((i as f64) * 10.0, (i as i64) * 5_000, &arr[..]))
        .collect();
    write_enx_v5_edr(&demo_dir.join("demo_md.edr"), &edr_terms, &edr_frames)?;

    // Write DynaMol DMTJ v2 variable-atom solvent evaporation trajectory (24 -> 20 -> 16 -> 12 atoms)
    let mut dmtj_coords_pool: Vec<Vec<[f32; 3]>> = Vec::with_capacity(24);
    for f_idx in 0..24usize {
        let active_n = match f_idx {
            0..=5 => 24,
            6..=11 => 20,
            12..=17 => 16,
            _ => 12,
        };
        let phase = (f_idx as f32) * 0.26;
        let box_z = 4.60 - (f_idx as f32) * 0.035;
        let mut pts = Vec::with_capacity(active_n);
        for (a_idx, (_res_id, _res, _aname, base_p)) in base_atoms.iter().take(active_n).enumerate()
        {
            let wob = 0.03 * (phase + (a_idx as f32) * 0.4).sin();
            pts.push([
                (base_p[0] + wob).clamp(0.15, 3.05),
                (base_p[1] - wob * 0.7).clamp(0.15, 3.05),
                base_p[2].clamp(0.20, box_z - 0.15),
            ]);
        }
        dmtj_coords_pool.push(pts);
    }
    let dmtj_frames: Vec<DmtjWriteFrame<'_>> = dmtj_coords_pool
        .iter()
        .enumerate()
        .map(|(f_idx, pts)| {
            let topo_ver = (f_idx / 6 + 1) as u64;
            let box_z = 4.60 - (f_idx as f64) * 0.035;
            (
                topo_ver,
                (f_idx as u64) * 5_000,
                (f_idx as f64) * 10.0,
                [3.20, 3.20, box_z, 0.0, 0.0, 0.0],
                pts.as_slice(),
            )
        })
        .collect();
    write_dmtj_v2_trajectory(&demo_dir.join("demo_evap.dmtj"), &dmtj_frames)?;

    // Write MolForge v0.13.0 opv.qc_couplings.v1 sidecar contract
    let qc_json = serde_json::json!({
        "schema": "opv.qc_couplings.v1",
        "molecule_name": "PM6",
        "engine": "calchem",
        "engine_version": "0.8.0",
        "method": "B3LYP-D3(BJ)/def2-SVP",
        "charge_model": "resp",
        "atomic_charges": [0.050, 0.050, -0.120, 0.040, 0.040, -0.140, -0.120, 0.200],
        "homo_ev": -5.48,
        "lumo_ev": -3.52,
        "gap_ev": 1.96,
        "dipole_debye": 2.14,
        "lambda_hole_ev": 0.142,
        "lambda_electron_ev": 0.198,
        "v_hole_mev": 46.8,
        "v_electron_mev": 31.5,
        "dihedral_fits": [
            {
                "ai": 1,
                "aj": 2,
                "ak": 3,
                "al": 4,
                "rb_coeffs_kj_mol": [12.40, 1.85, -14.25, 0.0, 0.0, 0.0],
                "rmse_kj_mol": 0.38,
                "source": "CalChem 36-point relaxed BDT-BDD torsion scan"
            }
        ],
        "notes": "Built-in OPV PM6 donor core QC parameterization sidecar"
    });
    fs::write(
        demo_dir.join("pm6.qc_couplings.json"),
        serde_json::to_string_pretty(&qc_json)?,
    )?;

    let mol_json = serde_json::json!({
        "schema": "opv.molecule.v1",
        "name": "PM6",
        "role": "donor",
        "smiles": "Cc1cc2c(s1)-c1sc(C)cc1C2=O",
        "polymer_smiles_v2": "[*]c1sc(-c2ccc(F)c(C(=O)OCC)c2)cc1[*]",
        "charge_method": "resp",
        "forcefield": "GAFF2",
        "atom_count": 8,
        "net_charge": 0
    });
    fs::write(
        demo_dir.join("pm6.molecule.json"),
        serde_json::to_string_pretty(&mol_json)?,
    )?;

    let _ = crate::ecosystem::write_molforge_provenance(
        &demo_dir,
        "demo_md.gro",
        "topol.top",
        "md.mdp",
        Some("Cc1cc2c(s1)-c1sc(C)cc1C2=O"),
    )?;

    Ok(DemoWorkspaceSummary {
        demo_dir: demo_dir.display().to_string(),
        structure_gro: "demo_md.gro".into(),
        trajectory_xtc: "demo_md.xtc".into(),
        topology_top: "topol.top".into(),
        files_created: vec![
            "demo_md.gro".into(),
            "demo_md.xtc".into(),
            "demo_md.edr".into(),
            "demo_evap.dmtj".into(),
            "pm6.qc_couplings.json".into(),
            "pm6.molecule.json".into(),
            "provenance.json".into(),
            "topol.top".into(),
            "chcl3.itp".into(),
            "em.mdp".into(),
            "nvt.mdp".into(),
            "npt.mdp".into(),
            "md.mdp".into(),
            "potential.xvg".into(),
            "rmsd.xvg".into(),
            "md.log".into(),
            "FINAL_RESULTS_MMPBSA.dat".into(),
            "packmol.inp".into(),
        ],
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seeds_demo_and_streams_3df_compressed_xtc_frames_with_zero_copy_header() {
        let tmp = std::env::temp_dir().join(format!("gmx_xtc_stream_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();

        let demo = seed_demo_workspace(&tmp).unwrap();
        let demo_path = PathBuf::from(&demo.demo_dir);
        let xtc = demo_path.join("demo_md.xtc");
        let gro = demo_path.join("demo_md.gro");

        let reg = XtcSessionRegistry::default();
        let summary = reg.open_session(&xtc, Some(&gro), 4500).unwrap();
        assert_eq!(summary.total_atoms_in_xtc, 24);
        assert_eq!(summary.streamed_atoms, 24);
        assert_eq!(summary.total_frames, 24);
        assert_eq!(summary.match_mode, "full_matched");

        let pkt17 = reg.get_frame_binary(&summary.session_id, 17, true).unwrap();
        assert_eq!(pkt17.len(), GMXF_HEADER_BYTES + 24 * 3 * 4);
        let magic = u32::from_le_bytes([pkt17[0], pkt17[1], pkt17[2], pkt17[3]]);
        let f_idx = u32::from_le_bytes([pkt17[4], pkt17[5], pkt17[6], pkt17[7]]);
        let atoms = u32::from_le_bytes([pkt17[16], pkt17[17], pkt17[18], pkt17[19]]);
        assert_eq!(magic, GMXF_MAGIC_LE);
        assert_eq!(f_idx, 17);
        assert_eq!(atoms, 24);

        // Cache hit returns identical bytes
        let pkt17_cached = reg.get_frame_binary(&summary.session_id, 17, true).unwrap();
        assert_eq!(pkt17, pkt17_cached);

        assert!(reg.close_session(&summary.session_id));

        // Also verify variable-atom DMTJ v2 solvent evaporation streaming (24 -> 12 atoms)
        let dmtj = demo_path.join("demo_evap.dmtj");
        let dsum = reg.open_session(&dmtj, Some(&gro), 4500).unwrap();
        assert_eq!(dsum.format, "dmtj");
        assert!(dsum.has_variable_atoms);
        assert_eq!(dsum.total_atoms_in_xtc, 24);
        assert_eq!(dsum.min_atoms_in_traj, 12);

        let dpkt0 = reg.get_frame_binary(&dsum.session_id, 0, true).unwrap();
        let atoms0 = u32::from_le_bytes([dpkt0[16], dpkt0[17], dpkt0[18], dpkt0[19]]);
        let flags0 = u32::from_le_bytes([dpkt0[20], dpkt0[21], dpkt0[22], dpkt0[23]]);
        assert_eq!(atoms0, 24);
        assert_eq!(flags0 & 4, 0);

        let dpkt22 = reg.get_frame_binary(&dsum.session_id, 22, true).unwrap();
        let atoms22 = u32::from_le_bytes([dpkt22[16], dpkt22[17], dpkt22[18], dpkt22[19]]);
        let flags22 = u32::from_le_bytes([dpkt22[20], dpkt22[21], dpkt22[22], dpkt22[23]]);
        assert_eq!(atoms22, 12);
        assert_eq!(flags22 & 4, 4);

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn rejects_mismatched_topology_atom_count_and_auto_matches_dry_solute_xtc() {
        let tmp = std::env::temp_dir().join(format!("gmx_xtc_dry_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();

        let gro = tmp.join("solvated.gro");
        let gro_txt = "\
Solvated peptide
5
    1ALA     CA    1   1.000   1.000   1.000
    1ALA      C    2   1.150   1.000   1.000
    2SOL     OW    3   2.000   2.000   2.000
    2SOL    HW1    4   2.090   2.000   2.000
    2SOL    HW2    5   1.950   2.080   2.000
   3.00000   3.00000   3.00000
";
        fs::write(&gro, gro_txt).unwrap();

        // Dry XTC containing ONLY the 2 solute atoms
        let dry_xtc = tmp.join("md_dry.xtc");
        {
            let mut w = XTCWriter::create(&dry_xtc).unwrap();
            w.write_frame(&Frame {
                step: 10,
                time: 2.0,
                boxvec: [3.0, 0.0, 0.0, 0.0, 3.0, 0.0, 0.0, 0.0, 3.0],
                precision: 1000.0,
                positions: vec![1.02, 1.0, 1.0, 1.17, 1.0, 1.0],
            })
            .unwrap();
        }

        let reg = XtcSessionRegistry::default();
        let sum = reg.open_session(&dry_xtc, Some(&gro), 4500).unwrap();
        assert_eq!(sum.match_mode, "dry_solute_matched");
        assert_eq!(sum.streamed_atoms, 2);
        assert!(sum.matched_pdb_data.is_some());

        // Incompatible 3-atom XTC must fail closed
        let bad_xtc = tmp.join("bad.xtc");
        {
            let mut w = XTCWriter::create(&bad_xtc).unwrap();
            w.write_frame(&Frame {
                step: 0,
                time: 0.0,
                boxvec: [3.0, 0.0, 0.0, 0.0, 3.0, 0.0, 0.0, 0.0, 3.0],
                precision: 1000.0,
                positions: vec![0.0; 9],
            })
            .unwrap();
        }
        assert!(reg.open_session(&bad_xtc, Some(&gro), 4500).is_err());
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn rescans_from_zero_when_xtc_is_overwritten_with_larger_different_trajectory() {
        let tmp =
            std::env::temp_dir().join(format!("gmx_xtc_overwrite_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();

        let xtc = tmp.join("md.xtc");
        {
            let mut w = XTCWriter::create(&xtc).unwrap();
            for step in 0..2u32 {
                w.write_frame(&Frame {
                    step,
                    time: (step as f32) * 1.0,
                    boxvec: [3.0, 0.0, 0.0, 0.0, 3.0, 0.0, 0.0, 0.0, 3.0],
                    precision: 1000.0,
                    positions: vec![0.5; 36], // 12 atoms
                })
                .unwrap();
            }
        }
        let (n1, f1) = scan_or_load_xtc_index(&xtc).unwrap();
        assert_eq!(n1, 12);
        assert_eq!(f1.len(), 2);

        // Overwrite the exact same path with a LARGER trajectory having different natoms (15 atoms, 5 frames)
        {
            let mut w = XTCWriter::create(&xtc).unwrap();
            for step in 0..5u32 {
                w.write_frame(&Frame {
                    step: step * 100,
                    time: (step as f32) * 5.0,
                    boxvec: [4.0, 0.0, 0.0, 0.0, 4.0, 0.0, 0.0, 0.0, 4.0],
                    precision: 1000.0,
                    positions: vec![0.8; 45], // 15 atoms
                })
                .unwrap();
            }
        }
        let (n2, f2) = scan_or_load_xtc_index(&xtc).unwrap();
        assert_eq!(n2, 15);
        assert_eq!(f2.len(), 5);
        assert_eq!(f2[0].step, 0);
        assert_eq!(f2[4].step, 400);
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn pdb_with_preceding_water_and_hetatm_ligand_matches_dry_xtc_and_unwraps_triclinic_pbc() {
        let tmp = std::env::temp_dir().join(format!("gmx_xtc_pdb_hetatm_{}", std::process::id()));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();

        // PDB where water appears BEFORE a HETATM small-molecule ligand (2 atoms)
        let pdb = tmp.join("complex.pdb");
        let pdb_txt = "\
TITLE     Water then Ligand
CRYST1   30.000   30.000   30.000  90.00  90.00  90.00 P 1           1
HETATM    1  OW  SOL W   1       2.000   2.000   2.000  1.00  0.00           O
HETATM    2  HW1 SOL W   1       2.900   2.000   2.000  1.00  0.00           H
HETATM    3  HW2 SOL W   1       1.500   2.800   2.000  1.00  0.00           H
HETATM    4  C1  LIG A   2      10.000  10.000  10.000  1.00  0.00           C
HETATM    5  C2  LIG A   2      11.400  10.000  10.000  1.00  0.00           C
END
";
        fs::write(&pdb, pdb_txt).unwrap();

        // Dry XTC with 2 ligand atoms in a tilted triclinic box where atom 1 wrapped by +v_c = (1.5, 0.0, 3.0) nm = (15, 0, 30) A
        let dry_xtc = tmp.join("lig_dry.xtc");
        {
            let mut w = XTCWriter::create(&dry_xtc).unwrap();
            w.write_frame(&Frame {
                step: 1,
                time: 1.0,
                boxvec: [3.0, 0.0, 0.0, 0.0, 3.0, 0.0, 1.5, 0.0, 3.0],
                precision: 1000.0,
                positions: vec![1.00, 1.00, 0.10, 2.64, 1.00, 3.10], // atom 1 is at (1.14, 1.00, 0.10) + v_c(1.5, 0, 3.0)
            })
            .unwrap();
        }

        let reg = XtcSessionRegistry::default();
        let sum = reg.open_session(&dry_xtc, Some(&pdb), 4500).unwrap();
        assert_eq!(sum.match_mode, "dry_solute_matched");
        assert_eq!(sum.streamed_atoms, 2);
        let matched_pdb = sum.matched_pdb_data.as_deref().unwrap();
        assert!(matched_pdb.contains("HETATM    4  C1  LIG"));
        assert!(!matched_pdb.contains("SOL"));

        let pkt = reg.get_frame_binary(&sum.session_id, 0, true).unwrap();
        assert_eq!(pkt.len(), GMXF_HEADER_BYTES + 2 * 3 * 4);
        let x0 = f32::from_le_bytes(pkt[72..76].try_into().unwrap());
        let x1 = f32::from_le_bytes(pkt[84..88].try_into().unwrap());
        let z1 = f32::from_le_bytes(pkt[92..96].try_into().unwrap());
        // Triclinic unwrap must remove both cz (30 A) AND tilt shear cx (15 A), bringing C1-C2 bond back to ~1.4 A
        assert!((x1 - x0 - 1.4).abs() < 0.05, "x0={x0}, x1={x1}");
        assert!((z1 - 1.0).abs() < 0.05, "z1={z1}");
        let _ = fs::remove_dir_all(&tmp);
    }
}
