// Replay your own agent's log as a shared run. Parsed in the browser; nothing is uploaded.
import { useMemo, useState } from "react";
import { TargetLine } from "./projects";
import { LOG_TEMPLATE, parseLog } from "../shared/agents/steps";
import { NameField, Pace } from "./controls";
import { runtime } from "./runtime";
import { go, myName } from "./store";

export function ImportLog() {
  const [raw, setRaw] = useState(LOG_TEMPLATE);
  const [speed, setSpeed] = useState(1500);
  const [error, setError] = useState("");
  const parsed = useMemo(() => {
    try {
      return { log: parseLog(raw), problem: "" };
    } catch (e) {
      return { log: null, problem: (e as Error).message };
    }
  }, [raw]);

  const start = async () => {
    if (!parsed.log) return;
    setError("");
    try {
      go(`s/${await runtime.create({ kind: "log", log: parsed.log, you: myName(), stepMs: speed })}`);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <>
      <div className="crumb">
        <a href="#/">Runs</a> / replay a log
      </div>
      <div className="head">
        <div>
          <h1>Replay your own agent&rsquo;s log</h1>
          <TargetLine />
          <p className="lead">
            Paste the steps any agent took, from a trace, a transcript or a list you write by hand. Mark the risky steps for approval, then replay the run with
            your team: watch it, skip steps, approve or deny, hand it off.
          </p>
        </div>
        <NameField />
      </div>

      <div className="grid">
        <section className="card">
          <div className="row spread">
            <h2>Your log</h2>
            <div className="row">
              <label className="btn filebtn">
                Choose a file
                <input
                  type="file"
                  accept=".json,.jsonl,.txt,application/json,text/plain"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    e.target.value = "";
                    if (f) setRaw(await f.text());
                  }}
                />
              </label>
              <button className="link" onClick={() => setRaw(LOG_TEMPLATE)}>
                Use the example
              </button>
              <button className="link" onClick={() => setRaw("")}>
                Clear
              </button>
            </div>
          </div>
          <textarea value={raw} onChange={(e) => setRaw(e.target.value)} spellCheck={false} aria-label="Agent log" rows={18} className="mono" />
          <p className="faint">
            Accepted: an object with <span className="mono">title</span>, <span className="mono">goal</span> and <span className="mono">steps</span>; a JSON
            array; JSON lines; or plain text with one step per line. A step needs text (<span className="mono">text</span>,{" "}
            <span className="mono">content</span>, <span className="mono">action</span> or a tool call). Mark one for approval with{" "}
            <span className="mono">"approval": true</span>.
          </p>
        </section>

        <aside className="side">
          <section className="card">
            <h2>What will run</h2>
            {parsed.log ? (
              <>
                <p>
                  <b>{parsed.log.title}</b>
                </p>
                <p className="muted">{parsed.log.goal}</p>
                <ol className="steps">
                  {parsed.log.steps.slice(0, 12).map((s, i) => (
                    <li key={i}>
                      {s.text}
                      {s.approval && <span className="tag warn">approval</span>}
                    </li>
                  ))}
                </ol>
                {parsed.log.steps.length > 12 && <p className="faint">And {parsed.log.steps.length - 12} more steps.</p>}
                <p className="faint">
                  {parsed.log.steps.length} steps, {parsed.log.steps.filter((s) => s.approval).length} waiting for approval. Steer with{" "}
                  <span className="mono">skip 4 reason</span>.
                </p>
              </>
            ) : (
              <p className="error">{parsed.problem}</p>
            )}
          </section>
          <section className="card">
            <h2>Run it</h2>
            <Pace value={speed} onChange={setSpeed} />
            <button className="btn primary" disabled={!parsed.log} onClick={start}>
              Start run
            </button>
            <p className="faint">A preview in your browser, with Marco (steerer) and Dana (approver) as simulated teammates whose seats you can take.</p>
            {error && <p className="error">{error}</p>}
          </section>
        </aside>
      </div>
    </>
  );
}
