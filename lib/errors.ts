// SPDX-License-Identifier: AGPL-3.0-only
export class AppError extends Error {
  status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

function namedAudioTool(text: string): string {
  const lower = text.toLowerCase();
  if (lower.includes("ffprobe")) return "ffprobe";
  if (lower.includes("ffmpeg")) return "ffmpeg";
  if (lower.includes("yt-dlp") || lower.includes("yt_dlp")) return "yt-dlp";
  if (lower.includes("deno")) return "deno";
  return "strumento audio";
}

function isToolExecFailure(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    lower.includes("error while loading shared libraries")
    || lower.includes("failed to map segment")
    || lower.includes("permission denied")
    || lower.includes("eacces")
    || lower.includes("enoexec")
    || /\bspawn\b/.test(lower)
    || lower.includes("non eseguibile:")
  );
}

function toolExecErrorTool(error: unknown): string | null {
  if (!error || typeof error !== "object") return null;
  const candidate = error as { name?: unknown; tool?: unknown };
  if (candidate.name !== "ToolExecError") return null;
  return typeof candidate.tool === "string" && candidate.tool.trim() ? candidate.tool.trim() : "strumento audio";
}

function toolExecMessage(tool: string): string {
  return `${tool} non può essere eseguito sul server.`;
}

export function italianError(error: unknown): { message: string; status: number } {
  if (error instanceof AppError) {
    return { message: error.message, status: error.status };
  }
  if (error instanceof SyntaxError) {
    return { message: "Incolla un link YouTube valido.", status: 400 };
  }

  const execTool = toolExecErrorTool(error);
  if (execTool) {
    return { message: toolExecMessage(execTool), status: 503 };
  }

  const text = error instanceof Error ? error.message : String(error);
  const lower = text.toLowerCase();

  if (isToolExecFailure(text)) {
    const tool = namedAudioTool(text);
    console.error(`[sakso] ${tool} failed to execute: ${text}`);
    return { message: toolExecMessage(tool), status: 503 };
  }

  if (lower.includes("confirm you're not a bot") || lower.includes("confirm you’re not a bot") || lower.includes("too many requests") || lower.includes("http error 429")) {
    return {
      message: "YouTube ha bloccato il download da questo server. Riprova più tardi.",
      status: 502,
    };
  }
  if (lower.includes("private video") || lower.includes("video privato")) {
    return { message: "Questo video è privato.", status: 404 };
  }
  if (lower.includes("video unavailable") || lower.includes("not available") || lower.includes("has been removed")) {
    return { message: "Questo video non è disponibile.", status: 404 };
  }
  if (lower.includes("sign in to confirm your age") || lower.includes("age-restricted") || lower.includes("confirm your age")) {
    return { message: "Questo video ha limiti di età e non può essere scaricato.", status: 403 };
  }
  if (lower.includes("live event") || lower.includes("is live")) {
    return { message: "Le dirette non possono essere convertite.", status: 400 };
  }
  if (
    lower.includes("ffmpeg") ||
    lower.includes("ffprobe") ||
    lower.includes("yt-dlp") ||
    lower.includes("download failed") ||
    lower.includes("runtime javascript") ||
    lower.includes("mancante") ||
    lower.includes("deno")
  ) {
    if (process.env.SAKSO_DESKTOP === "1") {
      return {
        message: `Strumenti audio non disponibili: ${text}`,
        status: 503,
      };
    }
    return { message: "Gli strumenti audio non sono disponibili sul server. Riprova tra poco.", status: 503 };
  }

  return { message: "Download non riuscito. Controlla il link e riprova.", status: 502 };
}
