import { beforeEach, describe, expect, it } from "vitest";
import { clearKeyCache, identify, verifyAccessJwt, type AccessConfig, type KeyFetcher } from "../worker/auth";
import { HttpError } from "../worker/http";

const TEAM = "podlog-test.cloudflareaccess.com";
const AUD = "a".repeat(64);
const config: AccessConfig = { teamDomain: TEAM, audiences: [AUD] };
const now = 1_800_000_000;

function b64url(data: Uint8Array | string): string {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function makeSigner(kid = "key-1") {
  const pair = (await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  const jwk = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as JsonWebKey;
  const publicJwk = { kid, kty: "RSA", n: jwk.n!, e: jwk.e!, alg: "RS256" };
  async function sign(claims: Record<string, unknown>, header: Record<string, unknown> = {}) {
    const h = b64url(JSON.stringify({ alg: "RS256", kid, typ: "JWT", ...header }));
    const p = b64url(JSON.stringify(claims));
    const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", pair.privateKey, new TextEncoder().encode(`${h}.${p}`)));
    return `${h}.${p}.${b64url(sig)}`;
  }
  return { publicJwk, sign };
}

const goodClaims = (extra: Record<string, unknown> = {}) => ({
  iss: `https://${TEAM}`,
  aud: [AUD],
  email: "Alex@Example.com",
  exp: now + 3600,
  iat: now - 10,
  nbf: now - 10,
  ...extra,
});

async function rejects(promise: Promise<unknown>, status = 401) {
  const err = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(HttpError);
  expect((err as HttpError).status).toBe(status);
}

beforeEach(() => clearKeyCache());

describe("verifyAccessJwt", () => {
  it("accepts a valid token and returns the lower-cased email", async () => {
    const { publicJwk, sign } = await makeSigner();
    const keys: KeyFetcher = async () => [publicJwk];
    const identity = await verifyAccessJwt(await sign(goodClaims()), config, keys, now);
    expect(identity).toEqual({ email: "alex@example.com" });
  });

  it("accepts aud as a plain string and any configured audience", async () => {
    const { publicJwk, sign } = await makeSigner();
    const keys: KeyFetcher = async () => [publicJwk];
    const other = "b".repeat(64);
    const token = await sign(goodClaims({ aud: other }));
    await verifyAccessJwt(token, { teamDomain: TEAM, audiences: [AUD, other] }, keys, now);
  });

  it("rejects a token signed by a different key", async () => {
    const real = await makeSigner("key-1");
    const forger = await makeSigner("key-1");
    const keys: KeyFetcher = async () => [real.publicJwk];
    await rejects(verifyAccessJwt(await forger.sign(goodClaims()), config, keys, now));
  });

  it("rejects a tampered payload", async () => {
    const { publicJwk, sign } = await makeSigner();
    const keys: KeyFetcher = async () => [publicJwk];
    const [h, , s] = (await sign(goodClaims())).split(".");
    const forged = `${h}.${b64url(JSON.stringify(goodClaims({ email: "mallory@example.com" })))}.${s}`;
    await rejects(verifyAccessJwt(forged, config, keys, now));
  });

  it("rejects the wrong issuer, audience, expired, not-yet-valid and email-less tokens", async () => {
    const { publicJwk, sign } = await makeSigner();
    const keys: KeyFetcher = async () => [publicJwk];
    await rejects(verifyAccessJwt(await sign(goodClaims({ iss: "https://evil.cloudflareaccess.com" })), config, keys, now));
    await rejects(verifyAccessJwt(await sign(goodClaims({ aud: ["c".repeat(64)] })), config, keys, now));
    await rejects(verifyAccessJwt(await sign(goodClaims({ exp: now - 120 })), config, keys, now));
    await rejects(verifyAccessJwt(await sign(goodClaims({ nbf: now + 600 })), config, keys, now));
    await rejects(verifyAccessJwt(await sign(goodClaims({ email: undefined })), config, keys, now));
  });

  it("rejects other algorithms, unknown keys and junk", async () => {
    const { publicJwk, sign } = await makeSigner();
    const keys: KeyFetcher = async () => [publicJwk];
    await rejects(verifyAccessJwt(await sign(goodClaims(), { alg: "none" }), config, keys, now));
    await rejects(verifyAccessJwt(await sign(goodClaims(), { kid: "other" }), config, keys, now));
    await rejects(verifyAccessJwt("not-a-jwt", config, keys, now));
    await rejects(verifyAccessJwt("a.b.c", config, keys, now));
  });

  it("refetches keys when it sees a new key id", async () => {
    const first = await makeSigner("key-1");
    const second = await makeSigner("key-2");
    let served = [first.publicJwk];
    let fetches = 0;
    const keys: KeyFetcher = async () => {
      fetches++;
      return served;
    };
    await verifyAccessJwt(await first.sign(goodClaims()), config, keys, now);
    await verifyAccessJwt(await first.sign(goodClaims()), config, keys, now);
    expect(fetches).toBe(1);
    clearKeyCache(); // simulate the refresh window passing
    served = [first.publicJwk, second.publicJwk];
    await verifyAccessJwt(await second.sign(goodClaims()), config, keys, now);
    expect(fetches).toBe(2);
  });
});

describe("identify", () => {
  const prodEnv = (vars: Record<string, string>) =>
    ({ ENVIRONMENT: "production", ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, ...vars }) as unknown as Env;

  it("fails closed with 503 when Access isn't configured", async () => {
    await rejects(identify(new Request("https://x/"), prodEnv({ ACCESS_TEAM_DOMAIN: "" })), 503);
    await rejects(identify(new Request("https://x/"), prodEnv({ ACCESS_AUD: "" })), 503);
  });

  it("needs the Access token outside development, and ignores the dev header", async () => {
    const req = new Request("https://x/", { headers: { "x-podlog-dev-user": "alex@example.com" } });
    await rejects(identify(req, prodEnv({})));
    await rejects(identify(req, prodEnv({ ENVIRONMENT: "preview" })));
  });

  it("reads the Access token header in production", async () => {
    const { publicJwk, sign } = await makeSigner();
    const token = await sign(goodClaims({ exp: Math.floor(Date.now() / 1000) + 600, nbf: undefined }));
    const req = new Request("https://x/", { headers: { "cf-access-jwt-assertion": token } });
    expect(await identify(req, prodEnv({}), async () => [publicJwk])).toEqual({ email: "alex@example.com" });
  });

  it("takes the dev header only in development", async () => {
    const env = { ENVIRONMENT: "development" } as unknown as Env;
    const req = new Request("https://x/", { headers: { "x-podlog-dev-user": "Bea@Example.com" } });
    expect(await identify(req, env)).toEqual({ email: "bea@example.com" });
    await rejects(identify(new Request("https://x/"), env));
  });
});
