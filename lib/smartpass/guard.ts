// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from "next/server";
import {
  ELIGIBILITY_RECHECK_MS,
  SESSION_COOKIE,
  SESSION_MAX_AGE_SECONDS,
  authEnabled,
  blockedMessage,
  checkEligibility,
  cookieOptions,
  readSessionCookie,
  refreshTokens,
  seal,
  type EligibilityState,
  type SaksoSession,
} from "./core";

export type AccessResult =
  | { ok: true; session: SaksoSession | null; refreshedCookie?: string }
  | { ok: false; reason: "unauthenticated" | "blocked"; state?: EligibilityState };

/** Verifica sessione e, al massimo ogni 60 s, ricontrolla MFA + abbonamento su SmartPass. */
export async function evaluateSession(cookieValue: string | undefined): Promise<AccessResult> {
  if (!authEnabled()) return { ok: true, session: null };
  const session = readSessionCookie(cookieValue);
  if (!session) return { ok: false, reason: "unauthenticated" };
  if (Date.now() - session.chk < ELIGIBILITY_RECHECK_MS) return { ok: true, session };

  let token = session.at;
  let el = await checkEligibility(token);
  let changed = false;
  if (!el.allowed && session.rt && (el.unauthorized || (session.ate && session.ate < Date.now()))) {
    const t = await refreshTokens(session.rt);
    if (t?.access_token) {
      token = t.access_token;
      session.at = t.access_token;
      if (t.refresh_token) session.rt = t.refresh_token;
      session.ate = t.expires_in ? Date.now() + t.expires_in * 1000 : undefined;
      changed = true;
      el = await checkEligibility(token);
    }
  }
  if (!el.allowed) return { ok: false, reason: "blocked", state: el.state };
  session.chk = Date.now();
  void changed;
  return { ok: true, session, refreshedCookie: seal(session) };
}

export function applySessionCookie(res: NextResponse, value: string, session: SaksoSession) {
  const remaining = Math.max(1, session.exp - Math.floor(Date.now() / 1000));
  res.cookies.set({ name: SESSION_COOKIE, value, ...cookieOptions(Math.min(remaining, SESSION_MAX_AGE_SECONDS)) });
  return res;
}

export function clearAuthCookies(res: NextResponse) {
  for (const name of [SESSION_COOKIE, "sakso_sp_oauth"]) {
    res.cookies.set({ name, value: "", ...cookieOptions(0) });
  }
  return res;
}

export function apiDenied(result: Extract<AccessResult, { ok: false }>) {
  if (result.reason === "unauthenticated") {
    return NextResponse.json(
      { error: "Accesso richiesto. Accedi con SmartPass.", login: "/auth/login" },
      { status: 401, headers: { "cache-control": "no-store" } },
    );
  }
  const state = result.state || "unavailable";
  return NextResponse.json(
    { error: blockedMessage(state), state },
    { status: 403, headers: { "cache-control": "no-store" } },
  );
}
