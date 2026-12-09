import type { Ev, PlanState } from "./types";

/** The state panel: what someone joining late reads instead of the whole log. Derived from events. */
export interface Panel {
  goal: string;
  progress: { done: number; total: number; unit: string } | null;
  pending: Ev[];
  decisions: { seq: number; who: string; text: string }[];
  ownership: { seq: number; text: string }[];
  plan: PlanState | null;
  done: Ev | null;
}

/** "Will hold B0708 Brightwave Media (Priya)." reads as "asked the agent to hold B0708 Brightwave Media". */
const plain = (t: string) =>
  t
    .replace(/\s*\([^)]*\)\.?$/, "")
    .replace(/^Revised: will now /, "changed the plan to ")
    .replace(/^Will /, "asked the agent to ")
    .replace(/^Reserve sweep set to /, "set the reserve sweep to ")
    .replace(/^Will skip /, "asked the agent to skip ");

export function derivePanel(events: Ev[], pendingGates: number[]): Panel {
  const bySeq = new Map(events.map((e) => [e.seq, e]));
  let progress: Panel["progress"] = null;
  let plan: PlanState | null = null;
  for (const e of events) {
    const p = e.data?.progress as { done: number; total: number; unit?: string } | undefined;
    if (p) progress = { done: p.done, total: p.total, unit: p.unit ?? "bills" };
    if (e.data?.plan) plan = e.data.plan as PlanState;
  }
  const decisions: Panel["decisions"] = [];
  for (const e of events) {
    const cause = e.cause !== undefined ? bySeq.get(e.cause) : undefined;
    if (e.kind === "steer.applied") {
      // The agent writes "applied"; the decision belongs to whoever sent the steer.
      decisions.push({ seq: e.seq, who: cause?.author ?? e.author, text: plain(e.text) });
    } else if (e.kind === "gate.approved" || e.kind === "gate.denied") {
      // The person decided; the cause is the agent's request, which says what they decided on.
      const reason = typeof e.data?.reason === "string" && e.data.reason ? ` (${e.data.reason})` : "";
      const verdict = e.kind === "gate.approved" ? "approved" : "denied";
      decisions.push({ seq: e.seq, who: e.author, text: `${verdict}: ${(cause?.text ?? `#${e.cause}`).replace(/\?\s*$/, "")}${reason}` });
    } else if (e.kind === "human.undo") {
      decisions.push({ seq: e.seq, who: e.author, text: `undid step ${String(e.data?.step ?? "")} (${String(e.data?.reason ?? "")})` });
    }
  }
  return {
    goal: events.find((e) => e.kind === "session.started")?.text ?? "",
    progress,
    pending: pendingGates.map((g) => bySeq.get(g)).filter((e): e is Ev => !!e),
    decisions,
    ownership: events.filter((e) => e.kind === "baton.taken" || e.kind === "baton.handed").map((e) => ({ seq: e.seq, text: e.text })),
    plan,
    done: events.find((e) => e.kind === "session.done") ?? null,
  };
}
