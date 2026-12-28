import { spawn } from "node:child_process";
import { appendFileSync, createWriteStream, mkdirSync } from "node:fs";
import { access, chmod, mkdir, rename, rm } from "node:fs/promises";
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

export function desktopLog(message: string): void {
  const line = `[${new Date().toISOString()}] ${message}\n`;
  const logFile = process.env.SAKSO_LOG_FILE?.trim();
  if (logFile) {
    try {
      mkdirSync(path.dirname(logFile), { recursive: true });
      appendFileSync(logFile, line);
    } catch {
      // Diagnostics must never break a download.
    }
  }
  if (process.env.SAKSO_DESKTOP === "1") {
    console.error(line.trimEnd());
  }
}

function runtimeCandidates(): string[] {
  return [
    process.env.YT_MP3_RUNTIME_DIR,
    path.join(/* turbopackIgnore: true */ process.cwd(), ".runtime"),
    path.join(os.tmpdir(), "yt-mp3-runtime"),
  ].filter((value): value is string => Boolean(value));
}

async function resolveRuntimeDir(): Promise<string> {
  for (const dir of runtimeCandidates()) {
    if (await hasBundledTools(dir)) return dir;
  }
  for (const dir of runtimeCandidates()) {
    if (await canWrite(dir)) return dir;
  }
  throw new Error(`yt-dlp runtime directory is not writable (checked: ${runtimeCandidates().join(", ") || "none"})`);
}

