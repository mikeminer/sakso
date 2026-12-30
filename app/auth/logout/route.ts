// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from "next/server";
import { OAUTH_COOKIE, SESSION_COOKIE, appUrl, cookieOptions } from "@/lib/smartpass/core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function logout() {
  const res = NextResponse.redirect(appUrl() + "/auth/error?reason=logout", 302);
  res.cookies.set({ name: SESSION_COOKIE, value: "", ...cookieOptions(0) });
  res.cookies.set({ name: OAUTH_COOKIE, value: "", ...cookieOptions(0) });
  res.headers.set("cache-control", "no-store");
  return res;
}

export async function GET() {
  return logout();
}
export async function POST() {
  return logout();
}
