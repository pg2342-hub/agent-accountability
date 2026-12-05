import http from "node:http";
import { WebSocketServer, type WebSocket } from "ws";
import { ROLES, type ClientMsg, type Role, type ServerMsg } from "../shared/types";
import { runCashRun, usd } from "./agents/cashrun";
import { loadPlans, loadWeeks } from "./fixtures";
import { Session, type Result } from "./session";

const PORT = Number(process.env.PORT ?? 8787);
const weeks = loadWeeks();
const plans = loadPlans();
const sessions = new Map<string, Session>(); // in memory: restarting the server clears them

function create(caseId: string, creator: string, stepMs: number): Session {
  const week = weeks.get(caseId);
  const plan = plans.get(caseId);
  if (!week || !plan) throw new Error(`Unknown week ${caseId}`);
  const id = `${caseId.toLowerCase()}-${Math.random().toString(36).slice(2, 7)}`;
  const s = new Session(
    id,
    `Weekly cash run: ${week.brand.label} (${caseId})`,
    `Draft this week's bill payments and reserve sweep for ${week.brand.label} without letting operating cash fall below ${usd(week.policy.operating_floor)}.`,
    creator,
  );
  sessions.set(id, s);
  runCashRun(s, week, plan, { stepMs }).catch((e) => console.error(`[${id}]`, e));
  return s;
}

function handle(s: Session, name: string, m: ClientMsg): Result {
  switch (m.type) {
    case "comment": return s.comment(name, m.text, m.ref);
    case "steer": return s.steer(name, m.text, m.ref);
    case "pause": return s.pause(name);
    case "resume": return s.resume(name);
    case "take": return s.take(name);
    case "handoff": return s.handoff(name, m.to, m.note);
    case "decide": return s.decide(name, m.gate, m.approve, m.reason);
  }
}

const json = (res: http.ServerResponse, code: number, body: unknown) => {
  res.writeHead(code, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://x");
  if (req.method === "GET" && url.pathname === "/api/weeks") {
    return json(res, 200, [...weeks.values()].map((w) => ({ caseId: w.case_id, brand: w.brand.label, bills: w.bills.length })));
  }
  if (req.method === "GET" && url.pathname === "/api/sessions") {
    return json(res, 200, [...sessions.values()].reverse().map((s) => s.meta()));
  }
  if (req.method === "POST" && url.pathname === "/api/sessions") {
    let body = "";
    for await (const chunk of req) body += chunk;
    try {
      const { caseId, creator, stepMs } = JSON.parse(body) as { caseId: string; creator: string; stepMs?: number };
      if (!creator?.trim()) return json(res, 400, { error: "Enter your name." });
      return json(res, 201, create(caseId, creator.trim(), Math.max(0, Math.min(10_000, stepMs ?? 1500))).meta());
    } catch (e) {
      return json(res, 400, { error: (e as Error).message });
    }
  }
  json(res, 404, { error: "Not found" });
});

const wss = new WebSocketServer({ server, path: "/ws" });
const send = (ws: WebSocket, m: ServerMsg) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(m));

wss.on("connection", (ws, req) => {
  const q = new URL(req.url ?? "/", "http://x").searchParams;
  const s = sessions.get(q.get("session") ?? "");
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
    const r = handle(s, name, m);
    if (!r.ok) send(ws, { type: "error", message: r.error });
  });
  ws.on("close", () => {
    unsubscribe();
    s.leave(name);
  });
});

server.listen(PORT, () => console.log(`session server on http://localhost:${PORT}`));
