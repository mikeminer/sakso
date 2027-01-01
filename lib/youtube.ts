// SPDX-License-Identifier: AGPL-3.0-only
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

export type AudioFormat = "mp3" | "flac" | "wav";
export type WavChoiceFormat = "wav16" | "wav24";
export type AudioChoiceFormat = AudioFormat | WavChoiceFormat;

export const MAX_BATCH_LINKS = 50;

export function isWavChoice(format: string): format is "wav" | WavChoiceFormat {
  return format === "wav" || format === "wav16" || format === "wav24";
}

export function audioFileExtension(format: AudioChoiceFormat): AudioFormat {
  if (format === "flac") return "flac";
  if (format === "mp3") return "mp3";
  return "wav";
}

export function wavFilenameSuffix(format: WavChoiceFormat): string {
  return format === "wav24" ? "(24-bit 48kHz)" : "(16-bit 44.1kHz)";
}

export function wavPostprocessorArgs(format: WavChoiceFormat): string {
  return format === "wav24"
    ? "ExtractAudio:-acodec pcm_s24le -ar 48000"
    : "ExtractAudio:-acodec pcm_s16le -ar 44100";
}

export function sanitizeFilename(title: string, format: AudioFormat = "mp3", suffix = ""): string {
  const cleaned = title
    .normalize("NFKC")
    .replace(/\.(mp3|flac|wav)$/i, "")
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120)
    .replace(/[. ]+$/g, "");
  const base = cleaned || "audio-youtube";
  const extra = suffix.trim();
  return extra ? `${base} ${extra}.${format}` : `${base}.${format}`;
}

export function filenameForChoice(title: string, choice: AudioChoice): string {
  const extension = audioFileExtension(choice.format);
  if (choice.format === "wav16" || choice.format === "wav24") {
    return sanitizeFilename(title, extension, wavFilenameSuffix(choice.format));
  }
  return sanitizeFilename(title, extension);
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
  | { format: "flac"; bitrate: null }
  | { format: "wav16"; bitrate: null }
  | { format: "wav24"; bitrate: null };

export function parseAudioChoice(formatValue: unknown, bitrateValue: unknown): AudioChoice | null {
  if (formatValue === "flac") return { format: "flac", bitrate: null };
  if (formatValue === "wav" || formatValue === "wav16") return { format: "wav16", bitrate: null };
  if (formatValue === "wav24") return { format: "wav24", bitrate: null };
  if (formatValue != null && formatValue !== "mp3") return null;
  const bitrate = parseBitrate(bitrateValue);
  if (!bitrate) return null;
  return { format: "mp3", bitrate };
}

export function audioContentType(format: AudioChoiceFormat): string {
  if (format === "flac") return "audio/flac";
  if (isWavChoice(format)) return "audio/wav";
  return "audio/mpeg";
}

export type ParsedBatchLine =
  | { kind: "ok"; lineNumber: number; raw: string; parsed: ParsedYoutubeUrl }
  | { kind: "invalid"; lineNumber: number; raw: string };

export type ParsedYoutubeBatch = {
  items: ParsedYoutubeUrl[];
  invalid: { lineNumber: number; raw: string }[];
  duplicatesRemoved: number;
  overLimit: boolean;
};

export function parseYoutubeBatch(input: string, maxLinks = MAX_BATCH_LINKS): ParsedYoutubeBatch {
  const lines = input.split(/\r?\n/);
  const items: ParsedYoutubeUrl[] = [];
  const invalid: { lineNumber: number; raw: string }[] = [];
  const seen = new Set<string>();
  let duplicatesRemoved = 0;

  for (let index = 0; index < lines.length; index += 1) {
    const raw = lines[index] ?? "";
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const parsed = parseYoutubeUrl(trimmed);
    if (!parsed) {
      invalid.push({ lineNumber: index + 1, raw: trimmed });
      continue;
    }
    if (seen.has(parsed.videoId)) {
      duplicatesRemoved += 1;
      continue;
    }
    seen.add(parsed.videoId);
    items.push(parsed);
  }

  return {
    items: items.slice(0, maxLinks),
    invalid,
    duplicatesRemoved,
    overLimit: items.length > maxLinks,
  };
}
