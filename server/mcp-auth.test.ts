import { describe, expect, it } from "vitest";
import { challenge, checkAccessToken, issuerFromPublishableKey, metadataUrlFor, protectedResourceMetadata, type VerifiedAccessToken } from "./mcp-auth";

const c = { issuer: "https://possible-oarfish-2056.clerk.accounts.dev", resource: "https://batonpass.replit.app/mcp", scopes: ["profile", "email"] };
const good: VerifiedAccessToken = { subject: "user_1", clientId: "client_1", scopes: ["profile"], revoked: false, expired: false, expiration: 2_000_000_000, aud: [c.resource] };
// Stands in for Clerk's Backend API: knows two tokens, enforces the audience like idPOAuthAccessToken.verify.
const clerk = (tokens: Record<string, VerifiedAccessToken>) => async (token: string, audience: string) => {
  const t = tokens[token];
  if (!t) throw new Error("token not found");
  if (!t.aud?.includes(audience)) throw new Error("audience mismatch");
  return t;
};

describe("OAuth for the MCP server", () => {
  it("finds Clerk's issuer in the publishable key", () => {
    const pk = `pk_test_${Buffer.from("possible-oarfish-2056.clerk.accounts.dev$").toString("base64")}`;
    expect(issuerFromPublishableKey(pk)).toBe(c.issuer);
    expect(issuerFromPublishableKey("nope")).toBeNull();
  });

  it("publishes metadata at the path derived from the resource, naming Clerk", () => {
    expect(metadataUrlFor(c.resource)).toBe("https://batonpass.replit.app/.well-known/oauth-protected-resource/mcp");
    expect(protectedResourceMetadata(c)).toMatchObject({ resource: c.resource, authorization_servers: [c.issuer], bearer_methods_supported: ["header"], scopes_supported: ["profile", "email"] });
  });

  it("challenges with the metadata address and scopes, and says why a token was refused", () => {
    expect(challenge(c)).toBe('Bearer realm="Baton", resource_metadata="https://batonpass.replit.app/.well-known/oauth-protected-resource/mcp", scope="profile email"');
    expect(challenge(c, { code: "invalid_token", description: 'the token has "expired"' })).toContain(`error="invalid_token", error_description="the token has 'expired'"`);
  });

  it("accepts a valid access token for this resource", async () => {
    expect(await checkAccessToken("oat_good", c, clerk({ oat_good: good }))).toEqual({ ok: true, userId: "user_1", clientId: "client_1" });
  });

  it("refuses expired, revoked, wrong-audience, unknown and session tokens", async () => {
    const verify = clerk({
      oat_expired: { ...good, expired: true },
      oat_past: { ...good, expiration: 1 },
      oat_revoked: { ...good, revoked: true },
      oat_other: { ...good, aud: ["https://other.example/mcp"] },
    });
    expect(await checkAccessToken("oat_expired", c, verify)).toMatchObject({ ok: false, why: "the token has expired" });
    expect(await checkAccessToken("oat_past", c, verify)).toMatchObject({ ok: false, why: "the token has expired" });
    expect(await checkAccessToken("oat_revoked", c, verify)).toMatchObject({ ok: false, why: "the token was revoked" });
    expect(await checkAccessToken("oat_other", c, verify)).toMatchObject({ ok: false });
    // a Clerk session JWT isn't an OAuth access token: the Backend API doesn't know it
    expect(await checkAccessToken("eyJhbGciOiJSUzI1NiJ9.session.sig", c, verify)).toMatchObject({ ok: false });
  });

  it("checks the audience itself even if the verifier didn't", async () => {
    const lax = async () => ({ ...good, aud: ["https://other.example/mcp"] });
    expect(await checkAccessToken("oat_x", c, lax)).toMatchObject({ ok: false, why: `the token isn't for ${c.resource}` });
    const none = async () => ({ ...good, aud: undefined });
    expect(await checkAccessToken("oat_y", c, none)).toMatchObject({ ok: false });
  });
});
