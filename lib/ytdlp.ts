// SPDX-License-Identifier: AGPL-3.0-only
import { mkdir, readdir, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AppError } from "./errors";
import { ensureRuntime, run } from "./runtime";
import {
  audioFileExtension,
  formatDuration,
  isAllowedThumbnail,
  isWavChoice,
  MAX_DURATION_SECONDS,
  wavPostprocessorArgs,
  type AudioChoice,
  type ParsedYoutubeUrl,
} from "./youtube";

export type VideoInfo = {
  id: string;
  title: string;
  channel: string;
  duration: number | null;
  durationLabel: string | null;
  thumbnail: string | null;
};

const INFO_TIMEOUT_MS = 25_000;
const DOWNLOAD_TIMEOUT_MS = 4 * 60_000;

export async function fetchVideoInfo(parsed: ParsedYoutubeUrl): Promise<VideoInfo> {
  const oembedPromise = fetchOembed(parsed);
  const ytPromise = fetchYtDlpInfo(parsed);

  const early = await Promise.race([
    ytPromise.then((info) => ({ kind: "yt" as const, info })).catch((error: unknown) => ({ kind: "yt-error" as const, error })),
    delay(2200).then(() => ({ kind: "wait" as const })),
  ]);

  if (early.kind === "yt") return early.info;

  const fallback = await oembedPromise;
  if (fallback) {
    void ytPromise.catch(() => undefined);
    return fallback;
  }

  if (early.kind === "yt-error") throw early.error;
  return ytPromise;
}

export async function downloadAudio(options: {
  parsed: ParsedYoutubeUrl;
  choice: AudioChoice;
  workDir: string;
  onProgress: (message: string) => void;
}): Promise<{ filePath: string; title: string; channel: string }> {
  const tools = await ensureRuntime();
  await mkdir(options.workDir, { recursive: true });

  options.onProgress("Recupero informazioni...");
  let info: VideoInfo;
  try {
    info = await fetchYtDlpInfo(options.parsed);
  } catch (error) {
    const message = error instanceof Error ? error.message.toLowerCase() : "";
    if (message.includes("not a bot") || message.includes("too many requests") || message.includes("http error 429")) {
      throw error;
    }
    const fallback = await fetchOembed(options.parsed);
    if (!fallback) throw error;
    info = fallback;
  }
  if (info.duration != null && info.duration > MAX_DURATION_SECONDS) {
    throw new AppError("Il video è troppo lungo. Il limite è 60 minuti.", 400);
  }
  if (info.duration === 0) {
    throw new AppError("Le dirette non possono essere convertite.", 400);
  }

  const converting = conversionMessage(options.choice);
  options.onProgress(converting);

  const outputTemplate = path.join(options.workDir, "audio.%(ext)s");
  const formatArgs = audioFormatArgs(options.choice);
  const embedThumbnail = !isWavChoice(options.choice.format);
  await run(
    tools.ytDlp,
    [
      ...tools.ytDlpPrefixArgs,
      ...commonYtDlpArgs(tools),
      "--no-playlist",
      "--newline",
      "-f",
      "bestaudio/best",
      "-x",
      ...formatArgs,
      "--embed-metadata",
      ...(embedThumbnail ? ["--embed-thumbnail", "--convert-thumbnails", "jpg"] : []),
      "-o",
      outputTemplate,
      options.parsed.canonicalUrl,
    ],
    {
      timeoutMs: DOWNLOAD_TIMEOUT_MS,
      onStdout: (chunk) => {
        const message = progressMessage(chunk, options.choice);
        if (message) options.onProgress(message);
      },
      onStderr: (chunk) => {
        const message = progressMessage(chunk, options.choice);
        if (message) options.onProgress(message);
      },
    },
  );

  const filePath = await findOutputAudio(options.workDir, audioFileExtension(options.choice.format));
  const infoStat = await stat(filePath);
  if (infoStat.size < 1000) {
    throw new AppError(conversionFailedMessage(options.choice), 500);
  }

  return { filePath, title: info.title, channel: info.channel };
}

function commonYtDlpArgs(tools: Awaited<ReturnType<typeof ensureRuntime>>): string[] {
  const args = [
    "--no-warnings",
    "--ffmpeg-location",
    path.dirname(tools.ffmpeg),
    "--js-runtimes",
    tools.jsRuntimeArg,
    "--socket-timeout",
    "20",
    "--retries",
    "1",
    "--extractor-retries",
    "1",
  ];

  const proxy = process.env.YTDLP_PROXY?.trim();
  if (proxy) args.push("--proxy", proxy);

  const cookies = process.env.YTDLP_COOKIES_FILE?.trim();
  if (cookies) args.push("--cookies", cookies);

  return args;
}

