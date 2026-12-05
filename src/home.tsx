import { useEffect, useState } from "react";
import type { Meta } from "../shared/types";
import { saveIdentity } from "./session-view";

interface WeekInfo {
  caseId: string;
  brand: string;
  bills: number;
}

const SPEEDS = [
  { label: "Fast", ms: 400 },
  { label: "Normal", ms: 1500 },
  { label: "Slow", ms: 4000 },
];

export function Home() {
  const [weeks, setWeeks] = useState<WeekInfo[]>([]);
  const [sessions, setSessions] = useState<Meta[]>([]);
  const [caseId, setCaseId] = useState("W-04");
  const [name, setName] = useState(() => {
    try {
      return localStorage.getItem("aa.name") ?? "";
    } catch {
      return "";
    }
  });
  const [speed, setSpeed] = useState(1500);
  const [error, setError] = useState("");

  useEffect(() => {
    fetch("/api/weeks").then((r) => r.json()).then(setWeeks).catch(() => setError("The session server isn't reachable. Run npm run dev."));
    const load = () => fetch("/api/sessions").then((r) => r.json()).then(setSessions).catch(() => {});
    load();
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, []);

  const start = async () => {
    setError("");
    const r = await fetch("/api/sessions", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ caseId, creator: name, stepMs: speed }),
    });
    const body = await r.json();
    if (!r.ok) return setError(body.error ?? "Couldn't start the run.");
    try {
      localStorage.setItem("aa.name", name.trim());
    } catch {
      /* fine */
    }
    saveIdentity(body.id, { name: name.trim(), role: "approver" });
    location.hash = `#/s/${body.id}`;
  };

  return (
    <>
      <div className="head">
        <div>
          <h1>Shared agent runs</h1>
          <p>Start a run, share its link, and watch, steer, approve and hand it off together. Every change is credited to the person who made it.</p>
        </div>
      </div>

      <section className="card">
        <h2>Start a run</h2>
        <p className="muted">
          The agent replays a plan Claude recorded for weekly-cash-run: it works through one brand's bills for the week, then waits for approval before releasing payments or sweeping cash.
        </p>
        <div className="form">
          <label>
            Your name
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Priya" maxLength={40} />
          </label>
          <label>
            Brand-week
            <select value={caseId} onChange={(e) => setCaseId(e.target.value)}>
              {weeks.map((w) => (
                <option key={w.caseId} value={w.caseId}>
                  {w.caseId} · {w.brand} · {w.bills} bills
                </option>
              ))}
            </select>
          </label>
          <div className="field">
            <span>Agent pace</span>
            <div className="seg" role="group" aria-label="Agent pace">
              {SPEEDS.map((s) => (
                <button key={s.ms} aria-pressed={speed === s.ms} onClick={() => setSpeed(s.ms)}>
                  {s.label}
                </button>
              ))}
            </div>
          </div>
          <button className="btn primary" onClick={start} disabled={!name.trim() || !weeks.length}>
            Start run
          </button>
        </div>
        {error && <p className="error">{error}</p>}
      </section>

      <section className="card">
        <h2>Runs on this server</h2>
        {sessions.length === 0 ? (
          <p className="muted">None yet. Runs are kept in memory until the server restarts.</p>
        ) : (
          <ul className="list">
            {sessions.map((s) => (
              <li key={s.id}>
                <a href={`#/s/${s.id}`}>{s.title}</a>
                <span className={`pill ${s.status}`}>{s.status}</span>
                <span className="faint">
                  owner {s.owner ?? "nobody"} · {s.participants.filter((p) => p.online).length} here
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
