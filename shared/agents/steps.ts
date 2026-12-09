import type { Session } from "../session";

// Replays any agent's log as a shared run: one step at a time, with approval gates on the steps
// the log marks, so a team can watch, skip steps, approve and hand off. No model calls.

export interface LogStep {
  text: string;
  approval?: boolean; // waits for an approver
  // Optional, for richer cards (a plain {text} step still works):
  tool?: string; // the card's name, e.g. "purchase" or "credit_review"
  summary?: string; // the card's one line
  args?: Record<string, unknown>; // what the card shows as its arguments
  result?: Record<string, unknown>; // and as its result (links, cited filings, a transaction)
  allowed_by?: string; // a policy rule let this through with no person, e.g. "policy P1 + P2"
  amends?: number; // changes step N: N's approval (or its release by policy) is pulled and this asks again
  note?: boolean; // the agent narrating, not a step with a card
  label?: string; // the card's state when done, e.g. "Released" or "Paid, settled on Base Sepolia"
}
export interface AgentLog {
  title: string;
  goal: string;
  steps: LogStep[];
  source?: string; // where the log came from, shown on the run, e.g. "Recorded Claude run (claude-opus-5-5)"
  queue?: boolean; // steps that need a person go to a review queue and the agent keeps going
}

export const LOG_TEMPLATE = `{
  "title": "Refund desk agent, ticket 4821",
  "goal": "Resolve the customer's refund request within the $200 refund policy.",
  "steps": [
    { "text": "Read ticket 4821: the customer wants a refund for an office chair that arrived damaged." },
    { "text": "Looked up order 1234: office chair, $289.00, delivered 6 days ago." },
    { "text": "Checked the policy: refunds over $200 need a team lead." },
    { "text": "Refund $289.00 to the original card.", "approval": true },
    { "text": "Email the customer that the refund is on its way." },
    { "text": "Close ticket 4821 with the note: refunded, chair damaged in transit." }
  ]
}
`;

const MAX_STEPS = 200;
const textOf = (x: unknown): string => {
  if (typeof x === "string") return x;
  if (x && typeof x === "object") {
    const o = x as Record<string, unknown>;
    for (const k of ["text", "content", "message", "action", "description", "summary", "output"]) if (typeof o[k] === "string" && o[k]) return o[k] as string;
    if (typeof o.tool === "string" || typeof o.name === "string") return `${o.tool ?? o.name}(${JSON.stringify(o.input ?? o.args ?? o.arguments ?? {})})`;
  }
  return "";
};
const RICH = ["tool", "summary", "args", "result", "allowed_by", "amends", "note", "label"] as const;
/** The optional rich fields of a step, kept as given (objects stay objects). */
const richOf = (x: unknown): Partial<LogStep> => {
  if (!x || typeof x !== "object" || Array.isArray(x)) return {};
  const o = x as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of RICH) if (o[k] !== undefined && o[k] !== null) out[k] = o[k];
  if (out.amends !== undefined && !(Number.isInteger(out.amends) && (out.amends as number) > 0)) delete out.amends;
  for (const k of ["args", "result"]) if (out[k] && (typeof out[k] !== "object" || Array.isArray(out[k]))) delete out[k];
  for (const k of ["tool", "summary", "allowed_by", "label"]) if (out[k] !== undefined) out[k] = String(out[k]).slice(0, 300);
  if (out.note !== undefined) out.note = out.note === true;
  return out as Partial<LogStep>;
};
const needsApproval = (x: unknown) => {
  if (!x || typeof x !== "object") return false;
  const o = x as Record<string, unknown>;
  return [o.approval, o.needs_approval, o.requires_approval, o.risky].some((v) => v === true);
};