async function hasBundledTools(dir: string): Promise<boolean> {
  return Boolean(await findBinaryInDir(dir, "yt-dlp") || await findBinaryInDir(dir, "ffmpeg"));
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

export async function ensureRuntime(): Promise<RuntimeTools> {
  if (cached) return cached;
  if (!pending) {
    pending = resolveRuntime().then((tools) => {
      cached = tools;
      desktopLog(
        `runtime ready yt-dlp=${tools.ytDlp} ffmpeg=${tools.ffmpeg} ffprobe=${tools.ffprobe} js=${tools.jsRuntimeArg} dir=${RUNTIME_DIR}`,
      );
      return tools;
    }).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      desktopLog(`runtime failed: ${message}; candidates=${runtimeCandidates().join(" | ")}`);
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
  desktopLog(`resolving tools platform=${process.platform} sep=${path.sep} runtimeDir=${RUNTIME_DIR} preferBundled=${preferBundledTools()}`);

  const ffmpeg = await findOrInstall("ffmpeg", process.env.FFMPEG_PATH, installFfmpeg);
  const ffprobe = (process.env.FFPROBE_PATH ? await resolveCommandPath(process.env.FFPROBE_PATH) : null)
    || (await findInRuntimeDirs("ffprobe"))
    || (await findBinaryInDir(path.dirname(ffmpeg), "ffprobe"))
    || (!preferBundledTools() ? await findExecutable("ffprobe") : null);
  if (!ffprobe) {
    throw new Error(`ffprobe non è installato (cercato in ${path.dirname(ffmpeg)} e ${runtimeCandidates().join(", ")})`);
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

function isLinuxHost(): boolean {
  // Next/Turbopack can inline process.platform from the build machine. A Windows
  // desktop server cross-built on Linux would then look like Linux, so also
  // require POSIX paths before attempting Linux-only tool downloads.
  return process.platform === "linux" && path.sep === "/";
}

async function findYtDlp(): Promise<{ command: string; prefixArgs: string[] }> {
  const fromEnv = process.env.YTDLP_PATH;
  if (fromEnv) {
    const resolved = await resolveCommandPath(fromEnv);
    if (resolved) return { command: resolved, prefixArgs: [] };
  }

  const localBinary = (await findInRuntimeDirs("yt-dlp"))
    || path.join(/* turbopackIgnore: true */ RUNTIME_DIR, preferredBinaryName("yt-dlp"));
  if (await isExecutable(localBinary)) {
    return { command: localBinary, prefixArgs: [] };
  }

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

  if (preferBundledTools() || !isLinuxHost()) {
    throw new Error(`yt-dlp non è installato (cercato: ${describeSearch("yt-dlp")})`);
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
  if (preferBundledTools() || !isLinuxHost()) {
    throw new Error(`ffmpeg non è installato (cercato: ${describeSearch("ffmpeg")})`);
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
  const localDeno = (await findInRuntimeDirs("deno"))
    || path.join(/* turbopackIgnore: true */ RUNTIME_DIR, preferredBinaryName("deno"));
  if (await isExecutable(localDeno)) return `deno:${localDeno}`;

  if (!preferBundledTools()) {
    const deno = (await findExecutable(process.env.DENO_PATH || "deno"))
      || (await findExecutable(path.join(os.homedir(), ".deno", "bin", preferredBinaryName("deno"))));
    if (deno) return `deno:${deno}`;
  }

  if (!preferBundledTools() && isLinuxHost()) {
    try {
      await installDeno(localDeno);
      return `deno:${localDeno}`;
    } catch {
      // Node is an accepted fallback when Deno cannot be installed.
    }
  }

  const node = await findExecutable(process.env.NODE_PATH_FOR_YTDLP || "node");
  if (node) return `node:${node}`;

  if (process.env.ELECTRON_RUN_AS_NODE === "1" && process.execPath) {
    return `node:${process.execPath}`;
  }

  throw new Error(`Nessun runtime JavaScript disponibile per YouTube (cercato: ${describeSearch("deno")})`);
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
  if (envPath) {
    const resolved = await resolveCommandPath(envPath);
    if (resolved) return resolved;
  }
  const local = (await findInRuntimeDirs(name))
    || path.join(/* turbopackIgnore: true */ RUNTIME_DIR, preferredBinaryName(name));
  if (await isExecutable(local)) return local;
  if (!preferBundledTools()) {
    const onPath = await findExecutable(name);
    if (onPath) return onPath;
  }
  return install();
}

async function findExecutable(command: string): Promise<string | null> {
  if (!command) return null;
  if (isExplicitPath(command)) {
    return resolveCommandPath(command);
  }
  const paths = (process.env.PATH || "").split(path.delimiter);
  for (const dir of paths) {
    if (!dir) continue;
    const found = await findBinaryInDir(dir, command);
    if (found) return found;
  }
  return null;
}

async function findInRuntimeDirs(name: string): Promise<string | null> {
  for (const dir of runtimeCandidates()) {
    const found = await findBinaryInDir(dir, name);
    if (found) return found;
  }
  return null;
}

async function findBinaryInDir(dir: string, name: string): Promise<string | null> {
  for (const fileName of binaryCandidates(name)) {
    const candidate = path.join(/* turbopackIgnore: true */ dir, fileName);
    if (await isExecutable(candidate)) return candidate;
  }
  return null;
}

async function resolveCommandPath(command: string): Promise<string | null> {
  if (await isExecutable(command)) return command;
  if (!command.toLowerCase().endsWith(".exe")) {
    const withExe = `${command}.exe`;
    if (await isExecutable(withExe)) return withExe;
  }
  return null;
}

function isExplicitPath(command: string): boolean {
  return command.includes("/") || command.includes("\\") || command.includes(path.sep);
}

async function isExecutable(file: string): Promise<boolean> {
  try {
    await access(file);
    return true;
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
  const { readdir, stat } = await import("node:fs/promises");
  const entries = await readdir(root, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) {
      const nested = await findFile(full, filename);
      if (nested) return nested;
    } else if (entry.name === filename) {
      const info = await stat(full);
      if (info.isFile()) return full;
    }
  }
  return null;
}

export function binaryCandidates(name: string): string[] {
  const trimmed = name.trim();
  if (!trimmed) return [];
  const lower = trimmed.toLowerCase();
  if (lower.endsWith(".exe") || lower.endsWith(".cmd") || lower.endsWith(".bat")) {
    return [trimmed];
  }
  // Always probe Windows and POSIX names. Desktop packages ship yt-dlp.exe /
  // ffmpeg.exe, and a Linux-hosted Next build must still find those files.
  return [`${trimmed}.exe`, `${trimmed}.cmd`, trimmed];
}

function preferredBinaryName(name: string): string {
  return binaryCandidates(name)[0] === `${name}.exe` && (process.platform === "win32" || path.sep === "\\")
    ? `${name}.exe`
    : name;
}

function describeSearch(name: string): string {
  const files = binaryCandidates(name).join("|");
  return runtimeCandidates().map((dir) => path.join(dir, `{${files}}`)).join(", ");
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
      env: {
        ...process.env,
        PATH: `${path.dirname(command)}${path.delimiter}${process.env.PATH || ""}`,
      },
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
      desktopLog(`spawn failed command=${command} error=${error instanceof Error ? error.message : String(error)}`);
      reject(error);
    });
    child.on("close", (code) => {
      if (timer) clearTimeout(timer);
      if (code === 0) resolve({ stdout, stderr });
      else {
        const detail = stderr.trim() || stdout.trim() || `exit ${code}`;
        desktopLog(`command failed command=${command} ${detail}`);
        reject(new Error(detail));
      }
    });
  });
}
