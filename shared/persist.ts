// Saving runs and bringing them back. A run is saved as its meta plus its event log; the log is
// append-only, so saving means writing the events added since the last save. The same helpers serve
// the browser demo (localStorage) and the session server (Postgres or files).
import { Session } from "./session";
import type { Ev, Meta } from "./types";

export interface SavedRun {
  meta: Meta;
  events: Ev[];
  team: string;
  created: number;
  updated: number;
}

/** What a run list shows: the meta plus when it was last touched. */
export type RunSummary = Meta & { updated: number };

const KEPT_IN_MEMORY = new WeakSet<Session>();

/** Rebuilds a saved run. If it hadn't finished, its agent is gone, so the run is closed out:
 *  open approvals are withdrawn, running tool cards are marked as stopped, and a final line
 *  says what happened. Those closing events are new, so the caller saves them like any others. */
export function restoreRun(saved: SavedRun, why = "Baton restarted"): Session {
  const s = Session.restore(saved.meta, saved.events);
  if (saved.meta.status === "done") return s;
  for (const gate of openGates(saved.events)) s.emit("gate.withdrawn", `Withdrawn: ${why} before anyone decided.`, { gate, stopped: true });
  for (const call of openCalls(saved.events)) s.emit("agent.revised", "Stopped.", { done_of: call, failed: true, label: "Stopped" });
  s.stop(`Stopped: ${why} before this run finished. Everything above happened; nothing after it ran.`);
  return s;
}

/** Approvals asked for and never decided or withdrawn. */
export function openGates(events: Ev[]): number[] {
  const open = new Set<number>();
  for (const e of events) {
    if (e.kind === "gate.requested") open.add(e.seq);
    else if (e.kind === "gate.approved" || e.kind === "gate.denied" || e.kind === "gate.withdrawn") open.delete(Number(e.data?.gate));
  }
  return [...open];
}

/** Live tool calls (from a connected agent) that never reported back. */
export function openCalls(events: Ev[]): number[] {
  const open = new Set<number>();
  for (const e of events) {
    if (e.kind === "agent.action" && e.data?.call) open.add(e.seq);
    else if (e.kind === "agent.revised" && e.data?.done_of !== undefined) open.delete(Number(e.data.done_of));
  }
  return [...open];
}

/**
 * Saves a run as it changes: after each burst of events or meta changes (debounced), `write` gets the
 * current meta and every event not yet saved. Writes run one at a time, in order; a failed write is
 * retried with the next one. `from` is how many events are already saved (0 for a new run).
 */
export function recordRun(
  s: Session,
  write: (meta: Meta, fresh: Ev[]) => Promise<void> | void,
  opts: { from?: number; debounceMs?: number; onError?: (e: unknown) => void } = {},
): { flush: () => Promise<void>; stop: () => void } {
  if (KEPT_IN_MEMORY.has(s)) throw new Error(`run ${s.id} is already being saved`);
  KEPT_IN_MEMORY.add(s);
  let saved = opts.from ?? 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let chain: Promise<void> = Promise.resolve();
  let dirty = opts.from === undefined || opts.from < s.events.length;

  const flush = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    chain = chain.then(async () => {
      if (!dirty) return;
      dirty = false;
      const upto = s.events.length;
      try {
        await write(s.meta(), s.events.slice(saved, upto));
        saved = upto;
      } catch (e) {
        dirty = true;
        (opts.onError ?? ((x) => console.error(`[save ${s.id}]`, x)))(e);
      }
    });
    return chain;
  };
  const schedule = () => {
    dirty = true;
    if (!timer) timer = setTimeout(flush, opts.debounceMs ?? 250);
  };
  const unsubscribe = s.subscribe(schedule);
  if (dirty) schedule();
  return {
    flush,
    stop: () => {
      unsubscribe();
      if (timer) clearTimeout(timer);
      KEPT_IN_MEMORY.delete(s);
    },
  };
}
