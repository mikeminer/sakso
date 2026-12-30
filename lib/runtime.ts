// SPDX-License-Identifier: AGPL-3.0-only
import { spawn } from "node:child_process";
import { constants, createWriteStream, mkdirSync, readFileSync } from "node:fs";
import { access, appendFile, chmod, mkdir, rename, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";

export type RuntimeTools = {
  ytDlp: string;
  ytDlpPrefixArgs: string[];
  ffmpeg: string;
  ffprobe: string;
  jsRuntimeArg: string;
};

export class ToolMissingError extends Error {
  tool: string;
  checked: string[];

  constructor(tool: string, checked: string[]) {
    const unique = [...new Set(checked.filter(Boolean))];
    super(`${tool} mancante; percorsi controllati: ${unique.join(" | ") || "(nessuno)"}`);
    this.name = "ToolMissingError";
    this.tool = tool;
    this.checked = unique;
  }
}

export class ToolExecError extends Error {
  tool: string;
  detail: string;

  constructor(tool: string, detail: string) {
    super(`${tool} non eseguibile: ${detail}`);
    this.name = "ToolExecError";
    this.tool = tool;
    this.detail = detail;
  }
}

export function toolNameFromCommand(command: string): string {
  const base = path.basename(command).toLowerCase().replace(/\.exe$/i, "");
  if (base.includes("yt-dlp") || base.includes("yt_dlp") || base === "python" || base === "python3") return "yt-dlp";
  if (base === "ffmpeg") return "ffmpeg";
  if (base === "ffprobe") return "ffprobe";
  if (base === "deno") return "deno";
  return base || "strumento audio";
}

export function isToolExecFailure(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    lower.includes("error while loading shared libraries")
    || lower.includes("failed to map segment")
    || lower.includes("permission denied")
    || lower.includes("eacces")
    || lower.includes("enoexec")
    || /\bspawn\b/.test(lower)
  );
}

function runtimeCandidates(): string[] {
  return [
    process.env.YT_MP3_RUNTIME_DIR,
    path.join(process.cwd(), ".runtime"),
    path.join(os.tmpdir(), "yt-mp3-runtime"),
  ].filter((value): value is string => Boolean(value));
}

export function candidateBinaryNames(name: string): string[] {
  const trimmed = name.trim();
  if (!trimmed) return [];
  if (trimmed.toLowerCase().endsWith(".exe")) {
    return [trimmed, trimmed.slice(0, -4)];
  }
  // Always consider the Windows filename. Next/Turbopack inlines process.platform
  // at Linux build time, so a win32 check would compile out of desktop packages.
  return [`${trimmed}.exe`, trimmed];
}

async function resolveRuntimeDir(): Promise<string> {
  for (const dir of runtimeCandidates()) {
    if (await hasBundledTools(dir)) return dir;
  }
  for (const dir of runtimeCandidates()) {
    if (await canWrite(dir)) return dir;
  }
  throw new Error("yt-dlp runtime directory is not writable");
}

async function hasBundledTools(dir: string): Promise<boolean> {
  return Boolean(await findInDir(dir, "yt-dlp") || await findInDir(dir, "ffmpeg"));
}

async function canWrite(dir: string): Promise<boolean> {
  try {
    await mkdir(dir, { recursive: true });
    const probe = path.join(dir, ".write-test");
    const { writeFile, rm } = await import("node:fs/promises");
    await writeFile(probe, "ok");
    await rm(probe, { force: true });
    return true;
  } catch {
    return false;
  }
}

let RUNTIME_DIR = path.join(/* turbopackIgnore: true */ process.cwd(), ".runtime");

let cached: RuntimeTools | null = null;
let pending: Promise<RuntimeTools> | null = null;

export function resetRuntimeCache(): void {
  cached = null;
  pending = null;
}

