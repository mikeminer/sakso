// SPDX-License-Identifier: AGPL-3.0-only
import { NextRequest, NextResponse } from "next/server";
import {
  OAUTH_COOKIE,
  appUrl,
  OAUTH_MAX_AGE_SECONDS,
  SESSION_COOKIE,
  authEnabled,
  buildAuthorizeUrl,
  configured,
  cookieOptions,
  pkcePair,
  randomToken,
  safeNext,
  signState,
  type OAuthTx,
} from "@/lib/smartpass/core";
import { apiDenied, applySessionCookie, clearAuthCookies, evaluateSession } from "@/lib/smartpass/guard";

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon\\.svg|icon\\.svg).*)"],
};

function isPublic(pathname: string) {
  return pathname === "/api/health" || pathname === "/auth" || pathname.startsWith("/auth/");
}

function startLogin(request: NextRequest) {
  if (!configured()) {
    return NextResponse.redirect(appUrl() + "/auth/error?reason=config", 302);
  }
  const { verifier, challenge } = pkcePair();
  const tx: OAuthTx = {
    state: randomToken(24),
    nonce: randomToken(24),
    verifier,
    next: safeNext(request.nextUrl.pathname + request.nextUrl.search),
    iat: Date.now(),
  };
  const res = NextResponse.redirect(buildAuthorizeUrl(tx, challenge), 302);
  res.cookies.set({ name: OAUTH_COOKIE, value: signState(tx), ...cookieOptions(OAUTH_MAX_AGE_SECONDS) });
  res.headers.set("cache-control", "no-store");
  return res;
}

export async function proxy(request: NextRequest) {
  if (!authEnabled()) return NextResponse.next();
  const { pathname } = request.nextUrl;
  if (isPublic(pathname)) return NextResponse.next();

  const isApi = pathname.startsWith("/api/");
  const result = await evaluateSession(request.cookies.get(SESSION_COOKIE)?.value);

  if (result.ok) {
    const res = NextResponse.next();
    if (result.refreshedCookie && result.session) applySessionCookie(res, result.refreshedCookie, result.session);
    return res;
  }

  if (isApi) return apiDenied(result);

  if (result.reason === "blocked") {
    const res = NextResponse.redirect(appUrl() + "/auth/blocked?state=" + encodeURIComponent(result.state || "unavailable"), 302);
    return clearAuthCookies(res);
  }
  return startLogin(request);
}

