import { createRemoteJWKSet, jwtVerify } from "jose";
import type { Env } from "./env.js";
import { PlatformError, requireCondition } from "./errors.js";

export interface Principal { readonly subject: string; readonly email: string; readonly method: "cloudflare-access" | "local" }
const keysets = new Map<string, ReturnType<typeof createRemoteJWKSet>>();
// Token problems are 401. Failure to obtain the issuer's keys is an availability problem.
const tokenProblems = new Set([
  "ERR_JWT_INVALID", "ERR_JWT_EXPIRED", "ERR_JWT_CLAIM_VALIDATION_FAILED",
  "ERR_JWS_INVALID", "ERR_JWS_SIGNATURE_VERIFICATION_FAILED", "ERR_JOSE_ALG_NOT_ALLOWED",
  "ERR_JOSE_NOT_SUPPORTED", "ERR_JWKS_NO_MATCHING_KEY", "ERR_JWKS_MULTIPLE_MATCHING_KEYS",
]);

/** Verify the assertion, including audience and owner. Plain identity headers are never trusted. */
export async function authenticate(request: Request, env: Env): Promise<Principal> {
  const url = new URL(request.url);
  if (env.ENVIRONMENT === "local" && env.DEV_AUTH === "local-only" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
    return { subject: "local-developer", email: "local@localhost", method: "local" };
  }
  requireCondition(env.ACCESS_ISSUER && env.ACCESS_AUDIENCE && env.OWNER_EMAIL, "auth_not_configured", "Private access is not configured.", 503);
  let issuer: URL;
  try { issuer = new URL(env.ACCESS_ISSUER); }
  catch { throw new PlatformError({ code: "invalid_issuer", message: "Access issuer is not valid.", status: 503 }); }
  requireCondition(issuer.protocol === "https:" && issuer.hostname.endsWith(".cloudflareaccess.com") && issuer.pathname === "/" && !issuer.port && !issuer.username && !issuer.password && !issuer.search && !issuer.hash, "invalid_issuer", "Access issuer is not valid.", 503);
  const assertion = request.headers.get("Cf-Access-Jwt-Assertion");
  requireCondition(assertion && assertion.length <= 16_000, "authentication_required", "Sign in through private Access to continue.", 401);
  let keys = keysets.get(issuer.origin);
  if (!keys) {
    keys = createRemoteJWKSet(new URL("/cdn-cgi/access/certs", issuer), { timeoutDuration: 5000, cacheMaxAge: 300_000 });
    keysets.set(issuer.origin, keys);
  }
  try {
    const { payload } = await jwtVerify(assertion, keys, { issuer: issuer.origin, audience: env.ACCESS_AUDIENCE, algorithms: ["RS256"], requiredClaims: ["sub", "exp", "iat", "email"], clockTolerance: 5 });
    requireCondition(typeof payload.email === "string" && payload.email.toLowerCase() === env.OWNER_EMAIL.toLowerCase(), "owner_required", "This workspace is private to its owner.", 403);
    return { subject: payload.sub!, email: payload.email, method: "cloudflare-access" };
  } catch (error) {
    if (error instanceof PlatformError) throw error;
    if (error && typeof error === "object" && "code" in error && tokenProblems.has(String(error.code))) {
      throw new PlatformError({ code: "invalid_assertion", message: "Access could not authenticate this request.", status: 401 });
    }
    // Do not echo network errors, key material, token contents, or upstream response bodies.
    throw new PlatformError({ code: "authentication_unavailable", message: "Access signing keys are temporarily unavailable. Retry after the issuer recovers.", status: 503 });
  }
}

export function verifyMutationOrigin(request: Request): void {
  const origin = request.headers.get("Origin");
  requireCondition(!origin || origin === new URL(request.url).origin, "origin_rejected", "Mutations must originate from this workspace.", 403);
  requireCondition(request.headers.get("Sec-Fetch-Site") !== "cross-site", "origin_rejected", "Cross-site mutations are not allowed.", 403);
}
