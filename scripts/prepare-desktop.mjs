import { spawnSync } from "node:child_process";
import { createWriteStream } from "node:fs";
import { chmod, cp, mkdir, readdir, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cacheDir = path.join(root, "desktop", "cache");
const distDir = path.join(root, "desktop", "dist");
const FFMPEG_TAG = "b6.1.1";

const args = parseArgs(process.argv.slice(2));
const platform = args.platform || hostPlatform();
const arch = args.arch || process.arch;

if (!["linux", "win32", "darwin"].includes(platform)) {
  throw new Error(`Piattaforma non supportata: ${platform}`);
}
if (!["x64", "arm64"].includes(arch)) {
  throw new Error(`Architettura non supportata: ${arch}`);
}

await mkdir(cacheDir, { recursive: true });
await ensureIcons();
if (!args.skipNext) await buildStandalone();
await stageApp();
await stageRuntime(platform, arch);
console.log(`Desktop pronto per ${platform}/${arch}`);

function parseArgs(argv) {
  const parsed = { skipNext: false };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === "--skip-next") parsed.skipNext = true;
    else if (value === "--platform") parsed.platform = argv[++index];
    else if (value === "--arch") parsed.arch = argv[++index];
  }
  return parsed;
}

function hostPlatform() {
  if (process.platform === "win32") return "win32";
  if (process.platform === "darwin") return "darwin";
  return "linux";
}

async function ensureIcons() {
  try {
    await stat(path.join(root, "desktop", "icons", "icon.icns"));
    await stat(path.join(root, "desktop", "icons", "icon.ico"));
    await stat(path.join(root, "desktop", "icons", "icon.png"));
  } catch {
    run(process.execPath, [path.join(root, "scripts", "render-icons.mjs")]);
  }
}

async function buildStandalone() {
  await rm(path.join(root, "desktop", "dist"), { recursive: true, force: true });
  await rm(path.join(root, ".next"), { recursive: true, force: true });
  run(process.execPath, [path.join(root, "node_modules", "next", "dist", "bin", "next"), "build"], {
    env: { ...process.env, SAKSO_DESKTOP: "1" },
  });
}

async function stageApp() {
  const standalone = path.join(root, ".next", "standalone");
  await stat(path.join(standalone, "server.js"));
  const target = path.join(distDir, "sakso");
  await rm(target, { recursive: true, force: true });
  await mkdir(distDir, { recursive: true });
  await cp(standalone, target, { recursive: true });
  await rm(path.join(target, "desktop"), { recursive: true, force: true });
  await rm(path.join(target, "node_modules", "electron"), { recursive: true, force: true });
  await rm(path.join(target, "node_modules", "@img"), { recursive: true, force: true });
  await rm(path.join(target, "node_modules", "sharp"), { recursive: true, force: true });
  await cp(path.join(root, ".next", "static"), path.join(target, ".next", "static"), { recursive: true });
  try {
    await cp(path.join(root, "public"), path.join(target, "public"), { recursive: true });
  } catch {
    await mkdir(path.join(target, "public"), { recursive: true });
  }
  await rm(path.join(target, ".runtime"), { recursive: true, force: true });
  const archive = path.join(distDir, "sakso-server.tar");
  await rm(archive, { force: true });
  run("tar", ["-cf", archive, "-C", target, "."]);
}

async function stageRuntime(targetPlatform, targetArch) {
  const runtimeDir = path.join(distDir, "runtime");
  await rm(runtimeDir, { recursive: true, force: true });
  await mkdir(runtimeDir, { recursive: true });

  const exe = targetPlatform === "win32" ? ".exe" : "";
  const ytName = `yt-dlp${exe}`;
  const ffmpegName = `ffmpeg${exe}`;
  const probeName = `ffprobe${exe}`;
  const denoName = `deno${exe}`;

  await downloadYtDlp(targetPlatform, targetArch, path.join(runtimeDir, ytName));
  await downloadFfmpeg(targetPlatform, targetArch, path.join(runtimeDir, ffmpegName), path.join(runtimeDir, probeName));
  await downloadDeno(targetPlatform, targetArch, path.join(runtimeDir, denoName));

  if (targetPlatform !== "win32") {
    for (const name of [ytName, ffmpegName, probeName, denoName]) {
      await chmod(path.join(runtimeDir, name), 0o755);
    }
  }

  await writeFile(
    path.join(runtimeDir, "VERSIONS.txt"),
    [
      `platform=${targetPlatform}`,
      `arch=${targetArch}`,
      `yt-dlp=${ytName}`,
      `ffmpeg=${ffmpegName}`,
      `ffprobe=${probeName}`,
      `deno=${denoName}`,
      "",
    ].join("\n"),
  );

  for (const name of [ytName, ffmpegName, probeName, denoName]) {
    const info = await stat(path.join(runtimeDir, name));
    if (!info.isFile() || info.size < 1000) {
      throw new Error(`Binario runtime non valido: ${name}`);
    }
  }
}

