// SPDX-License-Identifier: AGPL-3.0-only
import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE, authEnabled, readSessionCookie } from "@/lib/smartpass/core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  if (!authEnabled()) return NextResponse.json({ authenticated: false, enabled: false });
  const s = readSessionCookie(request.cookies.get(SESSION_COOKIE)?.value);
  if (!s) return NextResponse.json({ authenticated: false }, { status: 401 });
  return NextResponse.json(
    { authenticated: true, name: s.name, email: s.email, expiresAt: new Date(s.exp * 1000).toISOString() },
    { headers: { "cache-control": "no-store" } },
  );
}
