// Shared between the session server and the web client.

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
  | "baton.taken"
  | "baton.handed";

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

export type Status = "running" | "paused" | "waiting" | "done";

export interface Participant {
  name: string;
  role: Role;
  online: boolean;
}

export interface Meta {
  id: string;
  title: string;
  goal: string;
  status: Status;
  owner: string | null;
  participants: Participant[];
  pendingGates: number[];
}

export type ClientMsg =
  | { type: "comment"; text: string; ref?: number }
  | { type: "steer"; text: string; ref?: number }
  | { type: "pause" }
  | { type: "resume" }
  | { type: "take" }
  | { type: "handoff"; to: string; note: string }
  | { type: "decide"; gate: number; approve: boolean; reason: string };

export type ServerMsg =
  | { type: "snapshot"; meta: Meta; events: Ev[]; you: { name: string; role: Role } }
  | { type: "event"; ev: Ev }
  | { type: "meta"; meta: Meta }
  | { type: "error"; message: string };
