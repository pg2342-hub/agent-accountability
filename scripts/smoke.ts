// End-to-end check over real sockets: Alice starts a run, Bob joins, Alice steers and hands off,
// Bob steers, Alice approves every gate. Usage: npx tsx scripts/smoke.ts (server on :8787).
import WebSocket from "ws";
import type { ClientMsg, Ev, ServerMsg } from "../shared/types";

const base = process.env.BASE ?? "http://localhost:8787";
const meta = await (await fetch(`${base}/api/sessions`, {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ kind: "recorded", caseId: "W-04", you: "alice", stepMs: 150 }),
})).json();

function connect(name: string, role: string) {
  const ws = new WebSocket(`${base.replace("http", "ws")}/ws?session=${meta.id}&name=${name}&role=${role}`);
  const events: Ev[] = [];
  const errors: string[] = [];
  const handlers: ((e: Ev) => void)[] = [];
  ws.on("message", (raw) => {
    const m = JSON.parse(String(raw)) as ServerMsg;
    if (m.type === "snapshot") events.push(...m.events);
    if (m.type === "event") { events.push(m.ev); handlers.forEach((h) => h(m.ev)); }
    if (m.type === "error") errors.push(m.message);
  });
  const ready = new Promise((r) => ws.on("open", r));
  return { ws, events, errors, ready, on: (h: (e: Ev) => void) => handlers.push(h), send: (m: ClientMsg) => ws.send(JSON.stringify(m)) };
}

const alice = connect("alice", "approver");
const bob = connect("bob", "steerer");
await Promise.all([alice.ready, bob.ready]);

alice.on((e) => { if (e.kind === "gate.requested") alice.send({ type: "decide", gate: e.seq, approve: true, reason: "" }); });
bob.send({ type: "steer", text: "hold B0402" });          // rejected: Bob has no baton
alice.send({ type: "steer", text: "hold B0403 confirm the PO first" });
alice.send({ type: "handoff", to: "bob", note: "Heading out; B0403 is held, watch the sweep" });
await new Promise((r) => setTimeout(r, 300));
bob.send({ type: "steer", text: "sweep 120000" });
bob.send({ type: "comment", text: "Sweep trimmed until the Amazon payout lands", ref: 3 });

const done = await new Promise<Ev>((r) => { const t = setInterval(() => { const d = bob.events.find((e) => e.kind === "session.done"); if (d) { clearInterval(t); r(d); } }, 50); });
console.log(`session ${meta.id}: ${bob.events.length} events seen by bob, ${alice.events.length} by alice`);
for (const e of bob.events.filter((e) => e.author !== "agent" || e.cause !== undefined || e.kind === "session.done"))
  console.log(`#${e.seq}`.padEnd(5), e.author.padEnd(7), e.kind.padEnd(15), e.cause ? `(cause #${e.cause}) ` : "", e.text.slice(0, 110));
console.log("bob's errors:", bob.errors);
const ok = bob.errors.length === 1 && alice.events.length === bob.events.length && /changed by people/.test(done.text);
console.log(ok ? "SMOKE OK" : "SMOKE FAILED");
alice.ws.close(); bob.ws.close();
process.exit(ok ? 0 : 1);
