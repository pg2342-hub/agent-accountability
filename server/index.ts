// The session server, for real multiplayer across computers (the demo page runs the same sessions in
// the browser instead). Hosted, it also serves the interface and signs people in with Clerk: runs, rules
// and agent keys belong to a team, and roles are capped by the person's place in it (server/auth.ts).
import "./env";
import { existsSync, readFileSync, statSync } from "node:fs";
import { randomUUID } from "node:crypto";
import http from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer, type WebSocket } from "ws";
import { Bridge, type HookPayload } from "../shared/bridge";
import { answerRpc, initializeResult, McpHub, type Rpc } from "../shared/mcp";
import { maskWebhook, postToWebhook, watchForApprovals, webhookProblem } from "../shared/notify";
import { cleanName, newProjectId, type Project } from "../shared/projects";
import { nextRuleId, type Rule } from "../shared/rules";
import { buildRun, type RunSpec } from "../shared/runs";
import { countRuleUse } from "../src/runtime/count";
import { recordRun, restoreRun, type RunSummary } from "../shared/persist";
import { apply, type Session } from "../shared/session";
import { ROLE_RANK, ROLES, type ClientMsg, type Role, type ServerMsg } from "../shared/types";
import { authOn, bearer, KeyStore, LOCAL, lastRejection, oauthVerifier, whoFromToken, whoFromUserId, type AgentKey, type Who } from "./auth";
import { challenge, checkAccessToken, issuerFromPublishableKey, protectedResourceMetadata, type OAuthConfig } from "./mcp-auth";
import { loadLibrary } from "./fixtures";
import { openStore, storeProblem } from "./store";

const PORT = Number(process.env.PORT ?? 8787);
// The commit a deployment was built from (written by the build in .replit), shown at /api/health.
const VERSION = (() => {
  try {
    return readFileSync(fileURLToPath(new URL("../.baton-version", import.meta.url)), "utf8").trim();
  } catch {
    return "dev";
  }
})();
const lib = loadLibrary();

// Runs, rules and agent keys outlive the server: in Postgres when DATABASE_URL is set (Replit's
// database), otherwise as files in the data folder (git-ignored locally; BATON_DATA_DIR elsewhere).
const DATA_DIR = process.env.BATON_DATA_DIR || fileURLToPath(new URL("../.baton-data/", import.meta.url));
const LEGACY_RULES = fileURLToPath(new URL("../.baton-rules.json", import.meta.url)); // before teams
const store = await openStore(DATA_DIR);
const logSaveError = (what: string) => (e: unknown) => console.error(`[save ${what}]`, (e as Error).message ?? e);
const keys = new KeyStore((await store.getDoc<AgentKey[]>("keys")) ?? [], (k) => void store.setDoc("keys", k).catch(logSaveError("keys")));
const usedIds = new Set(await store.runIds());

// Without sign-in, BATON_TOKEN (if set) is the one key agents send, and they run as BATON_USER.
const AGENT_TOKEN = process.env.BATON_TOKEN;
const LOCAL_OWNER = process.env.BATON_USER || "Priya";

// One team's rules and its bridge for connected agents. Live runs are held in memory and saved as
// they change; finished and earlier runs load from the store when someone opens them.
interface Team {
  id: string;
  rules: Rule[];
  projects: Project[];
  bridge: Bridge;
  mcp: McpHub; // agents connected through MCP (Claude, Cursor...), one run per MCP session
  notify: { slack?: string }; // where approval requests from real agents are posted
  origin?: string; // this server's public address, as the agent reached it (for links in messages)
}
interface Live {
  s: Session;
  team: string;
  start: () => void;
}
const teams = new Map<string, Promise<Team>>();
const sessions = new Map<string, Live>();

/** Keeps a run in memory and saves it as it changes. `from`: events already saved. */
function track(s: Session, team: string, start: () => void, from = 0): Live {
  const live = { s, team, start };
  sessions.set(s.id, live);
  usedIds.add(s.id);
  recordRun(s, (meta, fresh) => store.saveRun(s.id, team, meta, fresh), { from, onError: logSaveError(`run ${s.id}`) });
  return live;
}

