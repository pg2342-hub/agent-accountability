// Turns a run's event log into what a familiar agent conversation shows: the agent's narration,
// one tool card per step, people's messages (to the agent, or notes to the team), inline approval
// prompts, and quiet system lines. Decisions, acknowledgements and withdrawals fold into the item
// they belong to instead of appearing as lines of their own. The full log stays in the Audit tab.
import { usd } from "./agents/forecast";
import type { Ev } from "./types";

export type ToolState = "planned" | "approved" | "held" | "done" | "skipped" | "changed" | "running" | "blocked" | "undone";

export interface ToolItem {
  type: "tool";
  seq: number;
  ts: number;
  name: string;
  summary: string;
  state: ToolState;
  stateText: string;
  args: Record<string, unknown>;
  result: Record<string, unknown>;
  changedBy?: string; // a person who set or later changed this step
  cause?: number; // the message or decision behind it
  key?: string; // bill id or step number, to follow later changes
}
export interface MessageItem {
  type: "message";
  seq: number;
  ts: number;
  author: string;
  text: string;
  toAgent: boolean;
  ref?: { seq: number; text: string; author: string };
  ack?: { state: "queued" | "applied" | "noted"; text: string; seq?: number };
  holdBill?: string; // the message held this bill: a candidate for a rule
}
export interface ApprovalItem {
  type: "approval";
  seq: number;
  ts: number;
  ask: string;
  kind: string; // payment, batch, sweep, step
  state: "pending" | "approved" | "denied" | "withdrawn";
  by?: string;
  reason?: string;
  decidedSeq?: number;
  pulled?: string; // approved, then pulled because what was approved changed: why
  causeAuthor?: string; // for withdrawals: whose change replaced it
  bill?: string; // what the request was about, for turning a denial into a rule
  command?: string;
}
export interface SystemItem {
  type: "system";
  seq: number;
  ts: number;
  text: string;
  tone: "start" | "control" | "pause" | "resume";
}
export interface NarrationItem {
  type: "narration";
  seq: number;
  ts: number;
  text: string;
}
export interface DoneItem {
  type: "done";
  seq: number;
  ts: number;
  text: string;
}
export type Item = ToolItem | MessageItem | ApprovalItem | SystemItem | NarrationItem | DoneItem;

const md = (iso: unknown) =>
  typeof iso === "string" ? new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }) : "";
const ask = (text: string) => text.replace(/\?\s*$/, "");

