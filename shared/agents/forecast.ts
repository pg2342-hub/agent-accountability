// Cash math ported from weekly-cash-run (cashrun/engine.py and cashrun/baseline.py).
// Deterministic: the agent never adds up money; this plays a plan forward day by day.
import type { PlanState, Week } from "../types";

export const HORIZON = 28; // days played forward from the run date

const DAY = 86_400_000;
const toDay = (s: string) => Date.parse(`${s}T00:00:00Z`);
export const dayIndex = (week: Week, s: string) => Math.round((toDay(s) - toDay(week.run_date)) / DAY);
export const addDays = (s: string, n: number) => new Date(toDay(s) + n * DAY).toISOString().slice(0, 10);

export interface Forecast {
  path: number[]; // operating balance at the end of each day
  low: number;
  lowDate: string;
  floor: number;
  floorOk: boolean;
}

/** Operating balance for each of the next HORIZON days under a plan (the forecast as stated). */
type PlayPlan = { actions: Pick<PlanState["actions"][number], "bill_id" | "action" | "pay_date">[]; sweep: number };

export function play(week: Week, plan: PlayPlan): Forecast {
  const flows = new Array<number>(HORIZON).fill(0);
  for (const e of week.events) {
    const i = dayIndex(week, e.date);
    if (i >= 0 && i < HORIZON) flows[i] += e.amount;
  }
  const bills = new Map(week.bills.map((b) => [b.id, b]));
  for (const a of plan.actions) {
    const b = bills.get(a.bill_id);
    if (!b || a.action !== "pay" || !a.pay_date) continue;
    const i = dayIndex(week, a.pay_date);
    if (i >= 0 && i < HORIZON) flows[i] -= b.amount;
  }
  let bal = week.balances.operating - (plan.sweep || 0);
  let low = Infinity;
  let lowDay = 0;
  const path = flows.map((f, i) => {
    bal += f;
    if (bal < low) {
      low = bal;
      lowDay = i;
    }
    return Math.round(bal * 100) / 100;
  });
  const floor = week.policy.operating_floor;
  return { path, low: Math.round(low * 100) / 100, lowDate: addDays(week.run_date, lowDay), floor, floorOk: low >= floor - 0.5 };
}

export interface RulesAction {
  bill_id: string;
  action: "pay" | "hold";
  pay_date: string | null;
  reason: string;
}

/**
 * The rules agent from weekly-cash-run's baseline: hold unapproved bills, take every early-pay
 * discount, pay everything else on its due date, then sweep whatever the forecast says is spare.
 * It never reads notes, which is the point: people catch what it can't.
 */
export function rulesPlan(week: Week): { actions: RulesAction[]; sweep: number; note: string } {
  const actions: RulesAction[] = week.bills.map((b) => {
    if (b.approval !== "approved") return { bill_id: b.id, action: "hold", pay_date: null, reason: `Not approved (${b.approval}).` };
    if (b.discount_by && b.discount_by >= week.run_date && (b.discount_pct ?? 0) > 0)
      return { bill_id: b.id, action: "pay", pay_date: b.discount_by, reason: `Take the ${b.discount_pct}% early-pay discount.` };
    return { bill_id: b.id, action: "pay", pay_date: b.due_date, reason: "Pay on the due date." };
  });
  const before = play(week, { actions, sweep: 0 });
  const spare = before.low - week.policy.operating_floor;
  const sweep = spare > 0 ? Math.floor(spare / 1000) * 1000 : 0;
  const note =
    spare > 0
      ? `Lowest projected operating cash is ${usd(before.low)} on ${before.lowDate}, so ${usd(sweep)} can move to the reserve and stay above the floor.`
      : `Projected operating cash falls to ${usd(before.low)} on ${before.lowDate}, below the floor, so nothing is swept.`;
  return { actions, sweep, note };
}

export const usd = (n: number) => "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
