// Shared between the session runtime (in the browser or on the server) and the web client.

export type Role = "viewer" | "commenter" | "steerer" | "approver";
export const ROLES: Role[] = ["viewer", "commenter", "steerer", "approver"];
export const ROLE_RANK: Record<Role, number> = { viewer: 0, commenter: 1, steerer: 2, approver: 3 };
export const ROLE_HELP: Record<Role, string> = {
  viewer: "Watch the run live",
  commenter: "Watch, comment, and pause",
  steerer: "Plus steer the agent while holding the baton",
  approver: "Plus approve or deny gated actions",
};

export type Kind =
  | "session.started"
  | "session.done"
  | "session.paused"
  | "session.resumed"
  | "agent.note"
  | "agent.action"
  | "agent.revised"
  | "human.comment"
  | "human.steer"
  | "steer.applied"
  | "steer.noted"
  | "gate.requested"
  | "gate.approved"
  | "gate.denied"
  | "gate.withdrawn"
  | "baton.taken"
  | "baton.handed"
  | "human.undo";

/** One entry in the append-only session log. `cause` links an effect to the event that caused it
 *  (a steer, an approval); `ref` is the event a person was looking at when they wrote. */
export interface Ev {
  seq: number;
  ts: number;
  author: string;
  kind: Kind;
  text: string;
  data?: Record<string, unknown>;
  cause?: number;
  ref?: number;
}

export type Status = "running" | "paused" | "waiting" | "done" | "ready";

export interface Participant {
  name: string;
  role: Role;
  online: boolean;
  simulated?: boolean;
}

// ---- what a run works on, so the client can draw it -------------------------------------------

export interface Bill {
  id: string;
  vendor: string;
  amount: number;
  due_date: string;
  approval: string; // "approved" or anything else (pending, disputed...)
  discount_pct?: number;
  discount_by?: string | null;
  notes?: { from?: string; text: string }[];
}
export interface CashEvent {
  id: string;
  date: string;
  amount: number; // + money in, - money out
  label: string;
}
export interface Week {
  case_id: string;
  brand: { label: string };
  run_date: string;
  balances: { operating: number; reserve: number };
  policy: { operating_floor: number; reserve_min?: number };
  events: CashEvent[];
  bills: Bill[];
  week_notes: string[];
}

export type SessionContext =
  | { kind: "cashrun"; week: Week; agent: "recorded" | "rules" }
  | { kind: "log"; steps: number; source?: string }
  | { kind: "external"; agent: string; cwd: string };

/** The plan as it stands, attached to agent events so the client can redraw the cash forecast. */
export interface PlanState {
  actions: { bill_id: string; action: "pay" | "hold"; pay_date: string | null; by: string }[];
  sweep: number;
}

export interface Meta {
  id: string;
  title: string;
  goal: string;
  status: Status;
  owner: string | null;
  participants: Participant[];
  pendingGates: number[];
  context?: SessionContext;
  project?: string; // the project (folder) the run is filed under, if any
  held?: boolean; // a guided scenario is holding the agent while its visitor reads or acts
}

export type ClientMsg =
  | { type: "comment"; text: string; ref?: number }
  | { type: "steer"; text: string; ref?: number }
  | { type: "pause" }
  | { type: "resume" }
  | { type: "take" }
  | { type: "handoff"; to: string; note: string }
  | { type: "decide"; gate: number; approve: boolean; reason: string }
  | { type: "undo"; step: number; reason: string }
  | { type: "pace"; hold: boolean; fast: boolean };

export type ServerMsg =
  | { type: "snapshot"; meta: Meta; events: Ev[]; you: { name: string; role: Role } }
  | { type: "event"; ev: Ev }
  | { type: "meta"; meta: Meta }
  | { type: "error"; message: string };
