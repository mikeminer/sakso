// SPDX-License-Identifier: AGPL-3.0-only
import path from "node:path";
import { ensureRuntime } from "../lib/runtime.ts";

process.env.YT_MP3_RUNTIME_DIR ||= path.join(process.cwd(), ".runtime");
process.env.YT_MP3_PREFER_BUNDLED = "1";

try {
  const tools = await ensureRuntime();
  console.log(`yt-dlp: ${tools.ytDlp}`);
  console.log(`ffmpeg: ${tools.ffmpeg}`);
  console.log(`js: ${tools.jsRuntimeArg}`);
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Runtime tools were not prepared during build: ${message}`);
  if (process.env.YT_MP3_REQUIRE_TOOLS === "1") process.exit(1);
}
