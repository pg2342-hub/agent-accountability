// The 30 recorded Claude runs from weekly-cash-run, one row each.
import { useState } from "react";
import { TargetLine } from "./projects";
import { usd } from "../shared/agents/forecast";
import { Pace } from "./controls";
import { runtime } from "./runtime";
import { WEEKS } from "./runtime/library";
import { go, myName } from "./store";

export function Recorded() {
  const [speed, setSpeed] = useState(1500);
  const [error, setError] = useState("");
  const start = async (caseId: string) => {
    setError("");
    try {
      go(`s/${await runtime.create({ kind: "recorded", caseId, you: myName(), stepMs: speed })}`);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <div className="page">
      <div className="crumb">
        <a href="#/scenarios">Scenarios</a> / all recorded weeks
      </div>
      <div className="head">
        <div>
          <h1>All recorded weeks</h1>
          <TargetLine />
          <p className="lead">
            30 synthetic brand-weeks from weekly-cash-run, each with a problem hidden in the notes: a vendor bank change by email, a duplicate invoice, a paused
            payout. The agent replays the plan Claude wrote for that week, and you run it with your team.
          </p>
        </div>
        <div className="field">
          <span className="faint small">Agent pace</span>
          <Pace value={speed} onChange={setSpeed} />
        </div>
      </div>
      {error && <p className="error">{error}</p>}
      <ul className="weeklist">
        {WEEKS.map((w) => (
          <li key={w.case_id}>
            <button className="weekrow" onClick={() => start(w.case_id)}>
              <span className="mono faint">{w.case_id}</span>
              <span className="grow1">
                <b>{w.brand.label}</b>
                <span className="faint"> · {w.bills.length} bills · {usd(w.bills.reduce((t, b) => t + b.amount, 0))}</span>
                <span className="weeknote">{w.week_notes.join(" ") || "No week notes."}</span>
              </span>
              <span className="go">Run</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
