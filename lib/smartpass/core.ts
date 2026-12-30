// SPDX-License-Identifier: AGPL-3.0-only
// SmartPass OAuth 2.1 / OIDC per Sakso (BFF server-side, Authorization Code + PKCE S256).
// Nessun token, codice o segreto viene mai scritto nei log.
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  createPublicKey,
  randomBytes,
  timingSafeEqual,
  verify as verifySignature,
  } from "node:crypto";

export const SESSION_COOKIE = "sakso_sp_session";
export const OAUTH_COOKIE = "sakso_sp_oauth";
export const SESSION_MAX_AGE_SECONDS = 8 * 60 * 60;
export const OAUTH_MAX_AGE_SECONDS = 10 * 60;
export const ELIGIBILITY_RECHECK_MS = 60_000;
export const SCOPE = "openid profile email";

export type EligibilityState = "active" | "pending_activation" | "expired" | "suspended" | "mfa_required" | "unavailable";

export type SaksoSession = {
  v: 1;
  sid: string;
  sub: string;
  email: string;
  name: string;
  iat: number;
  exp: number;
  chk: number;
  at: string;
  rt?: string;
  ate?: number;
};

export type OAuthTx = {
  state: string;
  nonce: string;
  verifier: string;
  next: string;
  iat: number;
};

function trimSlash(v: string) {
  return v.replace(/\/+$/, "");
}

export function issuer() {
  return trimSlash(process.env.SMARTPASS_ISSUER || "https://api.industriecibernetiche.it/auth/v1");
}
export function smartpassApi() {
  return trimSlash(process.env.SMARTPASS_API_URL || "https://api.industriecibernetiche.it");
}
export function smartpassPublicUrl() {
  return trimSlash(process.env.SMARTPASS_PUBLIC_URL || "https://smartpass.industriecibernetiche.it");
}
export function appUrl() {
  return trimSlash(process.env.SAKSO_PUBLIC_URL || "https://sakso.industriecibernetiche.it");
}
export function redirectUri() {
  return appUrl() + "/auth/callback";
}
export function clientId() {
  return process.env.SAKSO_OAUTH_CLIENT_ID?.trim() || "";
}
function clientSecret() {
  return process.env.SAKSO_OAUTH_CLIENT_SECRET?.trim() || "";
}
export function authEnabled() {
  // L'app desktop locale (Electron, solo 127.0.0.1) non passa da SmartPass.
  if (process.env.SAKSO_DESKTOP === "1") return false;
  return process.env.SAKSO_AUTH_DISABLED !== "1";
}
export function configured() {
  return Boolean(clientId() && clientSecret() && (process.env.SAKSO_SESSION_SECRET || "").length >= 32);
}

function secretKey() {
  const s = process.env.SAKSO_SESSION_SECRET || "";
  if (s.length < 32) throw new Error("SAKSO_SESSION_SECRET mancante");
  return s;
}
function encKey() {
  return createHash("sha256").update("sakso-enc:" + secretKey()).digest();
}
function macKey() {
  return createHash("sha256").update("sakso-mac:" + secretKey()).digest();
}

