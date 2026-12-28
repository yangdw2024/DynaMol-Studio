import type {
  EdrFileSummary,
  GroPreview,
  ParsedGmxfFrame,
  Structure3DData,
  XtcTrajectorySummary,
  XvgData,
} from "../../types/gromacs";
import {
  buildDaemonAuthHeaders,
  invokeOrPreview,
  invokeTauriNative,
  isHeadlessDaemonAvailable,
  isTauriRuntime,
} from "./transport";

const DEMO_DIPEPTIDE_PDB = `TITLE     ALA-ALA Dipeptide Solvated Box (Preview)
CRYST1   25.600   25.600   25.600  90.00  90.00  90.00 P 1           1
ATOM      1  N   ALA A   1      10.200  11.400  12.100  1.00  0.00           N
ATOM      2  CA  ALA A   1      11.658  11.400  12.100  1.00  0.00           C
ATOM      3  C   ALA A   1      12.209  12.820  12.100  1.00  0.00           C
ATOM      4  O   ALA A   1      11.440  13.781  12.100  1.00  0.00           O
ATOM      5  CB  ALA A   1      12.136  10.640  13.308  1.00  0.00           C
ATOM      6  N   ALA A   2      13.520  12.950  12.100  1.00  0.00           N
ATOM      7  CA  ALA A   2      14.180  14.250  12.100  1.00  0.00           C
ATOM      8  C   ALA A   2      15.690  14.150  12.100  1.00  0.00           C
ATOM      9  O   ALA A   2      16.250  13.050  12.100  1.00  0.00           O
ATOM     10  CB  ALA A   2      13.750  15.080  13.300  1.00  0.00           C
HETATM   11  OW  SOL W   3       6.500   8.200   6.000  1.00  0.00           O
HETATM   12  HW1 SOL W   3       7.250   8.700   6.300  1.00  0.00           H
HETATM   13  HW2 SOL W   3       5.800   8.800   5.800  1.00  0.00           H
HETATM   14  OW  SOL W   4      18.500  17.200  19.000  1.00  0.00           O
HETATM   15  HW1 SOL W   4      19.200  17.700  19.300  1.00  0.00           H
HETATM   16  HW2 SOL W   4      17.900  17.800  18.600  1.00  0.00           H
HETATM   17  NA  NA  W   5      19.200   7.500  15.400  1.00  0.00          Na
HETATM   18  CL  CL  W   6       7.100  18.400  10.200  1.00  0.00          Cl
END
`;

const GMXF_MAGIC_LE = 0x46584d47;
const GMXF_HEADER_BYTES = 72;

export async function loadStructure3D(
  path: string,
  maxSolventAtoms = 4500
): Promise<Structure3DData> {
  return invokeOrPreview<Structure3DData>(
    "load_structure_3d_cmd",
    { path, maxSolventAtoms },
    () => ({
      file_name: path.split(/[/\\]/).pop() || "md.gro",
      format: "gro",
      title: "ALA-ALA Dipeptide (Browser Preview)",
      total_atoms: 18,
      shown_atoms: 18,
      solute_atoms: 10,
      solvent_atoms: 8,
      box_dims: [2.56, 2.56, 2.56],
      z_min: 0.58,
      z_max: 1.93,
      residue_counts: [
        ["ALA", 10],
        ["SOL", 6],
        ["NA", 1],
        ["CL", 1],
      ],
      pdb_data: DEMO_DIPEPTIDE_PDB,
    })
  );
}

export async function parseGroPreview(groPath: string, maxAtoms = 6000): Promise<GroPreview> {
  return invokeOrPreview<GroPreview>("parse_gro_preview_cmd", { groPath, maxAtoms }, () => {
    const atoms = [];
    for (let i = 0; i < 600; i++) {
      const isSolvent = i >= 220;
      const layer = isSolvent
        ? i % 2 === 0
          ? 6.2 + (i % 35) * 0.1
          : 0.4 + (i % 20) * 0.08
        : 2.8 + Math.sin(i * 0.25) * 1.1;
      atoms.push({
        res_name: isSolvent ? "SOL" : i % 3 === 0 ? "LIG" : "PRO",
        atom_name: isSolvent ? "OW" : "CA",
        x: 0.6 + ((i * 37) % 48) * 0.1,
        y: 0.6 + ((i * 53) % 48) * 0.1,
        z: layer,
      });
    }
    return {
      title: "Demo Film + Solvent Box (Browser Preview)",
      total_atoms: 600,
      box_dims: [6.0, 6.0, 10.0],
      atoms,
      z_min: 0.4,
      z_max: 9.7,
    };
  });
}