export async function ensureRuntime(): Promise<RuntimeTools> {
  if (cached) return cached;
  if (!pending) {
    pending = resolveRuntime().then((tools) => {
      cached = tools;
      void writeToolsLog(`ready yt-dlp=${tools.ytDlp} ffmpeg=${tools.ffmpeg} ffprobe=${tools.ffprobe} js=${tools.jsRuntimeArg}`);
      return tools;
    }).catch(async (error) => {
      const message = error instanceof Error ? error.message : String(error);
      await writeToolsLog(`resolve failed: ${message}`);
      throw error;
    }).finally(() => {
      pending = null;
    });
  }
  return pending;
}

async function resolveRuntime(): Promise<RuntimeTools> {
  const extraPath = [
    path.join(os.homedir(), ".local", "bin"),
    path.join(os.homedir(), ".deno", "bin"),
    "/usr/local/bin",
    "/usr/bin",
  ].join(path.delimiter);
  process.env.PATH = `${extraPath}${path.delimiter}${process.env.PATH || ""}`;
  RUNTIME_DIR = await resolveRuntimeDir();
  await mkdir(RUNTIME_DIR, { recursive: true });
  await writeToolsLog(
    `resolving runtimeDir=${RUNTIME_DIR} preferBundled=${preferBundledTools()} envRuntime=${process.env.YT_MP3_RUNTIME_DIR || ""}`,
  );

  const ffmpeg = await findOrInstall("ffmpeg", process.env.FFMPEG_PATH, installFfmpeg);
  const ffprobe = (await findExplicit(process.env.FFPROBE_PATH))
    || (await findInRuntimeDirs("ffprobe"))
    || (await findBeside(ffmpeg, "ffprobe"));
  if (!ffprobe) {
    throw new ToolMissingError("ffprobe", checkedPaths("ffprobe", process.env.FFPROBE_PATH, ffmpeg));
  }

  const yt = await findYtDlp();
  const jsRuntimeArg = await findJsRuntime();

  return {
    ytDlp: yt.command,
    ytDlpPrefixArgs: yt.prefixArgs,
    ffmpeg,
    ffprobe,
    jsRuntimeArg,
  };
}

function preferBundledTools(): boolean {
  return process.env.YT_MP3_PREFER_BUNDLED === "1";
}

async function findYtDlp(): Promise<{ command: string; prefixArgs: string[] }> {
  const fromEnv = await findExplicit(process.env.YTDLP_PATH);
  if (fromEnv) return { command: fromEnv, prefixArgs: [] };

  const localBinary = (await findInRuntimeDirs("yt-dlp")) || path.join(/* turbopackIgnore: true */ RUNTIME_DIR, "yt-dlp");
  if (await isRunnable(localBinary)) {
    return { command: localBinary, prefixArgs: [] };
  }
  const localExe = (await findInRuntimeDirs("yt-dlp.exe"));
  if (localExe) return { command: localExe, prefixArgs: [] };

  if (!preferBundledTools()) {
    const onPath = await findExecutable("yt-dlp");
    if (onPath) return { command: onPath, prefixArgs: [] };
  }

  if (!preferBundledTools()) {
    const python = (await findExecutable("python3")) || (await findExecutable("python"));
    if (python && (await pythonHasYtDlp(python))) {
      return { command: python, prefixArgs: ["-m", "yt_dlp"] };
    }
  }

  if (preferBundledTools() || process.platform !== "linux") {
    throw new ToolMissingError("yt-dlp", checkedPaths("yt-dlp", process.env.YTDLP_PATH));
  }

  const asset = process.arch === "arm64" ? "yt-dlp_linux_aarch64" : "yt-dlp_linux";
  await downloadFile(
    `https://github.com/yt-dlp/yt-dlp/releases/latest/download/${asset}`,
    localBinary,
  );
  await chmod(localBinary, 0o755);
  return { command: localBinary, prefixArgs: [] };
}

