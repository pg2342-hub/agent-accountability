// Scenarios: ready-made runs to show or try, grouped into collections. They're plain data
// (scenarios/scenarios.json), so they can be written without touching code; see scenarios/README.md.
import type { Ev, Kind, Meta, Status } from "./types";

/** Something that happens in a run. Every field given must hold. */
export interface Match {
  kind?: Kind | Kind[]; // event kind, e.g. "agent.action", "gate.approved", "human.steer"
  by?: string; // "agent", "me" (the person playing), "teammate" (the first simulated one), or a name
  text?: string; // a regular expression the event's text must match (case doesn't matter)
  bill?: string; // the bill the event is about, e.g. "B0407"
  action?: "pay" | "hold"; // for agent actions and applied steers
  status?: Status; // instead of an event: the run's status, e.g. "done"
}

/** What a simulated teammate says or does when something happens (once, or every time with `each`). */
export interface ScriptLine {
  when: Match;
  by: string; // the teammate's name
  say?: string; // a note to the team; with `do`, the reason that goes with the action
  delayMs?: number;
  each?: boolean; // every time `when` happens, not just the first
  do?: "approve" | "undo"; // approve: decide open requests (an approver); undo: take back a step that happened
  gate?: string; // approve: the open requests whose text matches this pattern (default: the request that triggered the line)
  step?: number; // undo: the step to take back
}

/** One step of a guided intro. */
export interface StepSpec {
  title: string;
  body: string; // **bold** and {me} / {teammate} work
  target?: string | string[]; // where to point: timeline, composer, approvals, pause, resume, handoff, room, presence, chart, audit, note, credit, or step:N (step N's card in a replayed log)
  wait?: Match; // show Next only once this has happened
  until?: Match; // the step finishes by itself when this happens (usually something the visitor does)
  hint?: string; // shown while waiting
  prefill?: string; // put this in the message box when the step opens
  handoff?: { to: string; note: string }; // open the hand-over form, filled in, when the step opens
  open?: "plan" | "audit" | "room"; // open a panel when the step opens
  next?: string; // label for Next
}

export interface Scenario {
  id: string; // used in links: #/x/<id>
  title: string;
  summary: string;
  minutes?: number;
  caseId?: string; // the recorded week to run, W-01 to W-30
  log?: string; // or a saved agent log to replay, by file name in scenarios/logs (without .json)
  teammates?: { name: string; role: "viewer" | "commenter" | "steerer" | "approver" }[]; // simulated; default Marco (steerer) and Dana (approver)
  youRole?: "viewer" | "commenter" | "steerer" | "approver"; // the visitor's seat in this run (default approver)
  stepMs?: number; // time between the agent's steps (default 1800 guided, 1500 on your own)
  script?: ScriptLine[];
  tryThis?: string[];
  guide?: "handoff" | StepSpec[]; // "handoff" is the built-in tour; leave out for no guide
}

export interface Collection {
  id: string; // used in links: #/c/<id>
  title: string;
  blurb: string;
  scenarios: string[];
}

export interface ScenarioBook {
  collections: Collection[];
  scenarios: Scenario[];
}

/** Does this event (or, for status, the run) match? `me` and `teammate` resolve "me" and "teammate". */
export function matches(m: Match, ev: Ev | null, ctx: { me: string; teammate: string; meta?: Meta }): boolean {
  if (m.status) return ctx.meta?.status === m.status && (!ev || !hasEventFields(m) || eventMatches(m, ev, ctx));
  return !!ev && eventMatches(m, ev, ctx);
}
const hasEventFields = (m: Match) => !!(m.kind || m.by || m.text || m.bill || m.action);
function eventMatches(m: Match, ev: Ev, ctx: { me: string; teammate: string }): boolean {
  if (m.kind && !(Array.isArray(m.kind) ? m.kind : [m.kind]).includes(ev.kind)) return false;
  if (m.by) {
    const who = m.by === "me" ? ctx.me : m.by === "teammate" ? ctx.teammate : m.by;
    if (ev.author !== who) return false;
  }
  if (m.text && !new RegExp(m.text, "i").test(ev.text)) return false;
  if (m.bill && ev.data?.bill_id !== m.bill && !(Array.isArray(ev.data?.bill_ids) && (ev.data.bill_ids as string[]).includes(m.bill))) return false;
  if (m.action && ev.data?.action !== m.action) return false;
  return true;
}
export const anyMatch = (m: Match, events: Ev[], ctx: { me: string; teammate: string; meta?: Meta }) =>
  m.status && !hasEventFields(m) ? matches(m, null, ctx) : events.some((e) => matches(m, e, ctx));