/** Reads a log: {title, goal, steps}, a JSON array, or JSON lines. Throws a readable error. */
export function parseLog(raw: string, fallbackTitle = "Your agent's log"): AgentLog {
  const t = raw.trim();
  if (!t) throw new Error("Paste a log or choose a file first.");
  let doc: unknown;
  try {
    doc = JSON.parse(t);
  } catch {
    const lines = t.split("\n").filter((l) => l.trim());
    try {
      doc = lines.map((l) => JSON.parse(l));
    } catch {
      doc = lines; // plain text: one step per line
    }
  }
  const o = (doc && typeof doc === "object" && !Array.isArray(doc) ? doc : {}) as Record<string, unknown>;
  const rows = Array.isArray(doc) ? doc : Array.isArray(o.steps) ? o.steps : Array.isArray(o.events) ? o.events : Array.isArray(o.messages) ? o.messages : null;
  if (!rows) throw new Error('Expected a "steps" list, a JSON array, or one step per line.');
  // In plain text, a line that starts with "!" waits for an approver.
  const steps = rows
    .map((r) => {
      const raw = textOf(r).trim();
      const bang = typeof r === "string" && raw.startsWith("!");
      const text = (bang ? raw.slice(1).trim() : raw).replace(/^(\d+[.)]|[-*•])\s+/, "").slice(0, 600);
      return { text, ...richOf(r), ...(needsApproval(r) || bang ? { approval: true } : {}) };
    })
    .filter((s) => s.text);
  if (!steps.length) throw new Error('No steps with text found. Each step needs a "text" field.');
  if (steps.length > MAX_STEPS) throw new Error(`That's ${steps.length} steps. Keep it to ${MAX_STEPS} or fewer.`);
  return {
    title: (typeof o.title === "string" && o.title.trim()) || fallbackTitle,
    goal: (typeof o.goal === "string" && o.goal.trim()) || "Replay this agent's work with the team watching, and approve the steps it marks.",
    steps,
    ...(typeof o.source === "string" && o.source.trim() ? { source: o.source.trim().slice(0, 120) } : {}),
    ...(o.queue === true ? { queue: true } : {}),
  };
}

const sleep = (ms: number) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());

type Skip = { by: string; cause: number; why: string };