function teamOf(id: string): Promise<Team> {
  let t = teams.get(id);
  if (!t) {
    t = loadTeam(id);
    teams.set(id, t);
  }
  return t;
}
async function loadTeam(id: string): Promise<Team> {
  let rules = (await store.getDoc<Rule[]>(`rules:${id}`)) ?? [];
  if (!rules.length && id === "local" && existsSync(LEGACY_RULES)) {
    try {
      rules = JSON.parse(readFileSync(LEGACY_RULES, "utf8")) as Rule[];
    } catch {
      /* unreadable: start empty */
    }
  }
  const team: Team = {
    id,
    rules,
    projects: (await store.getDoc<Project[]>(`projects:${id}`)) ?? [],
    notify: (await store.getDoc<{ slack?: string }>(`notify:${id}`)) ?? {},
    bridge: new Bridge(
      {
        owner: LOCAL_OWNER,
        gateTools: (process.env.BATON_GATE_TOOLS ?? "")
          .split(",")
          .map((x) => x.trim())
          .filter(Boolean),
        rules: () => team.rules,
        taken: (runId) => usedIds.has(runId),
      },
      (s) => {
        track(s, id, () => {});
        countRuleUse(s, (rid) => bump(team, rid));
        watchForApprovals(s, () => team.notify.slack, () => runLink(team, s.id));
      },
    ),
    mcp: new McpHub({ rules: () => team.rules, taken: (runId) => usedIds.has(runId) }, (s) => {
      track(s, id, () => {});
      watchForApprovals(s, () => team.notify.slack, () => runLink(team, s.id));
    }),
  };
  return team;
}
const runLink = (t: Team, runId: string) => `${process.env.BATON_PUBLIC_URL || t.origin || `http://localhost:${PORT}`}/#/s/${runId}`;
const originOf = (req: http.IncomingMessage) => {
  const host = req.headers["x-forwarded-host"] ?? req.headers.host;
  return host ? `${String(req.headers["x-forwarded-proto"] ?? "http").split(",")[0]}://${String(host).split(",")[0]}` : undefined;
};
const CANONICAL = (process.env.BATON_PUBLIC_URL || (process.env.CLERK_SECRET_KEY?.startsWith("sk_live_") ? "https://baton.pranavgudise.dev" : "")).replace(/\/+$/, "");
// OAuth for /mcp (Clerk as the authorization server). On when sign-in is on and the issuer is known.
const OAUTH_ISSUER = (process.env.BATON_OAUTH_ISSUER || issuerFromPublishableKey(process.env.VITE_CLERK_PUBLISHABLE_KEY || process.env.CLERK_PUBLISHABLE_KEY) || "").replace(/\/+$/, "");
const oauthFor = (req: http.IncomingMessage): OAuthConfig | null => {
  if (!authOn || !oauthVerifier || !OAUTH_ISSUER) return null;
  const origin = process.env.BATON_PUBLIC_URL || originOf(req);
  return origin ? { issuer: OAUTH_ISSUER, resource: process.env.BATON_MCP_RESOURCE || `${origin.replace(/\/+$/, "")}/mcp`, scopes: ["profile", "email"] } : null;
};
const saveProjects = (t: Team) => void store.setDoc(`projects:${t.id}`, t.projects).catch(logSaveError(`projects ${t.id}`));
const saveRules = (t: Team) => void store.setDoc(`rules:${t.id}`, t.rules).catch(logSaveError(`rules ${t.id}`));
const bump = (t: Team, id: string) => {
  t.rules = t.rules.map((r) => (r.id === id ? { ...r, applied: r.applied + 1 } : r));
  saveRules(t);
};

/** A run of this team: live in memory, or loaded from the store (and closed out if it never finished). */
async function runOf(id: string, team: string): Promise<Live | null> {
  const live = sessions.get(id);
  if (live) return live.team === team ? live : null;
  const saved = await store.loadRun(id);
  if (!saved || saved.team !== team) return null;
  if (sessions.has(id)) return sessions.get(id)!; // loaded meanwhile
  return track(restoreRun(saved), team, () => {}, saved.events.length);
}

function create(spec: RunSpec, team: Team): Session {
  let id = Math.random().toString(36).slice(2, 9);
  while (usedIds.has(id)) id = Math.random().toString(36).slice(2, 9);
  const built = buildRun(id, spec, lib, team.rules);
  countRuleUse(built.session, (rid) => bump(team, rid));
  let started = false;
  const start = () => {
    if (started) return;
    started = true;
    built.session.start();
    built.run().catch((e) => console.error(`[${id}]`, e));
  };
  if (spec.project && team.projects.some((p) => p.id === spec.project)) built.session.project = spec.project;
  track(built.session, team.id, start);
  if (built.autostart) start();
  return built.session;
}

