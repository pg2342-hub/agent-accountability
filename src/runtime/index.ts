// Where sessions live. The demo page runs them in this tab (local); `npm run dev:multi` points the
// client at the session server instead, for real multiplayer across computers.
import type { RunSpec } from "../../shared/runs";
import { recordRun, restoreRun, type RunSummary, type SavedRun } from "../../shared/persist";
import { apply, type Session } from "../../shared/session";
import { cleanName, newProjectId, type Project } from "../../shared/projects";
import { nextRuleId, type Rule } from "../../shared/rules";
import type { ClientMsg, Meta, Role, ServerMsg } from "../../shared/types";
import { store } from "../store";
import { getTarget } from "../project-target";
import { authed, token } from "./auth";
import { countRuleUse } from "./count";
import { library } from "./library";
import { buildRun } from "../../shared/runs";

export interface Connection {
  send(m: ClientMsg): void;
  close(): void;
}
export type NewRule = Omit<Rule, "id" | "created" | "applied">;
export interface Rulebook {
  list(): Promise<Rule[]>;
  add(r: NewRule): Promise<Rule>;
  remove(id: string): Promise<void>;
}
export interface Projects {
  list(): Promise<Project[]>;
  add(name: string): Promise<Project>;
  rename(id: string, name: string): Promise<void>;
  /** Its runs stay, unfiled. */
  remove(id: string): Promise<void>;
  /** Files a run under a project, or none. */
  move(runId: string, project: string | null): Promise<void>;
}
export interface Runtime {
  mode: "local" | "server";
  rules: Rulebook;
  projects: Projects;
  create(spec: RunSpec): Promise<string>;
  start(id: string): Promise<void>;
  list(): Promise<RunSummary[]>;
  connect(id: string, me: { name: string; role: Role }, onMsg: (m: ServerMsg) => void): Connection;
}

// In the browser demo the rulebook lives in this browser, so it carries across runs and reloads.
const KEY = "aa.rules";
const readRules = (): Rule[] => {
  try {
    return JSON.parse(store.get(KEY) ?? "[]") as Rule[];
  } catch {
    return [];
  }
};
const writeRules = (r: Rule[]) => store.set(KEY, JSON.stringify(r));

// Runs are saved in this browser too, so they survive a reload: an index (newest first) plus one
// entry per run. The tour isn't saved. Older runs drop off past the limit or when storage is full.
const RUNS = "aa.runs.v1";
const RUN = (id: string) => `aa.run.v1.${id}`;
const KEEP = 30;
const readJson = <T>(key: string): T | null => {
  try {
    const t = store.get(key);
    return t ? (JSON.parse(t) as T) : null;
  } catch {
    return null;
  }
};
const savedIds = () => readJson<string[]>(RUNS) ?? [];
function saveLocal(id: string, meta: Meta, fresh: import("../../shared/types").Ev[]) {
  const now = Date.now();
  const r = readJson<SavedRun>(RUN(id)) ?? { meta, events: [], team: "local", created: now, updated: now };
  const have = r.events.length ? r.events[r.events.length - 1].seq : 0;
  r.events.push(...fresh.filter((e) => e.seq > have));
  Object.assign(r, { meta, updated: now });
  const ids = [id, ...savedIds().filter((x) => x !== id)];
  for (const old of ids.splice(KEEP)) store.set(RUN(old), null);
  // If storage is full, drop the oldest runs until this one fits.
  const text = JSON.stringify(r);
  for (;;) {
    store.set(RUN(id), text);
    if (store.get(RUN(id)) === text || ids.length <= 1) break;
    store.set(RUN(ids.pop()!), null);
  }
  store.set(RUNS, JSON.stringify(ids));
}

const PROJECTS = "aa.projects.v1";

/** New runs go into the chosen project, except the tour. */
const withTarget = (spec: RunSpec): RunSpec => (spec.kind === "tour" || spec.project ? spec : { ...spec, ...(getTarget() ? { project: getTarget()! } : {}) });