async function downloadYtDlp(targetPlatform, targetArch, destination) {
  const asset = targetPlatform === "win32"
    ? "yt-dlp.exe"
    : targetPlatform === "darwin"
      ? "yt-dlp_macos"
      : targetArch === "arm64"
        ? "yt-dlp_linux_aarch64"
        : "yt-dlp_linux";
  const cached = path.join(cacheDir, `yt-dlp-${targetPlatform}-${targetArch}${path.extname(asset) || ""}`);
  await downloadCached(`https://github.com/yt-dlp/yt-dlp/releases/latest/download/${asset}`, cached);
  await cp(cached, destination);
}

async function downloadFfmpeg(targetPlatform, targetArch, ffmpegDest, probeDest) {
  const key = ffmpegKey(targetPlatform, targetArch);
  const ffmpegCache = path.join(cacheDir, `ffmpeg-${key}`);
  const probeCache = path.join(cacheDir, `ffprobe-${key}`);
  await downloadCached(`https://github.com/eugeneware/ffmpeg-static/releases/download/${FFMPEG_TAG}/ffmpeg-${key}`, ffmpegCache);
  await downloadCached(`https://github.com/eugeneware/ffmpeg-static/releases/download/${FFMPEG_TAG}/ffprobe-${key}`, probeCache);
  await cp(ffmpegCache, ffmpegDest);
  await cp(probeCache, probeDest);
}

function ffmpegKey(targetPlatform, targetArch) {
  if (targetPlatform === "win32") return "win32-x64";
  if (targetPlatform === "darwin") return targetArch === "arm64" ? "darwin-arm64" : "darwin-x64";
  return targetArch === "arm64" ? "linux-arm64" : "linux-x64";
}

async function downloadDeno(targetPlatform, targetArch, destination) {
  const triple = denoTriple(targetPlatform, targetArch);
  const zipName = `deno-${triple}.zip`;
  const zipPath = path.join(cacheDir, zipName);
  await downloadCached(`https://github.com/denoland/deno/releases/latest/download/${zipName}`, zipPath);
  const extractDir = path.join(cacheDir, `deno-${triple}`);
  await rm(extractDir, { recursive: true, force: true });
  await mkdir(extractDir, { recursive: true });
  run("unzip", ["-o", zipPath, "-d", extractDir]);
  const extracted = await findFile(extractDir, targetPlatform === "win32" ? "deno.exe" : "deno");
  if (!extracted) throw new Error("Archivio Deno incompleto");
  await cp(extracted, destination);
}

function denoTriple(targetPlatform, targetArch) {
  if (targetPlatform === "win32") return "x86_64-pc-windows-msvc";
  if (targetPlatform === "darwin") return targetArch === "arm64" ? "aarch64-apple-darwin" : "x86_64-apple-darwin";
  return targetArch === "arm64" ? "aarch64-unknown-linux-gnu" : "x86_64-unknown-linux-gnu";
}

async function downloadCached(url, destination) {
  try {
    const info = await stat(destination);
    if (info.size > 1000) return;
  } catch {
    // Download below.
  }
  console.log(`Scarico ${url}`);
  const response = await fetch(url, { redirect: "follow" });
  if (!response.ok || !response.body) {
    throw new Error(`Download non riuscito (${response.status}): ${url}`);
  }
  const temp = `${destination}.part`;
  await pipeline(Readable.fromWeb(response.body), createWriteStream(temp));
  await cp(temp, destination);
  await rm(temp, { force: true });
}

async function findFile(dir, filename) {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const nested = await findFile(full, filename);
      if (nested) return nested;
    } else if (entry.name === filename) {
      return full;
    }
  }
  return null;
}

function run(command, commandArgs, options = {}) {
  const result = spawnSync(command, commandArgs, {
    cwd: root,
    stdio: "inherit",
    env: options.env || process.env,
  });
  if (result.status !== 0) {
    throw new Error(`${command} ${commandArgs.join(" ")} non riuscito`);
  }
}