function normalizeInfo(videoId: string, data: Record<string, unknown>): VideoInfo {
  const title = stringField(data.title) || "Video YouTube";
  const channel = stringField(data.channel) || stringField(data.uploader) || stringField(data.artist) || "YouTube";
  const duration = numberField(data.duration);
  const thumbnail = pickThumbnail(data);
  return {
    id: videoId,
    title,
    channel,
    duration,
    durationLabel: formatDuration(duration),
    thumbnail,
  };
}

function pickThumbnail(data: Record<string, unknown>): string | null {
  const direct = stringField(data.thumbnail);
  if (direct && isAllowedThumbnail(direct)) return direct;
  const thumbs = Array.isArray(data.thumbnails) ? data.thumbnails : [];
  for (let index = thumbs.length - 1; index >= 0; index -= 1) {
    const item = thumbs[index];
    if (item && typeof item === "object" && "url" in item) {
      const url = stringField((item as { url?: unknown }).url);
      if (url && isAllowedThumbnail(url)) return url;
    }
  }
  return null;
}

async function fetchOembed(parsed: ParsedYoutubeUrl): Promise<VideoInfo | null> {
  const endpoint = new URL("https://www.youtube.com/oembed");
  endpoint.searchParams.set("url", parsed.canonicalUrl);
  endpoint.searchParams.set("format", "json");
  try {
    const response = await fetch(endpoint, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok) return null;
    const data = (await response.json()) as Record<string, unknown>;
    const thumbnail = stringField(data.thumbnail_url);
    return {
      id: parsed.videoId,
      title: stringField(data.title) || "Video YouTube",
      channel: stringField(data.author_name) || "YouTube",
      duration: null,
      durationLabel: null,
      thumbnail: thumbnail && isAllowedThumbnail(thumbnail) ? thumbnail : null,
    };
  } catch {
    return null;
  }
}

export function audioFormatArgs(choice: AudioChoice): string[] {
  if (choice.format === "flac") return ["--audio-format", "flac"];
  if (choice.format === "wav16" || choice.format === "wav24") {
    return [
      "--audio-format",
      "wav",
      "--postprocessor-args",
      wavPostprocessorArgs(choice.format),
    ];
  }
  return ["--audio-format", "mp3", "--audio-quality", `${choice.bitrate}K`];
}

function conversionMessage(choice: AudioChoice): string {
  if (choice.format === "flac") return "Conversione in FLAC...";
  if (choice.format === "wav16") return "Conversione in WAV 16 bit / 44,1 kHz...";
  if (choice.format === "wav24") return "Conversione in WAV 24 bit / 48 kHz...";
  return `Conversione in MP3 ${choice.bitrate} kbps...`;
}

function conversionFailedMessage(choice: AudioChoice): string {
  if (choice.format === "flac") return "Conversione FLAC non riuscita. Riprova.";
  if (isWavChoice(choice.format)) return "Conversione WAV non riuscita. Riprova.";
  return "Conversione MP3 non riuscita. Riprova.";
}

function progressMessage(chunk: string, choice: AudioChoice): string | null {
  const download = chunk.match(/\[download\]\s+(\d+(?:\.\d+)?)%/);
  if (download) return `Download audio ${download[1]}%...`;
  if (chunk.includes("[ExtractAudio]") || chunk.includes("[download] Destination")) {
    return conversionMessage(choice);
  }
  if (chunk.includes("[Metadata]") || chunk.includes("[ThumbnailsConvertor]") || chunk.includes("[EmbedThumbnail]")) {
    return "Aggiungo titolo, artista e copertina...";
  }
  return null;
}

async function findOutputAudio(workDir: string, format: ReturnType<typeof audioFileExtension>): Promise<string> {
  const entries = await readdir(workDir);
  const match = entries.find((name) => name.toLowerCase().endsWith(`.${format}`));
  if (!match) {
    throw new AppError(
      format === "flac"
        ? "Conversione FLAC non riuscita. Riprova."
        : format === "wav"
          ? "Conversione WAV non riuscita. Riprova."
          : "Conversione MP3 non riuscita. Riprova.",
      500,
    );
  }
  return path.join(workDir, match);
}

async function fetchYtDlpInfo(parsed: ParsedYoutubeUrl): Promise<VideoInfo> {
  const tools = await ensureRuntime();
  const { stdout } = await run(
    tools.ytDlp,
    [
      ...tools.ytDlpPrefixArgs,
      ...commonYtDlpArgs(tools),
      "--skip-download",
      "--dump-single-json",
      "--no-playlist",
      parsed.canonicalUrl,
    ],
    { timeoutMs: INFO_TIMEOUT_MS },
  );
  return normalizeInfo(parsed.videoId, JSON.parse(stdout) as Record<string, unknown>);
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function stringField(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function numberField(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function jobsRoot(): string {
  return path.join(os.tmpdir(), "yt-mp3-jobs");
}

export async function removeDir(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true });
}
