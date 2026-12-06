// The team's rulebook: every rule came from a person's correction, says why, and counts how often
// runs have followed it.
import { useEffect, useState } from "react";
import type { Rule } from "../shared/rules";
import { runtime } from "./runtime";

const KIND: Record<Rule["kind"], string> = { "hold-bill": "Hold bills", "block-command": "Block commands", guidance: "Standing guidance" };
const date = (ms: number) => new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric" });

export function Rules() {
  const [rules, setRules] = useState<Rule[] | null>(null);
  const load = () => runtime.rules.list().then(setRules);
  useEffect(() => {
    load();
    const t = setInterval(load, 2000);
    return () => clearInterval(t);
  }, []);

  return (
    <div className="page">
      <div className="head">
        <div>
          <h1>Rules</h1>
          <p className="lead">
            When someone corrects the agent (holds a bill, denies a payment or a command, or tells it something), they can save the correction as a rule.
            Future runs follow it, and every time a rule fires, the run credits the rule and the person it came from.
            {runtime.mode === "local" ? " In this demo the rules live in your browser." : ""}
          </p>
        </div>
      </div>
      {rules === null ? (
        <p className="muted">Loading…</p>
      ) : rules.length === 0 ? (
        <section className="card">
          <h2>No rules yet</h2>
          <p className="muted">
            Run the tour or a recorded week and hold a bill, or deny a payment with a reason. Under your message or the denial, choose <b>Make it a rule</b>. The
            next run on a matching bill holds it by itself.
          </p>
        </section>
      ) : (
        <ul className="rulelist">
          {rules.map((r) => (
            <li key={r.id} className="card">
              <div className="row spread">
                <div className="row">
                  <span className="mono rid">{r.id}</span>
                  <span className="tag demo">{KIND[r.kind]}</span>
                </div>
                <div className="row">
                  <span className="faint small">
                    Followed {r.applied} time{r.applied === 1 ? "" : "s"}
                  </span>
                  <button
                    className="btn small"
                    onClick={async () => {
                      await runtime.rules.remove(r.id);
                      load();
                    }}
                  >
                    Delete
                  </button>
                </div>
              </div>
              <p className="ruletext">{r.text}</p>
              {r.reason && <p className="muted">Why: {r.reason}</p>}
              <p className="faint small">
                From {r.by}&rsquo;s correction in {r.from}, {date(r.created)}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
