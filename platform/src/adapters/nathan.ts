/** Actual service-binding contract from gmackie/nathan@eaeacad78cd4524cbfced37b8d35c5345c433673. */
export interface NathanMcpBinding {
  mcpGrant(input: { token: string; resource: string }): Promise<{
    active: boolean; sub?: string; clientId?: string; grantId?: string; scopes?: string[]; exp?: number;
  }>;
}

export interface NathanPrincipal {
  readonly subject: string;
  readonly clientId: string;
  readonly grantId: string;
  readonly scopes: readonly string[];
  readonly expiresAt: number;
}

export class NathanAuthError extends Error {
  readonly status: 401 | 403 | 503;
  constructor(status: 401 | 403 | 503, message: string) { super(message); this.name = "NathanAuthError"; this.status = status; }
}

/** No token/role headers are trusted. Nathan verifies the token and rechecks the live grant. */
export async function authenticateNathanMcp(request: Request, options: {
  readonly binding: NathanMcpBinding;
  readonly resource: string;
  readonly requiredScopes: readonly string[];
  readonly now?: () => number;
  readonly timeoutMs?: number;
}): Promise<NathanPrincipal> {
  const requiredScopes = [...options.requiredScopes];
  const timeoutMs = options.timeoutMs ?? 5_000;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30_000) throw new Error("Invalid Nathan timeout");
  const resource = new URL(options.resource);
  if (resource.protocol !== "https:" || resource.username || resource.password || resource.search || resource.hash || resource.href !== options.resource) throw new Error("Nathan resource must be an exact HTTPS URL");
  const authorization = request.headers.get("Authorization");
  const token = authorization?.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (token.length < 32 || token.length > 16_000 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) throw new NathanAuthError(401, "A Nathan access token is required");
  let timer: ReturnType<typeof setTimeout> | undefined;
  let result: Awaited<ReturnType<NathanMcpBinding["mcpGrant"]>>;
  try {
    result = await Promise.race([
      options.binding.mcpGrant({ token, resource: options.resource }),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("timeout")), timeoutMs); }),
    ]);
  } catch { throw new NathanAuthError(503, "Nathan authorization is temporarily unavailable"); }
  finally { if (timer !== undefined) clearTimeout(timer); }
  const now = (options.now ?? Date.now)() / 1000;
  if (result?.active !== true || typeof result.sub !== "string" || !result.sub || typeof result.clientId !== "string" || !result.clientId || typeof result.grantId !== "string" || !result.grantId || typeof result.exp !== "number" || !Number.isFinite(result.exp) || result.exp <= now || !Array.isArray(result.scopes) || result.scopes.some((scope) => typeof scope !== "string")) throw new NathanAuthError(401, "Nathan access token is inactive or invalid");
  if (requiredScopes.some((scope) => !result.scopes?.includes(scope))) throw new NathanAuthError(403, "The Nathan grant lacks the required permission");
  return Object.freeze({ subject: result.sub, clientId: result.clientId, grantId: result.grantId, scopes: Object.freeze([...result.scopes]), expiresAt: result.exp });
}

export function nathanProtectedResourceMetadata(resource: string, authorizationServer: string, scopes: readonly string[]) {
  for (const value of [resource, authorizationServer]) {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.hash || url.search) throw new Error("Nathan metadata URLs must be HTTPS");
  }
  return { resource, authorization_servers: [authorizationServer], bearer_methods_supported: ["header"], scopes_supported: [...scopes] };
}
