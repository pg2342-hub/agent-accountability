// OAuth for Baton's MCP server, with Clerk as the authorization server.
// - Public protected-resource metadata (RFC 9728) tells MCP clients to sign in with Clerk.
// - A request without a usable token gets 401 with a Bearer challenge naming that metadata.
// - An OAuth access token is verified with Clerk's Backend API (which also rejects session tokens and
//   works for opaque and JWT access tokens), with the exact audience required, and checked again here
//   for revocation and expiry. Nothing is decoded locally as proof of anything.
// Agent keys (bk_...) keep working alongside OAuth; see server/index.ts.

export interface OAuthConfig {
  issuer: string; // Clerk's authorization server, e.g. https://possible-oarfish-2056.clerk.accounts.dev
  resource: string; // this MCP server's exact URL, e.g. https://batonpass.replit.app/mcp
  scopes: string[];
}

/** Clerk's Frontend API host is base64 inside the publishable key: pk_test_<base64("host$")>. */
export function issuerFromPublishableKey(pk: string | undefined): string | null {
  const m = /^pk_(test|live)_(.+)$/.exec(pk ?? "");
  if (!m) return null;
  try {
    const host = Buffer.from(m[2], "base64").toString("utf8").replace(/\$$/, "");
    return /^[a-z0-9.-]+$/i.test(host) ? `https://${host}` : null;
  } catch {
    return null;
  }
}

/** RFC 9728: the metadata for https://host/mcp lives at https://host/.well-known/oauth-protected-resource/mcp. */
export function metadataUrlFor(resource: string): string {
  const u = new URL(resource);
  return `${u.origin}/.well-known/oauth-protected-resource${u.pathname === "/" ? "" : u.pathname}`;
}

export function protectedResourceMetadata(c: OAuthConfig) {
  return {
    resource: c.resource,
    authorization_servers: [c.issuer],
    bearer_methods_supported: ["header"],
    scopes_supported: c.scopes,
    resource_name: "Baton",
    resource_documentation: "https://github.com/pg2342-hub/agent-accountability#mcp-server",
  };
}

/** The WWW-Authenticate value for a 401 from the MCP endpoint. */
export function challenge(c: OAuthConfig | null, error?: { code: "invalid_token"; description: string }): string {
  const parts = ['Bearer realm="Baton"'];
  if (c) parts.push(`resource_metadata="${metadataUrlFor(c.resource)}"`, `scope="${c.scopes.join(" ")}"`);
  if (error) parts.push(`error="${error.code}"`, `error_description="${error.description.replace(/"/g, "'")}"`);
  return parts.join(", ");
}

/** What Clerk's verification returns that Baton relies on (IdPOAuthAccessToken). */
export interface VerifiedAccessToken {
  subject: string;
  clientId: string;
  scopes: string[];
  revoked: boolean;
  expired: boolean;
  expiration: number | null; // unix seconds
  aud?: string[];
}
export type Verifier = (token: string, audience: string) => Promise<VerifiedAccessToken>;

export type OAuthResult = { ok: true; userId: string; clientId: string } | { ok: false; why: string };

/**
 * Checks an OAuth access token for this resource. `verify` must check the token with Clerk and
 * enforce the audience (Clerk's idPOAuthAccessToken.verify does); the audience, revocation and
 * expiry are checked again here so a change in the helper can't quietly loosen them.
 */
export async function checkAccessToken(token: string, c: OAuthConfig, verify: Verifier, now = () => Date.now()): Promise<OAuthResult> {
  let t: VerifiedAccessToken;
  try {
    t = await verify(token, c.resource);
  } catch (e) {
    const err = e as { message?: string; status?: number; errors?: { message?: string; longMessage?: string }[] };
    const detail = err.errors?.[0]?.longMessage || err.errors?.[0]?.message || err.message || (err.status ? `status ${err.status}` : "");
    return { ok: false, why: `Clerk didn't accept the token${detail ? ` (${detail.slice(0, 120)})` : ""}` };
  }
  if (!t?.subject) return { ok: false, why: "the token names no user" };
  if (t.revoked) return { ok: false, why: "the token was revoked" };
  if (t.expired || (t.expiration != null && t.expiration * 1000 <= now())) return { ok: false, why: "the token has expired" };
  if (!t.aud?.includes(c.resource)) return { ok: false, why: `the token isn't for ${c.resource}` };
  return { ok: true, userId: t.subject, clientId: t.clientId };
}
