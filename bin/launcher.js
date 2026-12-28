import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = path.resolve(__dirname, "..");

function readPackageVersion() {
  const pkgJsonPath = path.join(PKG_ROOT, "package.json");
  const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, "utf8"));
  return pkg.version;
}

function resolvePlatformTarget() {
  const platform = process.platform;
  const arch = process.arch;
  if (platform === "win32" && arch === "x64") {
    return { target: "x86_64-pc-windows-msvc", ext: ".exe", archiveExt: "zip" };
  }
  if (platform === "win32" && arch === "arm64") {
    return { target: "aarch64-pc-windows-msvc", ext: ".exe", archiveExt: "zip" };
  }
  if (platform === "linux" && arch === "x64") {
    return { target: "x86_64-unknown-linux-gnu", ext: "", archiveExt: "tar.gz" };
  }
  if (platform === "linux" && arch === "arm64") {
    return { target: "aarch64-unknown-linux-gnu", ext: "", archiveExt: "tar.gz" };
  }
  if (platform === "darwin" && arch === "arm64") {
    return { target: "aarch64-apple-darwin", ext: "", archiveExt: "tar.gz" };
  }
  if (platform === "darwin" && arch === "x64") {
    return { target: "x86_64-apple-darwin", ext: "", archiveExt: "tar.gz" };
  }
  throw new Error(
    `Unsupported platform/arch (${platform}/${arch}). Supported targets: win32-x64, win32-arm64, linux-x64, linux-arm64, darwin-arm64, darwin-x64.`
  );
}

function resolveCacheBaseDir() {
  if (process.platform === "win32") {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    return path.join(localAppData, "DynaMol-Studio", "bin");
  }
  const xdgCache = process.env.XDG_CACHE_HOME || path.join(os.homedir(), ".cache");
  return path.join(xdgCache, "dynamol-studio", "bin");
}

async function fetchExpectedSha256(tag, archiveName) {
  const sumsUrl = `https://github.com/yangdw2024/DynaMol-Studio/releases/download/${tag}/SHA256SUMS.txt`;
  const res = await fetch(sumsUrl, {
    redirect: "follow",
    headers: { "User-Agent": "dynamol-studio-npx-launcher" },
  });
  if (!res.ok) {
    throw new Error(
      `Security gate: failed to fetch SHA256SUMS.txt (${res.status}) for ${tag}; refusing unverified binary execution.`
    );
  }
  const text = await res.text();
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = line.match(/^([0-9a-fA-F]{64})\s+\*?(.+)$/);
    if (match && path.basename(match[2].trim()) === archiveName) {
      return match[1].toLowerCase();
    }
  }
  throw new Error(
    `Security gate: SHA256SUMS.txt for ${tag} does not list ${archiveName}; refusing unverified binary execution.`
  );
}

async function computeFileSha256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = fs.createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex").toLowerCase()));
  });
}

async function downloadFile(url, destPath) {
  const res = await fetch(url, {
    redirect: "follow",
    headers: { "User-Agent": "dynamol-studio-npx-launcher" },
  });
  if (!res.ok || !res.body) {
    throw new Error(`HTTP ${res.status} (${res.statusText}) while downloading ${url}`);
  }
  const tmpPath = `${destPath}.part-${process.pid}`;
  try {
    await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(tmpPath));
    fs.renameSync(tmpPath, destPath);
  } catch (err) {
    try {
      fs.rmSync(tmpPath, { force: true });
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
}

function extractArchive(archivePath, outDir, archiveExt) {
  fs.mkdirSync(outDir, { recursive: true });
  if (archiveExt === "tar.gz") {
    const r = spawnSync("tar", ["-xzf", archivePath, "-C", outDir], { stdio: ["ignore", "ignore", "pipe"] });
    if (r.status !== 0) {
      throw new Error(`tar extraction failed: ${(r.stderr || "").toString().trim()}`);
    }
  } else {
    const psCmd = `Expand-Archive -LiteralPath '${archivePath.replace(/'/g, "''")}' -DestinationPath '${outDir.replace(/'/g, "''")}' -Force`;
    const r = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", psCmd], {
      stdio: ["ignore", "ignore", "pipe"],
    });
    if (r.status !== 0) {
      throw new Error(`Expand-Archive failed: ${(r.stderr || "").toString().trim()}`);
    }
  }
}

