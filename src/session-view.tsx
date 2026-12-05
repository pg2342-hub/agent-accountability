import { useEffect, useMemo, useRef, useState } from "react";
import { usd } from "../shared/agents/forecast";
import { derivePanel } from "../shared/panel";
import { ROLE_HELP, ROLE_RANK, ROLES, type ClientMsg, type Ev, type Meta, type Role, type ServerMsg } from "../shared/types";
import { CashChart } from "./chart";
import { runtime } from "./runtime";
import { myName, setMyName } from "./store";
import { Tour, type TourCtl } from "./tour";

export interface Identity {
  name: string;
  role: Role;
}

/** Server mode only: choose a name and role before joining a shared run. */
export function Join({ id, onJoin }: { id: string; onJoin: (me: Identity) => void }) {
  const [name, setName] = useState(myName);
  const [role, setRole] = useState<Role>("commenter");
  return (
    <section className="card narrow">
      <h1>Join this run</h1>
      <p className="muted">
        Run <span className="mono">{id}</span>. Roles are self-declared in this prototype.
      </p>
      <div className="form">
        <label>
          Your name
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} autoFocus />
        </label>
        <fieldset className="roles">
          <legend>Role</legend>
          {ROLES.map((r) => (
            <label key={r} className="role">
              <input type="radio" name="role" checked={role === r} onChange={() => setRole(r)} />
              <span>
                <b>{r[0].toUpperCase() + r.slice(1)}</b> <span className="muted">{ROLE_HELP[r]}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <button
          className="btn primary"
          disabled={!name.trim()}
          onClick={() => {
            setMyName(name);
            onJoin({ name: name.trim(), role });
          }}
        >
          Join
        </button>
      </div>
    </section>
  );
}

function useSession(id: string, me: Identity) {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [events, setEvents] = useState<Ev[]>([]);
  const [error, setError] = useState("");
  const [gone, setGone] = useState(false);
  const conn = useRef<ReturnType<typeof runtime.connect> | null>(null);
  useEffect(() => {
    const c = runtime.connect(id, me, (m: ServerMsg) => {
      if (m.type === "snapshot") {
        setMeta(m.meta);
        setEvents(m.events);
      } else if (m.type === "event") setEvents((es) => (es.length && es[es.length - 1].seq >= m.ev.seq ? es : [...es, m.ev]));
      else if (m.type === "meta") setMeta(m.meta);
      else if (m.message === "gone") setGone(true);
      else setError(m.message);
    });
    conn.current = c;
    return () => c.close();
  }, [id, me.name, me.role]);
  const send = (m: ClientMsg) => {
    setError("");
    conn.current?.send(m);
  };
  return { meta, events, error, gone, send, clearError: () => setError("") };
}

const time = (ts: number) => new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
const TAG: Partial<Record<Ev["kind"], string>> = {
  "human.steer": "steer",
  "human.comment": "comment",
  "steer.applied": "applied",
  "steer.noted": "noted",
  "gate.requested": "approval",
  "gate.approved": "approved",
  "gate.denied": "denied",
  "gate.withdrawn": "withdrawn",
  "agent.action": "step",
  "agent.revised": "revised",
  "agent.note": "note",
  "baton.taken": "baton",
  "baton.handed": "handoff",
  "session.paused": "paused",
  "session.resumed": "resumed",
  "session.started": "started",
  "session.done": "done",
};
const STATUS: Record<Meta["status"], string> = { ready: "ready to start", running: "running", paused: "paused", waiting: "waiting for approval", done: "done" };

export function SessionView({ id, me, onSwitch, tour }: { id: string; me: Identity; onSwitch: (me: Identity) => void; tour?: TourCtl }) {
  const { meta, events, error, gone, send, clearError } = useSession(id, me);
  const [mode, setMode] = useState<"comment" | "steer">("comment");
  const [text, setText] = useState("");
  const [ref, setRef] = useState<number | null>(null);
  const [handTo, setHandTo] = useState("");
  const [handNote, setHandNote] = useState("");
  const [reasons, setReasons] = useState<Record<number, string>>({});
  const [copied, setCopied] = useState(false);
  const logRef = useRef<HTMLOListElement>(null);
  const stick = useRef(true);
  const inputRef = useRef<HTMLInputElement>(null);

  const panel = useMemo(() => derivePanel(events, meta?.pendingGates ?? []), [events, meta]);
  const rank = ROLE_RANK[me.role];
  const isOwner = meta?.owner === me.name;
  const canSteer = isOwner && rank >= ROLE_RANK.steerer && meta?.status !== "done";
  const effectiveMode = canSteer ? mode : "comment";

  useEffect(() => {
    const el = logRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [events.length]);

  if (gone)
    return (
      <section className="card narrow">
        <h1>This run isn't here</h1>
        <p className="muted">
          {runtime.mode === "local"
            ? "Runs live in the browser tab that started them, so a link opened in another tab or after a reload has nothing to show."
            : "The session server doesn't have this run. It may have restarted."}
        </p>
        <p>
          <a className="btn primary" href="#/">
            Start a new run
          </a>
        </p>
      </section>
    );
  if (!meta) return <p className="muted">Connecting…</p>;

  const submit = () => {
    if (!text.trim()) return;
    send({ type: effectiveMode, text, ...(ref ? { ref } : {}) });
    setText("");
    setRef(null);
  };
  const prefill = (t: string, m: "comment" | "steer" = "steer") => {
    setMode(m);
    setText(t);
    requestAnimationFrame(() => inputRef.current?.focus());
  };
  const handCandidates = meta.participants.filter((p) => p.name !== me.name && ROLE_RANK[p.role] >= ROLE_RANK.steerer);
  const ownerHere = meta.participants.find((p) => p.name === meta.owner)?.online;
  const week = meta.context?.kind === "cashrun" ? meta.context.week : null;
  const decisionOf = new Map((panel.plan?.actions ?? []).map((a) => [a.bill_id, a]));
  const pendingBills = new Set(panel.pending.flatMap((g) => [g.data?.bill_id, ...((g.data?.bill_ids as string[] | undefined) ?? [])]).filter(Boolean) as string[]);

  return (
    <>
      <div className="crumb">
        <a href="#/">Runs</a> / <span className="mono">{id}</span>
      </div>
      <div className="head">
        <div>
          <div className="row">
            <h1>{meta.title}</h1>
            <span className={`pill ${meta.status}`}>{STATUS[meta.status]}</span>
          </div>
          <p>
            Baton: <b>{meta.owner ?? "nobody"}</b>
            {meta.owner && !ownerHere && <span className="faint"> (offline)</span>}
            {meta.context?.kind === "cashrun" && (
              <span className="faint"> · Agent: {meta.context.agent === "recorded" ? "Claude's recorded plan" : "rules agent (no model)"}</span>
            )}
          </p>
        </div>
        <div className="actions">
          {runtime.mode === "local" ? (
            <label className="actas" data-tour="actas">
              <span>Acting as</span>
              <select
                value={me.name}
                onChange={(e) => {
                  const p = meta.participants.find((x) => x.name === e.target.value);
                  if (p) onSwitch({ name: p.name, role: p.role });
                }}
              >
                {meta.participants.map((p) => (
                  <option key={p.name} value={p.name}>
                    {p.name} ({p.role})
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <button
              className="btn"
              onClick={() =>
                navigator.clipboard?.writeText(location.href).then(() => {
                  setCopied(true);
                  setTimeout(() => setCopied(false), 1500);
                })
              }
            >
              {copied ? "Copied" : "Copy link"}
            </button>
          )}
          {meta.status !== "done" && meta.status !== "paused" && meta.status !== "ready" && rank >= ROLE_RANK.commenter && (
            <button className="btn" data-tour="pause" onClick={() => send({ type: "pause" })}>
              Pause
            </button>
          )}
          {meta.status === "paused" && (
            <button className="btn primary" data-tour="resume" onClick={() => send({ type: "resume" })}>
              Resume
            </button>
          )}
          {!isOwner && rank >= ROLE_RANK.steerer && meta.status !== "done" && (
            <button className="btn" onClick={() => send({ type: "take" })} title={meta.owner && ownerHere ? `${meta.owner} must hand it off` : ""}>
              Take baton
            </button>
          )}
        </div>
      </div>

      <div className="presence" aria-label="People in this run" data-tour="presence">
        {meta.participants.map((p) => (
          <span key={p.name} className={`chip ${p.online ? "on" : ""} ${p.name === me.name ? "me" : ""}`} title={`${p.role}${p.simulated ? ", simulated teammate" : p.online ? ", here now" : ", offline"}`}>
            <i aria-hidden="true" />
            {p.name}
            {p.name === me.name && <span className="faint">you</span>}
            {p.name === meta.owner && <span className="baton">baton</span>}
            <span className="faint">
              {p.role}
              {p.simulated ? ", simulated" : ""}
            </span>
          </span>
        ))}
      </div>

      {error && (
        <p className="error" role="alert">
          {error}{" "}
          <button className="link" onClick={clearError}>
            Dismiss
          </button>
        </p>
      )}

      <div className="grid">
        <div className="maincol">
          <section className="timeline card flush" data-tour="timeline">
            <ol
              className="log"
              ref={logRef}
              aria-live="polite"
              onScroll={(e) => {
                const el = e.currentTarget;
                stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
              }}
            >
              {events.map((e) => (
                <li key={e.seq} id={`ev-${e.seq}`} className={`ev ${e.author === "agent" || e.author === "system" ? "machine" : "human"} k-${e.kind.replace(".", "-")}`}>
                  <div className="ev__meta">
                    <button className="seq mono" onClick={() => setRef(e.seq)} title="Reply to this event">
                      #{e.seq}
                    </button>
                    <span className="mono faint">{time(e.ts)}</span>
                    <b>{e.author}</b>
                    <span className="tag">{TAG[e.kind] ?? e.kind}</span>
                    {e.cause !== undefined && (
                      <button className="mono cause" onClick={() => document.getElementById(`ev-${e.cause}`)?.scrollIntoView({ block: "center", behavior: "smooth" })}>
                        ↳ caused by #{e.cause}
                      </button>
                    )}
                    {e.ref !== undefined && <span className="mono faint">re #{e.ref}</span>}
                  </div>
                  <div className="ev__text">{e.text}</div>
                </li>
              ))}
              {meta.status === "ready" && <li className="ev machine faint">The agent starts when the run starts.</li>}
            </ol>
            <div className="composer" data-tour="composer">
              <div className="row">
                <div className="seg" role="group" aria-label="Message type">
                  <button aria-pressed={effectiveMode === "comment"} onClick={() => setMode("comment")} disabled={rank < ROLE_RANK.commenter}>
                    Comment
                  </button>
                  <button aria-pressed={effectiveMode === "steer"} onClick={() => setMode("steer")} disabled={!canSteer} title={canSteer ? "" : "Hold the baton to steer"}>
                    Steer agent
                  </button>
                </div>
                {ref && (
                  <span className="chip on">
                    re #{ref}{" "}
                    <button className="link" onClick={() => setRef(null)} aria-label="Clear reply">
                      ×
                    </button>
                  </span>
                )}
                <span className="faint hint">
                  {effectiveMode === "steer"
                    ? meta.context?.kind === "log"
                      ? "The agent acts on: skip <step> [reason]"
                      : "The agent acts on: hold <bill> [reason] · pay <bill> <yyyy-mm-dd> · sweep <amount>"
                    : !canSteer && rank >= ROLE_RANK.steerer && meta.status !== "done"
                      ? "Hold the baton to steer."
                      : "Comments go to the team; the agent doesn't act on them."}
                </span>
              </div>
              <div className="row nowrap">
                <input
                  ref={inputRef}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && submit()}
                  disabled={rank < ROLE_RANK.commenter}
                  aria-label={effectiveMode === "steer" ? "Steer the agent" : "Comment"}
                  placeholder={rank < ROLE_RANK.commenter ? "Viewers can watch only" : effectiveMode === "steer" ? (meta.context?.kind === "log" ? "skip 4 needs a team lead" : "hold <bill> reason, pay <bill> <date>, or sweep <amount>") : "Write a comment for the team"}
                />
                <button className="btn primary" onClick={submit} disabled={!text.trim()}>
                  Send
                </button>
              </div>
            </div>
          </section>

          {week && (
            <section className="card" data-tour="bills">
              <h2>Bills this week</h2>
              <div className="tablewrap">
                <table className="bills">
                  <thead>
                    <tr>
                      <th>Bill</th>
                      <th>Vendor</th>
                      <th className="r">Amount</th>
                      <th>Due</th>
                      <th>Plan</th>
                      <th>Notes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {week.bills.map((b) => {
                      const a = decisionOf.get(b.id);
                      return (
                        <tr
                          key={b.id}
                          className={canSteer ? "clickable" : ""}
                          onClick={() => canSteer && prefill(`hold ${b.id} `)}
                          title={canSteer ? `Steer: hold ${b.id}` : ""}
                        >
                          <td className="mono">{b.id}</td>
                          <td>
                            {b.vendor}
                            {b.approval !== "approved" && <span className="tag warn">{b.approval}</span>}
                          </td>
                          <td className="r mono">{usd(b.amount)}</td>
                          <td className="mono">{b.due_date}</td>
                          <td>
                            {!a ? (
                              <span className="faint">not yet</span>
                            ) : a.action === "pay" ? (
                              <span className="mono">pay {a.pay_date}</span>
                            ) : (
                              <span className="tag bad">hold</span>
                            )}
                            {a && a.by !== "agent" && <span className="faint"> by {a.by}</span>}
                            {pendingBills.has(b.id) && <span className="tag warn">awaiting approval</span>}
                          </td>
                          <td className="notes">{(b.notes ?? []).map((n) => n.text).join(" ") || <span className="faint">none</span>}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {canSteer && <p className="faint">Click a bill to start a hold steer for it.</p>}
            </section>
          )}
        </div>

        <aside className="side">
          <section className="card">
            <h2>Goal</h2>
            <p>{panel.goal}</p>
            {panel.progress && (
              <>
                <div className="bar" role="progressbar" aria-valuemin={0} aria-valuemax={panel.progress.total} aria-valuenow={panel.progress.done}>
                  <span style={{ width: `${(100 * panel.progress.done) / Math.max(1, panel.progress.total)}%` }} />
                </div>
                <p className="faint mono">
                  {panel.progress.done} of {panel.progress.total} {panel.progress.unit} {panel.progress.unit === "bills" ? "reviewed" : "done"}
                </p>
              </>
            )}
            {panel.done && <p className="donebox">{panel.done.text}</p>}
          </section>

          <section className="card" data-tour="approvals">
            <h2>Waiting for approval</h2>
            {panel.pending.length === 0 ? (
              <p className="faint">Nothing right now.</p>
            ) : (
              panel.pending.map((g) => (
                <div key={g.seq} className="gate">
                  <p>
                    <span className="mono faint">#{g.seq}</span> {g.text}
                  </p>
                  {rank >= ROLE_RANK.approver ? (
                    <>
                      <input
                        placeholder="Reason (required to deny)"
                        aria-label={`Reason for #${g.seq}`}
                        value={reasons[g.seq] ?? ""}
                        onChange={(e) => setReasons({ ...reasons, [g.seq]: e.target.value })}
                      />
                      <div className="row">
                        <button className="btn primary" onClick={() => send({ type: "decide", gate: g.seq, approve: true, reason: reasons[g.seq] ?? "" })}>
                          Approve
                        </button>
                        <button className="btn danger" onClick={() => send({ type: "decide", gate: g.seq, approve: false, reason: reasons[g.seq] ?? "" })}>
                          Deny
                        </button>
                      </div>
                    </>
                  ) : (
                    <p className="faint">An approver needs to decide.</p>
                  )}
                </div>
              ))
            )}
          </section>

          {week && (
            <section className="card" data-tour="chart">
              <h2>Projected operating cash, next 4 weeks</h2>
              <CashChart week={week} plan={panel.plan} />
            </section>
          )}

          {isOwner && meta.status !== "done" && (
            <section className="card" data-tour="handoff">
              <h2>Hand off</h2>
              {handCandidates.length === 0 ? (
                <p className="faint">Nobody else here can take the baton. They need the steerer or approver role.</p>
              ) : (
                <div className="form">
                  <select value={handTo} onChange={(e) => setHandTo(e.target.value)} aria-label="Hand the baton to">
                    <option value="">Choose a person…</option>
                    {handCandidates.map((p) => (
                      <option key={p.name} value={p.name}>
                        {p.name} ({p.role}
                        {p.online ? "" : ", offline"})
                      </option>
                    ))}
                  </select>
                  <input placeholder="Note: what's done, what's open, what's risky" aria-label="Handoff note" value={handNote} onChange={(e) => setHandNote(e.target.value)} />
                  <button
                    className="btn"
                    disabled={!handTo}
                    onClick={() => {
                      send({ type: "handoff", to: handTo, note: handNote });
                      setHandTo("");
                      setHandNote("");
                    }}
                  >
                    Hand off baton
                  </button>
                </div>
              )}
            </section>
          )}

          <section className="card" data-tour="decisions">
            <h2>Decisions by people ({panel.decisions.length})</h2>
            {panel.decisions.length === 0 ? (
              <p className="faint">None yet. Steers and approvals show up here, credited to the person who made them.</p>
            ) : (
              <ul className="decisions">
                {panel.decisions.map((d) => (
                  <li key={d.seq}>
                    <span className="mono faint">#{d.seq}</span> <b>{d.who}</b> {d.text}
                  </li>
                ))}
              </ul>
            )}
            {panel.ownership.length > 0 && (
              <>
                <h3>Who held the baton</h3>
                <ul className="decisions">
                  {panel.ownership.map((o) => (
                    <li key={o.seq}>
                      <span className="mono faint">#{o.seq}</span> {o.text}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        </aside>
      </div>

      {tour && (
        <Tour
          ctl={tour}
          meta={meta}
          events={events}
          me={me}
          prefill={prefill}
          prefillHandoff={(to, note) => {
            setHandTo(to);
            setHandNote(note);
          }}
        />
      )}
    </>
  );
}
