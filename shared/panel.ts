import type { Ev } from "./types";

/** The state panel: what someone joining late reads instead of the whole log. Derived from events. */
export interface Panel {
  goal: string;
  progress: { done: number; total: number } | null;
  pending: Ev[];
  decisions: { seq: number; who: string; text: string }[];
  ownership: { seq: number; text: string }[];
  peopleChanges: number;
}

export function derivePanel(events: Ev[], pendingGates: number[]): Panel {
  const bySeq = new Map(events.map((e) => [e.seq, e]));
  let progress: Panel["progress"] = null;
  for (const e of events) {
    const p = e.data?.progress as Panel["progress"] | undefined;
    if (p) progress = p;
  }
  const decisions: Panel["decisions"] = [];
  for (const e of events) {
    const cause = e.cause !== undefined ? bySeq.get(e.cause) : undefined;
    if (e.kind === "steer.applied") {
      // The agent writes "applied"; the decision belongs to whoever sent the steer.
      decisions.push({ seq: e.seq, who: cause?.author ?? e.author, text: e.text });
    } else if (e.kind === "gate.approved" || e.kind === "gate.denied") {
      // The person decided; the cause is the agent's request, which says what they decided on.
      const reason = typeof e.data?.reason === "string" && e.data.reason ? ` (${e.data.reason})` : "";
      const verdict = e.kind === "gate.approved" ? "approved" : "denied";
      decisions.push({ seq: e.seq, who: e.author, text: `${verdict}: ${cause?.text ?? `#${e.cause}`}${reason}` });
    }
  }
  return {
    goal: events.find((e) => e.kind === "session.started")?.text ?? "",
    progress,
    pending: pendingGates.map((g) => bySeq.get(g)).filter((e): e is Ev => !!e),
    decisions,
    ownership: events.filter((e) => e.kind === "baton.taken" || e.kind === "baton.handed").map((e) => ({ seq: e.seq, text: e.text })),
    peopleChanges: events.filter((e) => e.kind === "steer.applied" || e.kind === "gate.denied").length,
  };
}
