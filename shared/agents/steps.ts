import type { Session } from "../session";

// Replays any agent's log as a shared run: one step at a time, with approval gates on the steps
// the log marks, so a team can watch, skip steps, approve and hand off. No model calls.

export interface LogStep {
  text: string;
  approval?: boolean;
}
export interface AgentLog {
  title: string;
  goal: string;
  steps: LogStep[];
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
      return { text, ...(needsApproval(r) || bang ? { approval: true } : {}) };
    })
    .filter((s) => s.text);
  if (!steps.length) throw new Error('No steps with text found. Each step needs a "text" field.');
  if (steps.length > MAX_STEPS) throw new Error(`That's ${steps.length} steps. Keep it to ${MAX_STEPS} or fewer.`);
  return {
    title: (typeof o.title === "string" && o.title.trim()) || fallbackTitle,
    goal: (typeof o.goal === "string" && o.goal.trim()) || "Replay this agent's work with the team watching, and approve the steps it marks.",
    steps,
  };
}

const sleep = (ms: number) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());

export async function runLog(s: Session, log: AgentLog, opts: { stepMs?: number } = {}) {
  const step = opts.stepMs ?? 0;
  const total = log.steps.length;
  const skipped = new Map<number, { by: string; cause: number; why: string }>();
  let done = 0;
  let approvals = 0;
  let skips = 0;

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
  s.emit("agent.note", `Replaying ${total} steps from the log. Steps the log marks for approval wait for an approver.`, { progress: { done: 0, total, unit: "steps" } });

  for (const [i, st] of log.steps.entries()) {
    const n = i + 1;
    await applySteers();
    await sleep(step);
    await applySteers();
    let skip = skipped.get(n);
    if (!skip && st.approval) {
      const req = s.requestGate(`Step ${n}: ${st.text}`, { kind: "step", step: n });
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
        if (decided.approved) approvals++;
        else skip = { by: decided.by, cause: decided.seq, why: decided.reason };
        break;
      }
    }
    done = n;
    const progress = { done: n, total, unit: "steps" };
    if (skip) skips++;
    if (skip) s.emit("agent.revised", `Skipped step ${n} (${skip.by}${skip.why ? `: ${skip.why}` : ""}). ${st.text}`, { step: n, progress }, skip.cause);
    else s.emit("agent.action", `Step ${n}: ${st.text}`, { step: n, progress });
  }
  s.finish(`Replay finished: ${total - skips} of ${total} steps run, ${skips} skipped by people, ${approvals} approved.`);
}