export function seal(payload: unknown): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encKey(), iv);
  const ct = Buffer.concat([cipher.update(JSON.stringify(payload), "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ct]).toString("base64url");
}

export function unseal<T>(token: string | undefined | null): T | null {
  if (!token) return null;
  try {
    const buf = Buffer.from(token, "base64url");
    if (buf.length < 29) return null;
    const d = createDecipheriv("aes-256-gcm", encKey(), buf.subarray(0, 12));
    d.setAuthTag(buf.subarray(12, 28));
    const pt = Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString("utf8");
    return JSON.parse(pt) as T;
  } catch {
    return null;
  }
}

export function signState(payload: unknown): string {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = createHmac("sha256", macKey()).update(body).digest("base64url");
  return body + "." + sig;
}

export function readState<T>(token: string | undefined | null): T | null {
  if (!token) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const expected = createHmac("sha256", macKey()).update(body).digest();
  const got = Buffer.from(sig, "base64url");
  if (got.length !== expected.length || !timingSafeEqual(got, expected)) return null;
  try {
    return JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as T;
  } catch {
    return null;
  }
}

export function randomToken(bytes = 32) {
  return randomBytes(bytes).toString("base64url");
}

export function pkcePair() {
  const verifier = randomToken(48);
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

export function safeNext(value: string | null | undefined) {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/auth/")) return "/";
  return value.slice(0, 512);
}

export function cookieOptions(maxAge: number) {
  return {
    httpOnly: true,
    secure: appUrl().startsWith("https://"),
    sameSite: "lax" as const,
    path: "/",
    maxAge,
  };
}

export function buildAuthorizeUrl(tx: OAuthTx, challenge: string) {
  const u = new URL(issuer() + "/oauth/authorize");
  u.searchParams.set("response_type", "code");
  u.searchParams.set("client_id", clientId());
  u.searchParams.set("redirect_uri", redirectUri());
  u.searchParams.set("scope", SCOPE);
  u.searchParams.set("state", tx.state);
  u.searchParams.set("nonce", tx.nonce);
  u.searchParams.set("code_challenge", challenge);
  u.searchParams.set("code_challenge_method", "S256");
  u.searchParams.set("prompt", "consent");
  return u.toString();
}

export type TokenSet = { access_token?: string; refresh_token?: string; expires_in?: number; id_token?: string };

async function postToken(body: URLSearchParams) {
  return fetch(issuer() + "/oauth/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body,
    signal: AbortSignal.timeout(10_000),
    cache: "no-store",
  });
}

export async function exchangeCode(code: string, verifier: string): Promise<TokenSet | null> {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    client_id: clientId(),
    redirect_uri: redirectUri(),
    code_verifier: verifier,
    client_secret: clientSecret(),
  });
  let res = await postToken(body);
  if (!res.ok && (res.status === 400 || res.status === 401)) {
    const retry = new URLSearchParams(body);
    retry.delete("client_secret");
    res = await fetch(issuer() + "/oauth/token", {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        accept: "application/json",
        authorization: "Basic " + Buffer.from(clientId() + ":" + clientSecret()).toString("base64"),
      },
      body: retry,
      signal: AbortSignal.timeout(10_000),
    });
  }
  if (!res.ok) {
    console.error("[sakso-auth] scambio codice OAuth non riuscito", { status: res.status });
    return null;
  }
  return (await res.json()) as TokenSet;
}

export async function refreshTokens(refreshToken: string): Promise<TokenSet | null> {
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    client_id: clientId(),
    client_secret: clientSecret(),
  });
  try {
    const res = await postToken(body);
    if (!res.ok) return null;
    return (await res.json()) as TokenSet;
  } catch {
    return null;
  }
}

type Jwk = { kty: string; kid?: string; alg?: string; n?: string; e?: string; x?: string; y?: string; crv?: string; use?: string };
let jwksCache: { keys: Jwk[]; at: number } | null = null;

async function jwks(force = false): Promise<Jwk[]> {
  if (!force && jwksCache && Date.now() - jwksCache.at < 10 * 60_000) return jwksCache.keys;
  const res = await fetch(issuer() + "/.well-known/jwks.json", { signal: AbortSignal.timeout(8000), cache: "no-store" });
  if (!res.ok) throw new Error("jwks");
  const doc = (await res.json()) as { keys?: Jwk[] };
  jwksCache = { keys: doc.keys || [], at: Date.now() };
  return jwksCache.keys;
}

function decodePart(part: string) {
  return JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as Record<string, unknown>;
}

