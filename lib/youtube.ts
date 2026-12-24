const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

const ALLOWED_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtu.be",
  "www.youtu.be",
]);

const THUMBNAIL_HOSTS = new Set([
  "i.ytimg.com",
  "i9.ytimg.com",
  "img.youtube.com",
]);

export type ParsedYoutubeUrl = {
  videoId: string;
  canonicalUrl: string;
};

export function parseYoutubeUrl(input: string): ParsedYoutubeUrl | null {
  const raw = input.trim();
  if (!raw || raw.length > 500) return null;

  let url: URL;
  try {
    url = new URL(raw.includes("://") ? raw : `https://${raw}`);
  } catch {
    return null;
  }

  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password) return null;

  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!ALLOWED_HOSTS.has(host)) return null;

  const videoId = extractVideoId(host, url);
  if (!videoId) return null;

  return {
    videoId,
    canonicalUrl: `https://www.youtube.com/watch?v=${videoId}`,
  };
}

function extractVideoId(host: string, url: URL): string | null {
  if (host === "youtu.be" || host === "www.youtu.be") {
    const id = url.pathname.split("/").filter(Boolean)[0] ?? "";
    return VIDEO_ID.test(id) ? id : null;
  }

  const parts = url.pathname.split("/").filter(Boolean);
  if (parts[0] === "shorts" || parts[0] === "embed" || parts[0] === "live" || parts[0] === "v") {
    const id = parts[1] ?? "";
    return VIDEO_ID.test(id) ? id : null;
  }

  const fromQuery = url.searchParams.get("v") ?? "";
  if (VIDEO_ID.test(fromQuery)) return fromQuery;

  return null;
}

export function isAllowedThumbnail(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") return false;
    return THUMBNAIL_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function formatDuration(totalSeconds: number | null | undefined): string | null {
  if (totalSeconds == null || !Number.isFinite(totalSeconds) || totalSeconds < 0) return null;
  const seconds = Math.round(totalSeconds);
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
  }
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

export type AudioFormat = "mp3" | "flac";

export function sanitizeFilename(title: string, format: AudioFormat = "mp3"): string {
  const cleaned = title
    .normalize("NFKC")
    .replace(/\.(mp3|flac)$/i, "")
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120)
    .replace(/[. ]+$/g, "");
  const base = cleaned || "audio-youtube";
  return `${base}.${format}`;
}

export function contentDisposition(filename: string): string {
  const ascii = filename.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_") || "audio-youtube";
  const encoded = encodeURIComponent(filename).replace(/['()]/g, (char) =>
    `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

export const MAX_DURATION_SECONDS = 60 * 60;
export const ALLOWED_BITRATES = [320, 256] as const;
export type Bitrate = (typeof ALLOWED_BITRATES)[number];

export function parseBitrate(value: unknown): Bitrate | null {
  const numeric = typeof value === "string" ? Number(value) : value;
  if (numeric === 320 || numeric === 256) return numeric;
  return null;
}

export type AudioChoice =
  | { format: "mp3"; bitrate: Bitrate }
  | { format: "flac"; bitrate: null };

export function parseAudioChoice(formatValue: unknown, bitrateValue: unknown): AudioChoice | null {
  if (formatValue === "flac") return { format: "flac", bitrate: null };
  if (formatValue != null && formatValue !== "mp3") return null;
  const bitrate = parseBitrate(bitrateValue);
  if (!bitrate) return null;
  return { format: "mp3", bitrate };
}

export function audioContentType(format: AudioFormat): string {
  return format === "flac" ? "audio/flac" : "audio/mpeg";
}
