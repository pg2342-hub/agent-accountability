import { useEffect, useMemo, useRef, useState } from "react";
import { derivePanel } from "../shared/panel";
import { ROLE_HELP, ROLE_RANK, ROLES, type ClientMsg, type Ev, type Meta, type Role, type ServerMsg } from "../shared/types";

export interface Identity {
  name: string;
  role: Role;
}

export function loadIdentity(id: string): Identity | null {
  try {
    const raw = localStorage.getItem(`aa.id.${id}`);
    return raw ? (JSON.parse(raw) as Identity) : null;
  } catch {
    return null;
  }
}
export function saveIdentity(id: string, me: Identity): void {
  try {
    localStorage.setItem(`aa.id.${id}`, JSON.stringify(me));
  } catch {
    /* fine */
  }
}

export function Join({ id, onJoin }: { id: string; onJoin: (me: Identity) => void }) {
  const [name, setName] = useState(() => {
    try {
      return localStorage.getItem("aa.name") ?? "";
    } catch {
      return "";
    }
  });
  const [role, setRole] = useState<Role>("commenter");
  const join = () => {
    const me = { name: name.trim(), role };
    saveIdentity(id, me);
    try {
      localStorage.setItem("aa.name", me.name);
    } catch {
      /* fine */
    }
    onJoin(me);
  };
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
        <button className="btn primary" disabled={!name.trim()} onClick={join}>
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
  const [gone, setGone] = useState("");
  const ws = useRef<WebSocket | null>(null);
  useEffect(() => {
    let closed = false;
    const proto = location.protocol === "https:" ? "wss" : "ws";
    const sock = new WebSocket(`${proto}://${location.host}/ws?session=${id}&name=${encodeURIComponent(me.name)}&role=${me.role}`);
    ws.current = sock;
    sock.onmessage = (e) => {
      const m = JSON.parse(e.data as string) as ServerMsg;
      if (m.type === "snapshot") {
        setMeta(m.meta);
        setEvents(m.events);
      } else if (m.type === "event") setEvents((es) => (es.length && es[es.length - 1].seq >= m.ev.seq ? es : [...es, m.ev]));
      else if (m.type === "meta") setMeta(m.meta);
      else setError(m.message);
    };
    sock.onclose = (e) => {
      if (closed) return;
      setGone(e.code === 4404 ? "This run doesn't exist on the server (it may have restarted)." : e.reason || "Disconnected from the session server.");
    };
    return () => {
      closed = true;
      sock.close();
    };
  }, [id, me.name, me.role]);
  const send = (m: ClientMsg) => {
    setError("");
    ws.current?.send(JSON.stringify(m));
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

export function SessionView({ id, me, onSwitch }: { id: string; me: Identity; onSwitch: () => void }) {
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

  const panel = useMemo(() => derivePanel(events, meta?.pendingGates ?? []), [events, meta]);
  const rank = ROLE_RANK[me.role];
  const isOwner = meta?.owner === me.name;
  const canSteer = isOwner && rank >= ROLE_RANK.steerer;
  const effectiveMode = canSteer ? mode : "comment";

  useEffect(() => {
    const el = logRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [events.length]);

  if (gone) return <p className="error">{gone} <a href="#/">Back to runs</a></p>;
  if (!meta) return <p className="muted">Connecting…</p>;

  const submit = () => {
    if (!text.trim()) return;
    send({ type: effectiveMode, text, ...(ref ? { ref } : {}) });
    setText("");
    setRef(null);
  };
  const handCandidates = meta.participants.filter((p) => p.name !== me.name && ROLE_RANK[p.role] >= ROLE_RANK.steerer);
  const ownerHere = meta.participants.find((p) => p.name === meta.owner)?.online;

  return (
    <>
      <div className="crumb">
        <a href="#/">Runs</a> / <span className="mono">{id}</span>
      </div>
      <div className="head">
        <div>
          <div className="row">
            <h1>{meta.title}</h1>
            <span className={`pill ${meta.status}`}>{meta.status === "waiting" ? "waiting for approval" : meta.status}</span>
          </div>
          <p>
            Baton: <b>{meta.owner ?? "nobody"}</b>
            {meta.owner && !ownerHere && <span className="faint"> (offline)</span>} · You are <b>{me.name}</b>, {me.role}{" "}
            <button className="link" onClick={onSwitch}>
              change
            </button>
          </p>
        </div>
        <div className="actions">
          <button
            className="btn"
            onClick={() => {
              navigator.clipboard?.writeText(location.href).then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              });
            }}
          >
            {copied ? "Copied" : "Copy link"}
          </button>
          {meta.status !== "done" && meta.status !== "paused" && rank >= ROLE_RANK.commenter && (
            <button className="btn" onClick={() => send({ type: "pause" })}>
              Pause
            </button>
          )}
          {meta.status === "paused" && (
            <button className="btn primary" onClick={() => send({ type: "resume" })}>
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

      <div className="presence" aria-label="People in this run">
        {meta.participants.map((p) => (
          <span key={p.name} className={`chip ${p.online ? "on" : ""}`} title={`${p.role}${p.online ? ", here now" : ", offline"}`}>
            <i aria-hidden="true" />
            {p.name}
            {p.name === meta.owner && <span className="baton">baton</span>}
            <span className="faint">{p.role}</span>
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
        <section className="timeline card flush">
          <ol
            className="log"
            ref={logRef}
            onScroll={(e) => {
              const el = e.currentTarget;
              stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
            }}
          >
            {events.map((e) => (
              <li key={e.seq} id={`ev-${e.seq}`} className={`ev ${e.author === "agent" || e.author === "system" ? "machine" : "human"} k-${e.kind.replace(".", "-")}`}>
                <div className="ev__meta">
                  <a className="mono seq" href={`#/s/${id}`} onClick={(x) => { x.preventDefault(); setRef(e.seq); }} title="Reply to this event">
                    #{e.seq}
                  </a>
                  <span className="mono faint">{time(e.ts)}</span>
                  <b>{e.author}</b>
                  <span className="tag">{TAG[e.kind] ?? e.kind}</span>
                  {e.cause !== undefined && (
                    <a className="mono cause" href={`#ev-${e.cause}`} onClick={(x) => { x.preventDefault(); document.getElementById(`ev-${e.cause}`)?.scrollIntoView({ block: "center" }); }}>
                      ↳ caused by #{e.cause}
                    </a>
                  )}
                  {e.ref !== undefined && <span className="mono faint">re #{e.ref}</span>}
                </div>
                <div className="ev__text">{e.text}</div>
              </li>
            ))}
          </ol>
          <div className="composer">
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
              {!canSteer && rank >= ROLE_RANK.steerer && <span className="faint">Hold the baton to steer.</span>}
            </div>
            <div className="row">
              <input
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && submit()}
                disabled={rank < ROLE_RANK.commenter || meta.status === "done" && effectiveMode === "steer"}
                placeholder={
                  rank < ROLE_RANK.commenter
                    ? "Viewers can watch only"
                    : effectiveMode === "steer"
                      ? "hold B0403 vendor changed bank details · pay B0405 2026-06-01 · sweep 150000"
                      : "Comment for the team (the agent doesn't act on comments)"
                }
              />
              <button className="btn primary" onClick={submit} disabled={!text.trim()}>
                Send
              </button>
            </div>
          </div>
        </section>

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
                  {panel.progress.done} of {panel.progress.total} bills reviewed
                </p>
              </>
            )}
          </section>

          <section className="card">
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

          {isOwner && meta.status !== "done" && (
            <section className="card">
              <h2>Hand off</h2>
              {handCandidates.length === 0 ? (
                <p className="faint">Nobody else here can take the baton yet. They need the steerer or approver role.</p>
              ) : (
                <div className="form">
                  <select value={handTo} onChange={(e) => setHandTo(e.target.value)}>
                    <option value="">Choose a person…</option>
                    {handCandidates.map((p) => (
                      <option key={p.name} value={p.name}>
                        {p.name} ({p.role}
                        {p.online ? "" : ", offline"})
                      </option>
                    ))}
                  </select>
                  <input placeholder="Handoff note: what's done, what's pending, what's risky" value={handNote} onChange={(e) => setHandNote(e.target.value)} />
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

          <section className="card">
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
                <h3>Ownership</h3>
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
    </>
  );
}
