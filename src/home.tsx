import { useEffect, useState } from "react";
import type { Meta } from "../shared/types";
import { runtime } from "./runtime";
import { WEEKS } from "./runtime/library";
import { go, myName, setMyName } from "./store";

export const SPEEDS = [
  { label: "Fast", ms: 500 },
  { label: "Normal", ms: 1500 },
  { label: "Slow", ms: 3500 },
];

export function Pace({ value, onChange }: { value: number; onChange: (ms: number) => void }) {
  return (
    <div className="seg" role="radiogroup" aria-label="Agent pace">
      {SPEEDS.map((s) => (
        <button key={s.ms} role="radio" aria-checked={value === s.ms} aria-pressed={value === s.ms} onClick={() => onChange(s.ms)}>
          {s.label}
        </button>
      ))}
    </div>
  );
}

export function NameField() {
  const [name, setName] = useState(myName);
  return (
    <label className="namefield">
      <span>Your name in runs</span>
      <input
        value={name}
        maxLength={40}
        onChange={(e) => {
          setName(e.target.value);
          setMyName(e.target.value || "Priya");
        }}
      />
    </label>
  );
}

export function Home() {
  const [runs, setRuns] = useState<Meta[]>([]);
  const [caseId, setCaseId] = useState("W-04");
  const [speed, setSpeed] = useState(1500);
  const [error, setError] = useState("");

  useEffect(() => {
    const load = () => runtime.list().then(setRuns).catch(() => {});
    load();
    const t = setInterval(load, 2000);
    return () => clearInterval(t);
  }, []);

  const startRecorded = async () => {
    setError("");
    try {
      go(`s/${await runtime.create({ kind: "recorded", caseId, you: myName(), stepMs: speed })}`);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const week = WEEKS.find((w) => w.case_id === caseId);

  return (
    <>
      <div className="head">
        <div>
          <h1>Shared agent runs</h1>
          <p className="lead">
            A team watches an AI agent work, steers it, approves what it wants to do with money, and hands it off between people. Every change is credited to
            the person who made it.
          </p>
        </div>
        <NameField />
      </div>

      <div className="starts">
        <section className="card start featured">
          <h2>Take the tour</h2>
          <p>Run one week of bill payments with a teammate who knows something the agent doesn&rsquo;t. Pause it, steer it, hand it off, approve. About two minutes.</p>
          <button className="btn primary" onClick={() => go("tour")}>
            Start the tour
          </button>
        </section>
        <section className="card start">
          <h2>Bring your own week</h2>
          <p>Enter or upload your own bills and cash forecast. A rules agent drafts the plan, and you and your teammates steer and approve it.</p>
          <button className="btn" onClick={() => go("build")}>
            Build a week
          </button>
        </section>
        <section className="card start">
          <h2>Replay your own agent&rsquo;s log</h2>
          <p>Paste any agent&rsquo;s steps as JSON or plain text, mark the risky ones, and replay it with the team watching, skipping and approving.</p>
          <button className="btn" onClick={() => go("import")}>
            Import a log
          </button>
        </section>
      </div>

      <section className="card">
        <h2>Recorded Claude runs</h2>
        <p className="muted">
          30 synthetic brand-weeks from weekly-cash-run, each with a problem hidden in the notes (a vendor bank change by email, a duplicate invoice, a paused
          payout). The agent replays the plan Claude wrote for that week.
        </p>
        <div className="row">
          <select value={caseId} onChange={(e) => setCaseId(e.target.value)} aria-label="Brand-week" className="grow">
            {WEEKS.map((w) => (
              <option key={w.case_id} value={w.case_id}>
                {w.case_id} · {w.brand.label} · {w.bills.length} bills
              </option>
            ))}
          </select>
          <Pace value={speed} onChange={setSpeed} />
          <button className="btn primary" onClick={startRecorded}>
            Start run
          </button>
        </div>
        {week && <p className="faint">Week notes: {week.week_notes.join(" ") || "none"}</p>}
        {error && <p className="error">{error}</p>}
      </section>

      <section className="card">
        <h2>Runs {runtime.mode === "local" ? "in this tab" : "on this server"}</h2>
        {runs.length === 0 ? (
          <p className="muted">
            None yet.{" "}
            {runtime.mode === "local" ? "Runs live in this browser tab and end when you close or reload it." : "Runs are kept in memory until the server restarts."}
          </p>
        ) : (
          <ul className="list">
            {runs.map((s) => (
              <li key={s.id}>
                <a href={`#/s/${s.id}`}>{s.title}</a>
                <span className={`pill ${s.status}`}>{s.status}</span>
                <span className="faint">baton: {s.owner ?? "nobody"}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card datanote">
        <h2>About the data</h2>
        <p>
          The 30 brand-weeks are synthetic: fictional brands, vendors, bills and notes written for{" "}
          <a href="https://github.com/pg2342-hub/weekly-cash-run">weekly-cash-run</a>. Their plans were written by Claude (claude-opus-5-5) through the API
          once and are replayed here, so this page makes no model calls. Teammates marked simulated are scripted. Weeks and logs you enter stay in this
          browser.
        </p>
      </section>
    </>
  );
}
