// Optional session server, for real multiplayer across different computers. The demo page runs the
// same sessions in the browser instead (src/runtime/local.ts).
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
import { ROLES, type ClientMsg, type Role, type ServerMsg } from "../shared/types";
import { loadLibrary } from "./fixtures";

const PORT = Number(process.env.PORT ?? 8787);
const lib = loadLibrary();
const sessions = new Map<string, { s: Session; start: () => void }>(); // in memory

// The team's rulebook survives restarts. Locally it sits next to the server (git-ignored); when
// hosted, BATON_DATA_DIR points at a mounted volume.
const DATA_DIR = process.env.BATON_DATA_DIR;
if (DATA_DIR) mkdirSync(DATA_DIR, { recursive: true });
const RULES_FILE = DATA_DIR ? join(DATA_DIR, "rules.json") : fileURLToPath(new URL("../.baton-rules.json", import.meta.url));

// When hosted, agents must send this token (BATON_URL + BATON_TOKEN in scripts/baton-hook.mjs).
const AGENT_TOKEN = process.env.BATON_TOKEN;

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
  const rel = normalize(decodeURIComponent(pathname)).replace(/^(\.\.[/\\])+/, "").replace(/^[/\\]+/, "");
  let file = join(WEB_DIR, rel);
  if (!file.startsWith(WEB_DIR) || !existsSync(file) || statSync(file).isDirectory()) file = join(WEB_DIR, "index.html");
  const cache = file.includes("/assets/") ? "public, max-age=31536000, immutable" : "no-cache";
  res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "cache-control": cache });
  res.end(readFileSync(file));
  return true;
}
let rules: Rule[] = (() => {
  try {
    return JSON.parse(readFileSync(RULES_FILE, "utf8")) as Rule[];
  } catch {
    return [];
  }
})();
const saveRules = () => writeFileSync(RULES_FILE, JSON.stringify(rules, null, 2));
const bump = (id: string) => {
  rules = rules.map((r) => (r.id === id ? { ...r, applied: r.applied + 1 } : r));
  saveRules();
};

// Real agents (Claude Code through its hooks) open runs here; see dogfood/README.md.
const bridge = new Bridge(
  {
    owner: process.env.BATON_USER || "Priya",
    gateTools: (process.env.BATON_GATE_TOOLS ?? "").split(",").map((t) => t.trim()).filter(Boolean),
    rules: () => rules,
  },
  (s) => {
    sessions.set(s.id, { s, start: () => {} });
    countRuleUse(s, bump);
  },
);

function create(spec: RunSpec): Session {
  const id = Math.random().toString(36).slice(2, 9);
  const built = buildRun(id, spec, lib, rules);
  countRuleUse(built.session, bump);
  let started = false;
  const start = () => {
    if (started) return;
    started = true;
    built.session.start();
    built.run().catch((e) => console.error(`[${id}]`, e));
  };
  sessions.set(id, { s: built.session, start });
  if (built.autostart) start();
  return built.session;
}

const json = (res: http.ServerResponse, code: number, body: unknown) => {
  res.writeHead(code, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://x");
  if (url.pathname === "/api/health") return json(res, 200, { ok: true, runs: sessions.size });
  if (req.method === "POST" && url.pathname === "/api/bridge/claude") {
    if (AGENT_TOKEN && req.headers.authorization !== `Bearer ${AGENT_TOKEN}`) return json(res, 401, { error: "Wrong or missing BATON_TOKEN" });
    let body = "";
    for await (const chunk of req) body += chunk;
    try {
      return json(res, 200, await bridge.handle(JSON.parse(body) as HookPayload));
    } catch (e) {
      console.error("[bridge]", e);
      return json(res, 200, {}); // never break the agent because of Baton
    }
  }
  if (url.pathname === "/api/rules" && req.method === "GET") return json(res, 200, rules);
  if (url.pathname === "/api/rules" && req.method === "POST") {
    let body = "";
    for await (const chunk of req) body += chunk;
    const r = JSON.parse(body) as Omit<Rule, "id" | "created" | "applied">;
    const rule: Rule = { ...r, id: nextRuleId(rules), created: Date.now(), applied: 0 };
    rules = [...rules, rule];
    saveRules();
    return json(res, 201, rule);
  }
  const del = /^\/api\/rules\/(R\d+)$/.exec(url.pathname);
  if (del && req.method === "DELETE") {
    rules = rules.filter((r) => r.id !== del[1]);
    saveRules();
    return json(res, 200, {});
  }
  if (req.method === "GET" && url.pathname === "/api/sessions") return json(res, 200, [...sessions.values()].reverse().map((x) => x.s.meta()));
  const started = /^\/api\/sessions\/([\w-]+)\/start$/.exec(url.pathname);
  if (req.method === "POST" && started) {
    const x = sessions.get(started[1]);
    if (!x) return json(res, 404, { error: "No such run" });
    x.start();
    return json(res, 200, x.s.meta());
  }
  if (req.method === "POST" && url.pathname === "/api/sessions") {
    let body = "";
    for await (const chunk of req) body += chunk;
    try {
      const spec = JSON.parse(body) as RunSpec;
      if (!spec?.you?.trim()) return json(res, 400, { error: "Enter your name." });
      return json(res, 201, create(spec).meta());
    } catch (e) {
      return json(res, 400, { error: (e as Error).message });
    }
  }
  if (req.method === "GET" && !url.pathname.startsWith("/api/") && serveWeb(url.pathname, res)) return;
  json(res, 404, { error: "Not found" });
});

const wss = new WebSocketServer({ server, path: "/ws" });
const send = (ws: WebSocket, m: ServerMsg) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(m));

wss.on("connection", (ws, req) => {
  const q = new URL(req.url ?? "/", "http://x").searchParams;
  const s = sessions.get(q.get("session") ?? "")?.s;
  const name = (q.get("name") ?? "").trim().slice(0, 40);
  const role = (ROLES as string[]).includes(q.get("role") ?? "") ? (q.get("role") as Role) : "viewer";
  if (!s) return ws.close(4404, "No such session");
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

server.listen(PORT, () => console.log(`session server on http://localhost:${PORT}`));
