//! Pure-Rust GROMACS `.edr` (`enx` v1..v5 XDR) binary energy reader and v5 writer.
//! Enables zero-`gmx` inspection and 600 DPI `ecofig.style.v1` plotting of `.edr` thermodynamic
//! trajectories across single (`f32`) and double (`f64`) precision GROMACS outputs.

use serde::{Deserialize, Serialize};
use std::fs::File;
use std::io::{BufReader, BufWriter, Read, Seek, SeekFrom, Write};
use std::path::Path;

use crate::text::validate_fs_path;
use crate::xvg::{downsample_points, XvgData, XvgSeries};
use crate::CoreError;

const ENX_HEADER_MAGIC: i32 = -55555;
const ENX_FRAME_MAGIC: i32 = -7777777;
const ENX_MAX_VERSION: i32 = 5;
const MAX_EDR_TERMS: usize = 512;
const MAX_EDR_POINTS_RAW: usize = 2_000_000;
const MAX_EDR_SUBBLOCK_ITEMS: usize = 16_000_000;
const MAX_STRING_SUBBLOCK_ITEMS: usize = 65_536;
const MAX_TOTAL_SUBBLOCKS_PER_FRAME: usize = 4096;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EdrTermMeta {
    pub index: usize,
    pub name: String,
    pub unit: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EdrFileSummary {
    pub file_name: String,
    pub file_version: i32,
    pub double_precision: bool,
    pub total_frames: usize,
    pub start_time_ps: f64,
    pub end_time_ps: f64,
    pub terms: Vec<EdrTermMeta>,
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

fn xdr_read_i32<R: Read>(r: &mut R) -> Result<Option<i32>, CoreError> {
    let mut b = [0u8; 4];
    if !read_exact_or_eof(r, &mut b)? {
        return Ok(None);
    }
    Ok(Some(i32::from_be_bytes(b)))
}

fn xdr_req_i32<R: Read>(r: &mut R) -> Result<i32, CoreError> {
    xdr_read_i32(r)?.ok_or_else(|| CoreError::Validation("EDR XDR 整数读取意外到达文件末尾".into()))
}

fn xdr_req_i64<R: Read>(r: &mut R) -> Result<i64, CoreError> {
    let mut b = [0u8; 8];
    if !read_exact_or_eof(r, &mut b)? {
        return Err(CoreError::Validation("EDR XDR 64 位整数被截断".into()));
    }
    Ok(i64::from_be_bytes(b))
}

fn xdr_req_f64<R: Read>(r: &mut R) -> Result<f64, CoreError> {
    let mut b = [0u8; 8];
    if !read_exact_or_eof(r, &mut b)? {
        return Err(CoreError::Validation("EDR XDR 双精度浮点数被截断".into()));
    }
    Ok(f64::from_be_bytes(b))
}

fn xdr_read_real_opt<R: Read>(r: &mut R, is_double: bool) -> Result<Option<f64>, CoreError> {
    if is_double {
        let mut b = [0u8; 8];
        if !read_exact_or_eof(r, &mut b)? {
            return Ok(None);
        }
        Ok(Some(f64::from_be_bytes(b)))
    } else {
        let mut b = [0u8; 4];
        if !read_exact_or_eof(r, &mut b)? {
            return Ok(None);
        }
        Ok(Some(f32::from_be_bytes(b) as f64))
    }
}

fn xdr_req_string<R: Read>(r: &mut R) -> Result<String, CoreError> {
    let len_i = xdr_req_i32(r)?;
    if !(0..=65_536).contains(&len_i) {
        return Err(CoreError::Validation(format!(
            "非法 EDR XDR 字符串长度: {len_i}"
        )));
    }
    let len = len_i as usize;
    let pad = (4 - (len % 4)) % 4;
    let mut buf = vec![0u8; len + pad];
    if !read_exact_or_eof(r, &mut buf)? {
        return Err(CoreError::Validation("EDR XDR 字符串内容被截断".into()));
    }
    let raw_slice = &buf[..len];
    let clean_end = raw_slice
        .iter()
        .position(|&c| c == 0)
        .unwrap_or(raw_slice.len());
    Ok(String::from_utf8_lossy(&raw_slice[..clean_end])
        .trim()
        .to_string())
}

#[derive(Debug, Clone)]
struct EnxFrameHeader {
    frame_version: i32,
    time_ps: f64,
    #[allow(dead_code)]
    step: i64,
    nsum: i32,
    fr_nre: usize,
    e_size: i32,
    subblocks: Vec<(i32, usize)>, // (xdr_type, nr)
}

fn read_enx_names<R: Read>(r: &mut R) -> Result<(i32, Vec<EdrTermMeta>), CoreError> {
    let magic = xdr_req_i32(r)?;
    let (file_version, nre_i32) = if magic > 0 {
        (1, magic)
    } else {
        if magic != ENX_HEADER_MAGIC {
            return Err(CoreError::Validation(format!(
                "非法 GROMACS EDR 文件头魔数 ({magic} != {ENX_HEADER_MAGIC})"
            )));
        }
        let ver = xdr_req_i32(r)?;
        if !(1..=ENX_MAX_VERSION).contains(&ver) {
            return Err(CoreError::Validation(format!(
                "不支持的 GROMACS EDR 版本号: {ver}"
            )));
        }
        let nre = xdr_req_i32(r)?;
        (ver, nre)
    };
    if nre_i32 <= 0 || (nre_i32 as usize) > MAX_EDR_TERMS {
        return Err(CoreError::Validation(format!(
            "EDR 能量项数量超出合理范围: {nre_i32}"
        )));
    }
    let nre = nre_i32 as usize;
    let mut terms = Vec::with_capacity(nre);
    for index in 0..nre {
        let name = xdr_req_string(r)?;
        let unit = if file_version >= 2 {
            xdr_req_string(r)?
        } else {
            "kJ/mol".to_string()
        };
        terms.push(EdrTermMeta { index, name, unit });
    }
    Ok((file_version, terms))
}

fn read_enx_frame_header<R: Read>(
    r: &mut R,
    is_double: bool,
    expected_nre: Option<usize>,
) -> Result<Option<EnxFrameHeader>, CoreError> {
    let Some(first_real) = xdr_read_real_opt(r, is_double)? else {
        return Ok(None);
    };
    if !first_real.is_finite() {
        return Err(CoreError::Validation("EDR 帧头浮点哨兵为 NaN/Inf".into()));
    }
    let (frame_version, time_ps, step, nsum) = if first_real > -1.0e10 {
        let step_v1 = xdr_req_i32(r)? as i64;
        if !(0.0..=1.0e20).contains(&first_real) || step_v1 < 0 {
            return Err(CoreError::Validation("EDR v1 帧头步数或时间异常".into()));
        }
        (1, first_real, step_v1, 0)
    } else {
        let magic2 = xdr_req_i32(r)?;
        if magic2 != ENX_FRAME_MAGIC {
            return Err(CoreError::Validation(format!(
                "EDR 帧头魔数不匹配 ({magic2} != {ENX_FRAME_MAGIC})"
            )));
        }
        let fver = xdr_req_i32(r)?;
        if !(1..=ENX_MAX_VERSION).contains(&fver) {
            return Err(CoreError::Validation(format!("未知 EDR 帧版本: {fver}")));
        }
        let t = xdr_req_f64(r)?;
        if !t.is_finite() {
            return Err(CoreError::Validation("EDR 帧时间戳包含 NaN/Inf".into()));
        }
        let step = xdr_req_i64(r)?;
        let nsum = xdr_req_i32(r)?;
        if fver >= 3 {
            let _nsteps = xdr_req_i64(r)?;
        }
        if fver >= 5 {
            let _dt = xdr_req_f64(r)?;
        }
        (fver, t, step, nsum)
    };

    let fr_nre_i = xdr_req_i32(r)?;
    let ndisre_or_dum = xdr_req_i32(r)?;
    let ndisre = if frame_version < 4 { ndisre_or_dum } else { 0 };
    let nblock_i = xdr_req_i32(r)?;

    if fr_nre_i < 0
        || (fr_nre_i as usize) > MAX_EDR_TERMS
        || ndisre < 0
        || !(0..=1024).contains(&nblock_i)
    {
        return Err(CoreError::Validation(
            "EDR 帧头计数字段异常（可能精度不匹配）".into(),
        ));
    }
    if let Some(exp) = expected_nre {
        if fr_nre_i > 0 && (fr_nre_i as usize) != exp {
            return Err(CoreError::Validation(format!(
                "EDR 帧能量项数 ({fr_nre_i}) 与文件头 ({exp}) 不一致"
            )));
        }
    }

    let real_type_id = if is_double { 1 } else { 0 };
    let mut subblocks = Vec::new();
    if ndisre > 0 {
        let nr = ndisre as usize;
        if nr > MAX_EDR_SUBBLOCK_ITEMS {
            return Err(CoreError::Validation("EDR ndisre 超出上限".into()));
        }
        subblocks.push((real_type_id, nr));
        subblocks.push((real_type_id, nr));
    }

    for _ in 0..(nblock_i as usize) {
        if frame_version < 4 {
            if subblocks.len() >= MAX_TOTAL_SUBBLOCKS_PER_FRAME {
                return Err(CoreError::Validation("EDR 单帧总子块数超出安全上限".into()));
            }
            let nr = xdr_req_i32(r)?;
            if nr < 0 || (nr as usize) > MAX_EDR_SUBBLOCK_ITEMS {
                return Err(CoreError::Validation("EDR 旧版子块大小异常".into()));
            }
            subblocks.push((real_type_id, nr as usize));
        } else {
            let _block_id = xdr_req_i32(r)?;
            let nsub = xdr_req_i32(r)?;
            if !(0..=4096).contains(&nsub)
                || subblocks.len().saturating_add(nsub as usize) > MAX_TOTAL_SUBBLOCKS_PER_FRAME
            {
                return Err(CoreError::Validation(
                    "EDR 单帧子块数量异常或超出上限".into(),
                ));
            }
            for _ in 0..(nsub as usize) {
                let typenr = xdr_req_i32(r)?;
                let nr = xdr_req_i32(r)?;
                let item_cap = if typenr == 5 {
                    MAX_STRING_SUBBLOCK_ITEMS
                } else {
                    MAX_EDR_SUBBLOCK_ITEMS
                };
                if nr < 0 || (nr as usize) > item_cap {
                    return Err(CoreError::Validation("EDR 子块元素数超出安全上限".into()));
                }
                subblocks.push((typenr, nr as usize));
            }
        }
    }

    let e_size = xdr_req_i32(r)?;
    let _dum1 = xdr_req_i32(r)?;
    let _dum2 = xdr_req_i32(r)?;

    Ok(Some(EnxFrameHeader {
        frame_version,
        time_ps,
        step,
        nsum,
        fr_nre: fr_nre_i as usize,
        e_size,
        subblocks,
    }))
}

fn skip_subblocks<R: Read + Seek>(
    r: &mut R,
    subblocks: &[(i32, usize)],
    file_len: u64,
) -> Result<(), CoreError> {
    for &(typenr, nr) in subblocks {
        match typenr {
            0 | 2 | 4 => {
                let bytes = (nr as u64)
                    .checked_mul(4)
                    .ok_or_else(|| CoreError::Validation("EDR 32 位子块字节长度溢出".into()))?;
                let cur = r.stream_position()?;
                let end_pos = cur
                    .checked_add(bytes)
                    .filter(|&p| p <= file_len)
                    .ok_or_else(|| {
                        CoreError::Validation("EDR 子块载荷越过文件末尾（文件被截断或损坏）".into())
                    })?;
                r.seek(SeekFrom::Start(end_pos))?;
            }
            1 | 3 => {
                let bytes = (nr as u64)
                    .checked_mul(8)
                    .ok_or_else(|| CoreError::Validation("EDR 64 位子块字节长度溢出".into()))?;
                let cur = r.stream_position()?;
                let end_pos = cur
                    .checked_add(bytes)
                    .filter(|&p| p <= file_len)
                    .ok_or_else(|| {
                        CoreError::Validation("EDR 子块载荷越过文件末尾（文件被截断或损坏）".into())
                    })?;
                r.seek(SeekFrom::Start(end_pos))?;
            }
            5 => {
                for _ in 0..nr {
                    let _ = xdr_req_string(r)?;
                }
            }
            other => {
                return Err(CoreError::Validation(format!(
                    "未知的 EDR XDR 子块数据类型编号: {other}"
                )));
            }
        }
    }
    Ok(())
}

fn detect_edr_precision<R: Read + Seek>(
    r: &mut R,
    frames_offset: u64,
    nre: usize,
) -> Result<bool, CoreError> {
    r.seek(SeekFrom::Start(frames_offset))?;
    if let Ok(Some(hdr)) = read_enx_frame_header(r, false, Some(nre)) {
        let single_expected = (nre as i32) * 4 * 4;
        if hdr.fr_nre == 0 || hdr.e_size == single_expected {
            r.seek(SeekFrom::Start(frames_offset))?;
            return Ok(false);
        }
    }
    r.seek(SeekFrom::Start(frames_offset))?;
    if let Ok(Some(hdr)) = read_enx_frame_header(r, true, Some(nre)) {
        let double_expected = (nre as i32) * 4 * 8;
        if hdr.fr_nre == 0 || hdr.e_size == double_expected {
            r.seek(SeekFrom::Start(frames_offset))?;
            return Ok(true);
        }
    }
    Err(CoreError::Validation(
        "无法识别 EDR 浮点精度（文件可能为空、未写完或非标准 GROMACS .edr）".into(),
    ))
}

pub fn parse_edr_with_summary(
    path: &Path,
    max_points_per_series: usize,
) -> Result<(EdrFileSummary, XvgData), CoreError> {
    validate_fs_path(path)?;
    if !path.is_file() {
        return Err(CoreError::Validation(format!(
            "EDR 能量文件不存在: {}",
            path.display()
        )));
    }
    let file = File::open(path)?;
    let file_len = file.metadata()?.len();
    let mut reader = BufReader::new(file);
    let (file_version, terms) = read_enx_names(&mut reader)?;
    let nre = terms.len();
    let frames_offset = reader.stream_position()?;
    let double_precision = detect_edr_precision(&mut reader, frames_offset, nre)?;

    let mut cols: Vec<Vec<[f64; 2]>> = vec![Vec::new(); nre];
    let mut total_frames = 0usize;
    let mut any_raw_frames = 0usize;
    let mut start_time_ps = 0.0f64;
    let mut end_time_ps = 0.0f64;

    loop {
        let pos = reader.stream_position()?;
        if pos >= file_len {
            break;
        }
        let hdr = match read_enx_frame_header(&mut reader, double_precision, Some(nre)) {
            Ok(Some(h)) => h,
            Ok(None) => break,
            Err(e) => {
                if any_raw_frames > 0 {
                    break; // Gracefully stop on trailing partial frame of an active mdrun
                }
                return Err(e);
            }
        };

        let mut frame_vals = Vec::with_capacity(hdr.fr_nre);
        let has_sums = hdr.frame_version == 1 || hdr.nsum > 0;
        let mut truncated = false;
        for _ in 0..hdr.fr_nre {
            let Some(val) = xdr_read_real_opt(&mut reader, double_precision)? else {
                truncated = true;
                break;
            };
            if has_sums {
                if xdr_read_real_opt(&mut reader, double_precision)?.is_none()
                    || xdr_read_real_opt(&mut reader, double_precision)?.is_none()
                {
                    truncated = true;
                    break;
                }
                if hdr.frame_version == 1
                    && xdr_read_real_opt(&mut reader, double_precision)?.is_none()
                {
                    truncated = true;
                    break;
                }
            }
            frame_vals.push(val);
        }
        if truncated {
            if any_raw_frames == 0 {
                return Err(CoreError::Validation("EDR 首帧能量数据被截断".into()));
            }
            break;
        }
        if let Err(e) = skip_subblocks(&mut reader, &hdr.subblocks, file_len) {
            if any_raw_frames == 0 {
                return Err(e);
            }
            break;
        }
        any_raw_frames += 1;

        // Auxiliary pull/AWH/BAR histogram frames carry fr_nre == 0; only count thermodynamic scalar frames
        if hdr.fr_nre == 0 {
            continue;
        }

        if total_frames == 0 {
            start_time_ps = hdr.time_ps;
        }
        end_time_ps = hdr.time_ps;
        total_frames += 1;

        for (i, val) in frame_vals.into_iter().enumerate() {
            if i < nre && val.is_finite() && cols[i].len() < MAX_EDR_POINTS_RAW {
                cols[i].push([hdr.time_ps, val]);
            }
        }
    }

    if total_frames == 0 {
        return Err(CoreError::Validation("EDR 文件未包含任何完整能量帧".into()));
    }

    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("ener.edr")
        .to_string();

    let series: Vec<XvgSeries> = terms
        .iter()
        .zip(cols)
        .filter(|(_, pts)| !pts.is_empty())
        .map(|(term, pts)| {
            let sampled = downsample_points(pts, max_points_per_series);
            let label = if term.unit.is_empty() {
                term.name.clone()
            } else {
                format!("{} ({})", term.name, term.unit)
            };
            XvgSeries {
                label,
                points: sampled,
            }
        })
        .collect();

    let y_label = if terms.len() == 1 && !terms[0].unit.is_empty() {
        format!("{} ({})", terms[0].name, terms[0].unit)
    } else {
        "Energy / Observable".to_string()
    };

    let summary = EdrFileSummary {
        file_name: file_name.clone(),
        file_version,
        double_precision,
        total_frames,
        start_time_ps,
        end_time_ps,
        terms,
    };
    let xvg = XvgData {
        title: format!("{file_name} (GROMACS EDR Direct)"),
        x_label: "Time (ps)".to_string(),
        y_label,
        series,
    };
    Ok((summary, xvg))
}

pub fn parse_edr_file(path: &Path, max_points_per_series: usize) -> Result<XvgData, CoreError> {
    parse_edr_with_summary(path, max_points_per_series).map(|(_, xvg)| xvg)
}

pub fn inspect_edr_summary(path: &Path) -> Result<EdrFileSummary, CoreError> {
    parse_edr_with_summary(path, 200).map(|(sum, _)| sum)
}

fn xdr_write_string<W: Write>(w: &mut W, s: &str) -> std::io::Result<()> {
    let bytes = s.as_bytes();
    w.write_all(&(bytes.len() as i32).to_be_bytes())?;
    w.write_all(bytes)?;
    let pad = (4 - (bytes.len() % 4)) % 4;
    if pad > 0 {
        w.write_all(&[0u8; 4][..pad])?;
    }
    Ok(())
}

/// Write a standard GROMACS `enx_version = 5` single-precision XDR `.edr` file (`nsum = 0`),
/// readable natively by both `gmx energy` / `gmx check -e` and `parse_edr_file`.
pub fn write_enx_v5_edr(
    path: &Path,
    terms: &[(&str, &str)],
    frames: &[(f64, i64, &[f32])],
) -> Result<(), CoreError> {
    validate_fs_path(path)?;
    if terms.is_empty() || frames.is_empty() {
        return Err(CoreError::Validation(
            "写出 EDR 失败：能量项与帧列表均不能为空".into(),
        ));
    }
    if terms.len() > MAX_EDR_TERMS {
        return Err(CoreError::Validation(format!(
            "写出 EDR 失败：能量项数量 ({}) 超出上限 ({MAX_EDR_TERMS})",
            terms.len()
        )));
    }
    let nre = terms.len();
    if frames.iter().any(|(_, _, vals)| vals.len() != nre) {
        return Err(CoreError::Validation(
            "EDR 帧数据长度与能量项数不一致".into(),
        ));
    }
    let mut w = BufWriter::new(File::create(path)?);
    w.write_all(&ENX_HEADER_MAGIC.to_be_bytes())?;
    w.write_all(&ENX_MAX_VERSION.to_be_bytes())?;
    w.write_all(&(nre as i32).to_be_bytes())?;
    for &(name, unit) in terms {
        xdr_write_string(&mut w, name)?;
        xdr_write_string(&mut w, unit)?;
    }

    let e_size: i32 = (nre as i32) * 4 * 4;
    for &(time_ps, step, vals) in frames {
        if vals.len() != nre {
            return Err(CoreError::Validation(
                "EDR 帧数据长度与能量项数不一致".into(),
            ));
        }
        w.write_all(&(-2.0e10_f32).to_be_bytes())?;
        w.write_all(&ENX_FRAME_MAGIC.to_be_bytes())?;
        w.write_all(&ENX_MAX_VERSION.to_be_bytes())?;
        w.write_all(&time_ps.to_be_bytes())?;
        w.write_all(&step.to_be_bytes())?;
        w.write_all(&0i32.to_be_bytes())?; // nsum = 0
        w.write_all(&1i64.to_be_bytes())?; // nsteps = 1
        w.write_all(&0.002f64.to_be_bytes())?; // dt
        w.write_all(&(nre as i32).to_be_bytes())?;
        w.write_all(&0i32.to_be_bytes())?; // dum
        w.write_all(&0i32.to_be_bytes())?; // nblock = 0
        w.write_all(&e_size.to_be_bytes())?;
        w.write_all(&0i32.to_be_bytes())?; // dum1
        w.write_all(&0i32.to_be_bytes())?; // dum2
        for &v in vals {
            w.write_all(&v.to_be_bytes())?;
        }
    }
    w.flush()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrips_single_precision_enx_v5_and_decodes_double_precision_with_sums() {
        let dir = std::env::temp_dir().join(format!("gmx_edr_test_{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();

        let edr_sp = dir.join("md_sp.edr");
        let terms = [
            ("Potential", "kJ/mol"),
            ("Temperature", "K"),
            ("Pressure", "bar"),
        ];
        let v0 = [-14520.5_f32, 299.8, 1.25];
        let v1 = [-14610.0_f32, 300.2, 0.95];
        write_enx_v5_edr(&edr_sp, &terms, &[(0.0, 0, &v0), (10.0, 5000, &v1)]).unwrap();

        let (sum, xvg) = parse_edr_with_summary(&edr_sp, 1000).unwrap();
        assert!(!sum.double_precision);
        assert_eq!(sum.total_frames, 2);
        assert_eq!(xvg.series.len(), 3);
        assert_eq!(xvg.series[0].label, "Potential (kJ/mol)");
        assert!((xvg.series[0].points[1][1] - (-14610.0)).abs() < 0.1);
        assert!((xvg.series[1].points[1][1] - 300.2).abs() < 0.05);

        // Also test double-precision (`f64`) frame with `nsum = 10` (sumSqDev + esum) + 1 Double subblock
        let edr_dp = dir.join("md_dp.edr");
        {
            let mut w = Vec::new();
            w.extend_from_slice(&ENX_HEADER_MAGIC.to_be_bytes());
            w.extend_from_slice(&5i32.to_be_bytes());
            w.extend_from_slice(&1i32.to_be_bytes()); // nre = 1
            xdr_write_string(&mut w, "Total Energy").unwrap();
            xdr_write_string(&mut w, "kJ/mol").unwrap();
            // Frame 0 (double precision)
            w.extend_from_slice(&(-2.0e10_f64).to_be_bytes());
            w.extend_from_slice(&ENX_FRAME_MAGIC.to_be_bytes());
            w.extend_from_slice(&5i32.to_be_bytes());
            w.extend_from_slice(&2.5f64.to_be_bytes()); // time_ps
            w.extend_from_slice(&1250i64.to_be_bytes()); // step
            w.extend_from_slice(&10i32.to_be_bytes()); // nsum > 0
            w.extend_from_slice(&10i64.to_be_bytes()); // nsteps
            w.extend_from_slice(&0.002f64.to_be_bytes()); // dt
            w.extend_from_slice(&1i32.to_be_bytes()); // fr_nre = 1
            w.extend_from_slice(&0i32.to_be_bytes()); // dum
            w.extend_from_slice(&1i32.to_be_bytes()); // nblock = 1
            w.extend_from_slice(&4i32.to_be_bytes()); // block_id = Free energy
            w.extend_from_slice(&1i32.to_be_bytes()); // nsub = 1
            w.extend_from_slice(&1i32.to_be_bytes()); // XdrDataType::Double = 1
            w.extend_from_slice(&2i32.to_be_bytes()); // sub.nr = 2
            w.extend_from_slice(&(4 * 8i32).to_be_bytes()); // e_size = 1 * 4 * sizeof(double)
            w.extend_from_slice(&0i32.to_be_bytes());
            w.extend_from_slice(&0i32.to_be_bytes());
            // Energy triple: e, sumSqDev, esum
            w.extend_from_slice(&(-11405.125f64).to_be_bytes());
            w.extend_from_slice(&12.5f64.to_be_bytes());
            w.extend_from_slice(&(-114051.25f64).to_be_bytes());
            // Subblock payload: 2 doubles
            w.extend_from_slice(&0.123f64.to_be_bytes());
            w.extend_from_slice(&0.456f64.to_be_bytes());
            std::fs::write(&edr_dp, w).unwrap();
        }
        let (sum_dp, xvg_dp) = parse_edr_with_summary(&edr_dp, 1000).unwrap();
        assert!(sum_dp.double_precision);
        assert_eq!(sum_dp.total_frames, 1);
        assert!((xvg_dp.series[0].points[0][1] - (-11405.125)).abs() < 1e-6);

        // Red-team test: crafted .edr with subblock claiming 10_000 doubles past EOF must fail cleanly
        let edr_bad = dir.join("bad_subblock_eof.edr");
        {
            let mut w = Vec::new();
            w.extend_from_slice(&ENX_HEADER_MAGIC.to_be_bytes());
            w.extend_from_slice(&5i32.to_be_bytes());
            w.extend_from_slice(&1i32.to_be_bytes());
            xdr_write_string(&mut w, "Potential").unwrap();
            xdr_write_string(&mut w, "kJ/mol").unwrap();
            w.extend_from_slice(&(-2.0e10_f32).to_be_bytes());
            w.extend_from_slice(&ENX_FRAME_MAGIC.to_be_bytes());
            w.extend_from_slice(&5i32.to_be_bytes());
            w.extend_from_slice(&0.0f64.to_be_bytes());
            w.extend_from_slice(&0i64.to_be_bytes());
            w.extend_from_slice(&0i32.to_be_bytes());
            w.extend_from_slice(&1i64.to_be_bytes());
            w.extend_from_slice(&0.002f64.to_be_bytes());
            w.extend_from_slice(&1i32.to_be_bytes());
            w.extend_from_slice(&0i32.to_be_bytes());
            w.extend_from_slice(&1i32.to_be_bytes()); // nblock = 1
            w.extend_from_slice(&4i32.to_be_bytes());
            w.extend_from_slice(&1i32.to_be_bytes()); // nsub = 1
            w.extend_from_slice(&1i32.to_be_bytes()); // Double
            w.extend_from_slice(&10_000i32.to_be_bytes()); // claims 80_000 bytes past EOF!
            w.extend_from_slice(&16i32.to_be_bytes());
            w.extend_from_slice(&0i32.to_be_bytes());
            w.extend_from_slice(&0i32.to_be_bytes());
            w.extend_from_slice(&(-100.0f32).to_be_bytes());
            std::fs::write(&edr_bad, w).unwrap();
        }
        assert!(parse_edr_with_summary(&edr_bad, 500).is_err());

        let _ = std::fs::remove_dir_all(&dir);
    }
}
