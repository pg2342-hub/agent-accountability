// Who is asking. With CLERK_SECRET_KEY set, every request carries a Clerk session token and Baton
// trusts only what the token says: the person, their team (the active Clerk organization, or their own
// personal space), and the highest role they may take. Without it (local development), everyone is
// one local team and roles are self-declared, as before.
import { createHash, randomBytes } from "node:crypto";
import { createClerkClient, verifyToken } from "@clerk/backend";
import type { Role } from "../shared/types";

export interface Who {
  userId: string;
  name: string;
  team: string; // Clerk organization id, or the user's id for their personal space
  maxRole: Role; // team admins approve; members steer
}

const SECRET = process.env.CLERK_SECRET_KEY;
export const authOn = !!SECRET;
const clerk = SECRET ? createClerkClient({ secretKey: SECRET }) : null;
// Optional: the addresses allowed to use this server's tokens, e.g. https://batonpass.replit.app
const PARTIES = (process.env.BATON_ORIGINS ?? "")
  .split(",")
  .map((s) => s.trim().replace(/^["']|["']$/g, "").replace(/\/+$/, ""))
  .filter(Boolean);

export const LOCAL: Who = { userId: "local", name: "", team: "local", maxRole: "approver" };

const names = new Map<string, { name: string; at: number }>();
async function nameOf(userId: string): Promise<string> {
  const hit = names.get(userId);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.name;
  let name = "Someone";
  try {
    const u = await clerk!.users.getUser(userId);
    name = (u.fullName || u.firstName || u.username || u.primaryEmailAddress?.emailAddress.split("@")[0] || name).slice(0, 40);
  } catch (e) {
    console.error("[auth] couldn't read the user's name:", (e as Error).message);
    return name; // not cached, so the next request tries again
  }
  names.set(userId, { name, at: Date.now() });
  return name;
}

/** Why the last sign-in token was turned away, for the 401 and the server log. */
export let lastRejection = "";

export async function whoFromToken(token: string | null | undefined): Promise<Who | null> {
  if (!clerk || !token) return (lastRejection = "no sign-in token was sent"), null;
  let raw: unknown;
  try {
    // The public SDK returns the verified payload directly and throws on failure. (Reading it as
    // { data, errors } rejected every real sign-in; Replit's Agent caught it.)
    raw = await verifyToken(token, { secretKey: SECRET, ...(PARTIES.length ? { authorizedParties: PARTIES } : {}) });
  } catch (e) {
    lastRejection = e instanceof Error ? e.message : "the sign-in token could not be verified";
    console.error(`[auth] token rejected: ${lastRejection}`);
    return null;
  }
  // The claims Baton reads; session tokens v1 and v2 name the active organization differently.
  const data = raw as { sub?: string; v?: number; o?: { id?: string; rol?: string }; org_id?: string; org_role?: string } | undefined;
  if (!data?.sub) {
    lastRejection = "the token has no user";
    return null;
  }
  lastRejection = "";
  const org = data.v === 2 ? data.o?.id : data.org_id;
  const role = String((data.v === 2 ? data.o?.rol : data.org_role) ?? "");
  const admin = !org || role === "admin" || role === "org:admin";
  return { userId: data.sub, name: await nameOf(data.sub), team: org ?? data.sub, maxRole: admin ? "approver" : "steerer" };
}

/** Clerk's OAuth access-token check (Backend API, exact audience). Null without sign-in. See server/mcp-auth.ts. */
export const oauthVerifier = clerk ? (token: string, audience: string) => clerk.idPOAuthAccessToken.verify(token, { audience }) : null;

/**
 * The team an OAuth-signed-in agent works in. An OAuth token names only the person, so: their first
 * team (organization) if they have one, as admin or member like in the app; otherwise their own space.
 */
export async function whoFromUserId(userId: string): Promise<Who> {
  const name = await nameOf(userId);
  try {
    const list = await clerk!.users.getOrganizationMembershipList({ userId, limit: 10 });
    const m = list.data[0];
    if (m) return { userId, name, team: m.organization.id, maxRole: m.role === "org:admin" || m.role === "admin" ? "approver" : "steerer" };
  } catch (e) {
    console.error("[auth] couldn't read the user's teams:", (e as Error).message);
  }
  return { userId, name, team: userId, maxRole: "approver" };
}

export const bearer = (h: string | undefined) => (h?.startsWith("Bearer ") ? h.slice(7).trim() : null);

// Agent keys: a person creates one for their team, and an agent that sends it runs as that person in
// that team. Only a hash is stored; the key itself is shown once.
export interface AgentKey {
  id: string;
  hash: string;
  team: string;
  userId: string;
  name: string; // the person the agent runs as
  label: string;
  created: number;
  lastUsed?: number;
}
export type PublicKey = Omit<AgentKey, "hash">;

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

export class KeyStore {
  /** `persist` gets the full list after every change (the store saves it as one document). */
  constructor(
    private keys: AgentKey[] = [],
    private persist: (keys: AgentKey[]) => void = () => {},
  ) {}
  private save() {
    this.persist(this.keys.map((k) => ({ ...k })));
  }
  list(team: string): PublicKey[] {
    return this.keys.filter((k) => k.team === team).map(({ hash: _h, ...k }) => k);
  }
  create(who: Who, label: string): { key: PublicKey; secret: string } {
    const secret = `bk_${randomBytes(24).toString("base64url")}`;
    const k: AgentKey = {
      id: randomBytes(4).toString("hex"),
      hash: sha(secret),
      team: who.team,
      userId: who.userId,
      name: who.name,
      label: label.trim().slice(0, 60) || "Agent",
      created: Date.now(),
    };
    this.keys.push(k);
    this.save();
    const { hash: _h, ...pub } = k;
    return { key: pub, secret };
  }
  remove(team: string, id: string): boolean {
    const n = this.keys.length;
    this.keys = this.keys.filter((k) => !(k.team === team && k.id === id));
    if (this.keys.length !== n) this.save();
    return this.keys.length !== n;
  }
  find(secret: string): AgentKey | undefined {
    const h = sha(secret);
    const k = this.keys.find((x) => x.hash === h);
    if (k && (!k.lastUsed || Date.now() - k.lastUsed > 60_000)) {
      k.lastUsed = Date.now();
      this.save();
    }
    return k;
  }
}
