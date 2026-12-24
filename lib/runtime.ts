import { spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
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

function runtimeCandidates(): string[] {
  return [
    process.env.YT_MP3_RUNTIME_DIR,
    path.join(process.cwd(), ".runtime"),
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
  throw new Error("yt-dlp runtime directory is not writable");
}

async function hasBundledTools(dir: string): Promise<boolean> {
  return (await isExecutable(path.join(dir, binaryName("yt-dlp"))))
    || (await isExecutable(path.join(dir, binaryName("ffmpeg"))));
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
      return tools;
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

  const ffmpeg = await findOrInstall("ffmpeg", process.env.FFMPEG_PATH, installFfmpeg);
  const ffprobe = (await findExecutable(process.env.FFPROBE_PATH || "ffprobe"))
    || (await findInRuntimeDirs("ffprobe"))
    || path.join(path.dirname(ffmpeg), process.platform === "win32" ? "ffprobe.exe" : "ffprobe");
  if (!(await isExecutable(ffprobe))) {
    throw new Error("ffprobe non è installato");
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
  const fromEnv = process.env.YTDLP_PATH;
  if (fromEnv && (await isExecutable(fromEnv))) {
    return { command: fromEnv, prefixArgs: [] };
  }

  const localBinary = (await findInRuntimeDirs("yt-dlp")) || path.join(/* turbopackIgnore: true */ RUNTIME_DIR, binaryName("yt-dlp"));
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

  if (preferBundledTools() || process.platform !== "linux") {
    throw new Error("yt-dlp non è installato");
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
    throw new Error("ffmpeg non è installato");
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
  const localDeno = (await findInRuntimeDirs("deno")) || path.join(/* turbopackIgnore: true */ RUNTIME_DIR, binaryName("deno"));
  if (await isExecutable(localDeno)) return `deno:${localDeno}`;

  if (!preferBundledTools()) {
    const deno = (await findExecutable(process.env.DENO_PATH || "deno"))
      || (await findExecutable(path.join(os.homedir(), ".deno", "bin", binaryName("deno"))));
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

  const node = await findExecutable(process.env.NODE_PATH_FOR_YTDLP || "node");
  if (node) return `node:${node}`;

  throw new Error("Nessun runtime JavaScript disponibile per YouTube");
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
  if (envPath && (await isExecutable(envPath))) return envPath;
  const local = (await findInRuntimeDirs(name)) || path.join(/* turbopackIgnore: true */ RUNTIME_DIR, binaryName(name));
  if (await isExecutable(local)) return local;
  if (!preferBundledTools()) {
    const onPath = await findExecutable(name);
    if (onPath) return onPath;
  }
  return install();
}

async function findExecutable(command: string): Promise<string | null> {
  if (!command) return null;
  if (command.includes(path.sep)) {
    return (await isExecutable(command)) ? command : null;
  }
  const paths = (process.env.PATH || "").split(path.delimiter);
  const extensions = process.platform === "win32" ? [".exe", ".cmd", ""] : [""];
  for (const dir of paths) {
    for (const ext of extensions) {
      const candidate = path.join(dir, command + ext);
      if (await isExecutable(candidate)) return candidate;
    }
  }
  return null;
}

async function findInRuntimeDirs(name: string): Promise<string | null> {
  for (const dir of runtimeCandidates()) {
    const candidate = path.join(/* turbopackIgnore: true */ dir, binaryName(name));
    if (await isExecutable(candidate)) return candidate;
  }
  return null;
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

function binaryName(name: string): string {
  return process.platform === "win32" ? `${name}.exe` : name;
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
      reject(error);
    });
    child.on("close", (code) => {
      if (timer) clearTimeout(timer);
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(stderr.trim() || stdout.trim() || `exit ${code}`));
    });
  });
}
