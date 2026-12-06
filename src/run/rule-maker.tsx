// "Make it a rule": turns one correction into a rule future runs follow. It offers conditions drawn
// from what was corrected; the person picks one, can edit it, says why, and saves.
import { useState } from "react";
import { ruleText, type Rule, type RuleMatch } from "../../shared/rules";
import { runtime } from "../runtime";

const LABEL: Record<RuleMatch["field"], string> = {
  note: "a note mentions",
  vendor: "the vendor is",
  amount_over: "the amount is at least $",
  command: "the command contains",
};

export interface RuleProposal {
  kind: Rule["kind"];
  suggestions: RuleMatch[]; // empty for guidance
  guidance?: string;
  reason: string;
  by: string;
  from: string;
}

export function RuleMaker({ p }: { p: RuleProposal }) {
  const [open, setOpen] = useState(false);
  const [pick, setPick] = useState(0);
  const [values, setValues] = useState(() => p.suggestions.map((s) => String(s.value)));
  const [guidance, setGuidance] = useState(p.guidance ?? "");
  const [reason, setReason] = useState(p.reason);
  const [saved, setSaved] = useState<Rule | null>(null);

  if (saved)
    return (
      <p className="rulesaved">
        Saved as <b>{saved.id}</b>: {saved.text} Future runs follow it.{" "}
        <a href="#/rules" className="link small">
          See rules
        </a>
      </p>
    );
  if (!open)
    return (
      <button className="link small makerule" onClick={() => setOpen(true)}>
        Make it a rule
      </button>
    );

  const match = (i: number): RuleMatch => {
    const s = p.suggestions[i];
    const v = values[i];
    return s.field === "amount_over" ? { field: "amount_over", value: Number(String(v).replace(/[$,\s]/g, "")) || 0 } : ({ ...s, value: v } as RuleMatch);
  };
  const save = async () => {
    const m = p.kind === "guidance" ? undefined : match(pick);
    const text = ruleText(p.kind, m, guidance.trim());
    if (!text) return;
    setSaved(await runtime.rules.add({ kind: p.kind, ...(m ? { match: m } : {}), text, reason: reason.trim(), by: p.by, from: p.from }));
  };
  const verb = p.kind === "hold-bill" ? "Hold bills when" : p.kind === "block-command" ? "Block commands when" : "Tell the agent at the start of every run";

  return (
    <div className="rulemaker">
      <p className="room__label">New rule · {verb}</p>
      {p.kind === "guidance" ? (
        <input value={guidance} onChange={(e) => setGuidance(e.target.value)} aria-label="Guidance" />
      ) : (
        <div className="rulemaker__opts" role="radiogroup" aria-label="Condition">
          {p.suggestions.map((s, i) => (
            <label key={i} className="rulemaker__opt">
              <input type="radio" name={`cond-${p.from}-${p.by}`} checked={pick === i} onChange={() => setPick(i)} />
              <span>{LABEL[s.field]}</span>
              <input
                value={values[i]}
                onChange={(e) => setValues(values.map((v, j) => (j === i ? e.target.value : v)))}
                onFocus={() => setPick(i)}
                aria-label={`Condition ${i + 1} value`}
                className="mono"
              />
            </label>
          ))}
        </div>
      )}
      <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why (shown whenever the rule fires)" aria-label="Why" />
      <div className="row end">
        <button className="btn small" onClick={() => setOpen(false)}>
          Cancel
        </button>
        <button className="btn primary small" onClick={save}>
          Save rule
        </button>
      </div>
    </div>
  );
}
