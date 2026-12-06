// Plays the team for a live Claude Code run: joins the first Claude Code session as the approver,
// sends one message after the agent's first tool call, and approves risky commands.
// Usage: npx tsx scripts/team-sim.ts (with the session server running)
import WebSocket from "ws";
import type { ServerMsg } from "../shared/types";

const base = process.env.BATON_URL ?? "http://localhost:8787";
const name = process.env.BATON_USER ?? "Priya";
const deadline = Date.now() + 240_000;
let id = "";
while (!id && Date.now() < deadline) {
  const list = (await (await fetch(`${base}/api/sessions`)).json()) as { id: string; title: string }[];
  id = list.find((m) => m.id.startsWith("cc-"))?.id ?? "";
  if (!id) await new Promise((r) => setTimeout(r, 500));
}
if (!id) throw new Error("No Claude Code session showed up");
console.log("joined", id);
const ws = new WebSocket(`${base.replace("http", "ws")}/ws?session=${id}&name=${name}&role=approver`);
let steered = false;
ws.on("message", (raw) => {
  const m = JSON.parse(String(raw)) as ServerMsg;
  const evs = m.type === "snapshot" ? m.events : m.type === "event" ? [m.ev] : [];
  for (const e of evs) {
    console.log(`#${e.seq} ${e.author} ${e.kind}: ${e.text.slice(0, 120)}`);
    if (e.kind === "agent.action" && !steered) {
      steered = true;
      ws.send(JSON.stringify({ type: "steer", text: "Keep the haiku to exactly three lines, and add the word Baton to its title." }));
    }
    if (e.kind === "gate.requested") setTimeout(() => ws.send(JSON.stringify({ type: "decide", gate: e.seq, approve: true, reason: "" })), 500);
    if (e.kind === "session.done") process.exit(0);
  }
});
setTimeout(() => process.exit(0), 240_000);