export function buildThread(events: Ev[]): Item[] {
  const bySeq = new Map(events.map((e) => [e.seq, e]));
  const items: Item[] = [];
  const messages = new Map<number, MessageItem>();
  const approvals = new Map<number, ApprovalItem>();
  const toolsByKey = new Map<string, ToolItem>(); // the latest card for a bill or step
  const approvedBills = new Set<string>();

  const tool = (e: Ev, revised: boolean): ToolItem => {
    const d = e.data ?? {};
    const cause = e.cause !== undefined ? bySeq.get(e.cause) : undefined;
    const person = cause && cause.author !== "agent" && cause.author !== "system" ? cause.author : undefined;
    if (d.step !== undefined) {
      const n = Number(d.step);
      const text = e.text.replace(/^Step \d+: /, "").replace(/^Skipped step \d+ \([^)]*\)\. /, "");
      // A log step can carry its own card (tool, summary, args, result) and who let it through.
      const approvedBy = cause?.kind === "gate.approved" ? cause.author : undefined;
      if (d.awaiting && !revised) {
        return {
          type: "tool",
          seq: e.seq,
          ts: e.ts,
          name: typeof d.tool === "string" ? d.tool : `step_${n}`,
          summary: typeof d.summary === "string" ? d.summary : text,
          state: "planned",
          stateText: "Waiting for approval",
          args: d.args && typeof d.args === "object" ? (d.args as Record<string, unknown>) : { step: n },
          result: d.result && typeof d.result === "object" ? (d.result as Record<string, unknown>) : {},
          cause: e.cause,
          key: `step:${n}`,
        };
      }
      const label = typeof d.label === "string" ? d.label : "Done";
      const doneText = d.allowed_by ? `Allowed by ${String(d.allowed_by)}` : approvedBy ? `Approved by ${approvedBy}` : label;
      return {
        type: "tool",
        seq: e.seq,
        ts: e.ts,
        name: typeof d.tool === "string" ? d.tool : `step_${n}`,
        summary: typeof d.summary === "string" ? d.summary : text,
        state: revised ? "skipped" : "done",
        stateText: revised ? `Skipped by ${person ?? "a person"}` : doneText,
        args: d.args && typeof d.args === "object" ? (d.args as Record<string, unknown>) : { step: n },
        result: revised
          ? { skipped: true, by: person }
          : {
              ...(d.result && typeof d.result === "object" ? (d.result as Record<string, unknown>) : { done: true }),
              ...(d.allowed_by ? { allowed_by: d.allowed_by } : approvedBy ? { approved_by: approvedBy } : {}),
            },
        changedBy: revised ? person : approvedBy,
        cause: e.cause,
        key: `step:${n}`,
      };
    }
    const hold = d.action === "hold";
    const amount = typeof d.amount === "number" ? d.amount : undefined;
    const bill = String(d.bill_id ?? "");
    const vendor = String(d.vendor ?? "");
    const summary = [bill, vendor].filter(Boolean).join(" ") + (amount !== undefined ? ` · ${usd(amount)}` : "") + (!hold && d.pay_date ? ` · ${md(d.pay_date)}` : "");
    const setBy = typeof d.by === "string" && d.by !== "agent" ? d.by : person;
    return {
      type: "tool",
      seq: e.seq,
      ts: e.ts,
      name: hold ? "hold_bill" : "schedule_payment",
      summary,
      state: hold ? "held" : "planned",
      stateText: hold ? (setBy ? `Held by ${setBy}` : "Held") : "Planned",
      args: hold ? { bill, vendor, amount } : { bill, vendor, amount, pay_on: d.pay_date },
      result: { plan: hold ? "hold" : `pay on ${d.pay_date}`, ...(d.reason ? { reason: d.reason } : {}) },
      changedBy: setBy,
      cause: e.cause,
      key: bill ? `bill:${bill}` : undefined,
    };
  };

  for (const e of events) {
    switch (e.kind) {
      case "session.started":
        items.push({ type: "system", seq: e.seq, ts: e.ts, text: `${String(e.data?.owner ?? "Someone")} started the run`, tone: "start" });
        break;
      case "agent.note":
        items.push({ type: "narration", seq: e.seq, ts: e.ts, text: e.text });
        break;
      case "agent.action":
      case "agent.revised": {
        // A live tool call from an external agent, and its result.
        if (e.kind === "agent.action" && e.data?.call) {
          const t: ToolItem = {
            type: "tool",
            seq: e.seq,
            ts: e.ts,
            name: String(e.data.tool ?? "tool"),
            summary: String(e.data.summary ?? ""),
            state: "running",
            stateText: "Running",
            args: (e.data.input as Record<string, unknown>) ?? {},
            result: {},
            key: `call:${e.seq}`,
          };
          toolsByKey.set(t.key!, t);
          items.push(t);
          break;
        }
        if (e.kind === "agent.revised" && e.data?.done_of !== undefined) {
          const t = toolsByKey.get(`call:${e.data.done_of}`);
          if (t) {
            if (e.data.denied) {
              t.state = "blocked";
              t.stateText = e.data.by ? `Denied by ${e.data.by}` : "Blocked";
              t.result = { blocked: true, ...(e.data.reason ? { reason: e.data.reason } : {}) };
              if (e.data.by) t.changedBy = String(e.data.by);
            } else if (e.data.failed) {
              t.state = "blocked";
              t.stateText = String(e.data.label ?? "Failed");
              t.result = { failed: true, ...(e.data.reason ? { reason: e.data.reason } : {}) };
            } else {
              t.state = "done";
              t.stateText = t.stateText.startsWith("Approved") ? `${t.stateText}, done` : "Done";
              t.result = e.data.result ? { output: e.data.result } : { done: true };
            }
          }
          break;
        }
        // A waiting card, settled by the approver's decision.
        if (e.kind === "agent.revised" && e.data?.decided_of !== undefined) {
          const t = items.find((x): x is ToolItem => x.type === "tool" && x.seq === Number(e.data!.decided_of));
          if (t) {
            const by = String(e.data.by ?? "a person");
            if (e.data.declined) {
              t.state = "skipped";
              t.stateText = `Not approved by ${by}`;
              t.result = { ...t.result, not_approved_by: by, ...(e.data.reason ? { reason: e.data.reason } : {}) };
            } else {
              t.state = "done";
              t.stateText = `Approved by ${by}${typeof e.data.label === "string" ? `, ${e.data.label.charAt(0).toLowerCase()}${e.data.label.slice(1)}` : ""}`;
              t.result = { ...t.result, approved_by: by };
            }
            t.changedBy = by;
            t.cause = e.cause;
          }
          break;
        }
        // A later change pulled a step's approval (or its release by policy).
        if (e.kind === "agent.revised" && e.data?.pulled_of !== undefined) {
          const before = toolsByKey.get(`step:${e.data.pulled_of}`);
          if (before) {
            before.state = "changed";
            before.stateText = String(e.data.label ?? "Pulled");
          }
          items.push({ type: "narration", seq: e.seq, ts: e.ts, text: e.text });
          break;
        }
        if (e.kind === "agent.revised" && e.data?.sweep !== undefined) {
          items.push({ type: "narration", seq: e.seq, ts: e.ts, text: e.text });
          break;
        }
        const t = tool(e, e.kind === "agent.revised");
        if (t.key) {
          const before = toolsByKey.get(t.key);
          if (before && before.state !== "held" && t.state === "held") {
            before.state = "changed";
            before.stateText = `Replaced below`;
          }
          toolsByKey.set(t.key, t);
        }
        items.push(t);
        break;
      }
      case "human.comment":
      case "human.steer": {
        const r = e.ref !== undefined ? bySeq.get(e.ref) : undefined;
        const m: MessageItem = {
          type: "message",
          seq: e.seq,
          ts: e.ts,
          author: e.author,
          text: e.text,
          toAgent: e.kind === "human.steer",
          ...(r ? { ref: { seq: r.seq, text: r.text, author: r.kind.startsWith("human") ? r.author : "" } } : {}),
          ...(e.kind === "human.steer"
            ? { ack: e.data?.direct ? { state: "applied" as const, text: "Typed into the agent directly." } : { state: "queued" as const, text: "Queued for the agent's next step" } }
            : {}),
        };
        messages.set(e.seq, m);
        items.push(m);
        break;
      }
      case "steer.applied":
      case "steer.noted": {
        const m = e.cause !== undefined ? messages.get(e.cause) : undefined;
        if (m) m.ack = { state: e.kind === "steer.applied" ? "applied" : "noted", text: e.text.replace(/\s*\([^)]*\)\.?$/, "."), seq: e.seq };
        if (m && e.kind === "steer.applied" && e.data?.action === "hold" && typeof e.data?.bill_id === "string") m.holdBill = e.data.bill_id;
        // A steer that changes a step already shown updates that card.
        const bill = e.data?.bill_id;
        if (e.kind === "steer.applied" && typeof bill === "string" && /^Revised/.test(e.text)) {
          const before = toolsByKey.get(`bill:${bill}`);
          if (before) {
            before.state = e.data?.action === "hold" ? "held" : "planned";
            before.stateText = e.data?.action === "hold" ? `Held by ${m?.author ?? "a person"}` : `Moved to ${md(e.data?.pay_date)} by ${m?.author ?? "a person"}`;
            before.changedBy = m?.author;
            before.cause = e.cause;
            approvedBills.delete(bill);
          }
        }
        const step = e.data?.step;
        if (e.kind === "steer.applied" && step !== undefined) {
          const before = toolsByKey.get(`step:${step}`);
          if (before) {
            before.state = "skipped";
            before.stateText = `Skipped by ${m?.author ?? "a person"}`;
          }
        }
        break;
      }
      case "gate.requested": {
        const a: ApprovalItem = {
          type: "approval",
          seq: e.seq,
          ts: e.ts,
          ask: ask(e.text),
          kind: String(e.data?.kind ?? ""),
          state: "pending",
          ...(typeof e.data?.bill_id === "string" ? { bill: e.data.bill_id } : {}),
          ...(typeof e.data?.command === "string" ? { command: e.data.command } : {}),
        };
        approvals.set(e.seq, a);
        items.push(a);
        break;
      }
      case "gate.approved":
      case "gate.denied": {
        const a = approvals.get(Number(e.data?.gate ?? e.cause));
        if (a) Object.assign(a, { state: e.kind === "gate.approved" ? "approved" : "denied", by: e.author, reason: String(e.data?.reason ?? ""), decidedSeq: e.seq });
        const req = a ? bySeq.get(a.seq) : undefined;
        if (e.kind === "gate.approved" && req) {
          const ids = [req.data?.bill_id, ...((req.data?.bill_ids as string[] | undefined) ?? [])].filter((x): x is string => typeof x === "string");
          for (const id of ids) {
            approvedBills.add(id);
            const t = toolsByKey.get(`bill:${id}`);
            if (t && t.state === "planned") {
              t.state = "approved";
              t.stateText = `Approved by ${e.author}`;
            }
          }
          if (req.data?.kind === "tool") {
            const t = toolsByKey.get(`call:${req.data?.call}`);
            if (t) t.stateText = `Approved by ${e.author}`;
          }
          if (req.data?.kind === "step") {
            const t = toolsByKey.get(`step:${req.data?.step}`);
            if (t) t.stateText = `Approved by ${e.author}`;
          }
        }
        break;
      }
      case "gate.withdrawn": {
        const a = approvals.get(Number(e.data?.gate));
        const c = e.cause !== undefined ? bySeq.get(e.cause) : undefined;
        if (a) Object.assign(a, { state: "withdrawn", causeAuthor: c?.author, decidedSeq: e.seq, ...(e.data?.pulled ? { pulled: e.text.replace(/^Approval pulled: /, "") } : {}) });
        break;
      }
      case "baton.taken":
      case "baton.handed": {
        const to = String(e.data?.to ?? "");
        const from = e.data?.from ? String(e.data.from) : "";
        const note = typeof e.data?.note === "string" && e.data.note ? `: ${e.data.note}` : "";
        const text = e.kind === "baton.handed" ? `${from} handed control to ${to}${note}` : from ? `${to} took control from ${from}, who was offline` : `${to} took control`;
        items.push({ type: "system", seq: e.seq, ts: e.ts, text, tone: "control" });
        break;
      }
      case "human.undo": {
        // An approver took back a step that had happened: the card says who and why.
        const t = toolsByKey.get(`step:${e.data?.step}`);
        const why = String(e.data?.reason ?? "");
        if (t) {
          t.state = "undone";
          t.stateText = `Undone by ${e.author}`;
          t.result = { ...t.result, undone_by: e.author, ...(why ? { reason: why } : {}) };
          t.changedBy = e.author;
          t.cause = e.seq;
        }
        items.push({ type: "system", seq: e.seq, ts: e.ts, text: `${e.author} undid step ${String(e.data?.step ?? "")}${t ? ` (${t.summary.split(" · ")[0]})` : ""}: ${why}`, tone: "control" });
        break;
      }
      case "session.paused":
        items.push({ type: "system", seq: e.seq, ts: e.ts, text: `${e.author} paused the run`, tone: "pause" });
        break;
      case "session.resumed":
        items.push({ type: "system", seq: e.seq, ts: e.ts, text: `${e.author} resumed the run`, tone: "resume" });
        break;
      case "session.done":
        items.push({ type: "done", seq: e.seq, ts: e.ts, text: e.text });
        break;
    }
  }
  // "See what caused this" must land on something on the page: a decision points at its approval,
  // and an applied message at the message itself.
  for (const it of items) {
    if (it.type !== "tool" || it.cause === undefined) continue;
    const c = bySeq.get(it.cause);
    if (c && (c.kind === "gate.approved" || c.kind === "gate.denied" || c.kind === "gate.withdrawn") && c.data?.gate !== undefined) it.cause = Number(c.data.gate);
    else if (c && (c.kind === "steer.applied" || c.kind === "steer.noted") && c.cause !== undefined) it.cause = c.cause;
  }
  return items;
}
