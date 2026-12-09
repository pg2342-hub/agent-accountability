import { ROLE_RANK, type ClientMsg, type Ev, type Kind, type Meta, type Role, type SessionContext, type Status } from "./types";

export type Result = { ok: true } | { ok: false; error: string };
export interface Decision {
  approved: boolean;
  by: string;
  reason: string;
  seq: number;
}
export interface GateRequest {
  seq: number;
  decision: Promise<Decision>;
}
type Signal = { type: "event"; ev: Ev } | { type: "meta" };

const ok: Result = { ok: true };
const no = (error: string): Result => ({ ok: false, error });

/**
 * One shared agent run. The log is append-only and the session is its only writer.
 * Humans act through the methods below (each checks role and baton); the agent acts through
 * emit / boundary / requestGate / withdraw / finish. Steers wait in an inbox until the agent
 * reaches a turn boundary, so input never lands in the middle of a step.
 * Runs the same in the browser and on the server.
 */
export class Session {
  readonly events: Ev[] = [];
  owner: string | null;
  context?: SessionContext;
  project: string | null = null;
  private started = false;
  private paused = false;
  private held = false; // a guide holding the agent while its visitor reads (not a team action, so not logged)
  private fast = false; // a guide fast-forwarding to its next moment
  guided = false; // a guided scenario run: its creator's guide may set the pace
  private done = false;
  private people = new Map<string, { role: Role; conns: number; simulated: boolean }>();
  private fixed = new Map<string, Role>(); // people whose role the run sets, whatever they ask for
  private inbox: Ev[] = [];
  private gates = new Map<number, (d: Decision) => void>();
  private resumeWaiters: (() => void)[] = [];
  private steerWaiters: (() => void)[] = [];
  private listeners = new Set<(s: Signal) => void>();

  constructor(
    readonly id: string,
    readonly title: string,
    readonly goal: string,
    readonly creator: string,
    private now: () => number = Date.now,
  ) {
    this.people.set(creator, { role: "approver", conns: 0, simulated: false });
    this.owner = creator;
    this.push("system", "session.started", goal, { owner: creator });
  }

  /**
   * A saved run brought back from its log: everyone starts offline, nothing is waiting on an agent,
   * and new actions go on the end of the same log. A run that hadn't finished is restored as it
   * stood; see stopRestored in persist.ts for closing it out.
   */
  static restore(meta: Meta, events: Ev[], now: () => number = Date.now): Session {
    const s = new Session(meta.id, meta.title, meta.goal, meta.owner ?? "system", now);
    s.events.length = 0;
    s.events.push(...events);
    s.people.clear();
    for (const p of meta.participants) s.people.set(p.name, { role: p.role, conns: 0, simulated: !!p.simulated });
    s.owner = meta.owner;
    if (meta.context) s.context = meta.context;
    s.project = meta.project ?? null;
    s.started = meta.status !== "ready";
    s.done = meta.status === "done";
    return s;
  }

  /** Ends a run with no agent behind it any more (restored, or its agent went away). */
  stop(text: string, data?: Record<string, unknown>): void {
    if (this.done) return;
    this.gates.clear();
    this.inbox.length = 0;
    this.paused = false;
    this.push("system", "session.done", text, { stopped: true, ...data });
    this.done = true;
    this.signalMeta();
  }

  /** Files the run under a project (or none). Not a team action on the run, so it isn't logged. */
  moveTo(project: string | null): void {
    if (this.project === project) return;
    this.project = project;
    this.signalMeta();
  }

  // ---- reading --------------------------------------------------------------------------------

  get status(): Status {
    if (this.done) return "done";
    if (!this.started) return "ready";
    if (this.paused) return "paused";
    return this.gates.size ? "waiting" : "running";
  }

  meta(): Meta {
    return {
      id: this.id,
      title: this.title,
      goal: this.goal,
      status: this.status,
      owner: this.owner,
      participants: [...this.people].map(([name, p]) => ({ name, role: p.role, online: p.conns > 0, ...(p.simulated ? { simulated: true } : {}) })),
      pendingGates: [...this.gates.keys()],
      ...(this.context ? { context: this.context } : {}),
      ...(this.project ? { project: this.project } : {}),
      ...(this.held && this.started && !this.done ? { held: true } : {}),
    };
  }

  roleOf(name: string): Role | null {
    return this.people.get(name)?.role ?? null;
  }

  isPending(gate: number): boolean {
    return this.gates.has(gate);
  }

