// SPDX-License-Identifier: AGPL-3.0-only
import assert from "node:assert/strict";
import { mkdtemp, writeFile, chmod } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { italianError } from "../lib/errors.ts";
import {
  candidateBinaryNames,
  ensureRuntime,
  isToolExecFailure,
  resetRuntimeCache,
  resolveToolTmpDir,
  run,
  ToolExecError,
  ToolMissingError,
  toolNameFromCommand,
} from "../lib/runtime.ts";

test("candidate binary names always include the Windows executable", () => {
  assert.deepEqual(candidateBinaryNames("yt-dlp"), ["yt-dlp.exe", "yt-dlp"]);
  assert.deepEqual(candidateBinaryNames("ffmpeg.exe"), ["ffmpeg.exe", "ffmpeg"]);
});

test("desktop runtime finds Windows-style tool names even if the process is not win32", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "sakso-runtime-"));
  for (const name of ["yt-dlp.exe", "ffmpeg.exe", "ffprobe.exe", "deno.exe"]) {
    const file = path.join(dir, name);
    await writeFile(file, "tool");
    await chmod(file, 0o755);
  }

  const previous = {
    runtime: process.env.YT_MP3_RUNTIME_DIR,
    bundled: process.env.YT_MP3_PREFER_BUNDLED,
    desktop: process.env.SAKSO_DESKTOP,
    ytdlp: process.env.YTDLP_PATH,
    ffmpeg: process.env.FFMPEG_PATH,
    ffprobe: process.env.FFPROBE_PATH,
    deno: process.env.DENO_PATH,
  };

  process.env.YT_MP3_RUNTIME_DIR = dir;
  process.env.YT_MP3_PREFER_BUNDLED = "1";
  process.env.SAKSO_DESKTOP = "1";
  delete process.env.YTDLP_PATH;
  delete process.env.FFMPEG_PATH;
  delete process.env.FFPROBE_PATH;
  delete process.env.DENO_PATH;
  resetRuntimeCache();

  try {
    const tools = await ensureRuntime();
    assert.equal(path.basename(tools.ytDlp), "yt-dlp.exe");
    assert.equal(path.basename(tools.ffmpeg), "ffmpeg.exe");
    assert.equal(path.basename(tools.ffprobe), "ffprobe.exe");
    assert.equal(tools.jsRuntimeArg, `deno:${path.join(dir, "deno.exe")}`);
  } finally {
    restoreEnv(previous);
    resetRuntimeCache();
  }
});

test("missing desktop tools report the checked paths", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "sakso-missing-"));
  const previous = {
    runtime: process.env.YT_MP3_RUNTIME_DIR,
    bundled: process.env.YT_MP3_PREFER_BUNDLED,
    desktop: process.env.SAKSO_DESKTOP,
    ytdlp: process.env.YTDLP_PATH,
    ffmpeg: process.env.FFMPEG_PATH,
    ffprobe: process.env.FFPROBE_PATH,
    deno: process.env.DENO_PATH,
  };
  process.env.YT_MP3_RUNTIME_DIR = dir;
  process.env.YT_MP3_PREFER_BUNDLED = "1";
  process.env.SAKSO_DESKTOP = "1";
  delete process.env.YTDLP_PATH;
  delete process.env.FFMPEG_PATH;
  delete process.env.FFPROBE_PATH;
  delete process.env.DENO_PATH;
  resetRuntimeCache();
  const previousCwd = process.cwd();
  process.chdir(dir);

  try {
    await assert.rejects(() => ensureRuntime(), (error: unknown) => {
      assert.ok(error instanceof ToolMissingError);
      assert.match(error.message, /mancante; percorsi controllati:/);
      assert.match(error.message, /yt-dlp|ffmpeg/);
      const mapped = italianError(error);
      assert.equal(mapped.status, 503);
      assert.match(mapped.message, /Strumenti audio non disponibili:/);
      assert.match(mapped.message, /percorsi controllati:/);
      return true;
    });
  } finally {
    process.chdir(previousCwd);
    restoreEnv(previous);
    resetRuntimeCache();
  }
});

test("tool execution failures name the tool in Italian", () => {
  const libraryError = new Error("yt-dlp: error while loading shared libraries: libz.so.1: failed to map segment from shared object");
  const mapped = italianError(libraryError);
  assert.equal(mapped.status, 503);
  assert.equal(mapped.message, "yt-dlp non può essere eseguito sul server.");

  const spawnError = italianError(new ToolExecError("ffmpeg", "spawn ffmpeg EACCES"));
  assert.equal(spawnError.status, 503);
  assert.equal(spawnError.message, "ffmpeg non può essere eseguito sul server.");

  const denied = italianError(new Error("ffmpeg: Permission denied"));
  assert.equal(denied.message, "ffmpeg non può essere eseguito sul server.");
});

test("detects tool names and execution failure text", () => {
  assert.equal(toolNameFromCommand("/opt/sakso/runtime/yt-dlp"), "yt-dlp");
  assert.equal(toolNameFromCommand("ffmpeg.exe"), "ffmpeg");
  assert.equal(isToolExecFailure("failed to map segment from shared object"), true);
  assert.equal(isToolExecFailure("Permission denied"), true);
  assert.equal(isToolExecFailure("Video unavailable"), false);
});

test("yt-dlp child processes can use an exec-capable temp dir", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "sakso-tool-tmp-"));
  const previous = process.env.SAKSO_TOOL_TMPDIR;
  process.env.SAKSO_TOOL_TMPDIR = dir;
  try {
    assert.equal(resolveToolTmpDir(), dir);
    const result = await run(process.execPath, ["-e", "process.stdout.write(process.env.TMPDIR || '')"]);
    assert.equal(result.stdout, dir);
  } finally {
    if (previous === undefined) delete process.env.SAKSO_TOOL_TMPDIR;
    else process.env.SAKSO_TOOL_TMPDIR = previous;
  }
});

function restoreEnv(previous: Record<string, string | undefined>) {
  for (const [key, value] of Object.entries({
    YT_MP3_RUNTIME_DIR: previous.runtime,
    YT_MP3_PREFER_BUNDLED: previous.bundled,
    SAKSO_DESKTOP: previous.desktop,
    YTDLP_PATH: previous.ytdlp,
    FFMPEG_PATH: previous.ffmpeg,
    FFPROBE_PATH: previous.ffprobe,
    DENO_PATH: previous.deno,
  })) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}
