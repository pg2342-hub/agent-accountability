import type { Decision, Session } from "../session";
import type { Ev, PlanState, Week } from "../types";
import { holdRuleFor, type Rule } from "../rules";
import { usd } from "./forecast";

export { usd };

export interface PlanAction {
  bill_id: string;
  action: "pay" | "hold";
  pay_date: string | null;
  reason: string;
}
export interface Plan {
  actions: PlanAction[];
  sweep_to_reserve: number;
  note_for_finance_lead: string;
}
export interface FinalAction extends PlanAction {
  by: string; // "agent" or the person whose steer or decision set it
  cause?: number; // the event that set it
  approved?: boolean; // an approver released this payment
}
export interface FinalPlan {
  actions: FinalAction[];
  sweep: number;
  sweepBy: string;
}

export type Steer =
  | { kind: "hold"; bill: string; reason: string }
  | { kind: "pay"; bill: string; date: string }
  | { kind: "sweep"; amount: number };

/** The cash-run agents act on three commands. Anything else is recorded but not acted on. */
export function parseSteer(text: string): Steer | null {
  const t = text.trim();
  let m = /^hold\s+(B[\w-]+)\b[\s:,-]*(.*)$/i.exec(t);
  if (m) return { kind: "hold", bill: m[1].toUpperCase(), reason: m[2].trim() };
  m = /^pay\s+(B[\w-]+)\s+(?:on\s+)?(\d{4}-\d{2}-\d{2})\b/i.exec(t);
  if (m) return { kind: "pay", bill: m[1].toUpperCase(), date: m[2] };
  m = /^sweep\s+\$?([\d,]+(?:\.\d+)?)\s*$/i.exec(t);
  if (m) return { kind: "sweep", amount: Number(m[1].replace(/,/g, "")) };
  return null;
}

const sleep = (ms: number) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());

export interface CashRunOptions {
  stepMs?: number;
  bigPayment?: number; // payments at or above this get their own approval
  intro?: string; // what kind of agent this is, said once at the start
  noteLabel?: string; // whose note the plan's note is
  rules?: Rule[]; // the team's saved rules; people's own messages still win
}

/**
 * Works through one brand's bills for the week, one bill per step, from a plan (one Claude
 * recorded, or the rules agent's). People can steer between steps. Payments over `bigPayment`,
 * the remaining batch, and the reserve sweep each wait for an approver; if a steer changes
 * something an open request covers, the request is withdrawn and asked again. No model calls.
 */
