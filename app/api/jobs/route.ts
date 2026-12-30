// SPDX-License-Identifier: AGPL-3.0-only
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { jsonResponse } from "@/lib/api-response";
import { AppError, italianError } from "@/lib/errors";
import { acquireConversionSlot, convertAudio, discardConversion, releaseConversionSlot } from "@/lib/jobs";
import { allowRequest, clientKey } from "@/lib/rate-limit";
import { audioContentType, contentDisposition } from "@/lib/youtube";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(request: Request) {
  let slotHeld = false;
  let workDir: string | null = null;

  try {
    if (!allowRequest(`jobs:${clientKey(request)}`, 60, 10 * 60_000)) {
      throw new AppError("Troppe conversioni. Riprova tra qualche minuto.", 429);
    }

    const body = (await request.json()) as { url?: unknown; format?: unknown; bitrate?: unknown };
    acquireConversionSlot();
    slotHeld = true;

    const converted = await convertAudio(body.url, body.format, body.bitrate);
    workDir = converted.workDir;
    const fileStat = await stat(converted.filePath);
    const stream = createReadStream(converted.filePath);
    const finishedDir = converted.workDir;
    workDir = null;
    slotHeld = false;

    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      releaseConversionSlot();
      void discardConversion(finishedDir);
    };
    stream.on("close", release);
    stream.on("error", release);

    return new Response(Readable.toWeb(stream) as ReadableStream, {
      headers: {
        "content-type": audioContentType(converted.format),
        "content-length": String(fileStat.size),
        "content-disposition": contentDisposition(converted.filename),
        "cache-control": "no-store",
      },
    });
  } catch (error) {
    if (workDir) await discardConversion(workDir);
    if (slotHeld) releaseConversionSlot();
    const mapped = italianError(error);
    return jsonResponse({ error: mapped.message }, mapped.status);
  }
}
