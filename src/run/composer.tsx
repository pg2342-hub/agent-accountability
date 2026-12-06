// One box at the bottom, like any agent chat. With control you message the agent (quick actions
// write the command for you); without it, what you write is a note to the team.
import { useEffect, useRef, useState } from "react";
import { usd } from "../../shared/agents/forecast";
import type { Meta, PlanState } from "../../shared/types";

type Quick = "hold" | "date" | "sweep" | "skip" | null;

export interface ComposerCtl {
  prefill: (text: string) => void;
}

export function Composer({
  meta,
  me,
  canSteer,
  canComment,
  plan,
  replyTo,
  clearReply,
  send,
  ctlRef,
}: {
  meta: Meta;
  me: string;
  canSteer: boolean;
  canComment: boolean;
  plan: PlanState | null;
  replyTo: number | null;
  clearReply: () => void;
  send: (kind: "steer" | "comment", text: string) => void;
  ctlRef: React.MutableRefObject<ComposerCtl | null>;
}) {
  const [toAgent, setToAgent] = useState(true);
  const [text, setText] = useState("");
  const [quick, setQuick] = useState<Quick>(null);
  const [bill, setBill] = useState("");
  const [reason, setReason] = useState("");
  const [date, setDate] = useState("");
  const [amount, setAmount] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const steering = canSteer && toAgent;
  const week = meta.context?.kind === "cashrun" ? meta.context.week : null;
  const steps = meta.context?.kind === "log" ? meta.context.steps : 0;

  useEffect(() => {
    ctlRef.current = {
      prefill: (t) => {
        setToAgent(true);
        setQuick(null);
        setText(t);
        requestAnimationFrame(() => input.current?.focus());
      },
    };
  });

  const submit = (t: string) => {
    if (!t.trim()) return;
    send(steering ? "steer" : "comment", t.trim());
    setText("");
    setQuick(null);
    setReason("");
  };

  if (!canComment)
    return (
      <div className="composer">
        <p className="faint">You're watching. Viewers can't post or steer.</p>
      </div>
    );

  const owner = meta.owner;
  const decision = (id: string) => plan?.actions.find((a) => a.bill_id === id);
  const chips = week
    ? ([
        ["hold", "Hold a bill"],
        ["date", "Change a pay date"],
        ["sweep", "Adjust the sweep"],
      ] as const)
    : steps
      ? ([["skip", "Skip a step"]] as const)
      : [];

  return (
    <div className="composer" data-tour="composer">
      {canSteer && meta.status !== "done" && (
        <div className="row chips">
          {chips.map(([k, label]) => (
            <button key={k} className={`chip-btn ${quick === k ? "on" : ""}`} onClick={() => setQuick(quick === k ? null : k)} aria-expanded={quick === k}>
              {label}
            </button>
          ))}
        </div>
      )}

      {quick && canSteer && (
        <div className="quick">
          {(quick === "hold" || quick === "date") && week && (
            <select value={bill} onChange={(e) => setBill(e.target.value)} aria-label="Bill">
              <option value="">Choose a bill…</option>
              {week.bills.map((b) => {
                const d = decision(b.id);
                return (
                  <option key={b.id} value={b.id}>
                    {b.id} {b.vendor} · {usd(b.amount)}
                    {d ? (d.action === "hold" ? " · held" : ` · pay ${d.pay_date}`) : ""}
                  </option>
                );
              })}
            </select>
          )}
          {quick === "skip" && (
            <select value={bill} onChange={(e) => setBill(e.target.value)} aria-label="Step">
              <option value="">Choose a step…</option>
              {Array.from({ length: steps }, (_, i) => (
                <option key={i} value={String(i + 1)}>
                  Step {i + 1}
                </option>
              ))}
            </select>
          )}
          {(quick === "hold" || quick === "skip") && <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why (optional)" aria-label="Reason" />}
          {quick === "date" && <input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="New pay date" />}
          {quick === "sweep" && (
            <input value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={plan ? `Now ${usd(plan.sweep)}` : "Amount"} inputMode="decimal" aria-label="Sweep amount" />
          )}
          <button
            className="btn primary"
            disabled={(quick === "sweep" ? !(Number(amount.replace(/[$,]/g, "")) >= 0 && amount.trim()) : !bill) || (quick === "date" && !date)}
            onClick={() => {
              const cmd =
                quick === "hold"
                  ? `hold ${bill} ${reason}`
                  : quick === "date"
                    ? `pay ${bill} ${date}`
                    : quick === "sweep"
                      ? `sweep ${amount.replace(/[$,\s]/g, "")}`
                      : `skip ${bill} ${reason}`;
              setToAgent(true);
              send("steer", cmd.trim());
              setQuick(null);
              setBill("");
              setReason("");
              setDate("");
              setAmount("");
            }}
          >
            Send to agent
          </button>
        </div>
      )}

      {replyTo && (
        <p className="replying">
          Replying to #{replyTo}{" "}
          <button className="link" onClick={clearReply}>
            Cancel
          </button>
        </p>
      )}

      <div className="row nowrap inputrow">
        {canSteer ? (
          <div className="seg small" role="radiogroup" aria-label="Who this is for">
            <button role="radio" aria-checked={toAgent} aria-pressed={toAgent} onClick={() => setToAgent(true)} disabled={meta.status === "done"}>
              Agent
            </button>
            <button role="radio" aria-checked={!toAgent} aria-pressed={!toAgent} onClick={() => setToAgent(false)}>
              Team
            </button>
          </div>
        ) : null}
        <input
          ref={input}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && submit(text)}
          aria-label={steering ? "Message the agent" : "Note to the team"}
          placeholder={
            steering
              ? meta.context?.kind === "log"
                ? "Message the agent, e.g. skip 4 needs a team lead"
                : meta.context?.kind === "external"
                  ? "Message the agent; it reads this before its next step"
                  : "Message the agent, e.g. hold B0705 waiting on the PO"
              : canSteer
                ? "Note to the team"
                : `${owner ?? "Nobody"} has control. Write a note to the team`
          }
        />
        <button className="btn primary" onClick={() => submit(text)} disabled={!text.trim()}>
          Send
        </button>
      </div>
      {!canSteer && owner && owner !== me && meta.status !== "done" && (
        <p className="faint small">Only the person with control can message the agent. Ask {owner} to hand it to you.</p>
      )}
    </div>
  );
}