async function ensureBinary(binName) {
  const envKeys =
    binName === "gmx-studio-daemon"
      ? ["DYNAMOL_DAEMON_BIN", "GMX_STUDIO_DAEMON_BIN"]
      : binName === "gmx-studio-sa-delete"
      ? ["DYNAMOL_SA_DELETE_BIN", "GMX_STUDIO_SA_DELETE_BIN"]
      : ["DYNAMOL_MCP_BIN", "GMX_MCP_BIN"];
  for (const key of envKeys) {
    const envOverride = process.env[key];
    if (envOverride && fs.existsSync(envOverride)) {
      return envOverride;
    }
  }

  const { target, ext, archiveExt } = resolvePlatformTarget();
  const fileName = `${binName}${ext}`;

  // Prefer local Cargo workspace build when developing inside the repository
  const localRelease = path.join(PKG_ROOT, "target", "release", fileName);
  if (fs.existsSync(localRelease)) {
    return localRelease;
  }
  const localTargetRelease = path.join(PKG_ROOT, "target", target, "release", fileName);
  if (fs.existsSync(localTargetRelease)) {
    return localTargetRelease;
  }

  const version = readPackageVersion();
  const tag = `v${version}`;
  const candidateStems = [
    `dynamol-studio-mcp-${tag}-${target}`,
    `gromacs-studio-mcp-${tag}-${target}`,
  ];
  const versionCacheDir = path.join(resolveCacheBaseDir(), tag, target);
  for (const stem of candidateStems) {
    const cachedBin = path.join(versionCacheDir, stem, fileName);
    if (fs.existsSync(cachedBin)) {
      return cachedBin;
    }
  }

  fs.mkdirSync(versionCacheDir, { recursive: true });
  let downloadedStem = null;
  let lastErr = null;
  for (const stem of candidateStems) {
    const archiveName = `${stem}.${archiveExt}`;
    const stagingDir = path.join(versionCacheDir, `.staging-${process.pid}-${Date.now()}`);
    const archivePath = path.join(stagingDir, archiveName);
    const releaseUrl = `https://github.com/yangdw2024/DynaMol-Studio/releases/download/${tag}/${archiveName}`;
    // All diagnostic messages MUST go to stderr so MCP JSON-RPC stdout stays clean
    process.stderr.write(`[dynamol-studio] Downloading ${archiveName} from GitHub Releases (${tag})...\n`);
    try {
      fs.mkdirSync(stagingDir, { recursive: true });
      const expectedHash = await fetchExpectedSha256(tag, archiveName);
      await downloadFile(releaseUrl, archivePath);
      const actualHash = await computeFileSha256(archivePath);
      if (actualHash !== expectedHash) {
        throw new Error(
          `Security gate: SHA-256 mismatch for ${archiveName} (expected ${expectedHash}, got ${actualHash}).`
        );
      }
      extractArchive(archivePath, stagingDir, archiveExt);
      const stagedStemDir = path.join(stagingDir, stem);
      const finalStemDir = path.join(versionCacheDir, stem);
      if (!fs.existsSync(path.join(stagedStemDir, fileName))) {
        throw new Error(`Extracted archive did not contain expected binary: ${fileName}`);
      }
      if (process.platform !== "win32") {
        fs.chmodSync(path.join(stagedStemDir, fileName), 0o755);
      }
      try {
        fs.renameSync(stagedStemDir, finalStemDir);
      } catch (renameErr) {
        if (!fs.existsSync(path.join(finalStemDir, fileName))) {
          throw renameErr;
        }
      }
      downloadedStem = stem;
      break;
    } catch (err) {
      lastErr = err;
    } finally {
      try {
        fs.rmSync(stagingDir, { recursive: true, force: true });
      } catch {
        // ignore cleanup error
      }
    }
  }
  if (!downloadedStem) {
    throw lastErr || new Error(`Could not download release archive for ${tag}/${target}`);
  }
  const cachedBin = path.join(versionCacheDir, downloadedStem, fileName);

  if (!fs.existsSync(cachedBin)) {
    throw new Error(`Extracted archive did not contain expected binary: ${cachedBin}`);
  }
  if (process.platform !== "win32") {
    fs.chmodSync(cachedBin, 0o755);
  }
  return cachedBin;
}

export async function runBinary(defaultBinName, rawArgs = process.argv.slice(2)) {
  let binName = defaultBinName;
  let forwardArgs = [...rawArgs];

  if (defaultBinName === "gmx-mcp" && forwardArgs[0] === "daemon") {
    binName = "gmx-studio-daemon";
    forwardArgs = forwardArgs.slice(1);
  }

  if (
    binName === "gmx-studio-daemon" &&
    !forwardArgs.includes("--dist") &&
    !forwardArgs.includes("-h") &&
    !forwardArgs.includes("--help")
  ) {
    const bundledDist = path.join(PKG_ROOT, "dist");
    if (fs.existsSync(path.join(bundledDist, "index.html"))) {
      forwardArgs = ["--dist", bundledDist, ...forwardArgs];
    }
  }

  let binPath;
  try {
    binPath = await ensureBinary(binName);
  } catch (err) {
    process.stderr.write(
      `[gromacs-studio] Failed to prepare ${binName}: ${err instanceof Error ? err.message : String(err)}\n`
    );
    process.exit(1);
  }

  const child = spawn(binPath, forwardArgs, { stdio: "inherit" });
  child.on("error", (err) => {
    process.stderr.write(`[gromacs-studio] Failed to launch ${binPath}: ${err.message}\n`);
    process.exit(1);
  });
  child.on("exit", (code, signal) => {
    if (signal) {
      process.kill(process.pid, signal);
    } else {
      process.exit(code ?? 0);
    }
  });
}
