// SPDX-License-Identifier: AGPL-3.0-only
import { jsonResponse } from "@/lib/api-response";
import { italianError, AppError } from "@/lib/errors";
import { allowRequest, clientKey } from "@/lib/rate-limit";
import { fetchVideoInfo } from "@/lib/ytdlp";
import { parseYoutubeUrl } from "@/lib/youtube";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    if (!allowRequest(`info:${clientKey(request)}`, 30, 10 * 60_000)) {
      throw new AppError("Troppe richieste. Riprova tra qualche minuto.", 429);
    }
    const body = (await request.json()) as { url?: unknown };
    const parsed = typeof body.url === "string" ? parseYoutubeUrl(body.url) : null;
    if (!parsed) throw new AppError("Incolla un link YouTube valido.", 400);
    const info = await fetchVideoInfo(parsed);
    return jsonResponse(info);
  } catch (error) {
    const mapped = italianError(error);
    return jsonResponse({ error: mapped.message }, mapped.status);
  }
}