class LocalRuntime implements Runtime {
  mode = "local" as const;
  private runs = new Map<string, { s: Session; start: () => void }>();
  projects: Projects = {
    list: async () => readJson<Project[]>(PROJECTS) ?? [],
    add: async (name) => {
      const p: Project = { id: newProjectId(), name: cleanName(name) || "Untitled project", by: "you", created: Date.now() };
      store.set(PROJECTS, JSON.stringify([...(readJson<Project[]>(PROJECTS) ?? []), p]));
      return p;
    },
    rename: async (id, name) => {
      const n = cleanName(name);
      if (n) store.set(PROJECTS, JSON.stringify((readJson<Project[]>(PROJECTS) ?? []).map((p) => (p.id === id ? { ...p, name: n } : p))));
    },
    remove: async (id) => store.set(PROJECTS, JSON.stringify((readJson<Project[]>(PROJECTS) ?? []).filter((p) => p.id !== id))),
    move: async (runId, project) => {
      const live = this.runs.get(runId)?.s;
      if (live) return live.moveTo(project); // saved by its recorder
      const saved = readJson<SavedRun>(RUN(runId));
      if (!saved) return;
      const meta = { ...saved.meta };
      if (project) meta.project = project;
      else delete meta.project;
      saveLocal(runId, meta, []);
    },
  };
  rules: Rulebook = {
    list: async () => readRules(),
    add: async (r) => {
      const all = readRules();
      const rule: Rule = { ...r, id: nextRuleId(all), created: Date.now(), applied: 0 };
      writeRules([...all, rule]);
      return rule;
    },
    remove: async (id) => writeRules(readRules().filter((r) => r.id !== id)),
  };

  async create(spec: RunSpec) {
    spec = withTarget(spec);
    const id = Math.random().toString(36).slice(2, 9);
    const built = buildRun(id, spec, library, readRules());
    if (spec.project) built.session.project = spec.project;
    if (spec.kind !== "tour") recordRun(built.session, (meta, fresh) => saveLocal(id, meta, fresh));
    countRuleUse(built.session, (rid) => writeRules(readRules().map((r) => (r.id === rid ? { ...r, applied: r.applied + 1 } : r))));
    // In this tab the visitor plays everyone, so their own person stays present while they act as a teammate.
    built.session.join(built.session.owner!, "approver"); // a scenario's fixed seat (e.g. steerer) wins over this
    let started = false;
    const start = () => {
      if (started) return;
      started = true;
      built.session.start();
      built.run().catch((e) => console.error(`[${id}]`, e));
    };
    this.runs.set(id, { s: built.session, start });
    if (built.autostart) start();
    return id;
  }

  async start(id: string) {
    this.runs.get(id)?.start();
  }

  async list(): Promise<RunSummary[]> {
    const now = Date.now();
    const live = [...this.runs.values()].reverse().map((x) => ({ ...x.s.meta(), updated: now }));
    const saved = savedIds()
      .filter((id) => !this.runs.has(id))
      .map((id) => readJson<SavedRun>(RUN(id)))
      .filter((r): r is SavedRun => !!r)
      .map((r) => ({ ...r.meta, updated: r.updated }));
    return [...live, ...saved];
  }

  /** A run saved in this browser, brought back (and closed out if the page closed mid-run). */
  private revive(id: string): Session | undefined {
    const saved = readJson<SavedRun>(RUN(id));
    if (!saved) return undefined;
    const s = restoreRun(saved, "the page was closed or reloaded");
    recordRun(s, (meta, fresh) => saveLocal(id, meta, fresh), { from: saved.events.length });
    this.runs.set(id, { s, start: () => {} });
    return s;
  }