export async function runCashRun(s: Session, week: Week, plan: Plan, opts: CashRunOptions = {}): Promise<FinalPlan> {
  const step = opts.stepMs ?? 0;
  const big = opts.bigPayment ?? 50_000;
  const bills = new Map(week.bills.map((b) => [b.id, b]));
  const total = plan.actions.length;
  const decided = new Map<string, FinalAction>();
  const overrides = new Map<string, FinalAction>();
  const approved = new Set<string>();
  let sweep = plan.sweep_to_reserve;
  let sweepBy = "agent";
  let approvedSweep = -1;

  const state = (): PlanState => ({
    actions: [...decided.values()].map((a) => ({ bill_id: a.bill_id, action: a.action, pay_date: a.pay_date, by: a.by })),
    sweep,
  });
  const say = (kind: Ev["kind"], text: string, data: Record<string, unknown> = {}, cause?: number) => s.emit(kind, text, { ...data, plan: state() }, cause);

  /** Applies queued steers. Returns what they touched (bill ids, or "sweep") and the last steer's seq. */
  const applySteers = async () => {
    const touched = new Set<string>();
    let cause: number | undefined;
    for (const st of await s.boundary()) {
      const p = parseSteer(st.text);
      if (!p) {
        s.emit("steer.noted", "Recorded for the team. This agent acts only on: hold <bill> [reason], pay <bill> <yyyy-mm-dd>, sweep <amount>.", undefined, st.seq);
        continue;
      }
      cause = st.seq;
      if (p.kind === "sweep") {
        sweep = p.amount;
        sweepBy = st.author;
        touched.add("sweep");
        say("steer.applied", `Reserve sweep set to ${usd(sweep)} (${st.author}).`, { sweep }, st.seq);
        continue;
      }
      const bill = bills.get(p.bill);
      if (!bill) {
        s.emit("steer.noted", `There's no bill ${p.bill} this week.`, undefined, st.seq);
        continue;
      }
      const a: FinalAction =
        p.kind === "hold"
          ? { bill_id: p.bill, action: "hold", pay_date: null, reason: p.reason || `Held by ${st.author}.`, by: st.author, cause: st.seq }
          : { bill_id: p.bill, action: "pay", pay_date: p.date, reason: `Pay on ${p.date} (${st.author}).`, by: st.author, cause: st.seq };
      overrides.set(p.bill, a);
      const revised = decided.has(p.bill);
      if (revised) decided.set(p.bill, a);
      approved.delete(p.bill); // a changed bill needs approving again
      touched.add(p.bill);
      const what = a.action === "pay" ? `pay ${p.bill} ${bill.vendor} on ${a.pay_date}` : `hold ${p.bill} ${bill.vendor}`;
      say("steer.applied", `${revised ? "Revised: will now" : "Will"} ${what} (${st.author}).`, { bill_id: p.bill, action: a.action, pay_date: a.pay_date }, st.seq);
    }
    return { touched, cause };
  };

  /** Asks an approver. If a steer changes what the request covers, withdraws it and asks again. */
  const ask = async (build: () => { text: string; data: Record<string, unknown>; covers: string[] } | null) => {
    for (;;) {
      const g = build();
      if (!g) return null;
      const req = s.requestGate(g.text, g.data);
      for (;;) {
        const r = await Promise.race([req.decision.then((d) => ({ d })), s.nextSteer().then(() => null)]);
        if (r) return { d: r.d, covers: g.covers };
        const { touched, cause } = await applySteers();
        if (!s.isPending(req.seq)) return { d: await req.decision, covers: g.covers };
        if (g.covers.some((c) => touched.has(c))) {
          s.withdraw(req.seq, `Withdrew #${req.seq}: the plan changed after it was asked. Asking again.`, cause);
          break;
        }
      }
    }
  };

  const holdAfterDenial = (id: string, d: Decision) => {
    decided.set(id, { bill_id: id, action: "hold", pay_date: null, reason: `Denied by ${d.by}: ${d.reason}`, by: d.by, cause: d.seq });
    say("agent.revised", `Holding ${id} ${bills.get(id)!.vendor} after ${d.by} denied it.`, { bill_id: id, vendor: bills.get(id)!.vendor, amount: amount(id), action: "hold", reason: d.reason }, d.seq);
  };
  const paying = () => [...decided.values()].filter((a) => a.action === "pay" && !approved.has(a.bill_id));
  const amount = (id: string) => bills.get(id)!.amount;

  // ---- work through the bills --------------------------------------------------------------
  await s.boundary(); // wait for the run to start
  say(
    "agent.note",
    `Reading ${week.case_id} for ${week.brand.label}, run date ${week.run_date}: ${week.bills.length} open bills, operating cash ${usd(week.balances.operating)}, floor ${usd(week.policy.operating_floor)}.${opts.intro ? ` ${opts.intro}` : ""}`,
    { progress: { done: 0, total } },
  );
  if (week.week_notes.length) s.emit("agent.note", `Week notes: ${week.week_notes.join(" ")}`);

  for (const [i, a] of plan.actions.entries()) {
    await applySteers();
    await sleep(step);
    await applySteers();
    const bill = bills.get(a.bill_id)!;
    const rule = a.action === "pay" ? holdRuleFor(opts.rules ?? [], bill) : undefined;
    const ruled: FinalAction | undefined = rule && {
      bill_id: a.bill_id,
      action: "hold",
      pay_date: null,
      reason: `Rule ${rule.id}: ${rule.text} (from ${rule.by}'s correction${rule.reason ? `: ${rule.reason}` : ""})`,
      by: `rule ${rule.id} · ${rule.by}`,
    };
    const act = overrides.get(a.bill_id) ?? ruled ?? { ...a, by: "agent" };
    decided.set(a.bill_id, act);
    say(
      "agent.action",
      `${act.action === "pay" ? "Pay" : "Hold"} ${bill.id} ${bill.vendor} ${usd(bill.amount)}${act.pay_date ? ` on ${act.pay_date}` : ""}. ${act.reason}`,
      { bill_id: bill.id, vendor: bill.vendor, action: act.action, pay_date: act.pay_date, amount: bill.amount, reason: act.reason, by: act.by, progress: { done: i + 1, total }, ...(act === ruled && rule ? { rule: rule.id } : {}) },
      act.cause,
    );
  }
  await sleep(step);

  // ---- approvals: large payments one by one, then the rest as a batch, then the sweep --------
  for (;;) {
    await applySteers();
    const large = paying().find((a) => amount(a.bill_id) >= big);
    if (large) {
      const id = large.bill_id;
      const r = await ask(() => {
        const cur = decided.get(id)!;
        if (cur.action !== "pay" || approved.has(id)) return null;
        return { text: `Release ${usd(amount(id))} to ${bills.get(id)!.vendor} (${id}) on ${cur.pay_date}?`, data: { kind: "payment", bill_id: id, amount: amount(id) }, covers: [id] };
      });
      if (r?.d.approved) approved.add(id);
      else if (r) holdAfterDenial(id, r.d);
      continue;
    }
    if (paying().length) {
      const r = await ask(() => {
        const small = paying().filter((a) => amount(a.bill_id) < big);
        if (!small.length) return null;
        const sum = small.reduce((t, a) => t + amount(a.bill_id), 0);
        const ids = small.map((a) => a.bill_id);
        return { text: `Release ${small.length} smaller payment${small.length === 1 ? "" : "s"} totaling ${usd(sum)} (${ids.join(", ")})?`, data: { kind: "batch", bill_ids: ids, amount: sum }, covers: ids };
      });
      if (r) for (const id of r.covers) {
        if (decided.get(id)?.action !== "pay") continue;
        if (r.d.approved) approved.add(id);
        else holdAfterDenial(id, r.d);
      }
      continue;
    }
    if (sweep > 0 && sweep !== approvedSweep) {
      const r = await ask(() => (sweep > 0 && sweep !== approvedSweep ? { text: `Sweep ${usd(sweep)} from operating to the reserve?`, data: { kind: "sweep", amount: sweep }, covers: ["sweep"] } : null));
      if (r?.d.approved) approvedSweep = sweep;
      else if (r) {
        sweep = 0;
        sweepBy = r.d.by;
        say("agent.revised", `No sweep this week after ${r.d.by} denied it.`, { sweep: 0 }, r.d.seq);
      }
      continue;
    }
    break;
  }

  // ---- done --------------------------------------------------------------------------------
  const actions = plan.actions.map((a) => ({ ...decided.get(a.bill_id)!, ...(approved.has(a.bill_id) ? { approved: true } : {}) }));
  const pays = actions.filter((a) => a.action === "pay");
  const paid = pays.reduce((t, a) => t + amount(a.bill_id), 0);
  const changed = actions.filter((a) => a.by !== "agent").length;
  if (plan.note_for_finance_lead) s.emit("agent.note", `${opts.noteLabel ?? "The agent's original note"}: ${plan.note_for_finance_lead}`);
  s.finish(
    `Plan ready for the finance lead: ${pays.length} payment${pays.length === 1 ? "" : "s"} totaling ${usd(paid)}, ${actions.length - pays.length} held, sweep ${usd(sweep)}. ${changed} bill decision${changed === 1 ? "" : "s"} changed by people.`,
    { plan: state() },
  );
  return { actions, sweep, sweepBy };
}
