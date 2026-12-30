// SPDX-License-Identifier: AGPL-3.0-only
import { NextRequest, NextResponse } from "next/server";
import {
  OAUTH_COOKIE,
  OAUTH_MAX_AGE_SECONDS,
  SESSION_COOKIE,
  SESSION_MAX_AGE_SECONDS,
  appUrl,
  checkEligibility,
  cookieOptions,
  exchangeCode,
  randomToken,
  readState,
  safeNext,
  seal,
  userInfo,
  verifyIdToken,
  type OAuthTx,
  type SaksoSession,
} from "@/lib/smartpass/core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function fail(reason: string) {
  const res = NextResponse.redirect(appUrl() + "/auth/error?reason=" + encodeURIComponent(reason), 302);
  res.cookies.set({ name: OAUTH_COOKIE, value: "", ...cookieOptions(0) });
  res.cookies.set({ name: SESSION_COOKIE, value: "", ...cookieOptions(0) });
  res.headers.set("cache-control", "no-store");
  return res;
}

export async function GET(request: NextRequest) {
  const tx = readState<OAuthTx>(request.cookies.get(OAUTH_COOKIE)?.value);
  const state = request.nextUrl.searchParams.get("state");
  if (!tx || !state || state !== tx.state || Date.now() - tx.iat > OAUTH_MAX_AGE_SECONDS * 1000) {
    return fail("state");
  }
  const oauthError = request.nextUrl.searchParams.get("error");
  if (oauthError) return fail(oauthError === "access_denied" ? "denied" : "oauth");
  const code = request.nextUrl.searchParams.get("code");
  if (!code) return fail("code");

  try {
    const tokens = await exchangeCode(code, tx.verifier);
    if (!tokens?.access_token) return fail("exchange");

    const claims = await verifyIdToken(tokens.id_token, tx.nonce);
    if (!claims) return fail("idtoken");

    const info = await userInfo(tokens.access_token);
    if (!info || info.sub !== claims.sub) return fail("userinfo");

    const el = await checkEligibility(tokens.access_token);
    if (!el.allowed) {
      const res = NextResponse.redirect(appUrl() + "/auth/blocked?state=" + encodeURIComponent(el.state), 302);
      res.cookies.set({ name: OAUTH_COOKIE, value: "", ...cookieOptions(0) });
      res.cookies.set({ name: SESSION_COOKIE, value: "", ...cookieOptions(0) });
      return res;
    }

    const now = Math.floor(Date.now() / 1000);
    const email = String(info.email || claims.email || "");
    const session: SaksoSession = {
      v: 1,
      sid: randomToken(18),
      sub: String(claims.sub),
      email,
      name: String(info.name || claims.name || email || "Utente SmartPass"),
      iat: now,
      exp: now + SESSION_MAX_AGE_SECONDS,
      chk: Date.now(),
      at: tokens.access_token,
      rt: tokens.refresh_token,
      ate: tokens.expires_in ? Date.now() + tokens.expires_in * 1000 : undefined,
    };
    const res = NextResponse.redirect(appUrl() + safeNext(tx.next), 302);
    res.cookies.set({ name: OAUTH_COOKIE, value: "", ...cookieOptions(0) });
    res.cookies.set({ name: SESSION_COOKIE, value: seal(session), ...cookieOptions(SESSION_MAX_AGE_SECONDS) });
    res.headers.set("cache-control", "no-store");
    return res;
  } catch {
    console.error("[sakso-auth] errore durante il callback SmartPass");
    return fail("internal");
  }
}
