import type { Session } from "../session";

// Shapes from weekly-cash-run (fixtures/weekly-cash-run). Only the fields this agent reads.
export interface Bill {
  id: string;
  vendor: string;
  amount: number;
  due_date: string;
}
export interface Week {
  case_id: string;
  brand: { label: string };
  run_date: string;
  balances: { operating: number; reserve: number };
  policy: { operating_floor: number };
  bills: Bill[];
  week_notes: string[];
}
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

export const usd = (n: number) => "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** The replay agent understands three commands. Anything else is recorded but not acted on. */
export function parseSteer(text: string): Steer | null {
  const t = text.trim();
  let m = /^hold\s+(B\d+)\b[\s:,-]*(.*)$/i.exec(t);
  if (m) return { kind: "hold", bill: m[1].toUpperCase(), reason: m[2].trim() };
  m = /^pay\s+(B\d+)\s+(?:on\s+)?(\d{4}-\d{2}-\d{2})\b/i.exec(t);
  if (m) return { kind: "pay", bill: m[1].toUpperCase(), date: m[2] };
  m = /^sweep\s+\$?([\d,]+(?:\.\d+)?)\s*$/i.exec(t);
  if (m) return { kind: "sweep", amount: Number(m[1].replace(/,/g, "")) };
  return null;
}

const sleep = (ms: number) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());

/**
 * Replays a plan Claude recorded for weekly-cash-run, one bill per step, inside a live session.
 * People can steer it between steps; payments over `bigPayment`, the remaining batch, and the
 * reserve sweep each wait at an approval gate. No model calls.
 */