async function installFfmpeg(): Promise<string> {
  if (preferBundledTools() || process.platform !== "linux") {
    throw new ToolMissingError("ffmpeg", checkedPaths("ffmpeg", process.env.FFMPEG_PATH));
  }
  const arch = process.arch === "arm64" ? "arm64" : "amd64";
  const archive = path.join(/* turbopackIgnore: true */ RUNTIME_DIR, `ffmpeg-${arch}.tar.xz`);
  await downloadFile(
    `https://johnvansickle.com/ffmpeg/releases/ffmpeg-release-${arch}-static.tar.xz`,
    archive,
  );
  const extractDir = path.join(/* turbopackIgnore: true */ RUNTIME_DIR, "ffmpeg-extract");
  await rm(extractDir, { recursive: true, force: true });
  await mkdir(extractDir, { recursive: true });
  await run("tar", ["-xJf", archive, "-C", extractDir]);
  const found = await findFile(extractDir, "ffmpeg");
  const probe = await findFile(extractDir, "ffprobe");
  if (!found || !probe) throw new Error("ffmpeg archive incomplete");
  const ffmpegTarget = path.join(/* turbopackIgnore: true */ RUNTIME_DIR, "ffmpeg");
  const probeTarget = path.join(/* turbopackIgnore: true */ RUNTIME_DIR, "ffprobe");
  await rename(found, ffmpegTarget);
  await rename(probe, probeTarget);
  await chmod(ffmpegTarget, 0o755);
  await chmod(probeTarget, 0o755);
  await rm(archive, { force: true });
  await rm(extractDir, { recursive: true, force: true });
  return ffmpegTarget;
}

async function findJsRuntime(): Promise<string> {
  const fromEnv = await findExplicit(process.env.DENO_PATH);
  if (fromEnv) return `deno:${fromEnv}`;

  const localDeno = (await findInRuntimeDirs("deno")) || path.join(/* turbopackIgnore: true */ RUNTIME_DIR, "deno");
  if (await isRunnable(localDeno)) return `deno:${localDeno}`;

  if (!preferBundledTools()) {
    const deno = (await findExecutable(process.env.DENO_PATH || "deno"))
      || (await findExecutable(path.join(os.homedir(), ".deno", "bin", "deno")));
    if (deno) return `deno:${deno}`;
  }

  if (!preferBundledTools() && process.platform === "linux") {
    try {
      await installDeno(localDeno);
      return `deno:${localDeno}`;
    } catch {
      // Node is an accepted fallback when Deno cannot be installed.
    }
  }

  const node = (await findExplicit(process.env.NODE_PATH_FOR_YTDLP))
    || (await findExecutable(process.env.NODE_PATH_FOR_YTDLP || "node"));
  if (node) return `node:${node}`;

  throw new ToolMissingError("deno", checkedPaths("deno", process.env.DENO_PATH));
}

async function installDeno(target: string): Promise<void> {
  const arch = process.arch === "arm64" ? "aarch64" : "x86_64";
  const zipPath = path.join(/* turbopackIgnore: true */ RUNTIME_DIR, "deno.zip");
  await downloadFile(
    `https://github.com/denoland/deno/releases/latest/download/deno-${arch}-unknown-linux-gnu.zip`,
    zipPath,
  );
  const extractDir = path.join(/* turbopackIgnore: true */ RUNTIME_DIR, "deno-extract");
  await rm(extractDir, { recursive: true, force: true });
  await mkdir(extractDir, { recursive: true });
  await run("unzip", ["-o", zipPath, "-d", extractDir]);
  const extracted = path.join(extractDir, "deno");
  await rename(extracted, target);
  await chmod(target, 0o755);
  await rm(zipPath, { force: true });
  await rm(extractDir, { recursive: true, force: true });
}

async function findOrInstall(
  name: string,
  envPath: string | undefined,
  install: () => Promise<string>,
): Promise<string> {
  const fromEnv = await findExplicit(envPath);
  if (fromEnv) return fromEnv;
  const local = await findInRuntimeDirs(name);
  if (local) return local;
  if (!preferBundledTools()) {
    const onPath = await findExecutable(name);
    if (onPath) return onPath;
  }
  return install();
}

