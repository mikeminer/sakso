import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { binaryCandidates, ensureRuntime } from "../lib/runtime.ts";

test("binaryCandidates always includes Windows and POSIX tool names", () => {
  assert.deepEqual(binaryCandidates("yt-dlp"), ["yt-dlp.exe", "yt-dlp.cmd", "yt-dlp"]);
  assert.deepEqual(binaryCandidates("ffmpeg"), ["ffmpeg.exe", "ffmpeg.cmd", "ffmpeg"]);
  assert.deepEqual(binaryCandidates("deno"), ["deno.exe", "deno.cmd", "deno"]);
});

test("binaryCandidates keeps an explicit Windows executable name", () => {
  assert.deepEqual(binaryCandidates("yt-dlp.exe"), ["yt-dlp.exe"]);
});

test("ensureRuntime finds Windows .exe tools even when the host is not Windows", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "sakso-runtime-"));
  for (const name of ["yt-dlp.exe", "ffmpeg.exe", "ffprobe.exe", "deno.exe"]) {
    await writeFile(path.join(dir, name), "tool");
  }
  process.env.YT_MP3_RUNTIME_DIR = dir;
  process.env.YT_MP3_PREFER_BUNDLED = "1";
  const tools = await ensureRuntime();
  assert.equal(tools.ytDlp, path.join(dir, "yt-dlp.exe"));
  assert.equal(tools.ffmpeg, path.join(dir, "ffmpeg.exe"));
  assert.equal(tools.ffprobe, path.join(dir, "ffprobe.exe"));
  assert.equal(tools.jsRuntimeArg, `deno:${path.join(dir, "deno.exe")}`);
});