export async function runLog(s: Session, log: AgentLog, opts: { stepMs?: number } = {}) {
  const step = opts.stepMs ?? 0;
  const total = log.steps.length;
  const skipped = new Map<number, Skip>();
  let done = 0;
  let approvals = 0;
  let skips = 0;

  // With `queue`, a step that needs a person goes to a review queue and the agent keeps going;
  // its card settles whenever the approver decides, and the run ends once the queue is empty.
  type Waiting = { gate: number; cancel: (x: { skip: Skip } | { replaced: true }) => void; done: Promise<void> };
  const queue = new Map<number, Waiting>();

  const applySteers = async () => {
    const touched = new Set<number>();
    let cause: number | undefined;
    for (const st of await s.boundary()) {
      const m = /^skip\s+(?:step\s+)?#?(\d+)\b[\s:,-]*(.*)$/i.exec(st.text.trim());
      if (!m) {
        s.emit("steer.noted", "Recorded for the team. This replay acts only on: skip <step number> [reason].", undefined, st.seq);
        continue;
      }
      const n = Number(m[1]);
      const q = queue.get(n);
      if (q) {
        const k = { by: st.author, cause: st.seq, why: m[2].trim() };
        s.withdraw(q.gate, `Withdrew #${q.gate}: step ${n} is being skipped.`, st.seq);
        s.emit("steer.applied", `Will skip step ${n} (${st.author}).`, { step: n }, st.seq);
        q.cancel({ skip: k });
        continue;
      }
      if (n < 1 || n > total || n <= done) {
        s.emit("steer.noted", n > total || n < 1 ? `There's no step ${n}.` : `Step ${n} already happened.`, undefined, st.seq);
        continue;
      }
      skipped.set(n, { by: st.author, cause: st.seq, why: m[2].trim() });
      touched.add(n);
      cause = st.seq;
      s.emit("steer.applied", `Will skip step ${n} (${st.author}).`, { step: n }, st.seq);
    }
    return { touched, cause };
  };

  await s.boundary();
  s.emit(
    "agent.note",
    log.queue
      ? `Replaying ${total} steps from the log. Steps the log marks for approval go to a review queue; the agent keeps going and the run ends when the queue is empty.`
      : `Replaying ${total} steps from the log. Steps the log marks for approval wait for an approver.`,
    { progress: { done: 0, total, unit: "steps" } },
  );

  // What happened to each step, so a later step can pull its approval or its release.
  const outcome = new Map<number, { approvedBy?: string; gate?: number; allowed?: boolean; skipped?: boolean; queued?: boolean }>();
  let allowed = 0;
  let pulled = 0;

  for (const [i, st] of log.steps.entries()) {
    const n = i + 1;
    await applySteers();
    await sleep(step * s.pace_);
    await applySteers();
    const progress = { done: n, total, unit: "steps" };
    if (st.note) {
      done = n;
      s.emit("agent.note", st.text, { step: n, progress });
      continue;
    }
    // A change to an earlier step: pull what let it through, then ask again.
    const prior = st.amends ? outcome.get(st.amends) : undefined;
    let mustAsk = !!st.approval;
    if (st.amends) {
      if (prior?.approvedBy && prior.gate !== undefined) {
        s.emit("gate.withdrawn", `Approval pulled: ${st.text}`, { gate: prior.gate, pulled: true, step: st.amends });
        s.emit("agent.revised", `Step ${st.amends} changed after it was approved; asking again.`, { pulled_of: st.amends, label: "Approval pulled" });
        pulled++;
        mustAsk = true;
      } else if (prior?.queued && queue.has(st.amends)) {
        const q = queue.get(st.amends)!;
        s.withdraw(q.gate, `Withdrew #${q.gate}: ${st.text}`);
        q.cancel({ replaced: true });
        s.emit("agent.revised", `Step ${st.amends} changed while it waited; asking again.`, { pulled_of: st.amends, label: "Changed before a decision" });
        pulled++;
        mustAsk = true;
      } else if (prior?.allowed) {
        s.emit("agent.revised", `Step ${st.amends} changed after policy let it through; it now needs a person.`, { pulled_of: st.amends, label: "Release pulled" });
        pulled++;
        mustAsk = true;
      } else if (prior?.skipped || !prior) {
        done = n;
        s.emit("agent.note", `${st.text} Step ${st.amends} didn't go ahead, so there's nothing to change.`, { step: n, progress });
        continue;
      }
    }
    let skip = skipped.get(n);
    let decision: { by: string; seq: number } | null = null;
    let gateSeq: number | undefined;
    const card = { step: n, progress, ...(st.tool ? { tool: st.tool } : {}), ...(st.summary ? { summary: st.summary } : {}), ...(st.args ? { args: st.args } : {}), ...(st.result ? { result: st.result } : {}), ...(st.label ? { label: st.label } : {}) };
    // A step with its own card shows it while it waits, so the approver can read it before deciding.
    const rich = !!(st.tool || st.args || st.result);
    let shown: number | undefined;
    if (!skip && mustAsk && (rich || log.queue)) shown = s.emit("agent.action", `Step ${n}: ${st.text}`, { ...card, awaiting: true }).seq;

    if (!skip && mustAsk && log.queue) {
      // Queue it and move on.
      const req = s.requestGate(`Step ${n}: ${st.summary ?? st.text}`, { kind: "step", step: n, ...(st.amends ? { amends: st.amends } : {}) });
      const shownSeq = shown!;
      let cancel!: Waiting["cancel"];
      const cancelled = new Promise<{ skip: Skip } | { replaced: true }>((r) => (cancel = r));
      const settled = Promise.race([req.decision.then((d) => ({ d })), cancelled]).then((r) => {
        queue.delete(n);
        if ("replaced" in r) return void outcome.set(n, { skipped: true });
        const k: Skip | null = "skip" in r ? r.skip : r.d.approved ? null : { by: r.d.by, cause: r.d.seq, why: r.d.reason };
        if (k) {
          skips++;
          outcome.set(n, { skipped: true });
          s.emit("agent.revised", `Did not go ahead with step ${n} (${k.by}${k.why ? `: ${k.why}` : ""}).`, { decided_of: shownSeq, declined: true, by: k.by, reason: k.why, step: n }, k.cause);
          return;
        }
        const d = (r as { d: { by: string; seq: number } }).d;
        approvals++;
        outcome.set(n, { approvedBy: d.by, gate: req.seq });
        s.emit("agent.revised", `Step ${n}: ${st.text}`, { decided_of: shownSeq, approved: true, by: d.by, step: n, ...(st.label ? { label: st.label } : {}) }, d.seq);
      });
      queue.set(n, { gate: req.seq, cancel, done: settled });
      outcome.set(n, { queued: true, gate: req.seq });
      done = n;
      continue;
    }

    if (!skip && mustAsk) {
      const req = s.requestGate(`Step ${n}: ${st.summary ?? st.text}`, { kind: "step", step: n, ...(st.amends ? { amends: st.amends } : {}) });
      gateSeq = req.seq;
      for (;;) {
        const r = await Promise.race([req.decision.then((d) => ({ d })), s.nextSteer().then(() => null)]);
        const d = r ? r.d : null;
        if (!d) {
          const { touched, cause } = await applySteers();
          if (s.isPending(req.seq)) {
            if (!touched.has(n)) continue; // unrelated change: keep waiting
            s.withdraw(req.seq, `Withdrew #${req.seq}: step ${n} is being skipped.`, cause);
            skip = skipped.get(n);
            break;
          }
        }
        const decided = d ?? (await req.decision);
        if (decided.approved) {
          approvals++;
          decision = { by: decided.by, seq: decided.seq };
        } else skip = { by: decided.by, cause: decided.seq, why: decided.reason };
        break;
      }
    }
    done = n;
    if (shown !== undefined) {
      // Settle the card that was waiting.
      if (skip) {
        skips++;
        outcome.set(n, { skipped: true });
        s.emit("agent.revised", `Did not go ahead with step ${n} (${skip.by}${skip.why ? `: ${skip.why}` : ""}).`, { decided_of: shown, declined: true, by: skip.by, reason: skip.why, step: n, progress }, skip.cause);
      } else {
        outcome.set(n, { approvedBy: decision!.by, gate: gateSeq });
        s.emit("agent.revised", `Step ${n}: ${st.text}`, { decided_of: shown, approved: true, by: decision!.by, step: n, progress, ...(st.label ? { label: st.label } : {}) }, decision!.seq);
      }
      continue;
    }
    if (skip) {
      skips++;
      outcome.set(n, { skipped: true });
      s.emit("agent.revised", `Skipped step ${n} (${skip.by}${skip.why ? `: ${skip.why}` : ""}). ${st.text}`, card, skip.cause);
    } else if (decision) {
      outcome.set(n, { approvedBy: decision.by, gate: gateSeq });
      s.emit("agent.action", `Step ${n}: ${st.text}`, card, decision.seq);
    } else if (st.allowed_by && !st.amends) {
      allowed++;
      outcome.set(n, { allowed: true });
      s.emit("agent.action", `Step ${n}: ${st.text}`, { ...card, allowed_by: st.allowed_by });
    } else {
      outcome.set(n, {});
      s.emit("agent.action", `Step ${n}: ${st.text}`, card);
    }
  }
  // Whatever is still in the review queue waits for its decision (or a skip).
  while (queue.size) {
    await Promise.race([...[...queue.values()].map((q) => q.done), s.nextSteer()]);
    await applySteers();
  }
  const extra = [...(allowed ? [`${allowed} let through by policy`] : []), ...(pulled ? [`${pulled} pulled after a change and asked again`] : [])];
  s.finish(`Replay finished: ${total - skips} of ${total} steps run, ${skips} skipped by people, ${approvals} approved${extra.length ? `, ${extra.join(", ")}` : ""}.`);
}
