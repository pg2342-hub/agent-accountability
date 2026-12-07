// Where the session server keeps what must outlive it: runs (meta plus event log), each team's rules,
// and agent keys. Postgres when DATABASE_URL is set (Replit's database); otherwise JSON files in the
// data folder, which is enough for local use and tests.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { RunSummary, SavedRun } from "../shared/persist";
import type { Ev, Meta } from "../shared/types";

export interface Store {
  kind: "postgres" | "files";
  /** Every run of a team, newest first, without events. */
  listRuns(team: string): Promise<RunSummary[]>;
  /** Every saved run's id, so new runs never reuse one. */
  runIds(): Promise<string[]>;
  /** Runs that were not finished when the server last stopped. */
  unfinished(): Promise<SavedRun[]>;
  loadRun(id: string): Promise<SavedRun | null>;
  /** Saves the run's meta and appends events not saved yet. */
  saveRun(id: string, team: string, meta: Meta, fresh: Ev[]): Promise<void>;
  getDoc<T>(key: string): Promise<T | null>;
  setDoc(key: string, value: unknown): Promise<void>;
}

const safe = (s: string) => s.replace(/[^\w-]/g, "_");

/** Writes a file whole, via a temp file, so a crash never leaves half a file. */
function writeAtomic(file: string, text: string) {
  writeFileSync(file + ".tmp", text);
  renameSync(file + ".tmp", file);
}

export class FileStore implements Store {
  kind = "files" as const;
  private runsDir: string;
  constructor(private dir: string) {
    this.runsDir = join(dir, "runs");
    mkdirSync(this.runsDir, { recursive: true });
    mkdirSync(join(dir, "rules"), { recursive: true });
  }
  private runFile = (id: string) => join(this.runsDir, `${safe(id)}.json`);
  private read(id: string): SavedRun | null {
    try {
      return JSON.parse(readFileSync(this.runFile(id), "utf8")) as SavedRun;
    } catch {
      return null;
    }
  }
  private all(): SavedRun[] {
    return readdirSync(this.runsDir)
      .filter((f) => f.endsWith(".json"))
      .map((f) => this.read(f.slice(0, -5)))
      .filter((r): r is SavedRun => !!r);
  }
  async listRuns(team: string) {
    return this.all()
      .filter((r) => r.team === team)
      .sort((a, b) => b.updated - a.updated)
      .map((r) => ({ ...r.meta, updated: r.updated }));
  }
  async runIds() {
    return readdirSync(this.runsDir)
      .filter((f) => f.endsWith(".json"))
      .map((f) => f.slice(0, -5));
  }
  async unfinished() {
    return this.all().filter((r) => r.meta.status !== "done");
  }
  async loadRun(id: string) {
    return this.read(id);
  }
  async saveRun(id: string, team: string, meta: Meta, fresh: Ev[]) {
    const now = Date.now();
    const r = this.read(id) ?? { meta, events: [], team, created: now, updated: now };
    const have = r.events.length ? r.events[r.events.length - 1].seq : 0;
    r.events.push(...fresh.filter((e) => e.seq > have));
    Object.assign(r, { meta, team, updated: now });
    writeAtomic(this.runFile(id), JSON.stringify(r));
  }
  // Rules and keys keep the file names they had before runs were saved, so nothing moves.
  private docFile = (key: string) => (key === "keys" ? join(this.dir, "keys.json") : key.startsWith("rules:") ? join(this.dir, "rules", `${safe(key.slice(6))}.json`) : join(this.dir, `${safe(key)}.json`));
  async getDoc<T>(key: string) {
    const f = this.docFile(key);
    if (!existsSync(f)) return null;
    try {
      return JSON.parse(readFileSync(f, "utf8")) as T;
    } catch {
      return null;
    }
  }
  async setDoc(key: string, value: unknown) {
    writeAtomic(this.docFile(key), JSON.stringify(value, null, 2));
  }
}

