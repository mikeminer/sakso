export class AppError extends Error {
  status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export function italianError(error: unknown): { message: string; status: number } {
  if (error instanceof AppError) {
    return { message: error.message, status: error.status };
  }
  if (error instanceof SyntaxError) {
    return { message: "Incolla un link YouTube valido.", status: 400 };
  }

  const text = error instanceof Error ? error.message : String(error);
  const lower = text.toLowerCase();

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
