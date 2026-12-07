// The start page: one box and three suggestions. Paste the steps an agent took (or drop its log)
// and they replay as a shared run; everything else lives in the sidebar.
import { useRef, useState } from "react";
import { TargetLine } from "./projects";
import { LOG_TEMPLATE, parseLog } from "../shared/agents/steps";
import { SPEEDS } from "./controls";
import { runtime } from "./runtime";
import { Brand } from "./sidebar";
import { go, myName, setPendingCsv } from "./store";

const EXAMPLE = `Read ticket 4821: the customer wants a refund for a chair that arrived damaged
Look up order 1234: office chair, $289.00, delivered 6 days ago
Check the policy: refunds over $200 need a team lead
! Refund $289.00 to the original card
Email the customer that the refund is on its way`;

const Ico = ({ d }: { d: string }) => (
  <svg viewBox="0 0 16 16" aria-hidden="true" className="ico">
    <path d={d} />
  </svg>
);

export function Home() {
  const [text, setText] = useState("");
  const [speed, setSpeed] = useState(1500);
  const [error, setError] = useState("");
  const file = useRef<HTMLInputElement>(null);

  const start = async (raw = text) => {
    setError("");
    try {
      const log = parseLog(raw, "Your agent's run");
      go(`s/${await runtime.create({ kind: "log", log, you: myName(), stepMs: speed })}`);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const recorded = async () => go(`s/${await runtime.create({ kind: "recorded", caseId: "W-04", you: myName(), stepMs: 1500 })}`);
  const steps = (() => {
    try {
      return text.trim() ? parseLog(text).steps : [];
    } catch {
      return [];
    }
  })();

  return (
    <div className="home">
      <div className="home__mark" aria-hidden="true">
        <Brand swing size={56} />
      </div>
      <p className="home__line">Watch an agent work with your team. Pause it, steer it, approve what it does, hand it off.</p>
      <TargetLine />

      <div className="suggest">
        <button className="suggest__card" onClick={() => go("tour")}>
          <Ico d="M3 3.5h10v7H7l-3 2.5v-2.5H3z" />
          <b>Take the tour</b>
          <span>About three minutes, one week of bill payments</span>
        </button>
        <button className="suggest__card" onClick={recorded}>
          <Ico d="M5 3.5v9l7-4.5z" />
          <b>Run a recorded week</b>
          <span>A plan Claude wrote, with your team</span>
        </button>
        <button className="suggest__card" onClick={() => go("build")}>
          <Ico d="M3 4.5h10v8H3zM3 7.5h10M6 3v3M10 3v3" />
          <b>Bring your own bills</b>
          <span>A preview of your week with simulated teammates</span>
        </button>
      </div>

      <div className="box">
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => (e.metaKey || e.ctrlKey) && e.key === "Enter" && start()}
          rows={4}
          aria-label="Your agent's steps"
          placeholder={"Paste the steps your agent took, one per line, or drop its log file.\nStart a line with ! to make it wait for an approver."}
          onDragOver={(e) => e.preventDefault()}
          onDrop={async (e) => {
            e.preventDefault();
            const f = e.dataTransfer.files[0];
            if (!f) return;
            const t = await f.text();
            if (/\.csv$/i.test(f.name)) {
              setPendingCsv(t);
              go("build");
            } else setText(t);
          }}
        />
        <div className="box__bar">
          <button className="iconbtn" onClick={() => file.current?.click()} aria-label="Add a log or bills file" title="Add a log (.json, .jsonl, .txt) or bills (.csv)">
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M8 3v10M3 8h10" />
            </svg>
          </button>
          <input
            ref={file}
            type="file"
            hidden
            accept=".json,.jsonl,.txt,.csv,application/json,text/plain,text/csv"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (!f) return;
              const t = await f.text();
              if (/\.csv$/i.test(f.name)) {
                setPendingCsv(t);
                go("build");
              } else setText(t);
            }}
          />
          <select className="plain" value={speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-label="Agent pace">
            {SPEEDS.map((s) => (
              <option key={s.ms} value={s.ms}>
                {s.label} pace
              </option>
            ))}
          </select>
          {!text.trim() ? (
            <button className="link small" onClick={() => setText(EXAMPLE)}>
              Use an example
            </button>
          ) : (
            <span className="faint small">
              {steps.length} step{steps.length === 1 ? "" : "s"}
              {steps.some((s) => s.approval) ? `, ${steps.filter((s) => s.approval).length} waiting for approval` : ""}
            </span>
          )}
          <button className="sendbtn" onClick={() => start()} disabled={!text.trim()} aria-label="Start the run" title="Start the run (⌘ Enter)">
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M8 13V3M4 7l4-4 4 4" />
            </svg>
          </button>
        </div>
      </div>
      {error && <p className="error">{error}</p>}
      <p className="home__foot faint small">
        A preview: runs replay recorded or pasted steps in this tab with simulated teammates, so nothing calls a model and nothing is uploaded. JSON logs work
        too;{" "}
        <button className="link small" onClick={() => setText(LOG_TEMPLATE)}>
          see the format
        </button>
        .
      </p>
    </div>
  );
}
