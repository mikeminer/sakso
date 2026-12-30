// SPDX-License-Identifier: AGPL-3.0-only
import { jsonResponse } from "@/lib/api-response";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return jsonResponse({ error: "Conversione non trovata o scaduta." }, 404);
}
