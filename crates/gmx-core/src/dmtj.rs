//! Pure-Rust DynaMol `.dmtj` (`DMTJ` v1 `f32` & v2 `u16` quantized) variable-atom streaming decoder.
//! Supports sparse random-access frame indexing, triclinic cell conversion (`nm` -> `Å`), and
//! gas-liquid solvent evaporation streams where per-frame active atom count shrinks dynamically.

use serde::{Deserialize, Serialize};
use std::fs::File;
use std::io::{BufWriter, Read, Seek, SeekFrom, Write};
use std::path::Path;

use crate::text::validate_fs_path;
use crate::xtc::MAX_XTC_ATOMS;
use crate::CoreError;

pub const DMTJ_MAGIC: &[u8; 4] = b"DMTJ";
pub const DMTJ_FORMAT_V1: u32 = 1;
pub const DMTJ_FORMAT_V2_QUANT16: u32 = 2;

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct DmtjFrameMeta {
    pub frame_idx: u32,
    pub topology_version: u64,
    pub step: u32,
    pub time_ps: f32,
    pub atom_count: usize,
    pub byte_offset: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DmtjIndexSummary {
    pub version: u32,
    pub initial_atoms: usize,
    pub min_atoms: usize,
    pub max_atoms: usize,
    pub has_variable_atoms: bool,
    pub frames: Vec<DmtjFrameMeta>,
}

pub struct DmtjDecodedFrame {
    pub step: u32,
    pub time_ps: f32,
    pub atom_count: usize,
    pub box9_a: [f32; 9],
    pub z_min_a: f32,
    pub z_max_a: f32,
    pub coords_a: Vec<f32>,
}

fn read_exact_or_eof<R: Read>(r: &mut R, buf: &mut [u8]) -> Result<bool, CoreError> {
    let mut off = 0usize;
    while off < buf.len() {
        match r.read(&mut buf[off..]) {
            Ok(0) => return Ok(false),
            Ok(n) => off += n,
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(e) => return Err(CoreError::Io(e)),
        }
    }
    Ok(true)
}

pub fn scan_dmtj_index(path: &Path) -> Result<DmtjIndexSummary, CoreError> {
    validate_fs_path(path)?;
    if !path.is_file() {
        return Err(CoreError::Validation(format!(
            "DMTJ 轨迹文件不存在: {}",
            path.display()
        )));
    }
    let mut file = File::open(path)?;
    let file_len = file.metadata()?.len();
    if file_len < 84 {
        return Err(CoreError::Validation(
            "DMTJ 轨迹文件过小 (< 84 字节)，不包含有效文件头与首帧".into(),
        ));
    }
    let mut file_hdr = [0u8; 8];
    if !read_exact_or_eof(&mut file, &mut file_hdr)? || &file_hdr[0..4] != DMTJ_MAGIC {
        return Err(CoreError::Validation(
            "非法 DMTJ 魔数（期望 'DMTJ' 二进制头）".into(),
        ));
    }
    let version = u32::from_le_bytes([file_hdr[4], file_hdr[5], file_hdr[6], file_hdr[7]]);
    if version != DMTJ_FORMAT_V1 && version != DMTJ_FORMAT_V2_QUANT16 {
        return Err(CoreError::Validation(format!(
            "不支持的 DMTJ 格式版本: {version}（仅支持 v1 与 v2）"
        )));
    }

    let mut frames = Vec::new();
    let mut initial_atoms: Option<usize> = None;
    let mut min_atoms = usize::MAX;
    let mut max_atoms = 0usize;
    let mut has_variable_atoms = false;
    let mut hdr76 = [0u8; 76];

    loop {
        let frame_offset = file.stream_position()?;
        if frame_offset >= file_len {
            break;
        }
        if !read_exact_or_eof(&mut file, &mut hdr76)? {
            if frames.is_empty() {
                return Err(CoreError::Validation("DMTJ 首帧头部被截断".into()));
            }
            break;
        }
        let topology_version = u64::from_le_bytes([
            hdr76[0], hdr76[1], hdr76[2], hdr76[3], hdr76[4], hdr76[5], hdr76[6], hdr76[7],
        ]);
        let step_u64 = u64::from_le_bytes([
            hdr76[8], hdr76[9], hdr76[10], hdr76[11], hdr76[12], hdr76[13], hdr76[14], hdr76[15],
        ]);
        let time_ps_f64 = f64::from_le_bytes([
            hdr76[16], hdr76[17], hdr76[18], hdr76[19], hdr76[20], hdr76[21], hdr76[22], hdr76[23],
        ]);
        let mut cell_finite = true;
        for i in 0..6 {
            let off = 24 + i * 8;
            let c = f64::from_le_bytes([
                hdr76[off],
                hdr76[off + 1],
                hdr76[off + 2],
                hdr76[off + 3],
                hdr76[off + 4],
                hdr76[off + 5],
                hdr76[off + 6],
                hdr76[off + 7],
            ]);
            if !c.is_finite() {
                cell_finite = false;
                break;
            }
        }
        let n = u32::from_le_bytes([hdr76[72], hdr76[73], hdr76[74], hdr76[75]]) as usize;

        if !time_ps_f64.is_finite() || !cell_finite || n > MAX_XTC_ATOMS {
            if frames.is_empty() {
                return Err(CoreError::Validation(format!(
                    "DMTJ 首帧参数异常 (time={time_ps_f64}, cell_finite={cell_finite}, natoms={n})"
                )));
            }
            break;
        }

        let body_bytes: u64 = if version == DMTJ_FORMAT_V2_QUANT16 {
            24u64.saturating_add((n as u64).saturating_mul(6))
        } else {
            (n as u64).saturating_mul(12)
        };
        let cur = file.stream_position()?;
        let Some(end_pos) = cur.checked_add(body_bytes).filter(|&p| p <= file_len) else {
            if frames.is_empty() {
                return Err(CoreError::Validation("DMTJ 首帧坐标数据被截断".into()));
            }
            break;
        };
        file.seek(SeekFrom::Start(end_pos))?;

        if let Some(first_n) = initial_atoms {
            if n != first_n {
                has_variable_atoms = true;
            }
        } else {
            initial_atoms = Some(n);
        }
        min_atoms = min_atoms.min(n);
        max_atoms = max_atoms.max(n);

        let idx = frames.len() as u32;
        frames.push(DmtjFrameMeta {
            frame_idx: idx,
            topology_version,
            step: step_u64.min(u32::MAX as u64) as u32,
            time_ps: time_ps_f64 as f32,
            atom_count: n,
            byte_offset: frame_offset,
        });
    }

    let Some(init_n) = initial_atoms.filter(|_| !frames.is_empty()) else {
        return Err(CoreError::Validation("DMTJ 轨迹未包含任何完整帧".into()));
    };

    Ok(DmtjIndexSummary {
        version,
        initial_atoms: init_n,
        min_atoms,
        max_atoms,
        has_variable_atoms,
        frames,
    })
}

pub fn read_dmtj_frame_angstrom(
    file: &mut File,
    version: u32,
    meta: &DmtjFrameMeta,
    selected_indices: &[u32],
) -> Result<DmtjDecodedFrame, CoreError> {
    file.seek(SeekFrom::Start(meta.byte_offset))?;
    let mut hdr = [0u8; 76];
    if !read_exact_or_eof(file, &mut hdr)? {
        return Err(CoreError::Validation("读取 DMTJ 帧头部意外遇到 EOF".into()));
    }
    let step_u64 = u64::from_le_bytes([
        hdr[8], hdr[9], hdr[10], hdr[11], hdr[12], hdr[13], hdr[14], hdr[15],
    ]);
    let time_ps_f64 = f64::from_le_bytes([
        hdr[16], hdr[17], hdr[18], hdr[19], hdr[20], hdr[21], hdr[22], hdr[23],
    ]);
    if !time_ps_f64.is_finite() {
        return Err(CoreError::Validation("DMTJ 帧时间戳包含 NaN/Inf".into()));
    }
    let time_ps = time_ps_f64 as f32;

    let mut cell = [0.0f64; 6];
    for (i, slot) in cell.iter_mut().enumerate() {
        let off = 24 + i * 8;
        *slot = f64::from_le_bytes([
            hdr[off],
            hdr[off + 1],
            hdr[off + 2],
            hdr[off + 3],
            hdr[off + 4],
            hdr[off + 5],
            hdr[off + 6],
            hdr[off + 7],
        ]);
        if !slot.is_finite() {
            return Err(CoreError::Validation("DMTJ 晶胞分量包含 NaN/Inf".into()));
        }
    }
    let n = u32::from_le_bytes([hdr[72], hdr[73], hdr[74], hdr[75]]) as usize;
    if n > MAX_XTC_ATOMS {
        return Err(CoreError::Validation(format!(
            "DMTJ 单帧原子数 ({n}) 超出安全内存上限 ({MAX_XTC_ATOMS})，疑似磁盘轨迹被篡改或损坏"
        )));
    }
    // DynaMol stores diagonal=[lx, ly, lz] and tilt=[xy, xz, yz] in nm -> convert to 9-component Å lower-triangular vectors
    let box9_a = [
        (cell[0] * 10.0) as f32,
        0.0,
        0.0,
        (cell[3] * 10.0) as f32,
        (cell[1] * 10.0) as f32,
        0.0,
        (cell[4] * 10.0) as f32,
        (cell[5] * 10.0) as f32,
        (cell[2] * 10.0) as f32,
    ];

    let bytes_per_atom: u64 = if version == DMTJ_FORMAT_V2_QUANT16 {
        6
    } else {
        12
    };
    let extra_hdr: u64 = if version == DMTJ_FORMAT_V2_QUANT16 {
        24
    } else {
        0
    };
    let required_payload = (n as u64)
        .checked_mul(bytes_per_atom)
        .and_then(|v| v.checked_add(extra_hdr))
        .ok_or_else(|| CoreError::Validation("DMTJ 帧载荷字节数计算溢出".into()))?;
    let cur_pos = file.stream_position()?;
    let file_len = file.metadata()?.len();
    if cur_pos.saturating_add(required_payload) > file_len {
        return Err(CoreError::Validation(format!(
            "DMTJ 帧载荷超出文件剩余长度（需要 {required_payload} B，剩余 {} B），疑似文件被截断或 TOCTOU 篡改",
            file_len.saturating_sub(cur_pos)
        )));
    }

    let mut all_a = Vec::with_capacity(n * 3);
    if version == DMTJ_FORMAT_V2_QUANT16 {
        let mut bbox = [0u8; 24];
        if !read_exact_or_eof(file, &mut bbox)? {
            return Err(CoreError::Validation("DMTJ v2 量化包围盒被截断".into()));
        }
        let mut min_nm = [0.0f64; 3];
        let mut span_nm = [0.0f64; 3];
        for a in 0..3 {
            let off = a * 8;
            let mn =
                f32::from_le_bytes([bbox[off], bbox[off + 1], bbox[off + 2], bbox[off + 3]]) as f64;
            let sp =
                f32::from_le_bytes([bbox[off + 4], bbox[off + 5], bbox[off + 6], bbox[off + 7]])
                    as f64;
            if !mn.is_finite() || !sp.is_finite() || sp < 0.0 {
                return Err(CoreError::Validation("DMTJ v2 量化包围盒数值非法".into()));
            }
            min_nm[a] = mn;
            span_nm[a] = sp;
        }
        let mut raw = vec![0u8; n * 6];
        if !read_exact_or_eof(file, &mut raw)? {
            return Err(CoreError::Validation("DMTJ v2 原子坐标流被截断".into()));
        }
        for chunk in raw.as_chunks::<6>().0 {
            let qx = u16::from_le_bytes([chunk[0], chunk[1]]) as f64;
            let qy = u16::from_le_bytes([chunk[2], chunk[3]]) as f64;
            let qz = u16::from_le_bytes([chunk[4], chunk[5]]) as f64;
            all_a.push(((min_nm[0] + (qx / 65535.0) * span_nm[0]) * 10.0) as f32);
            all_a.push(((min_nm[1] + (qy / 65535.0) * span_nm[1]) * 10.0) as f32);
            all_a.push(((min_nm[2] + (qz / 65535.0) * span_nm[2]) * 10.0) as f32);
        }
    } else {
        let mut raw = vec![0u8; n * 12];
        if !read_exact_or_eof(file, &mut raw)? {
            return Err(CoreError::Validation("DMTJ v1 原子坐标流被截断".into()));
        }
        for chunk in raw.as_chunks::<12>().0 {
            let x = f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]);
            let y = f32::from_le_bytes([chunk[4], chunk[5], chunk[6], chunk[7]]);
            let z = f32::from_le_bytes([chunk[8], chunk[9], chunk[10], chunk[11]]);
            if !x.is_finite() || !y.is_finite() || !z.is_finite() {
                return Err(CoreError::Validation("DMTJ v1 坐标包含 NaN/Inf".into()));
            }
            all_a.push(x * 10.0);
            all_a.push(y * 10.0);
            all_a.push(z * 10.0);
        }
    }

    let mut coords_a = Vec::with_capacity(selected_indices.len().min(n) * 3);
    let mut z_min_a = f32::INFINITY;
    let mut z_max_a = f32::NEG_INFINITY;
    let mut active_selected = 0usize;
    for &idx in selected_indices {
        let i = idx as usize;
        if i >= n {
            continue;
        }
        let base = i * 3;
        let (xa, ya, za) = (all_a[base], all_a[base + 1], all_a[base + 2]);
        z_min_a = z_min_a.min(za);
        z_max_a = z_max_a.max(za);
        coords_a.push(xa);
        coords_a.push(ya);
        coords_a.push(za);
        active_selected += 1;
    }
    if !z_min_a.is_finite() {
        z_min_a = 0.0;
        z_max_a = 0.0;
    }

    Ok(DmtjDecodedFrame {
        step: step_u64.min(u32::MAX as u64) as u32,
        time_ps,
        atom_count: active_selected,
        box9_a,
        z_min_a,
        z_max_a,
        coords_a,
    })
}

