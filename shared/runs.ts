// What a run is made of: the scenario, the agent, and any scripted teammates. Used the same way by
// the in-browser runtime and the session server.
import { runCashRun, usd, type Plan } from "./agents/cashrun";
import { rulesPlan } from "./agents/forecast";
import { runLog, type AgentLog } from "./agents/steps";
import type { Rule } from "./rules";
import { matches, type ScriptLine } from "./scenarios";
import { Session } from "./session";
import type { Role, Week } from "./types";

export type RunSpec = (
  | { kind: "tour"; you: string }
  | { kind: "recorded"; caseId: string; you: string; stepMs?: number; scenario?: ScenarioRun }
  | { kind: "week"; week: Week; you: string; stepMs?: number }
  | { kind: "log"; log: AgentLog; you: string; stepMs?: number; scenario?: ScenarioRun }
) & { project?: string }; // file the new run under this project

/** What a scenario adds to a recorded run: its own simulated teammates, lines they say when
 *  something happens, and (for a guided intro) waiting until the guide starts the agent. */
export interface ScenarioRun {
  teammates?: { name: string; role: Role }[];
  youRole?: Role; // the visitor's seat, if not approver
  script?: ScriptLine[];
  hold?: boolean;
}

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

export function buildRun(id: string, spec: RunSpec, lib: Library, rules: Rule[] = []): BuiltRun {
  const you = spec.you.trim().slice(0, 40) || "You";

  if (spec.kind === "log") {
    const s = new Session(id, spec.log.title, spec.log.goal, you);
    s.context = { kind: "log", steps: spec.log.steps.length, ...(spec.log.source ? { source: spec.log.source } : {}) };
    if (spec.scenario?.youRole) s.fixRole(you, spec.scenario.youRole);
    if (spec.scenario?.hold) s.guided = true;
    const want = spec.scenario?.teammates ?? [
      { name: "Marco", role: "steerer" },
      { name: "Dana", role: "approver" },
    ];
    const team = teammates(you, want);
    for (const t of team) s.addSimulated(t.name, t.role);
    if (spec.scenario?.script?.length) {
      const as = new Map(want.map((w, i) => [w.name, team[i].name]));
      runScript(s, spec.scenario.script.map((l) => ({ ...l, by: as.get(l.by) ?? l.by })), you, team[0]?.name ?? "");
    }
    return { session: s, run: () => runLog(s, spec.log, { stepMs: spec.stepMs ?? 1500 }), autostart: !spec.scenario?.hold };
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
    return { session: s, run: () => runCashRun(s, week, plan, { stepMs: spec.stepMs ?? 1500, intro, noteLabel: "The rules agent's note", rules }), autostart: true };
  }

  const plan = lib.plan(caseId);
  if (!plan) throw new Error(`No recorded plan for ${caseId}`);
  const intro = "Replaying the plan Claude (claude-opus-5-5) wrote for this week.";
  const s = new Session(id, `Weekly cash run: ${week.brand.label} (${caseId})`, goal, you);
  s.context = { kind: "cashrun", week, agent: "recorded" };

  if (spec.kind === "recorded") {
    const want = spec.scenario?.teammates ?? [
      { name: "Marco", role: "steerer" },
      { name: "Dana", role: "approver" },
    ];
    const team = teammates(you, want);
    for (const t of team) s.addSimulated(t.name, t.role);
    if (spec.scenario?.script?.length) {
      // A line written for "Marco" goes to whoever plays Marco (renamed if the visitor is called Marco).
      const as = new Map(want.map((w, i) => [w.name, team[i].name]));
      runScript(s, spec.scenario.script.map((l) => ({ ...l, by: as.get(l.by) ?? l.by })), you, team[0]?.name ?? "");
    }
    return {
      session: s,
      run: () => runCashRun(s, week, plan, { stepMs: spec.stepMs ?? 1500, intro, noteLabel: "Claude's original note, written before any changes by people", rules }),
      autostart: !spec.scenario?.hold,
    };
  }

  // The tour: one teammate with outside knowledge the agent can't have.
  const [marco] = teammates(you, [{ name: "Marco", role: "steerer" }]);
  s.addSimulated(marco.name, marco.role);
  tourScript(s, marco.name);
  return { session: s, run: () => runCashRun(s, week, plan, { stepMs: TOUR_STEP_MS, intro, noteLabel: "Claude's original note, written before any changes by people" }), autostart: false };
}

/** Marco flags a fraud call once the run starts. After the handoff, the visitor plays Marco. */
function tourScript(s: Session, marco: string) {
  let warned = false;
  s.subscribe((sig) => {
    if (sig.type !== "event" || warned) return;
    if (sig.ev.kind === "agent.note" && sig.ev.author === "agent") {
      warned = true;
      setTimeout(
        () =>
          s.comment(
            marco,
            `Brightwave Media's controller just called me back. They never sent the note about a new PO box in Reno on ${TOUR_BILL}. Someone may be trying to redirect that payment. Can we hold ${TOUR_BILL} until I verify?`,
          ),
        2200,
      );
    }
  });
}

/** Simulated teammates say their lines (and approve or undo, if the line says so) when the run
 *  reaches the moment each is waiting for: once, or every time for lines marked `each`. */
export function runScript(s: Session, lines: ScriptLine[], me: string, teammate: string) {
  const said = new Set<number>();
  const act = (l: ScriptLine, ev: import("./types").Ev | null) => {
    const why = l.say ?? "";
    if (l.do === "undo") return void s.undo(l.by, l.step!, why);
    if (l.do === "approve") {
      const pending = s.meta().pendingGates.map((g) => s.events[g - 1]).filter((e) => !!e);
      const pick = l.gate ? pending.filter((e) => new RegExp(l.gate!, "i").test(e.text)) : pending.filter((e) => e.seq === ev?.seq);
      for (const g of pick) s.decide(l.by, g.seq, true, why);
      return;
    }
    if (l.say) s.comment(l.by, l.say);
  };
  const check = (ev: import("./types").Ev | null) => {
    lines.forEach((l, i) => {
      if (said.has(i) || !matches(l.when, ev, { me, teammate, meta: s.meta() })) return;
      if (!l.each) said.add(i);
      setTimeout(() => act(l, ev), l.delayMs ?? 1500);
    });
  };
  s.subscribe((sig) => check(sig.type === "event" ? sig.ev : null));
}
