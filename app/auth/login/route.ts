// SPDX-License-Identifier: AGPL-3.0-only
import { NextRequest, NextResponse } from "next/server";
import {
  OAUTH_COOKIE,
  OAUTH_MAX_AGE_SECONDS,
  appUrl,
  buildAuthorizeUrl,
  configured,
  cookieOptions,
  pkcePair,
  randomToken,
  safeNext,
  signState,
  type OAuthTx,
} from "@/lib/smartpass/core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  if (!configured()) return NextResponse.redirect(appUrl() + "/auth/error?reason=config", 302);
  const { verifier, challenge } = pkcePair();
  const tx: OAuthTx = {
    state: randomToken(24),
    nonce: randomToken(24),
    verifier,
    next: safeNext(request.nextUrl.searchParams.get("next")),
    iat: Date.now(),
  };
  const res = NextResponse.redirect(buildAuthorizeUrl(tx, challenge), 302);
  res.cookies.set({ name: OAUTH_COOKIE, value: signState(tx), ...cookieOptions(OAUTH_MAX_AGE_SECONDS) });
  res.headers.set("cache-control", "no-store");
  return res;
}