// The hosted build of the interface (npm run build:hosted), served from the same address.
const WEB_DIR = fileURLToPath(new URL("../dist-hosted/", import.meta.url));
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json",
  ".woff2": "font/woff2",
};
function serveWeb(pathname: string, res: http.ServerResponse): boolean {
  if (!existsSync(WEB_DIR)) return false;
  const rel = normalize(decodeURIComponent(pathname))
    .replace(/^(\.\.[/\\])+/, "")
    .replace(/^[/\\]+/, "");
  let file = join(WEB_DIR, rel);
  // Plain pages such as /privacy are served from privacy.html.
  if (rel && !extname(rel) && existsSync(`${file}.html`)) file = `${file}.html`;
  if (!file.startsWith(WEB_DIR) || !existsSync(file) || statSync(file).isDirectory()) file = join(WEB_DIR, "index.html");
  const cache = file.includes("/assets/") ? "public, max-age=31536000, immutable" : "no-cache";
  res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "cache-control": cache });
  res.end(readFileSync(file));
  return true;
}

const json = (res: http.ServerResponse, code: number, body: unknown) => {
  res.writeHead(code, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};
async function body<T>(req: http.IncomingMessage): Promise<T> {
  let b = "";
  for await (const chunk of req) b += chunk;
  return JSON.parse(b || "{}") as T;
}
async function who(token: string | null): Promise<Who | null> {
  if (!authOn) return LOCAL;
  try {
    return await whoFromToken(token);
  } catch (e) {
    console.error("[auth]", (e as Error).message);
    return null;
  }
}
const SIGN_IN = { error: "Sign in to Baton first." };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://x");
  const path = url.pathname;
  // One public address. Once production sign-in is on (Clerk production keys only work on the domain
  // they were made for), pages opened at any other address go to it. Agents' calls (/api, /mcp, /ws,
  // /.well-known) are left alone so connected agents keep working through the move.
  if (CANONICAL && req.method === "GET" && !/^\/(api|mcp|ws|\.well-known)(\/|$)/.test(path)) {
    const host = String(req.headers["x-forwarded-host"] ?? req.headers.host ?? "").split(",")[0];
    if (host && host !== new URL(CANONICAL).host && !host.startsWith("localhost")) {
      res.writeHead(301, { location: `${CANONICAL}${req.url ?? "/"}` });
      return res.end();
    }
  }
  if (path === "/api/health") return json(res, 200, { ok: true, version: VERSION, runs: sessions.size, auth: authOn, mcpOAuth: authOn && !!oauthVerifier && !!OAUTH_ISSUER ? OAUTH_ISSUER : false, store: store.kind, ...(storeProblem ? { storeProblem } : {}) });

  // Agents connect with a key. Never break the agent because of Baton: errors answer with "carry on".
  if (req.method === "POST" && path === "/api/bridge/claude") {
    const token = bearer(req.headers.authorization);
    let team: Team;
    let as: string | undefined;
    const key = token && token.startsWith("bk_") ? keys.find(token) : undefined;
    if (key) {
      team = await teamOf(key.team);
      as = key.name;
    } else if (!authOn && (!AGENT_TOKEN || token === AGENT_TOKEN)) team = await teamOf("local");
    else return json(res, 401, { error: "Wrong or missing agent key. Make one on the Team page." });
    team.origin = originOf(req) ?? team.origin;
    try {
      const payload = await body<HookPayload>(req);
      const answer = await team.bridge.handle(payload, as);
      // The run's id, so the plugin can show its link: #/s/<id>.
      const run = team.bridge.sessionFor(payload.session_id || "unknown")?.id;
      if (run) res.setHeader("x-baton-run", run);
      return json(res, 200, answer);
    } catch (e) {
      console.error("[bridge]", e);
      return json(res, 200, {});
    }
  }

  // Public OAuth metadata for the MCP server (RFC 9728), at the path derived from the resource URL
  // and at the bare path for clients that look there. Older clients ask the resource's origin for
  // the authorization server's metadata; that's passed through from Clerk.
  if (req.method === "GET" && (path === "/.well-known/oauth-protected-resource/mcp" || path === "/.well-known/oauth-protected-resource")) {
    const c = oauthFor(req);
    if (!c) return json(res, 404, { error: "OAuth isn't set up on this server." });
    res.setHeader("access-control-allow-origin", "*");
    res.setHeader("cache-control", "public, max-age=300");
    return json(res, 200, protectedResourceMetadata(c));
  }
  if (req.method === "GET" && (path === "/.well-known/oauth-authorization-server" || path === "/.well-known/oauth-authorization-server/mcp")) {
    const c = oauthFor(req);
    if (!c) return json(res, 404, { error: "OAuth isn't set up on this server." });
    try {
      const r = await fetch(`${c.issuer}/.well-known/oauth-authorization-server`, { signal: AbortSignal.timeout(8000) });
      res.setHeader("access-control-allow-origin", "*");
      res.setHeader("cache-control", "public, max-age=300");
      return json(res, r.status, await r.json());
    } catch {
      return json(res, 502, { error: "Couldn't reach the authorization server." });
    }
  }

  // MCP (Streamable HTTP): agents in any MCP client work with the team through Baton's tools.
  // Same agent keys as the Claude Code bridge. JSON replies only; no server-sent stream.
  if (path === "/mcp") {
    // Signed in with an agent key (bk_...), a Clerk OAuth access token, or nothing when sign-in is off.
    const token = bearer(req.headers.authorization);
    const oauth = oauthFor(req);
    const refuse = (why?: string) => {
      res.setHeader("www-authenticate", challenge(oauth, why ? { code: "invalid_token", description: why } : undefined));
      return json(res, 401, { error: why ? `Sign-in refused: ${why}.` : "Sign in to use Baton's MCP server." });
    };
    let team: Team;
    let as: string;
    if (token?.startsWith("bk_")) {
      const key = keys.find(token);
      if (!key) return refuse("that agent key isn't valid");
      team = await teamOf(key.team);
      as = key.name;
    } else if (!authOn) {
      if (AGENT_TOKEN && token !== AGENT_TOKEN) return refuse("wrong token");
      team = await teamOf("local");
      as = LOCAL_OWNER;
    } else if (token && oauth && oauthVerifier) {
      const r = await checkAccessToken(token, oauth, oauthVerifier);
      if (!r.ok) {
        console.error(`[mcp] OAuth token refused: ${r.why}`);
        return refuse(r.why);
      }
      const who = await whoFromUserId(r.userId);
      team = await teamOf(who.team);
      as = who.name;
    } else return refuse(token ? "use an agent key or sign in" : undefined);
    if (req.method === "GET") {
      res.writeHead(405, { allow: "POST, DELETE" });
      return res.end();
    }
    team.origin = originOf(req) ?? team.origin;
    const sid = String(req.headers["mcp-session-id"] ?? "");
    if (req.method === "DELETE") return json(res, 200, {});
    if (req.method !== "POST") return json(res, 405, { error: "POST only" });
    let m: Rpc;
    try {
      m = await body<Rpc>(req);
    } catch {
      return json(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Couldn't read that as JSON." } });
    }
    if (Array.isArray(m)) return json(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32600, message: "Send one message per request." } });
    if (m.method === "initialize") {
      const conn = randomUUID();
      const client = String(((m.params?.clientInfo as { name?: string }) ?? {}).name ?? "An agent").slice(0, 40);
      team.mcp.open(conn, as, client);
      res.setHeader("mcp-session-id", conn);
      return json(res, 200, { jsonrpc: "2.0", id: m.id ?? null, result: initializeResult(m.params?.protocolVersion, VERSION) });
    }
    if (!sid || !team.mcp.has(sid)) return json(res, sid ? 404 : 400, { jsonrpc: "2.0", id: m.id ?? null, error: { code: -32001, message: "Unknown or expired session. Initialize again." } });
    try {
      const reply = await answerRpc(team.mcp, sid, m, (runId) => runLink(team, runId));
      if (!reply) {
        res.writeHead(202);
        return res.end();
      }
      return json(res, 200, reply);
    } catch (e) {
      console.error("[mcp]", e);
      return json(res, 200, { jsonrpc: "2.0", id: m.id ?? null, error: { code: -32603, message: "Baton hit an error with that call." } });
    }
  }

  if (path.startsWith("/api/")) {
    const me = await who(bearer(req.headers.authorization));
    if (!me) return json(res, 401, { ...SIGN_IN, reason: lastRejection });
    const team = await teamOf(me.team);

    if (path === "/api/me") return json(res, 200, { ...me, auth: authOn });

    if (path === "/api/rules" && req.method === "GET") return json(res, 200, team.rules);
    if (path === "/api/rules" && req.method === "POST") {
      const r = await body<Omit<Rule, "id" | "created" | "applied">>(req);
      const rule: Rule = { ...r, ...(authOn ? { by: me.name } : {}), id: nextRuleId(team.rules), created: Date.now(), applied: 0 };
      team.rules = [...team.rules, rule];
      saveRules(team);
      return json(res, 201, rule);
    }
    const del = /^\/api\/rules\/(R\d+)$/.exec(path);
    if (del && req.method === "DELETE") {
      team.rules = team.rules.filter((r) => r.id !== del[1]);
      saveRules(team);
      return json(res, 200, {});
    }

    // Projects: anyone on the team can make one and file runs; admins rename and delete.
    if (path === "/api/projects" && req.method === "GET") return json(res, 200, team.projects);
    if (path === "/api/projects" && req.method === "POST") {
      const name = cleanName((await body<{ name?: string }>(req)).name ?? "");
      if (!name) return json(res, 400, { error: "Name the project." });
      const p: Project = { id: newProjectId(), name, by: me.name || "you", created: Date.now() };
      team.projects = [...team.projects, p];
      saveProjects(team);
      return json(res, 201, p);
    }
    const proj = /^\/api\/projects\/(p\w+)$/.exec(path);
    if (proj && (req.method === "PATCH" || req.method === "DELETE")) {
      if (me.maxRole !== "approver") return json(res, 403, { error: "Only team admins can rename or delete projects." });
      if (!team.projects.some((p) => p.id === proj[1])) return json(res, 404, { error: "No such project" });
      if (req.method === "DELETE") team.projects = team.projects.filter((p) => p.id !== proj[1]);
      else {
        const name = cleanName((await body<{ name?: string }>(req)).name ?? "");
        if (!name) return json(res, 400, { error: "Name the project." });
        team.projects = team.projects.map((p) => (p.id === proj[1] ? { ...p, name } : p));
      }
      saveProjects(team);
      return json(res, 200, {});
    }
    const moving = /^\/api\/sessions\/([\w-]+)\/project$/.exec(path);
    if (moving && req.method === "POST") {
      const to = (await body<{ project?: string | null }>(req)).project ?? null;
      if (to && !team.projects.some((p) => p.id === to)) return json(res, 404, { error: "No such project" });
      const x = await runOf(moving[1], team.id);
      if (!x) return json(res, 404, { error: "No such run" });
      x.s.moveTo(to);
      return json(res, 200, x.s.meta());
    }

    // Where approval requests go (Slack). Everyone sees whether it's set; admins change it.
    if (path === "/api/notify" && req.method === "GET") return json(res, 200, { slack: team.notify.slack ? maskWebhook(team.notify.slack) : null });
    if (path.startsWith("/api/notify") && me.maxRole !== "approver") return json(res, 403, { error: "Only team admins can change notifications." });
    if (path === "/api/notify" && req.method === "PUT") {
      const slack = String((await body<{ slack?: string }>(req)).slack ?? "").trim();
      const problem = slack ? webhookProblem(slack) : null;
      if (problem) return json(res, 400, { error: problem });
      team.notify = slack ? { slack } : {};
      await store.setDoc(`notify:${team.id}`, team.notify);
      return json(res, 200, { slack: slack ? maskWebhook(slack) : null });
    }
    if (path === "/api/notify/test" && req.method === "POST") {
      if (!team.notify.slack) return json(res, 400, { error: "Save a webhook first." });
      try {
        await postToWebhook(team.notify.slack, { text: `:wave: Baton is connected. Approval requests from this team's agents will show up here, with a link to approve or deny.` });
        return json(res, 200, {});
      } catch (e) {
        return json(res, 502, { error: `Slack didn't take it (${(e as Error).message}).` });
      }
    }

    if (path === "/api/keys" && req.method === "GET") return json(res, 200, keys.list(team.id));
    if (path === "/api/keys" && req.method === "POST") {
      if (!authOn) return json(res, 400, { error: "Agent keys need sign-in. Locally, use BATON_TOKEN." });
      return json(res, 201, keys.create(me, (await body<{ label?: string }>(req)).label ?? ""));
    }
    const delKey = /^\/api\/keys\/(\w+)$/.exec(path);
    if (delKey && req.method === "DELETE") return json(res, keys.remove(team.id, delKey[1]) ? 200 : 404, {});

    if (req.method === "GET" && path === "/api/sessions") {
      // Saved runs, newest first, with live ones showing their current state; runs too new to be
      // saved yet go on top.
      const saved = await store.listRuns(team.id);
      const seen = new Set(saved.map((r) => r.id));
      const now = Date.now();
      const fresh: RunSummary[] = [...sessions.values()]
        .filter((x) => x.team === team.id && !seen.has(x.s.id))
        .map((x) => ({ ...x.s.meta(), updated: now }));
      const list = [...fresh.reverse(), ...saved.map((r) => (sessions.has(r.id) ? { ...sessions.get(r.id)!.s.meta(), updated: r.updated } : r))];
      return json(res, 200, list);
    }
    const started = /^\/api\/sessions\/([\w-]+)\/start$/.exec(path);
    if (req.method === "POST" && started) {
      const x = await runOf(started[1], team.id);
      if (!x) return json(res, 404, { error: "No such run" });
      x.start();
      return json(res, 200, x.s.meta());
    }
    if (req.method === "POST" && path === "/api/sessions") {
      try {
        const spec = await body<RunSpec>(req);
        if (authOn) spec.you = me.name;
        if (!spec?.you?.trim()) return json(res, 400, { error: "Enter your name." });
        return json(res, 201, create(spec, team).meta());
      } catch (e) {
        return json(res, 400, { error: (e as Error).message });
      }
    }
    return json(res, 404, { error: "Not found" });
  }

  if (req.method === "GET" && serveWeb(path, res)) return;
  json(res, 404, { error: "Not found" });
});