pub type DmtjWriteFrame<'a> = (u64, u64, f64, [f64; 6], &'a [[f32; 3]]);

/// Write a compact `DMTJ` v2 (`u16` quantized) trajectory supporting variable per-frame atom counts
/// (such as DynaMol `--evap-z` thin-film solvent evaporation).
pub fn write_dmtj_v2_trajectory(
    path: &Path,
    frames: &[DmtjWriteFrame<'_>],
) -> Result<(), CoreError> {
    validate_fs_path(path)?;
    if frames.is_empty() {
        return Err(CoreError::Validation(
            "DMTJ v2 轨迹写入至少需要 1 帧数据".into(),
        ));
    }
    for (idx, &(_, _, _time_ps, cell, positions_nm)) in frames.iter().enumerate() {
        if !cell.iter().all(|c| c.is_finite()) {
            return Err(CoreError::Validation(format!(
                "DMTJ v2 第 {idx} 帧晶胞分量包含 NaN/Inf"
            )));
        }
        if positions_nm.len() > MAX_XTC_ATOMS {
            return Err(CoreError::Validation(format!(
                "DMTJ v2 第 {idx} 帧原子数 ({}) 超出安全上限 ({MAX_XTC_ATOMS})",
                positions_nm.len()
            )));
        }
        if positions_nm
            .iter()
            .any(|p| !p[0].is_finite() || !p[1].is_finite() || !p[2].is_finite())
        {
            return Err(CoreError::Validation(format!(
                "DMTJ v2 第 {idx} 帧原子坐标包含 NaN/Inf"
            )));
        }
    }
    let mut w = BufWriter::new(File::create(path)?);
    w.write_all(DMTJ_MAGIC)?;
    w.write_all(&DMTJ_FORMAT_V2_QUANT16.to_le_bytes())?;

    for &(topo_ver, step, time_ps, cell, positions_nm) in frames {
        w.write_all(&topo_ver.to_le_bytes())?;
        w.write_all(&step.to_le_bytes())?;
        w.write_all(&time_ps.to_le_bytes())?;
        for c in cell {
            w.write_all(&c.to_le_bytes())?;
        }
        w.write_all(&(positions_nm.len() as u32).to_le_bytes())?;

        let mut min_nm = [f32::INFINITY; 3];
        let mut max_nm = [f32::NEG_INFINITY; 3];
        for p in positions_nm {
            for a in 0..3 {
                min_nm[a] = min_nm[a].min(p[a]);
                max_nm[a] = max_nm[a].max(p[a]);
            }
        }
        if positions_nm.is_empty() {
            min_nm = [0.0; 3];
            max_nm = [1.0; 3];
        }
        let mut span_nm = [0.0f32; 3];
        for a in 0..3 {
            span_nm[a] = (max_nm[a] - min_nm[a]).max(1.0e-5);
            w.write_all(&min_nm[a].to_le_bytes())?;
            w.write_all(&span_nm[a].to_le_bytes())?;
        }
        for p in positions_nm {
            for a in 0..3 {
                let norm = ((p[a] - min_nm[a]) / span_nm[a]).clamp(0.0, 1.0);
                let q = (norm * 65535.0).round() as u16;
                w.write_all(&q.to_le_bytes())?;
            }
        }
    }
    w.flush()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn streams_variable_atom_dmtj_v2_solvent_evaporation_frames_and_guards_toctou_oom() {
        let dir = std::env::temp_dir().join(format!("gmx_dmtj_test_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let dmtj = dir.join("evap.dmtj");

        let f0 = [[1.0_f32, 1.0, 1.2], [1.2, 1.0, 1.2], [2.0, 2.0, 3.8]];
        let f1 = [[1.02_f32, 1.0, 1.18], [1.22, 1.0, 1.18]]; // 3rd atom evaporated!
        write_dmtj_v2_trajectory(
            &dmtj,
            &[
                (0, 0, 0.0, [3.0, 3.0, 4.5, 0.0, 0.0, 0.0], &f0),
                (1, 500, 1.0, [3.0, 3.0, 4.2, 0.0, 0.0, 0.0], &f1),
            ],
        )
        .unwrap();

        let idx = scan_dmtj_index(&dmtj).unwrap();
        assert_eq!(idx.version, DMTJ_FORMAT_V2_QUANT16);
        assert_eq!(idx.initial_atoms, 3);
        assert_eq!(idx.min_atoms, 2);
        assert!(idx.has_variable_atoms);
        assert_eq!(idx.frames.len(), 2);

        let mut file = File::open(&dmtj).unwrap();
        let sel = vec![0u32, 1, 2];
        let dec0 = read_dmtj_frame_angstrom(&mut file, idx.version, &idx.frames[0], &sel).unwrap();
        let dec1 = read_dmtj_frame_angstrom(&mut file, idx.version, &idx.frames[1], &sel).unwrap();
        assert_eq!(dec0.atom_count, 3);
        assert_eq!(dec1.atom_count, 2);
        assert!((dec1.coords_a[0] - 10.2).abs() < 0.01);

        // Red-team TOCTOU simulation: overwrite frame 0 natoms header on disk to u32::MAX after indexing
        let mut raw_bytes = std::fs::read(&dmtj).unwrap();
        raw_bytes[8 + 72..8 + 76].copy_from_slice(&u32::MAX.to_le_bytes());
        std::fs::write(&dmtj, raw_bytes).unwrap();
        let mut mutated_file = File::open(&dmtj).unwrap();
        assert!(
            read_dmtj_frame_angstrom(&mut mutated_file, idx.version, &idx.frames[0], &sel).is_err()
        );

        let _ = std::fs::remove_dir_all(&dir);
    }
}
