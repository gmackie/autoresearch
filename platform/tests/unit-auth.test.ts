import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { authenticate, verifyMutationOrigin } from "../src/auth.ts";
import type { Env } from "../src/env.ts";

let keys: Awaited<ReturnType<typeof generateKeyPair>>;
let jwks: { keys: Record<string, unknown>[] };
let issuerSequence = 0;
beforeAll(async () => {
  keys = await generateKeyPair("RS256");
  jwks = { keys: [{ ...await exportJWK(keys.publicKey), kid: "owner-key", alg: "RS256", use: "sig" }] };
});
afterEach(() => vi.unstubAllGlobals());

function setup() {
  const issuer = `https://review-${++issuerSequence}.cloudflareaccess.com`;
  return { issuer, env: { ENVIRONMENT: "production", ACCESS_ISSUER: issuer, ACCESS_AUDIENCE: "autoresearch-app", OWNER_EMAIL: "owner@example.com" } as Env };
}
async function token(issuer: string, options: { email?: string; audience?: string; expired?: boolean } = {}) {
  return new SignJWT({ email: options.email ?? "owner@example.com" }).setProtectedHeader({ alg: "RS256", kid: "owner-key" }).setSubject("owner-subject").setIssuer(issuer).setAudience(options.audience ?? "autoresearch-app").setIssuedAt().setExpirationTime(options.expired ? Math.floor(Date.now() / 1000) - 60 : "5m").sign(keys.privateKey);
}
const request = (assertion?: string) => new Request("https://autoresearch.example/api/campaigns", { headers: assertion ? { "Cf-Access-Jwt-Assertion": assertion } : {} });

describe("Owner Access boundary", () => {
  it("verifies a real signed assertion and pins owner/audience", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(jwks)));
    const { issuer, env } = setup();
    expect(await authenticate(request(await token(issuer)), env)).toEqual({ subject: "owner-subject", email: "owner@example.com", method: "cloudflare-access" });
    await expect(authenticate(request(await token(issuer, { email: "other@example.com" })), env)).rejects.toMatchObject({ status: 403, code: "owner_required" });
    await expect(authenticate(request(await token(issuer, { audience: "another-app" })), env)).rejects.toMatchObject({ status: 401, code: "invalid_assertion" });
    await expect(authenticate(request(await token(issuer, { expired: true })), env)).rejects.toMatchObject({ status: 401, code: "invalid_assertion" });
  });

  it("refuses plain identity headers and malformed assertions", async () => {
    const { env } = setup();
    await expect(authenticate(new Request("https://autoresearch.example", { headers: { "Cf-Access-Authenticated-User-Email": "owner@example.com", "X-Nathan-Subject": "owner-subject" } }), env)).rejects.toMatchObject({ status: 401 });
    await expect(authenticate(request("not-a-jwt"), env)).rejects.toMatchObject({ status: 401, code: "invalid_assertion" });
  });

  it.each(["network", "http", "invalid-jwks"])("keeps %s key-server failure distinct from an invalid token without leaking its body", async (failure) => {
    const { issuer, env } = setup();
    const assertion = await token(issuer);
    vi.stubGlobal("fetch", vi.fn(async () => {
      if (failure === "network") throw new Error("SECRET_UPSTREAM_DIAGNOSTIC");
      if (failure === "http") return new Response("SECRET_UPSTREAM_DIAGNOSTIC", { status: 503 });
      return Response.json({ keys: "SECRET_UPSTREAM_DIAGNOSTIC" });
    }));
    try { await authenticate(request(assertion), env); throw Error("must reject"); }
    catch (error) {
      expect(error).toMatchObject({ status: 503, code: "authentication_unavailable" });
      expect(String(error)).not.toContain("SECRET_UPSTREAM_DIAGNOSTIC");
      expect(String(error)).not.toContain(assertion);
    }
  });

  it("fails closed for incomplete or malformed issuer configuration", async () => {
    await expect(authenticate(request(), {} as Env)).rejects.toMatchObject({ status: 503, code: "auth_not_configured" });
    const { env } = setup();
    for (const value of ["not-a-url", "https://attacker.example", "https://user:secret@team.cloudflareaccess.com", "https://team.cloudflareaccess.com/?query=1"]) {
      await expect(authenticate(request(), { ...env, ACCESS_ISSUER: value })).rejects.toMatchObject({ status: 503, code: "invalid_issuer" });
    }
  });

  it("limits the explicit developer bypass to local mode and localhost", async () => {
    const env = { ENVIRONMENT: "local", DEV_AUTH: "local-only" } as Env;
    expect((await authenticate(new Request("http://localhost:8787"), env)).method).toBe("local");
    await expect(authenticate(request(), env)).rejects.toMatchObject({ status: 503 });
    await expect(authenticate(new Request("http://localhost:8787"), { ...env, ENVIRONMENT: "production" })).rejects.toMatchObject({ status: 503 });
  });
});

describe("Mutation origin checks", () => {
  it("rejects cross-origin, opaque-origin and browser cross-site requests", () => {
    const cases: Record<string, string>[] = [{ Origin: "https://attacker.example" }, { Origin: "null" }, { "Sec-Fetch-Site": "cross-site" }];
    for (const headers of cases) {
      expect(() => verifyMutationOrigin(new Request("https://autoresearch.example/api/campaigns", { method: "POST", headers }))).toThrow();
    }
  });
  it("accepts same-origin browser requests and leaves authenticated non-browser clients possible", () => {
    expect(() => verifyMutationOrigin(new Request("https://autoresearch.example/api/campaigns", { method: "POST", headers: { Origin: "https://autoresearch.example", "Sec-Fetch-Site": "same-origin" } }))).not.toThrow();
    expect(() => verifyMutationOrigin(new Request("https://autoresearch.example/mcp", { method: "POST" }))).not.toThrow();
  });
});
