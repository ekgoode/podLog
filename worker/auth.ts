// Sign-in, via Cloudflare Access.
//
// Cloudflare Access sits in front of podlog and shows the sign-in page (email
// code). Every request it lets through carries a signed JWT in the
// Cf-Access-Jwt-Assertion header. We verify that token here (signature, issuer,
// audience, expiry) before trusting the email in it: never trust the request
// just because it arrived.
//
// Local development and tests have no Access in front, so when ENVIRONMENT is
// "development" (and only then) the identity can come from the
// x-podlog-dev-user header or the DEV_USER_EMAIL var. scripts/deploy.mjs makes
// sure production and previews never run with ENVIRONMENT=development.

import { HttpError } from "./http";

export interface Identity {
  email: string;
}

interface Jwk {
  kid: string;
  kty: string;
  n: string;
  e: string;
  alg?: string;
}

export type KeyFetcher = (teamDomain: string) => Promise<Jwk[]>;

export interface AccessConfig {
  /** e.g. "podlog.cloudflareaccess.com" */
  teamDomain: string;
  /** Application audience (AUD) tags this Worker accepts. */
  audiences: string[];
}

const DEV_HEADER = "x-podlog-dev-user";
const CLOCK_LEEWAY_SECONDS = 60;

class AuthError extends HttpError {
  constructor(reason: string) {
    super(401, "Sign in to use podlog");
    // Logged, never sent to the browser.
    this.reason = reason;
  }
  reason: string;
}

function base64UrlDecode(input: string): Uint8Array {
  const base64 = input.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(input.length / 4) * 4, "=");
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function decodeJson(part: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(base64UrlDecode(part)));
    if (typeof value !== "object" || value === null) throw new Error("not an object");
    return value as Record<string, unknown>;
  } catch {
    throw new AuthError("token part is not valid JSON");
  }
}

// ---------------------------------------------------------------- signing keys

let keyCache: { teamDomain: string; keys: Jwk[]; fetchedAt: number } | null = null;
const KEY_CACHE_MS = 60 * 60 * 1000;
const KEY_REFRESH_MIN_MS = 60 * 1000;

/** Fetches Access's public signing keys. */
export const fetchAccessKeys: KeyFetcher = async (teamDomain) => {
  const res = await fetch(`https://${teamDomain}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error(`Access certs request failed: ${res.status}`);
  const body = (await res.json()) as { keys?: Jwk[] };
  return body.keys ?? [];
};

async function findKey(teamDomain: string, kid: string, fetchKeys: KeyFetcher): Promise<Jwk | undefined> {
  const now = Date.now();
  const fresh = keyCache && keyCache.teamDomain === teamDomain && now - keyCache.fetchedAt < KEY_CACHE_MS;
  let key = fresh ? keyCache!.keys.find((k) => k.kid === kid) : undefined;
  // Unknown key: Access may have rotated its keys. Refetch, but not too often.
  if (!key && (!fresh || now - keyCache!.fetchedAt > KEY_REFRESH_MIN_MS)) {
    keyCache = { teamDomain, keys: await fetchKeys(teamDomain), fetchedAt: now };
    key = keyCache.keys.find((k) => k.kid === kid);
  }
  return key;
}

/** For tests. */
export function clearKeyCache() {
  keyCache = null;
}

// ---------------------------------------------------------------- verification

/** Verifies an Access JWT and returns the signed-in email. Throws a 401 otherwise. */
export async function verifyAccessJwt(
  token: string,
  config: AccessConfig,
  fetchKeys: KeyFetcher = fetchAccessKeys,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<Identity> {
  const parts = token.split(".");
  if (parts.length !== 3) throw new AuthError("token is not a JWT");
  const [headerPart, payloadPart, signaturePart] = parts as [string, string, string];

  const header = decodeJson(headerPart);
  if (header.alg !== "RS256") throw new AuthError(`unexpected alg ${String(header.alg)}`);
  if (typeof header.kid !== "string") throw new AuthError("token has no kid");

  const jwk = await findKey(config.teamDomain, header.kid, fetchKeys);
  if (!jwk || jwk.kty !== "RSA") throw new AuthError("unknown signing key");

  const key = await crypto.subtle.importKey(
    "jwk",
    { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"],
  );
  const valid = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    key,
    base64UrlDecode(signaturePart),
    new TextEncoder().encode(`${headerPart}.${payloadPart}`),
  );
  if (!valid) throw new AuthError("bad signature");

  const claims = decodeJson(payloadPart);
  if (claims.iss !== `https://${config.teamDomain}`) throw new AuthError(`unexpected issuer ${String(claims.iss)}`);

  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.some((a) => typeof a === "string" && config.audiences.includes(a))) {
    throw new AuthError("token is for a different application");
  }

  if (typeof claims.exp !== "number" || claims.exp + CLOCK_LEEWAY_SECONDS < nowSeconds) throw new AuthError("token expired");
  if (typeof claims.nbf === "number" && claims.nbf - CLOCK_LEEWAY_SECONDS > nowSeconds) throw new AuthError("token not valid yet");

  // Service tokens have no email; podlog is for people only.
  if (typeof claims.email !== "string" || !claims.email.includes("@")) throw new AuthError("token has no email");

  return { email: claims.email.trim().toLowerCase() };
}

export function accessConfig(env: Env): AccessConfig | null {
  const teamDomain = (env.ACCESS_TEAM_DOMAIN as string | undefined)?.trim() ?? "";
  const audiences = ((env.ACCESS_AUD as string | undefined) ?? "")
    .split(",")
    .map((a) => a.trim())
    .filter((a) => /^[0-9a-f]{64}$/i.test(a));
  if (!/^[a-z0-9-]+\.cloudflareaccess\.com$/i.test(teamDomain) || audiences.length === 0) return null;
  return { teamDomain, audiences };
}

/** Works out who is making the request. Throws a 401 if nobody is signed in. */
export async function identify(request: Request, env: Env, fetchKeys: KeyFetcher = fetchAccessKeys): Promise<Identity> {
  if ((env.ENVIRONMENT as string) === "development") {
    const devEmail = request.headers.get(DEV_HEADER) ?? (env as { DEV_USER_EMAIL?: string }).DEV_USER_EMAIL;
    if (devEmail && devEmail.includes("@")) return { email: devEmail.trim().toLowerCase() };
    throw new AuthError("development: no dev user");
  }

  const config = accessConfig(env);
  if (!config) {
    // Fail closed: without Access settings, nobody gets in.
    console.error("Cloudflare Access is not configured (ACCESS_TEAM_DOMAIN / ACCESS_AUD)");
    throw new HttpError(503, "Sign-in isn't set up yet");
  }

  const token = request.headers.get("cf-access-jwt-assertion");
  if (!token) throw new AuthError("no Access token on the request");

  try {
    return await verifyAccessJwt(token, config, fetchKeys);
  } catch (err) {
    if (err instanceof AuthError) console.warn("sign-in rejected:", err.reason);
    throw err;
  }
}