  subscribe(fn: (s: Signal) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  // ---- presence -------------------------------------------------------------------------------

  join(name: string, role: Role): void {
    role = this.fixed.get(name) ?? role;
    const p = this.people.get(name);
    if (p) {
      p.conns++;
      p.role = role;
    } else this.people.set(name, { role, conns: 1, simulated: false });
    this.signalMeta();
  }

  /** Sets a person's role for this run; joining later can't change it (a scenario's seat, e.g. "you are the preparer"). */
  fixRole(name: string, role: Role): void {
    this.fixed.set(name, role);
    const p = this.people.get(name);
    if (p) p.role = role;
    else this.people.set(name, { role, conns: 0, simulated: false });
    this.signalMeta();
  }

  /** A scripted teammate: always present, never disconnects. */
  addSimulated(name: string, role: Role): void {
    this.people.set(name, { role, conns: 1, simulated: true });
    this.signalMeta();
  }

  leave(name: string): void {
    const p = this.people.get(name);
    if (p && !p.simulated) p.conns = Math.max(0, p.conns - 1);
    this.signalMeta();
  }

  // ---- human actions --------------------------------------------------------------------------

  comment(name: string, text: string, ref?: number): Result {
    if (!this.can(name, "commenter")) return no("Viewers can't comment. Join as a commenter or above.");
    if (!text.trim()) return no("Write something first.");
    this.push(name, "human.comment", text.trim(), undefined, { ref });
    return ok;
  }

  steer(name: string, text: string, ref?: number): Result {
    if (this.done) return no("This run has finished.");
    if (!this.can(name, "steerer")) return no("Only steerers and approvers can steer.");
    if (this.owner !== name) return no(this.owner ? `${this.owner} has control. Ask them to hand it to you.` : "Take control first.");
    if (!text.trim()) return no("Write something first.");
    const ev = this.push(name, "human.steer", text.trim(), undefined, { ref });
    this.inbox.push(ev);
    for (const w of this.steerWaiters.splice(0)) w();
    return ok;
  }

  /** What the operator typed straight into the agent (e.g. a prompt in Claude Code). Already delivered, so it skips the inbox. */
  record(name: string, text: string): Ev {
    return this.push(name, "human.steer", text, { direct: true });
  }

  pause(name: string): Result {
    if (this.done) return no("This run has finished.");
    if (!this.can(name, "commenter")) return no("Viewers can't pause the run.");
    if (this.paused) return no("Already paused.");
    this.paused = true;
    this.push(name, "session.paused", `${name} paused the run.`);
    this.signalMeta();
    return ok;
  }

  resume(name: string): Result {
    if (!this.paused) return no("The run isn't paused.");
    const mayResume = this.owner ? this.owner === name : this.can(name, "steerer");
    if (!mayResume) return no(`Only ${this.owner ?? "a steerer"} can resume.`);
    this.paused = false;
    this.push(name, "session.resumed", `${name} resumed the run.`);
    for (const w of this.resumeWaiters.splice(0)) w();
    this.signalMeta();
    return ok;
  }

  take(name: string): Result {
    if (!this.can(name, "steerer")) return no("Only steerers and approvers can have control.");
    if (this.owner === name) return no("You already have control.");
    const from = this.owner;
    if (from && this.people.get(from)!.conns > 0) return no(`${from} has control and is here. Ask them to hand it to you.`);
    this.owner = name;
    const text = from ? `${name} took control from ${from}, who was offline.` : `${name} took control.`;
    this.push(name, "baton.taken", text, { from, to: name });
    this.signalMeta();
    return ok;
  }

  handoff(name: string, to: string, note: string): Result {
    if (this.owner !== name) return no("Only the person with control can hand it off.");
    if (to === name) return no("Pick someone else.");
    if (!this.can(to, "steerer")) return no(`${to} needs the steerer or approver role to take control.`);
    this.owner = to;
    const text = note.trim() ? `${name} handed control to ${to}: ${note.trim()}` : `${name} handed control to ${to}.`;
    this.push(name, "baton.handed", text, { from: name, to, note: note.trim() });
    this.signalMeta();
    return ok;
  }

  decide(name: string, gate: number, approve: boolean, reason: string): Result {
    if (!this.can(name, "approver")) return no("Only approvers can decide gated actions.");
    const resolve = this.gates.get(gate);
    if (!resolve) return no(`Gate #${gate} isn't waiting for a decision.`);
    if (!approve && !reason.trim()) return no("Say why you're denying it.");
    this.gates.delete(gate);
    const kind = approve ? "gate.approved" : "gate.denied";
    const text = `${name} ${approve ? "approved" : "denied"} #${gate}${reason.trim() ? `: ${reason.trim()}` : "."}`;
    const ev = this.push(name, kind, text, { gate, reason: reason.trim() }, { cause: gate });
    resolve({ approved: approve, by: name, reason: reason.trim(), seq: ev.seq });
    this.signalMeta();
    return ok;
  }

  /** An approver takes back a step that already happened (e.g. a figure entered on its own), with a reason. */
  undo(name: string, step: number, reason: string): Result {
    if (!this.can(name, "approver")) return no("Only approvers can undo a step.");
    if (!reason.trim()) return no("Say why you're undoing it.");
    const done = [...this.events].reverse().find((e) => e.author === "agent" && (e.kind === "agent.action" || e.kind === "agent.revised") && e.data?.step === step);
    if (!done || done.data?.awaiting || done.data?.declined || (done.kind === "agent.revised" && !done.data?.decided_of)) return no(`Step ${step} hasn't happened, so there's nothing to undo.`);
    if (this.events.some((e) => e.kind === "human.undo" && e.data?.step === step)) return no(`Step ${step} was already undone.`);
    this.push(name, "human.undo", `${name} undid step ${step}: ${reason.trim()}`, { step, reason: reason.trim(), of: done.seq });
    return ok;
  }

  /** A guided scenario's guide sets the pace for its visitor: hold the agent while they read or act,
   *  fast-forward while waiting for the next moment. Anyone else's request is ignored. */
  pace(name: string, hold: boolean, fast: boolean): Result {
    if (!this.guided || name !== this.creator || this.done) return ok;
    const was = this.held;
    this.held = hold;
    this.fast = fast;
    if (was && !hold) for (const w of this.resumeWaiters.splice(0)) w();
    if (was !== hold) this.signalMeta();
    return ok;
  }

  /** How much of a step's usual time the agent takes now (a guide fast-forwarding takes less). */
  get pace_(): number {
    return this.fast ? 0.07 : 1;
  }

  // ---- agent side -----------------------------------------------------------------------------

  /** Lets the agent begin. Until then the run shows as ready, so people can join first. */
  start(): void {
    if (this.started) return;
    this.started = true;
    for (const w of this.resumeWaiters.splice(0)) w();
    this.signalMeta();
  }

  emit(kind: Kind, text: string, data?: Record<string, unknown>, cause?: number): Ev {
    return this.push("agent", kind, text, data, { cause });
  }

  /** Called by the agent between steps: waits until started and not paused, then hands over queued steers. */
  async boundary(): Promise<Ev[]> {
    while (!this.started || this.paused || this.held) await new Promise<void>((r) => this.resumeWaiters.push(r));
    return this.inbox.splice(0);
  }

  /** Resolves as soon as a steer is waiting in the inbox. */
  nextSteer(): Promise<void> {
    if (this.inbox.length) return Promise.resolve();
    return new Promise((r) => this.steerWaiters.push(r));
  }

  /** Asks an approver. The agent waits on `decision`, or withdraws the request if the plan changes. */
  requestGate(text: string, data: Record<string, unknown>): GateRequest {
    const ev = this.push("agent", "gate.requested", text, data);
    const decision = new Promise<Decision>((resolve) => this.gates.set(ev.seq, resolve));
    this.signalMeta();
    return { seq: ev.seq, decision };
  }

  /** Blocks the agent until an approver decides. */
  gate(text: string, data: Record<string, unknown>): Promise<Decision> {
    return this.requestGate(text, data).decision;
  }

  withdraw(gate: number, text: string, cause?: number): void {
    if (!this.gates.delete(gate)) return;
    this.push("agent", "gate.withdrawn", text, { gate }, { cause });
    this.signalMeta();
  }

  finish(text: string, data?: Record<string, unknown>): void {
    this.push("agent", "session.done", text, data);
    this.done = true;
    this.signalMeta();
  }

  // ---- internals ------------------------------------------------------------------------------

  private can(name: string, min: Role): boolean {
    const p = this.people.get(name);
    return !!p && ROLE_RANK[p.role] >= ROLE_RANK[min];
  }

  private push(author: string, kind: Kind, text: string, data?: Record<string, unknown>, extra: { cause?: number; ref?: number } = {}): Ev {
    const ev: Ev = { seq: this.events.length + 1, ts: this.now(), author, kind, text };
    if (data) ev.data = data;
    if (extra.cause !== undefined) ev.cause = extra.cause;
    if (extra.ref !== undefined) ev.ref = extra.ref;
    this.events.push(ev);
    for (const f of this.listeners) f({ type: "event", ev });
    return ev;
  }

  private signalMeta(): void {
    for (const f of this.listeners) f({ type: "meta" });
  }
}

/** Routes a person's message to the session. */
export function apply(s: Session, name: string, m: ClientMsg): Result {
  switch (m.type) {
    case "comment": return s.comment(name, m.text, m.ref);
    case "steer": return s.steer(name, m.text, m.ref);
    case "pause": return s.pause(name);
    case "resume": return s.resume(name);
    case "take": return s.take(name);
    case "handoff": return s.handoff(name, m.to, m.note);
    case "decide": return s.decide(name, m.gate, m.approve, m.reason);
    case "undo": return s.undo(name, m.step, m.reason);
    case "pace": return s.pace(name, m.hold, m.fast);
  }
}
