// The session server, for real multiplayer across computers (the demo page runs the same sessions in
// the browser instead). Hosted, it also serves the interface and signs people in with Clerk: runs, rules
// and agent keys belong to a team, and roles are capped by the person's place in it (server/auth.ts).
import "./env";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer, type WebSocket } from "ws";
import { Bridge, type HookPayload } from "../shared/bridge";
import { nextRuleId, type Rule } from "../shared/rules";
import { buildRun, type RunSpec } from "../shared/runs";
import { countRuleUse } from "../src/runtime/count";
import { apply, type Session } from "../shared/session";
import { ROLE_RANK, ROLES, type ClientMsg, type Role, type ServerMsg } from "../shared/types";
import { authOn, bearer, KeyStore, LOCAL, lastRejection, whoFromToken, type Who } from "./auth";
import { loadLibrary } from "./fixtures";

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

// Saved state (rules, agent keys) survives restarts. Locally it sits next to the server (git-ignored);
// hosted, BATON_DATA_DIR points at a mounted volume.
const DATA_DIR = process.env.BATON_DATA_DIR || fileURLToPath(new URL("../.baton-data/", import.meta.url));
mkdirSync(join(DATA_DIR, "rules"), { recursive: true });
const LEGACY_RULES = fileURLToPath(new URL("../.baton-rules.json", import.meta.url)); // before teams
const keys = new KeyStore(join(DATA_DIR, "keys.json"));

// Without sign-in, BATON_TOKEN (if set) is the one key agents send, and they run as BATON_USER.
const AGENT_TOKEN = process.env.BATON_TOKEN;
const LOCAL_OWNER = process.env.BATON_USER || "Priya";

// One team's rules and its bridge for connected agents. Live runs are held in memory.
interface Team {
  id: string;
  rules: Rule[];
  bridge: Bridge;
}
const teams = new Map<string, Team>();
const sessions = new Map<string, { s: Session; team: string; start: () => void }>();

const rulesFile = (team: string) => join(DATA_DIR, "rules", `${team.replace(/[^\w-]/g, "_")}.json`);
function teamOf(id: string): Team {
  let t = teams.get(id);
  if (t) return t;
  let rules: Rule[] = [];
  for (const f of [rulesFile(id), ...(id === "local" ? [LEGACY_RULES] : [])]) {
    try {
      rules = JSON.parse(readFileSync(f, "utf8")) as Rule[];
      break;
    } catch {
      /* none yet */
    }
  }
  const team: Team = {
    id,
    rules,
    bridge: new Bridge(
      {
        owner: LOCAL_OWNER,
        gateTools: (process.env.BATON_GATE_TOOLS ?? "")
          .split(",")
          .map((x) => x.trim())
          .filter(Boolean),
        rules: () => team.rules,
      },
      (s) => {
        sessions.set(s.id, { s, team: id, start: () => {} });
        countRuleUse(s, (rid) => bump(team, rid));
      },
    ),
  };
  teams.set(id, team);
  return team;
}
const saveRules = (t: Team) => writeFileSync(rulesFile(t.id), JSON.stringify(t.rules, null, 2));
const bump = (t: Team, id: string) => {
  t.rules = t.rules.map((r) => (r.id === id ? { ...r, applied: r.applied + 1 } : r));
  saveRules(t);
};

function create(spec: RunSpec, team: Team): Session {
  const id = Math.random().toString(36).slice(2, 9);
  const built = buildRun(id, spec, lib, team.rules);
  countRuleUse(built.session, (rid) => bump(team, rid));
  let started = false;
  const start = () => {
    if (started) return;
    started = true;
    built.session.start();
    built.run().catch((e) => console.error(`[${id}]`, e));
  };
  sessions.set(id, { s: built.session, team: team.id, start });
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
  if (path === "/api/health") return json(res, 200, { ok: true, version: VERSION, runs: sessions.size, auth: authOn });

  // Agents connect with a key. Never break the agent because of Baton: errors answer with "carry on".
  if (req.method === "POST" && path === "/api/bridge/claude") {
    const token = bearer(req.headers.authorization);
    let team: Team;
    let as: string | undefined;
    const key = token && token.startsWith("bk_") ? keys.find(token) : undefined;
    if (key) {
      team = teamOf(key.team);
      as = key.name;
    } else if (!authOn && (!AGENT_TOKEN || token === AGENT_TOKEN)) team = teamOf("local");
    else return json(res, 401, { error: "Wrong or missing agent key. Make one on the Team page." });
    try {
      return json(res, 200, await team.bridge.handle(await body<HookPayload>(req), as));
    } catch (e) {
      console.error("[bridge]", e);
      return json(res, 200, {});
    }
  }

  if (path.startsWith("/api/")) {
    const me = await who(bearer(req.headers.authorization));
    if (!me) return json(res, 401, { ...SIGN_IN, reason: lastRejection });
    const team = teamOf(me.team);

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

    if (path === "/api/keys" && req.method === "GET") return json(res, 200, keys.list(team.id));
    if (path === "/api/keys" && req.method === "POST") {
      if (!authOn) return json(res, 400, { error: "Agent keys need sign-in. Locally, use BATON_TOKEN." });
      return json(res, 201, keys.create(me, (await body<{ label?: string }>(req)).label ?? ""));
    }
    const delKey = /^\/api\/keys\/(\w+)$/.exec(path);
    if (delKey && req.method === "DELETE") return json(res, keys.remove(team.id, delKey[1]) ? 200 : 404, {});

    const mine = [...sessions.values()].filter((x) => x.team === team.id);
    if (req.method === "GET" && path === "/api/sessions")
      return json(
        res,
        200,
        mine.reverse().map((x) => x.s.meta()),
      );
    const started = /^\/api\/sessions\/([\w-]+)\/start$/.exec(path);
    if (req.method === "POST" && started) {
      const x = sessions.get(started[1]);
      if (!x || x.team !== team.id) return json(res, 404, { error: "No such run" });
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
  const x = sessions.get(q.get("session") ?? "");
  if (!x || x.team !== me.team) return ws.close(4404, "No such session");
  const s = x.s;
  // Signed in, the name is the account's and the role can't go above the person's place in the team.
  const name = (authOn ? me.name : (q.get("name") ?? "")).trim().slice(0, 40);
  const asked = (ROLES as string[]).includes(q.get("role") ?? "") ? (q.get("role") as Role) : "viewer";
  const role = ROLE_RANK[asked] > ROLE_RANK[me.maxRole] ? me.maxRole : asked;
  if (!name || name === "agent" || name === "system") return ws.close(4400, "Pick a different name");

  s.join(name, role);
  send(ws, { type: "snapshot", meta: s.meta(), events: s.events, you: { name, role } });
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

server.listen(PORT, () => console.log(`session server on http://localhost:${PORT}${authOn ? " (sign-in on)" : ""}`));
