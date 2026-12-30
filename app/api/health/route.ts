// SPDX-License-Identifier: AGPL-3.0-only
import { jsonResponse } from "@/lib/api-response";
import { ensureRuntime, run, writeToolsLog } from "@/lib/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const tools = await ensureRuntime();
    const yt = await run(tools.ytDlp, [...tools.ytDlpPrefixArgs, "--version"], { timeoutMs: 15_000 });
    const ffmpeg = await run(tools.ffmpeg, ["-version"], { timeoutMs: 10_000 });
    return jsonResponse({
      ok: true,
      ytDlp: yt.stdout.trim().split("\n")[0],
      ffmpeg: ffmpeg.stdout.split("\n")[0],
      jsRuntime: tools.jsRuntimeArg.split(":")[0],
      paths: {
        ytDlp: tools.ytDlp,
        ffmpeg: tools.ffmpeg,
        ffprobe: tools.ffprobe,
        jsRuntime: tools.jsRuntimeArg,
        runtimeDir: process.env.YT_MP3_RUNTIME_DIR || null,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[sakso] health check failed: ${message}`);
    await writeToolsLog(`health failed: ${message}`);
    return jsonResponse({
      ok: false,
      error: process.env.SAKSO_DESKTOP === "1"
        ? `Strumenti audio non disponibili: ${message}`
        : "Strumenti audio non disponibili.",
      detail: message,
    }, 503);
  }
}