export async function parseXvg(xvgPath: string, maxPoints = 2000): Promise<XvgData> {
  return invokeOrPreview<XvgData>("parse_xvg_cmd", { xvgPath, maxPoints }, () => {
    const pts1: [number, number][] = Array.from({ length: 60 }, (_, i) => [
      i * 100,
      0.12 + 0.15 * (1 - Math.exp(-i / 12)) + Math.sin(i * 0.4) * 0.018,
    ]);
    return {
      title: "Backbone RMSD (Browser Preview)",
      x_label: "Time (ps)",
      y_label: "RMSD (nm)",
      series: [{ label: "Protein Backbone", points: pts1 }],
    };
  });
}

export async function inspectEdr(edrPath: string): Promise<EdrFileSummary> {
  return invokeOrPreview<EdrFileSummary>("inspect_edr_cmd", { edrPath }, () => ({
    file_name: edrPath.split(/[/\\]/).pop() || "md.edr",
    file_version: 5,
    double_precision: false,
    total_frames: 24,
    start_time_ps: 0,
    end_time_ps: 230,
    terms: [
      { index: 0, name: "Potential", unit: "kJ/mol" },
      { index: 1, name: "Temperature", unit: "K" },
      { index: 2, name: "Pressure", unit: "bar" },
    ],
  }));
}

export async function openXtcSession(params: {
  xtcPath: string;
  topologyPath?: string | null;
  maxSolventAtoms?: number;
}): Promise<XtcTrajectorySummary> {
  return invokeOrPreview<XtcTrajectorySummary>(
    "open_xtc_session_cmd",
    {
      xtcPath: params.xtcPath,
      topologyPath: params.topologyPath ?? null,
      maxSolventAtoms: params.maxSolventAtoms ?? 4500,
    },
    () => ({
      session_id: "browser-preview-xtc",
      file_name: params.xtcPath.split(/[/\\]/).pop() || "demo_md.xtc",
      xtc_path: params.xtcPath,
      total_atoms_in_xtc: 18,
      streamed_atoms: 18,
      total_frames: 24,
      start_time_ps: 0,
      end_time_ps: 230,
      median_dt_ps: 10,
      match_mode: "full_matched",
      matched_pdb_data: null,
    })
  );
}