const TARGETS = new Set(["timeline", "composer", "approvals", "pause", "resume", "handoff", "room", "presence", "chart", "audit", "note", "credit"]);

/** Problems with a scenario book, in plain words; empty when it's fine. */
export function checkBook(book: ScenarioBook, weekIds: string[], logIds: string[] = []): string[] {
  const out: string[] = [];
  const ids = new Set<string>();
  for (const s of book.scenarios) {
    if (ids.has(s.id)) out.push(`Two scenarios are called "${s.id}".`);
    ids.add(s.id);
    if (!/^[a-z0-9-]+$/.test(s.id)) out.push(`Scenario id "${s.id}" should be lowercase letters, numbers and dashes.`);
    if (!!s.caseId === !!s.log) out.push(`${s.id}: give either a week (caseId) or a log, not both or neither.`);
    else if (s.caseId && !weekIds.includes(s.caseId)) out.push(`${s.id}: there's no week ${s.caseId}.`);
    else if (s.log && !logIds.includes(s.log)) out.push(`${s.id}: there's no log ${s.log} in scenarios/logs.`);
    const regexes = [...(s.script ?? []).map((l) => l.when.text), ...(Array.isArray(s.guide) ? s.guide.flatMap((g) => [g.wait?.text, g.until?.text]) : [])];
    for (const r of regexes)
      if (r)
        try {
          new RegExp(r, "i");
        } catch {
          out.push(`${s.id}: "${r}" isn't a valid pattern.`);
        }
    if (Array.isArray(s.guide)) {
      if (!s.guide.length) out.push(`${s.id}: the guide has no steps.`);
      for (const g of s.guide) for (const t of [g.target ?? []].flat()) if (!TARGETS.has(t) && !/^step:\d+$/.test(t)) out.push(`${s.id}: "${t}" isn't a place a step can point at.`);
    }
    const team = s.teammates ?? [{ name: "Marco", role: "steerer" }, { name: "Dana", role: "approver" }];
    const names = new Set(team.map((t) => t.name));
    for (const l of s.script ?? []) {
      if (!names.has(l.by)) out.push(`${s.id}: ${l.by} says a line but isn't one of the teammates.`);
      if (!l.say && !l.do) out.push(`${s.id}: a line for ${l.by} needs "say" or "do".`);
      if (l.do && team.find((t) => t.name === l.by)?.role !== "approver") out.push(`${s.id}: ${l.by} needs the approver role to ${l.do}.`);
      if (l.do === "undo" && !(Number.isInteger(l.step) && l.step! > 0)) out.push(`${s.id}: ${l.by}'s undo needs the step number.`);
      if (l.gate)
        try {
          new RegExp(l.gate, "i");
        } catch {
          out.push(`${s.id}: "${l.gate}" isn't a valid pattern.`);
        }
    }
  }
  for (const c of book.collections) for (const id of c.scenarios) if (!ids.has(id)) out.push(`Collection ${c.id} lists "${id}", which isn't a scenario.`);
  return out;
}

/** Fills {me} and {teammate}. */
export const fill = (t: string, ctx: { me: string; teammate: string }) => t.replace(/\{me\}/g, ctx.me).replace(/\{teammate\}/g, ctx.teammate);
