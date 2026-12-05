// What a run is made of: the scenario, the agent, and any scripted teammates. Used the same way by
// the in-browser runtime and the session server.
import { runCashRun, usd, type Plan } from "./agents/cashrun";
import { rulesPlan } from "./agents/forecast";
import { runLog, type AgentLog } from "./agents/steps";
import { Session } from "./session";
import type { Role, Week } from "./types";

export type RunSpec =
  | { kind: "tour"; you: string }
  | { kind: "recorded"; caseId: string; you: string; stepMs?: number }
  | { kind: "week"; week: Week; you: string; stepMs?: number }
  | { kind: "log"; log: AgentLog; you: string; stepMs?: number };

export interface Library {
  week(caseId: string): Week | undefined;
  plan(caseId: string): Plan | undefined;
}

export interface BuiltRun {
  session: Session;
  run: () => Promise<unknown>;
  autostart: boolean;
}

export const TOUR_CASE = "W-07";
export const TOUR_BILL = "B0708";
export const TOUR_STEP_MS = 1800;

function teammates(you: string, want: { name: string; role: Role }[]) {
  const spare = ["Marco", "Dana", "Sam", "Lee", "Ana"];
  const taken = new Set([you.toLowerCase()]);
  return want.map((w) => {
    const name = taken.has(w.name.toLowerCase()) ? spare.find((n) => !taken.has(n.toLowerCase()))! : w.name;
    taken.add(name.toLowerCase());
    return { name, role: w.role };
  });
}

export function buildRun(id: string, spec: RunSpec, lib: Library): BuiltRun {
  const you = spec.you.trim().slice(0, 40) || "You";

  if (spec.kind === "log") {
    const s = new Session(id, spec.log.title, spec.log.goal, you);
    s.context = { kind: "log", steps: spec.log.steps.length };
    for (const t of teammates(you, [{ name: "Marco", role: "steerer" }, { name: "Dana", role: "approver" }])) s.addSimulated(t.name, t.role);
    return { session: s, run: () => runLog(s, spec.log, { stepMs: spec.stepMs ?? 1500 }), autostart: true };
  }

  const caseId = spec.kind === "week" ? spec.week.case_id : spec.kind === "tour" ? TOUR_CASE : spec.caseId;
  const week = spec.kind === "week" ? spec.week : lib.week(caseId);
  if (!week) throw new Error(`Unknown week ${caseId}`);
  const goal = `Draft this week's bill payments and reserve sweep for ${week.brand.label} without letting operating cash fall below ${usd(week.policy.operating_floor)}.`;

  if (spec.kind === "week") {
    const r = rulesPlan(week);
    const plan: Plan = { actions: r.actions, sweep_to_reserve: r.sweep, note_for_finance_lead: r.note };
    const s = new Session(id, `Your week: ${week.brand.label}`, goal, you);
    s.context = { kind: "cashrun", week, agent: "rules" };
    for (const t of teammates(you, [{ name: "Marco", role: "steerer" }, { name: "Dana", role: "approver" }])) s.addSimulated(t.name, t.role);
    const intro = "This is the rules agent: it holds unapproved bills, takes early-pay discounts and pays the rest on the due date. It does not read notes, so read them yourself.";
    return { session: s, run: () => runCashRun(s, week, plan, { stepMs: spec.stepMs ?? 1500, intro, noteLabel: "The rules agent's note" }), autostart: true };
  }

  const plan = lib.plan(caseId);
  if (!plan) throw new Error(`No recorded plan for ${caseId}`);
  const intro = "Replaying the plan Claude (claude-opus-5-5) wrote for this week.";
  const s = new Session(id, `Weekly cash run: ${week.brand.label} (${caseId})`, goal, you);
  s.context = { kind: "cashrun", week, agent: "recorded" };

  if (spec.kind === "recorded") {
    for (const t of teammates(you, [{ name: "Marco", role: "steerer" }, { name: "Dana", role: "approver" }])) s.addSimulated(t.name, t.role);
    return { session: s, run: () => runCashRun(s, week, plan, { stepMs: spec.stepMs ?? 1500, intro, noteLabel: "Claude's original note, written before any changes by people" }), autostart: true };
  }

  // The tour: one teammate with outside knowledge the agent can't have.
  const [marco] = teammates(you, [{ name: "Marco", role: "steerer" }]);
  s.addSimulated(marco.name, marco.role);
  tourScript(s, marco.name);
  return { session: s, run: () => runCashRun(s, week, plan, { stepMs: TOUR_STEP_MS, intro, noteLabel: "Claude's original note, written before any changes by people" }), autostart: false };
}

/** Marco flags a fraud call once the run starts, and trims the sweep once he holds the baton. */
function tourScript(s: Session, marco: string) {
  let warned = false;
  let acted = false;
  const later = (ms: number, f: () => void) => setTimeout(f, ms);
  s.subscribe((sig) => {
    if (sig.type !== "event") return;
    const e = sig.ev;
    if (!warned && e.kind === "agent.note" && e.author === "agent") {
      warned = true;
      later(2200, () =>
        s.comment(
          marco,
          `Brightwave Media's controller just called me back. They never sent the note about a new PO box in Reno on ${TOUR_BILL}. Someone may be trying to redirect that payment. Can we hold ${TOUR_BILL} until I verify?`,
        ),
      );
    }
    if (!acted && e.kind === "baton.handed" && e.data?.to === marco) {
      acted = true;
      later(1800, () => s.comment(marco, "Got control, thanks. I'll trim the sweep until the Brightwave question is settled.", e.seq));
      later(3600, () => s.steer(marco, "sweep 100000"));
    }
  });
}