async function findExplicit(command: string | undefined): Promise<string | null> {
  if (!command) return null;
  if (await isRunnable(command)) return command;
  if (!command.toLowerCase().endsWith(".exe") && (await isRunnable(`${command}.exe`))) {
    return `${command}.exe`;
  }
  return null;
}

async function findExecutable(command: string): Promise<string | null> {
  if (!command) return null;
  if (command.includes(path.sep) || command.includes("/")) {
    return findExplicit(command);
  }
  const paths = (process.env.PATH || "").split(path.delimiter);
  for (const dir of paths) {
    for (const filename of candidateBinaryNames(command)) {
      const candidate = path.join(dir, filename);
      if (await isRunnable(candidate)) return candidate;
    }
    for (const ext of [".cmd", ".bat"]) {
      const candidate = path.join(dir, command + ext);
      if (await isRunnable(candidate)) return candidate;
    }
  }
  return null;
}

async function findInRuntimeDirs(name: string): Promise<string | null> {
  for (const dir of runtimeCandidates()) {
    const found = await findInDir(dir, name);
    if (found) return found;
  }
  return null;
}

async function findInDir(dir: string, name: string): Promise<string | null> {
  for (const filename of candidateBinaryNames(name)) {
    const candidate = path.join(/* turbopackIgnore: true */ dir, filename);
    if (await isRunnable(candidate)) return candidate;
  }
  return null;
}

async function findBeside(file: string, name: string): Promise<string | null> {
  return findInDir(path.dirname(file), name);
}

function checkedPaths(name: string, envPath?: string, beside?: string): string[] {
  const checked: string[] = [];
  if (envPath) {
    checked.push(envPath);
    if (!envPath.toLowerCase().endsWith(".exe")) checked.push(`${envPath}.exe`);
  }
  for (const dir of runtimeCandidates()) {
    for (const filename of candidateBinaryNames(name)) {
      checked.push(path.join(dir, filename));
    }
  }
  if (beside) {
    for (const filename of candidateBinaryNames(name)) {
      checked.push(path.join(path.dirname(beside), filename));
    }
  }
  return checked;
}

async function isRunnable(file: string): Promise<boolean> {
  try {
    const info = await stat(file);
    if (!info.isFile()) return false;
    try {
      await access(file, constants.X_OK);
      return true;
    } catch {
      if (process.platform === "win32") {
        await access(file, constants.F_OK);
        return true;
      }
      try {
        await chmod(file, 0o755);
        await access(file, constants.X_OK);
        return true;
      } catch {
        return false;
      }
    }
  } catch {
    return false;
  }
}

async function pythonHasYtDlp(python: string): Promise<boolean> {
  try {
    await run(python, ["-m", "yt_dlp", "--version"]);
    return true;
  } catch {
    return false;
  }
}

async function downloadFile(url: string, destination: string): Promise<void> {
  const response = await fetch(url, { redirect: "follow" });
  if (!response.ok || !response.body) {
    throw new Error(`download failed: ${response.status}`);
  }
  const temp = `${destination}.part`;
  await pipeline(Readable.fromWeb(response.body as never), createWriteStream(temp));
  await rename(temp, destination);
}

async function findFile(root: string, filename: string): Promise<string | null> {
  const { readdir } = await import("node:fs/promises");
  const entries = await readdir(root, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) {
      const nested = await findFile(full, filename);
      if (nested) return nested;
    } else if (candidateBinaryNames(filename).includes(entry.name)) {
      const info = await stat(full);
      if (info.isFile()) return full;
    }
  }
  return null;
}

export async function writeToolsLog(line: string): Promise<void> {
  const dir = process.env.SAKSO_USER_DATA || process.env.YT_MP3_LOG_DIR;
  if (!dir) return;
  try {
    await mkdir(dir, { recursive: true });
    await appendFile(path.join(dir, "sakso-tools.log"), `${new Date().toISOString()} ${line}\n`);
  } catch {
    // Diagnostics must never block conversion.
  }
}