/** The part of a Postgres client Baton uses; pg's Pool and PGlite both fit. */
export interface Db {
  query(text: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
}

const SCHEMA = `
create table if not exists baton_runs (
  id text primary key,
  team text not null,
  meta jsonb not null,
  status text not null,
  created bigint not null,
  updated bigint not null
);
create index if not exists baton_runs_team on baton_runs (team, updated desc);
create table if not exists baton_events (
  run_id text not null references baton_runs (id) on delete cascade,
  seq integer not null,
  ev jsonb not null,
  primary key (run_id, seq)
);
create table if not exists baton_docs (
  key text primary key,
  value jsonb not null,
  updated bigint not null
);`;

export class PgStore implements Store {
  kind = "postgres" as const;
  private constructor(private db: Db) {}
  static async open(db: Db): Promise<PgStore> {
    for (const stmt of SCHEMA.split(";").map((x) => x.trim()).filter(Boolean)) await db.query(stmt);
    return new PgStore(db);
  }
  async listRuns(team: string) {
    const { rows } = await this.db.query("select meta, updated from baton_runs where team = $1 order by updated desc", [team]);
    return rows.map((r) => ({ ...(r.meta as Meta), updated: Number(r.updated) }));
  }
  async runIds() {
    const { rows } = await this.db.query("select id from baton_runs");
    return rows.map((r) => String(r.id));
  }
  async unfinished() {
    const { rows } = await this.db.query("select id from baton_runs where status <> 'done'");
    const out: SavedRun[] = [];
    for (const r of rows) {
      const run = await this.loadRun(String(r.id));
      if (run) out.push(run);
    }
    return out;
  }
  async loadRun(id: string) {
    const { rows } = await this.db.query("select team, meta, created, updated from baton_runs where id = $1", [id]);
    if (!rows.length) return null;
    const ev = await this.db.query("select ev from baton_events where run_id = $1 order by seq", [id]);
    const r = rows[0];
    return { team: String(r.team), meta: r.meta as Meta, created: Number(r.created), updated: Number(r.updated), events: ev.rows.map((x) => x.ev as Ev) };
  }
  async saveRun(id: string, team: string, meta: Meta, fresh: Ev[]) {
    const now = Date.now();
    await this.db.query(
      `insert into baton_runs (id, team, meta, status, created, updated) values ($1, $2, $3, $4, $5, $5)
       on conflict (id) do update set team = excluded.team, meta = excluded.meta, status = excluded.status, updated = excluded.updated`,
      [id, team, JSON.stringify(meta), meta.status, now],
    );
    // One insert per burst; a repeat of an event already saved is skipped.
    for (let i = 0; i < fresh.length; i += 200) {
      const part = fresh.slice(i, i + 200);
      const values = part.map((_, j) => `($1, $${j * 2 + 2}, $${j * 2 + 3})`).join(", ");
      await this.db.query(`insert into baton_events (run_id, seq, ev) values ${values} on conflict do nothing`, [id, ...part.flatMap((e) => [e.seq, JSON.stringify(e)])]);
    }
  }
  async getDoc<T>(key: string) {
    const { rows } = await this.db.query("select value from baton_docs where key = $1", [key]);
    return rows.length ? (rows[0].value as T) : null;
  }
  async setDoc(key: string, value: unknown) {
    await this.db.query(
      "insert into baton_docs (key, value, updated) values ($1, $2, $3) on conflict (key) do update set value = excluded.value, updated = excluded.updated",
      [key, JSON.stringify(value), Date.now()],
    );
  }
}

/** Why the database wasn't used, when DATABASE_URL is set but Postgres couldn't be reached. */
export let storeProblem = "";

/** Postgres if DATABASE_URL is set and reachable, otherwise files in `dir`. Never fails to start:
 *  an unreachable database falls back to files, and /api/health says why. */
export async function openStore(dir: string): Promise<Store> {
  const url = process.env.DATABASE_URL;
  if (!url) return new FileStore(dir);
  try {
    const { default: pg } = await import("pg");
    const pool = new pg.Pool({ connectionString: url, max: 5, connectionTimeoutMillis: 8000 });
    pool.on("error", (e) => console.error("[db]", e.message));
    return await PgStore.open(pool);
  } catch (e) {
    storeProblem = (e as Error).message;
    console.error(`[db] couldn't use DATABASE_URL (${storeProblem}); saving to files instead, which a redeploy resets`);
    return new FileStore(dir);
  }
}
