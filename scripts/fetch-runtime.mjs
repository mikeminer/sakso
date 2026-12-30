#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
import { spawnSync } from "node:child_process";
import { createWriteStream } from "node:fs";
import { chmod, cp, mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { inflateRawSync } from "node:zlib";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FFMPEG_TAG = "b6.1.1";

const args = parseArgs(process.argv.slice(2));
const platform = args.platform || hostPlatform();
const arch = args.arch || process.arch;
const runtimeDir = path.resolve(args.dir || process.env.YT_MP3_RUNTIME_DIR || path.join(root, ".runtime"));

if (!["linux", "win32", "darwin"].includes(platform)) {
  throw new Error(`Piattaforma non supportata: ${platform}`);
}
if (!["x64", "arm64"].includes(arch)) {
  throw new Error(`Architettura non supportata: ${arch}`);
}

await fetchRuntime({ platform, arch, runtimeDir, force: args.force });

function parseArgs(argv) {
  const parsed = { force: false };
  for (let index = 0; index < argv.length; index += 1) {
    const value = argv[index];
    if (value === "--force") parsed.force = true;
    else if (value === "--platform") parsed.platform = argv[++index];
    else if (value === "--arch") parsed.arch = argv[++index];
    else if (value === "--dir") parsed.dir = argv[++index];
  }
  return parsed;
}

function hostPlatform() {
  if (process.platform === "win32") return "win32";
  if (process.platform === "darwin") return "darwin";
  return "linux";
}

async function fetchRuntime({ platform: targetPlatform, arch: targetArch, runtimeDir: destDir, force }) {
  await mkdir(destDir, { recursive: true });

  const exe = targetPlatform === "win32" ? ".exe" : "";
  const ytName = `yt-dlp${exe}`;
  const ffmpegName = `ffmpeg${exe}`;
  const probeName = `ffprobe${exe}`;
  const denoName = `deno${exe}`;

  const ytDest = path.join(destDir, ytName);
  const ffmpegDest = path.join(destDir, ffmpegName);
  const probeDest = path.join(destDir, probeName);
  const denoDest = path.join(destDir, denoName);

  await downloadYtDlp(targetPlatform, targetArch, ytDest, force);
  await downloadFfmpeg(targetPlatform, targetArch, ffmpegDest, probeDest, force);
  await downloadDeno(targetPlatform, targetArch, denoDest, destDir, force);

  if (targetPlatform !== "win32") {
    for (const file of [ytDest, ffmpegDest, probeDest, denoDest]) {
      await chmod(file, 0o755);
    }
  }

  await writeFile(
    path.join(destDir, "VERSIONS.txt"),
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

  console.log(`Runtime pronto in ${destDir} (${targetPlatform}/${targetArch})`);
  console.log(`yt-dlp: ${ytDest}`);
  console.log(`ffmpeg: ${ffmpegDest}`);
  console.log(`ffprobe: ${probeDest}`);
  console.log(`deno: ${denoDest}`);
}

async function downloadYtDlp(targetPlatform, targetArch, destination, force) {
  if (!force && (await alreadyPresent(destination))) {
    console.log(`Già presente: ${destination}`);
    return;
  }
  const asset = ytDlpAsset(targetPlatform, targetArch);
  await downloadFile(`https://github.com/yt-dlp/yt-dlp/releases/latest/download/${asset}`, destination);
}

function ytDlpAsset(targetPlatform, targetArch) {
  if (targetPlatform === "win32") return "yt-dlp.exe";
  if (targetPlatform === "darwin") return "yt-dlp_macos";
  return targetArch === "arm64" ? "yt-dlp_linux_aarch64" : "yt-dlp_linux";
}

async function downloadFfmpeg(targetPlatform, targetArch, ffmpegDest, probeDest, force) {
  const key = ffmpegKey(targetPlatform, targetArch);
  if (!force && (await alreadyPresent(ffmpegDest))) {
    console.log(`Già presente: ${ffmpegDest}`);
  } else {
    await downloadFile(
      `https://github.com/eugeneware/ffmpeg-static/releases/download/${FFMPEG_TAG}/ffmpeg-${key}`,
      ffmpegDest,
    );
  }
  if (!force && (await alreadyPresent(probeDest))) {
    console.log(`Già presente: ${probeDest}`);
  } else {
    await downloadFile(
      `https://github.com/eugeneware/ffmpeg-static/releases/download/${FFMPEG_TAG}/ffprobe-${key}`,
      probeDest,
    );
  }
}

function ffmpegKey(targetPlatform, targetArch) {
  if (targetPlatform === "win32") return "win32-x64";
  if (targetPlatform === "darwin") return targetArch === "arm64" ? "darwin-arm64" : "darwin-x64";
  return targetArch === "arm64" ? "linux-arm64" : "linux-x64";
}

async function downloadDeno(targetPlatform, targetArch, destination, destDir, force) {
  if (!force && (await alreadyPresent(destination))) {
    console.log(`Già presente: ${destination}`);
    return;
  }
  const triple = denoTriple(targetPlatform, targetArch);
  const zipName = `deno-${triple}.zip`;
  const zipPath = path.join(destDir, zipName);
  await downloadFile(`https://github.com/denoland/deno/releases/latest/download/${zipName}`, zipPath);
  const extractDir = path.join(destDir, `deno-extract-${triple}`);
  await rm(extractDir, { recursive: true, force: true });
  await mkdir(extractDir, { recursive: true });
  await extractZip(zipPath, extractDir);
  const wanted = targetPlatform === "win32" ? "deno.exe" : "deno";
  const extracted = await findFile(extractDir, wanted);
  if (!extracted) throw new Error("Archivio Deno incompleto");
  await cp(extracted, destination);
  await rm(zipPath, { force: true });
  await rm(extractDir, { recursive: true, force: true });
}

function denoTriple(targetPlatform, targetArch) {
  if (targetPlatform === "win32") return "x86_64-pc-windows-msvc";
  if (targetPlatform === "darwin") return targetArch === "arm64" ? "aarch64-apple-darwin" : "x86_64-apple-darwin";
  return targetArch === "arm64" ? "aarch64-unknown-linux-gnu" : "x86_64-unknown-linux-gnu";
}

async function alreadyPresent(file) {
  try {
    const info = await stat(file);
    return info.isFile() && info.size > 1000;
  } catch {
    return false;
  }
}

async function downloadFile(url, destination) {
  console.log(`Scarico ${url}`);
  const response = await fetch(url, { redirect: "follow" });
  if (!response.ok || !response.body) {
    throw new Error(`Download non riuscito (${response.status}): ${url}`);
  }
  const temp = `${destination}.part`;
  await pipeline(Readable.fromWeb(response.body), createWriteStream(temp));
  await rm(destination, { force: true });
  await cp(temp, destination);
  await rm(temp, { force: true });
}

async function extractZip(zipPath, destDir) {
  try {
    await extractZipWithNode(zipPath, destDir);
    return;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn(`Estrazione ZIP con Node non riuscita (${message}), provo gli strumenti di sistema.`);
  }

  const tar = spawnSync("tar", ["-xf", zipPath, "-C", destDir], { stdio: "inherit" });
  if (tar.status === 0) return;

  const unzip = spawnSync("unzip", ["-o", zipPath, "-d", destDir], { stdio: "inherit" });
  if (unzip.status === 0) return;

  throw new Error(`Impossibile estrarre ${zipPath}`);
}

async function extractZipWithNode(zipPath, destDir) {
  const buffer = await readFile(zipPath);
  const entries = readZipEntries(buffer);
  if (entries.length === 0) throw new Error("archivio ZIP vuoto");
  for (const entry of entries) {
    const resolvedDest = path.resolve(destDir);
    const target = path.resolve(destDir, entry.name);
    if (target !== resolvedDest && !target.startsWith(resolvedDest + path.sep)) {
      throw new Error(`percorso ZIP non valido: ${entry.name}`);
    }
    if (entry.name.endsWith("/")) {
      await mkdir(target, { recursive: true });
      continue;
    }
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, entry.data);
  }
}

function readZipEntries(buffer) {
  const eocd = findEocd(buffer);
  const count = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);
  const entries = [];

  for (let index = 0; index < count; index += 1) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) {
      throw new Error("directory centrale ZIP non valida");
    }
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const nameLen = buffer.readUInt16LE(offset + 28);
    const extraLen = buffer.readUInt16LE(offset + 30);
    const commentLen = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.subarray(offset + 46, offset + 46 + nameLen).toString("utf8");
    offset += 46 + nameLen + extraLen + commentLen;

    if (buffer.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new Error(`intestazione locale ZIP non valida: ${name}`);
    }
    const localNameLen = buffer.readUInt16LE(localOffset + 26);
    const localExtraLen = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const compressed = buffer.subarray(dataStart, dataStart + compressedSize);
    let data;
    if (method === 0) data = Buffer.from(compressed);
    else if (method === 8) data = inflateRawSync(compressed);
    else throw new Error(`compressione ZIP non supportata (${method}) per ${name}`);
    entries.push({ name, data });
  }
  return entries;
}

function findEocd(buffer) {
  const min = Math.max(0, buffer.length - 22 - 0xffff);
  for (let offset = buffer.length - 22; offset >= min; offset -= 1) {
    if (buffer.readUInt32LE(offset) === 0x06054b50) return offset;
  }
  throw new Error("EOCD ZIP non trovato");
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