const wss = new WebSocketServer({ server, path: "/ws" });
const send = (ws: WebSocket, m: ServerMsg) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(m));

wss.on("connection", async (ws, req) => {
  const q = new URL(req.url ?? "/", "http://x").searchParams;
  const me = await who(q.get("token"));
  if (!me) return ws.close(4401, "Sign in to Baton first.");
  const x = await runOf(q.get("session") ?? "", me.team);
  if (!x) return ws.close(4404, "No such session");
  const s = x.s;
  // Signed in, the name is the account's and the role can't go above the person's place in the team.
  const name = (authOn ? me.name : (q.get("name") ?? "")).trim().slice(0, 40);
  const asked = (ROLES as string[]).includes(q.get("role") ?? "") ? (q.get("role") as Role) : "viewer";
  const role = ROLE_RANK[asked] > ROLE_RANK[me.maxRole] ? me.maxRole : asked;
  if (!name || name === "agent" || name === "system") return ws.close(4400, "Pick a different name");

  s.join(name, role);
  send(ws, { type: "snapshot", meta: s.meta(), events: s.events, you: { name, role: s.roleOf(name) ?? role } });
  const unsubscribe = s.subscribe((sig) => (sig.type === "event" ? send(ws, { type: "event", ev: sig.ev }) : send(ws, { type: "meta", meta: s.meta() })));

  ws.on("message", (raw) => {
    let m: ClientMsg;
    try {
      m = JSON.parse(String(raw)) as ClientMsg;
    } catch {
      return send(ws, { type: "error", message: "Unreadable message." });
    }
    const r = apply(s, name, m);
    if (!r.ok) send(ws, { type: "error", message: r.error });
  });
  ws.on("close", () => {
    unsubscribe();
    s.leave(name);
  });
});

// Runs that were going when the server last stopped can't continue: their agents were in memory.
// Close them out now, so their logs say so and nothing looks like it's still waiting.
for (const saved of await store.unfinished()) {
  const s = restoreRun(saved);
  const rec = recordRun(s, (meta, fresh) => store.saveRun(s.id, saved.team, meta, fresh), { from: saved.events.length, onError: logSaveError(`run ${s.id}`) });
  await rec.flush();
  rec.stop();
}

server.listen(PORT, () => console.log(`session server on http://localhost:${PORT}${authOn ? " (sign-in on)" : ""}, saving to ${store.kind}`));
