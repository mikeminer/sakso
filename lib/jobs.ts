// SPDX-License-Identifier: AGPL-3.0-only
import { randomBytes } from "node:crypto";
import path from "node:path";
import { AppError } from "./errors";
import { downloadAudio, jobsRoot, removeDir } from "./ytdlp";
import {
  audioFileExtension,
  filenameForChoice,
  parseAudioChoice,
  parseYoutubeUrl,
  type AudioFormat,
} from "./youtube";

const MAX_ACTIVE_JOBS = 2;
let activeJobs = 0;

export type ConvertedAudio = {
  filePath: string;
  filename: string;
  workDir: string;
  format: AudioFormat;
};

export function acquireConversionSlot(): void {
  if (activeJobs >= MAX_ACTIVE_JOBS) {
    throw new AppError("Ci sono già due conversioni in corso. Riprova tra poco.", 429);
  }
  activeJobs += 1;
}

export function releaseConversionSlot(): void {
  activeJobs = Math.max(0, activeJobs - 1);
}

export async function convertAudio(url: unknown, formatValue: unknown, bitrateValue: unknown): Promise<ConvertedAudio> {
  const parsed = typeof url === "string" ? parseYoutubeUrl(url) : null;
  if (!parsed) throw new AppError("Incolla un link YouTube valido.", 400);
  const choice = parseAudioChoice(formatValue, bitrateValue);
  if (!choice) {
    throw new AppError("Scegli WAV 16 bit 44,1 kHz, WAV 24 bit 48 kHz, FLAC, MP3 320 kbps oppure MP3 256 kbps.", 400);
  }

  const workDir = path.join(jobsRoot(), randomBytes(16).toString("hex"));
  try {
    const result = await downloadAudio({
      parsed,
      choice,
      workDir,
      onProgress: () => undefined,
    });
    return {
      filePath: result.filePath,
      filename: filenameForChoice(result.title, choice),
      workDir,
      format: audioFileExtension(choice.format),
    };
  } catch (error) {
    await removeDir(workDir);
    throw error;
  }
}

export async function discardConversion(workDir: string): Promise<void> {
  await removeDir(workDir);
}