export function resolveToolTmpDir(): string | null {
  const configured = process.env.SAKSO_TOOL_TMPDIR?.trim();
  if (configured && isExecCapableDir(configured)) return configured;

  const fallback = path.join(
    process.env.YT_MP3_RUNTIME_DIR?.trim() || path.join(process.cwd(), ".runtime"),
    "tmp",
  );
  if ((isNoexecDir(os.tmpdir()) || (configured && isNoexecDir(configured))) && isExecCapableDir(fallback)) {
    return fallback;
  }
  return null;
}

function isExecCapableDir(dir: string): boolean {
  return ensureWritableDir(dir) && !isNoexecDir(dir);
}

function ensureWritableDir(dir: string): boolean {
  try {
    mkdirSync(dir, { recursive: true });
    return true;
  } catch {
    return false;
  }
}

export function isNoexecDir(dir: string): boolean {
  if (process.platform !== "linux") return false;
  try {
    const resolved = path.resolve(dir);
    const mounts = readFileSync("/proc/mounts", "utf8").split("\n");
    let bestMount = "";
    let bestOptions = "";
    for (const line of mounts) {
      const parts = line.split(" ");
      const mountPoint = parts[1];
      const options = parts[3];
      if (!mountPoint || !options) continue;
      const decoded = mountPoint.replace(/\\040/g, " ");
      if (resolved === decoded || resolved.startsWith(decoded.endsWith("/") ? decoded : `${decoded}/`) || decoded === "/") {
        if (decoded.length >= bestMount.length) {
          bestMount = decoded;
          bestOptions = options;
        }
      }
    }
    return bestOptions.split(",").includes("noexec");
  } catch {
    return false;
  }
}

function childEnv(command: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: `${path.dirname(command)}${path.delimiter}${process.env.PATH || ""}`,
  };
  const toolTmp = resolveToolTmpDir();
  if (toolTmp) {
    env.TMPDIR = toolTmp;
    env.TEMP = toolTmp;
    env.TMP = toolTmp;
  }
  return env;
}

function rejectToolFailure(command: string, detail: string, reject: (error: Error) => void): void {
  const tool = toolNameFromCommand(command);
  if (isToolExecFailure(detail) || detail.toLowerCase().includes("eacces") || detail.toLowerCase().includes("enoent")) {
    console.error(`[sakso] ${tool} failed to execute: ${detail}`);
    reject(new ToolExecError(tool, detail));
    return;
  }
  reject(new Error(detail));
}

export function run(
  command: string,
  args: string[],
  options: { timeoutMs?: number; cwd?: string; onStdout?: (chunk: string) => void; onStderr?: (chunk: string) => void } = {},
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      shell: false,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: childEnv(command),
    });

    let stdout = "";
    let stderr = "";
    const timer = options.timeoutMs
      ? setTimeout(() => {
          child.kill("SIGKILL");
          reject(new Error("timeout"));
        }, options.timeoutMs)
      : null;

    child.stdout.on("data", (chunk: Buffer) => {
      const text = chunk.toString("utf8");
      stdout += text;
      options.onStdout?.(text);
    });
    child.stderr.on("data", (chunk: Buffer) => {
      const text = chunk.toString("utf8");
      stderr += text;
      options.onStderr?.(text);
    });
    child.on("error", (error) => {
      if (timer) clearTimeout(timer);
      const detail = error instanceof Error ? error.message : String(error);
      rejectToolFailure(command, detail, reject);
    });
    child.on("close", (code) => {
      if (timer) clearTimeout(timer);
      if (code === 0) resolve({ stdout, stderr });
      else rejectToolFailure(command, stderr.trim() || stdout.trim() || `exit ${code}`, reject);
    });
  });
}