export async function runCashRun(
  s: Session,
  week: Week,
  plan: Plan,
  opts: { stepMs?: number; bigPayment?: number } = {},
): Promise<FinalPlan> {
  const step = opts.stepMs ?? 0;
  const big = opts.bigPayment ?? 50_000;
  const bills = new Map(week.bills.map((b) => [b.id, b]));
  const total = plan.actions.length;
  const decided = new Map<string, FinalAction>();
  const overrides = new Map<string, FinalAction>();
  let sweep = plan.sweep_to_reserve;
  let sweepBy = "agent";

  const applySteers = async () => {
    for (const st of await s.boundary()) {
      const p = parseSteer(st.text);
      if (!p) {
        s.emit("steer.noted", "Recorded. This replay agent acts only on: hold <bill> [reason], pay <bill> <yyyy-mm-dd>, sweep <amount>.", undefined, st.seq);
        continue;
      }
      if (p.kind === "sweep") {
        sweep = p.amount;
        sweepBy = st.author;
        s.emit("steer.applied", `Reserve sweep set to ${usd(sweep)} (${st.author}).`, { sweep }, st.seq);
        continue;
      }
      const bill = bills.get(p.bill);
      if (!bill) {
        s.emit("steer.noted", `There's no open bill ${p.bill} this week.`, undefined, st.seq);
        continue;
      }
      const a: FinalAction =
        p.kind === "hold"
          ? { bill_id: p.bill, action: "hold", pay_date: null, reason: p.reason || `Held by ${st.author}.`, by: st.author, cause: st.seq }
          : { bill_id: p.bill, action: "pay", pay_date: p.date, reason: `Pay on ${p.date} (${st.author}).`, by: st.author, cause: st.seq };
      overrides.set(p.bill, a);
      const revised = decided.has(p.bill);
      if (revised) decided.set(p.bill, a);
      const what = a.action === "pay" ? `pay ${p.bill} ${bill.vendor} on ${a.pay_date}` : `hold ${p.bill} ${bill.vendor}`;
      s.emit("steer.applied", `${revised ? "Revised: will now" : "Will"} ${what} (${st.author}).`, { bill_id: p.bill, action: a.action, pay_date: a.pay_date }, st.seq);
    }
  };

  s.emit(
    "agent.note",
    `Reading ${week.case_id} for ${week.brand.label}, run date ${week.run_date}: ${week.bills.length} open bills, operating cash ${usd(week.balances.operating)}, floor ${usd(week.policy.operating_floor)}.`,
    { progress: { done: 0, total } },
  );
  if (week.week_notes.length) s.emit("agent.note", `Week notes: ${week.week_notes.join(" ")}`);

  for (const [i, a] of plan.actions.entries()) {
    await applySteers();
    await sleep(step);
    const bill = bills.get(a.bill_id)!;
    const act = overrides.get(a.bill_id) ?? { ...a, by: "agent" };
    decided.set(a.bill_id, act);
    s.emit(
      "agent.action",
      `${act.action === "pay" ? "Pay" : "Hold"} ${bill.id} ${bill.vendor} ${usd(bill.amount)}${act.pay_date ? ` on ${act.pay_date}` : ""}. ${act.reason}`,
      { bill_id: bill.id, action: act.action, pay_date: act.pay_date, amount: bill.amount, by: act.by, progress: { done: i + 1, total } },
      act.cause,
    );
  }
  await applySteers();
  await sleep(step);

  const holdAfterDenial = (id: string, d: { by: string; reason: string; seq: number }) => {
    decided.set(id, { bill_id: id, action: "hold", pay_date: null, reason: `Denied by ${d.by}: ${d.reason}`, by: d.by, cause: d.seq });
    s.emit("agent.revised", `Holding ${id} ${bills.get(id)!.vendor} after ${d.by} denied it.`, { bill_id: id, action: "hold" }, d.seq);
  };
  const paying = () => [...decided.values()].filter((a) => a.action === "pay");

  // Large payments, one gate each.
  for (const id of paying().filter((a) => bills.get(a.bill_id)!.amount >= big).map((a) => a.bill_id)) {
    await applySteers();
    const cur = decided.get(id)!;
    if (cur.action !== "pay") continue;
    const b = bills.get(id)!;
    const d = await s.gate(`Release ${usd(b.amount)} to ${b.vendor} (${id}) on ${cur.pay_date}?`, { kind: "payment", bill_id: id, amount: b.amount });
    if (!d.approved) holdAfterDenial(id, d);
  }

  // Everything smaller, as one batch.
  await applySteers();
  const small = paying().filter((a) => bills.get(a.bill_id)!.amount < big);
  if (small.length) {
    const sum = small.reduce((t, a) => t + bills.get(a.bill_id)!.amount, 0);
    const d = await s.gate(`Release ${small.length} smaller payments totaling ${usd(sum)}?`, { kind: "batch", bill_ids: small.map((a) => a.bill_id), amount: sum });
    if (!d.approved) for (const a of small) holdAfterDenial(a.bill_id, d);
  }

  // The reserve sweep.
  await applySteers();
  if (sweep > 0) {
    const d = await s.gate(`Sweep ${usd(sweep)} from operating to the reserve?`, { kind: "sweep", amount: sweep });
    if (!d.approved) {
      sweep = 0;
      sweepBy = d.by;
      s.emit("agent.revised", `No sweep this week after ${d.by} denied it.`, { sweep: 0 }, d.seq);
    }
  }

  const actions = plan.actions.map((a) => decided.get(a.bill_id)!);
  const pays = actions.filter((a) => a.action === "pay");
  const paid = pays.reduce((t, a) => t + bills.get(a.bill_id)!.amount, 0);
  const changed = actions.filter((a) => a.by !== "agent").length;
  s.emit("agent.note", `The agent's original note for the finance lead: ${plan.note_for_finance_lead}`);
  s.finish(
    `Plan ready for the finance lead: ${pays.length} payments totaling ${usd(paid)}, ${actions.length - pays.length} held, sweep ${usd(sweep)}. ${changed} bill decision${changed === 1 ? "" : "s"} changed by people.`,
    { plan: { actions, sweep, sweepBy } },
  );
  return { actions, sweep, sweepBy };
}