  connect(id: string, me: { name: string; role: Role }, onMsg: (m: ServerMsg) => void): Connection {
    const s = this.runs.get(id)?.s ?? this.revive(id);
    if (!s) {
      queueMicrotask(() => onMsg({ type: "error", message: "gone" }));
      return { send() {}, close() {} };
    }
    // Simulated teammates keep their own role; anyone else joins with the role they chose.
    const known = s.meta().participants.find((p) => p.name === me.name);
    if (!known?.simulated) s.join(me.name, me.role);
    const role = s.roleOf(me.name) ?? me.role;
    let open = true;
    const unsubscribe = s.subscribe((sig) => {
      if (!open) return;
      // Deliver after the current call returns, as a socket would.
      queueMicrotask(() => open && onMsg(sig.type === "event" ? { type: "event", ev: sig.ev } : { type: "meta", meta: s.meta() }));
    });
    queueMicrotask(() => open && onMsg({ type: "snapshot", meta: s.meta(), events: [...s.events], you: { name: me.name, role } }));
    return {
      send: (m) => {
        const r = apply(s, me.name, m);
        if (!r.ok) queueMicrotask(() => open && onMsg({ type: "error", message: r.error }));
      },
      close: () => {
        if (!open) return;
        open = false;
        unsubscribe();
        if (!known?.simulated) s.leave(me.name);
      },
    };
  }
}

class ServerRuntime implements Runtime {
  mode = "server" as const;
  projects: Projects = {
    list: async () => {
      const r = await authed("/api/projects");
      return r.ok ? ((await r.json()) as Project[]) : [];
    },
    add: async (name) => {
      const r = await authed("/api/projects", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name }) });
      const b = await r.json();
      if (!r.ok) throw new Error(b.error ?? "Couldn't make the project.");
      return b as Project;
    },
    rename: async (id, name) => {
      const r = await authed(`/api/projects/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ name }) });
      if (!r.ok) throw new Error(((await r.json()) as { error?: string }).error ?? "Couldn't rename it.");
    },
    remove: async (id) => {
      const r = await authed(`/api/projects/${id}`, { method: "DELETE" });
      if (!r.ok) throw new Error(((await r.json()) as { error?: string }).error ?? "Couldn't delete it.");
    },
    move: async (runId, project) => {
      const r = await authed(`/api/sessions/${runId}/project`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ project }) });
      if (!r.ok) throw new Error(((await r.json()) as { error?: string }).error ?? "Couldn't move the run.");
    },
  };
  rules: Rulebook = {
    list: async () => {
      const r = await authed("/api/rules");
      return r.ok ? ((await r.json()) as Rule[]) : [];
    },
    add: async (rule) => {
      const r = await authed("/api/rules", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(rule) });
      return (await r.json()) as Rule;
    },
    remove: async (id) => {
      await authed(`/api/rules/${id}`, { method: "DELETE" });
    },
  };
  async create(spec: RunSpec) {
    spec = withTarget(spec);
    const r = await authed("/api/sessions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(spec) });
    const body = await r.json();
    if (!r.ok) throw new Error(body.error ?? "Couldn't start the run.");
    return body.id as string;
  }
  async start(id: string) {
    await authed(`/api/sessions/${id}/start`, { method: "POST" });
  }
  async list() {
    const r = await authed("/api/sessions");
    return r.ok ? ((await r.json()) as RunSummary[]) : [];
  }
  connect(id: string, me: { name: string; role: Role }, onMsg: (m: ServerMsg) => void): Connection {
    const proto = location.protocol === "https:" ? "wss" : "ws";
    let open = true;
    let ws: WebSocket | null = null;
    // The socket opens once the session token is in hand; until then, sends are dropped like a closed socket.
    token().then((t) => {
      if (!open) return;
      ws = new WebSocket(
        `${proto}://${location.host}/ws?session=${id}&name=${encodeURIComponent(me.name)}&role=${me.role}${t ? `&token=${encodeURIComponent(t)}` : ""}`,
      );
      ws.onmessage = (e) => onMsg(JSON.parse(e.data as string) as ServerMsg);
      ws.onclose = (e) => open && onMsg({ type: "error", message: e.code === 4404 ? "gone" : e.reason || "Disconnected from the session server." });
    });
    return {
      send: (m) => ws?.readyState === WebSocket.OPEN && ws.send(JSON.stringify(m)),
      close: () => {
        open = false;
        ws?.close();
      },
    };
  }
}

export const runtime: Runtime = import.meta.env.VITE_RUNTIME === "server" ? new ServerRuntime() : new LocalRuntime();