export async function getXtcFrameBinary(params: {
  sessionId: string;
  frameIdx: number;
  unwrapPbc?: boolean;
}): Promise<ArrayBuffer> {
  const unwrap = Boolean(params.unwrapPbc);
  if (isTauriRuntime()) {
    const raw = await invokeTauriNative<ArrayBuffer | Uint8Array | number[]>(
      "get_xtc_frame_bin_cmd",
      {
        sessionId: params.sessionId,
        frameIdx: params.frameIdx,
        unwrapPbc: unwrap,
      }
    );
    if (raw instanceof ArrayBuffer) return raw;
    if (raw instanceof Uint8Array) {
      return raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer;
    }
    return new Uint8Array(raw).buffer;
  }
  if (await isHeadlessDaemonAvailable()) {
    const qs = new URLSearchParams({
      session: params.sessionId,
      frame: String(params.frameIdx),
      unwrap: unwrap ? "1" : "0",
    });
    const res = await fetch(`/api/xtc/frame?${qs.toString()}`, {
      method: "GET",
      headers: buildDaemonAuthHeaders(),
    });
    if (!res.ok) {
      const txt = await res.text();
      throw new Error(txt || `HTTP ${res.status} fetching XTC frame`);
    }
    return res.arrayBuffer();
  }

  // Browser-only synthetic 18-atom GMXF binary frame matching DEMO_DIPEPTIDE_PDB
  const baseCoords = [
    [10.2, 11.4, 12.1], [11.658, 11.4, 12.1], [12.209, 12.82, 12.1], [11.44, 13.781, 12.1], [12.136, 10.64, 13.308],
    [13.52, 12.95, 12.1], [14.18, 14.25, 12.1], [15.69, 14.15, 12.1], [16.25, 13.05, 12.1], [13.75, 15.08, 13.3],
    [6.5, 8.2, 6.0], [7.25, 8.7, 6.3], [5.8, 8.8, 5.8], [18.5, 17.2, 19.0], [19.2, 17.7, 19.3],
    [17.9, 17.8, 18.6], [19.2, 7.5, 15.4], [7.1, 18.4, 10.2],
  ];
  const n = baseCoords.length;
  const buf = new ArrayBuffer(GMXF_HEADER_BYTES + n * 12);
  const dv = new DataView(buf);
  const phase = params.frameIdx * 0.32;
  dv.setUint32(0, GMXF_MAGIC_LE, true);
  dv.setUint32(4, params.frameIdx, true);
  dv.setUint32(8, params.frameIdx * 5000, true);
  dv.setFloat32(12, params.frameIdx * 10.0, true);
  dv.setUint32(16, n, true);
  dv.setUint32(20, unwrap ? 1 : 0, true);
  dv.setFloat32(24, 5.8, true);
  dv.setFloat32(28, 19.3, true);
  const box9 = [25.6, 0, 0, 0, 25.6, 0, 0, 0, 25.6];
  for (let i = 0; i < 9; i++) dv.setFloat32(32 + i * 4, box9[i], true);
  dv.setUint32(68, 0, true);
  const out = new Float32Array(buf, GMXF_HEADER_BYTES, n * 3);
  for (let i = 0; i < n; i++) {
    const wob = 0.45 * Math.sin(phase + i * 0.5);
    out[i * 3] = baseCoords[i][0] + wob;
    out[i * 3 + 1] = baseCoords[i][1] - wob * 0.7;
    out[i * 3 + 2] = baseCoords[i][2] + 0.3 * Math.cos(phase + i * 0.3);
  }
  return buf;
}

export function parseGmxfPacket(buf: ArrayBuffer): ParsedGmxfFrame {
  if (buf.byteLength < GMXF_HEADER_BYTES) {
    throw new Error(`GMXF binary frame truncated (${buf.byteLength} < 72 bytes)`);
  }
  const dv = new DataView(buf);
  const magic = dv.getUint32(0, true);
  if (magic !== GMXF_MAGIC_LE) {
    throw new Error(`Invalid GMXF frame magic: 0x${magic.toString(16)}`);
  }
  const frameIdx = dv.getUint32(4, true);
  const step = dv.getUint32(8, true);
  const timePs = dv.getFloat32(12, true);
  const atomCount = dv.getUint32(16, true);
  const flags = dv.getUint32(20, true);
  const zMinAngstrom = dv.getFloat32(24, true);
  const zMaxAngstrom = dv.getFloat32(28, true);
  const expectedBytes = GMXF_HEADER_BYTES + atomCount * 12;
  if (buf.byteLength < expectedBytes) {
    throw new Error(`GMXF payload size mismatch (${buf.byteLength} < ${expectedBytes})`);
  }
  const box9Angstrom = new Float32Array(buf, 32, 9);
  const coordsAngstrom = new Float32Array(buf, GMXF_HEADER_BYTES, atomCount * 3);
  return {
    frameIdx,
    step,
    timePs,
    atomCount,
    flags,
    zMinAngstrom,
    zMaxAngstrom,
    box9Angstrom,
    coordsAngstrom,
  };
}

export async function closeXtcSession(sessionId: string): Promise<boolean> {
  if (!sessionId || sessionId === "browser-preview-xtc") return true;
  return invokeOrPreview<boolean>("close_xtc_session_cmd", { sessionId }, () => true);
}
