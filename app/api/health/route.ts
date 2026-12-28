import { jsonResponse } from "@/lib/api-response";
import { desktopLog, ensureRuntime, run } from "@/lib/runtime";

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
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    desktopLog(`health check failed: ${detail}`);
    return jsonResponse({
      ok: false,
      error: "Strumenti audio non disponibili.",
      ...(process.env.SAKSO_DESKTOP === "1" ? { detail } : {}),
    }, 503);
  }
}