/** Verifica firma (JWKS), issuer, audience, scadenza e nonce dell'ID token. */
export async function verifyIdToken(idToken: string | undefined, nonce: string): Promise<Record<string, unknown> | null> {
  if (!idToken) return null;
  const parts = idToken.split(".");
  if (parts.length !== 3) return null;
  let header: Record<string, unknown>;
  let claims: Record<string, unknown>;
  try {
    header = decodePart(parts[0]);
    claims = decodePart(parts[1]);
  } catch {
    return null;
  }
  const alg = String(header.alg || "");
  if (alg !== "ES256" && alg !== "RS256") return null;
  const kid = typeof header.kid === "string" ? header.kid : undefined;
  let keys = await jwks();
  let jwk = keys.find((k) => !kid || k.kid === kid);
  if (!jwk) {
    keys = await jwks(true);
    jwk = keys.find((k) => !kid || k.kid === kid);
  }
  if (!jwk) return null;
  const key = createPublicKey({ key: jwk, format: "jwk" });
  const data = Buffer.from(parts[0] + "." + parts[1]);
  const sig = Buffer.from(parts[2], "base64url");
  const ok =
    alg === "ES256"
      ? verifySignature("sha256", data, { key, dsaEncoding: "ieee-p1363" }, sig)
      : verifySignature("sha256", data, key, sig);
  if (!ok) return null;
  const now = Math.floor(Date.now() / 1000);
  if (typeof claims.exp !== "number" || claims.exp < now - 60) return null;
  if (claims.iss !== issuer()) return null;
  const aud = claims.aud;
  const audOk = aud === clientId() || (Array.isArray(aud) && aud.includes(clientId()));
  if (!audOk) return null;
  if (claims.nonce !== nonce) return null;
  if (typeof claims.sub !== "string" || !claims.sub) return null;
  return claims;
}

export async function userInfo(accessToken: string): Promise<Record<string, unknown> | null> {
  try {
    const res = await fetch(issuer() + "/oauth/userinfo", {
      headers: { authorization: "Bearer " + accessToken },
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
    if (!res.ok) return null;
    const info = (await res.json()) as Record<string, unknown>;
    return info && typeof info.sub === "string" ? info : null;
  } catch {
    return null;
  }
}

export type Eligibility = { allowed: boolean; state: EligibilityState };

export async function checkEligibility(accessToken: string): Promise<Eligibility & { unauthorized?: boolean }> {
  try {
    const res = await fetch(smartpassApi() + "/v1/oauth/consent-eligibility", {
      headers: { authorization: "Bearer " + accessToken },
      signal: AbortSignal.timeout(5000),
      cache: "no-store",
    });
    let data: Record<string, unknown> = {};
    try {
      data = (await res.json()) as Record<string, unknown>;
    } catch {
      data = {};
    }
    if (res.status === 401) return { allowed: false, state: "unavailable", unauthorized: true };
    if (res.status === 200 && data.allowed === true) return { allowed: true, state: "active" };
    if (res.status === 403) {
      if (data.reason === "mfa_required") return { allowed: false, state: "mfa_required" };
      const s = String(data.state || "");
      if (s === "expired" || s === "suspended" || s === "pending_activation") return { allowed: false, state: s };
      return { allowed: false, state: "pending_activation" };
    }
    return { allowed: false, state: "unavailable" };
  } catch {
    return { allowed: false, state: "unavailable" };
  }
}

export function blockedTitle(state: EligibilityState) {
  if (state === "pending_activation") return "Abbonamento SmartPass non ancora attivato";
  if (state === "expired" || state === "suspended") return "Abbonamento SmartPass scaduto o sospeso";
  if (state === "mfa_required") return "Verifica in due passaggi (MFA) richiesta";
  return "Verifica abbonamento SmartPass non riuscita";
}

export function blockedMessage(state: EligibilityState) {
  if (state === "pending_activation")
    return "L'abbonamento SmartPass non è ancora attivo. L'accesso a Sakso resta bloccato finché l'amministratore non lo attiva.";
  if (state === "expired" || state === "suspended")
    return "L'abbonamento SmartPass è scaduto o sospeso. L'accesso a Sakso è bloccato.";
  if (state === "mfa_required")
    return "Per accedere a Sakso serve l'autenticazione a più fattori (MFA) di SmartPass. Esci da SmartPass, accedi di nuovo completando la verifica MFA e riprova.";
  return "Non è stato possibile verificare lo stato dell'abbonamento SmartPass. Per sicurezza l'accesso a Sakso è bloccato: riprova tra qualche minuto.";
}

export function readSessionCookie(value: string | undefined): SaksoSession | null {
  const s = unseal<SaksoSession>(value);
  if (!s || s.v !== 1 || !s.sid || !s.sub || !s.at) return null;
  const now = Math.floor(Date.now() / 1000);
  if (!s.exp || s.exp <= now) return null;
  return s;
}
