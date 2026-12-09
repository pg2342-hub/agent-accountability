import { useEffect, useMemo, useRef, useState } from "react";
import { derivePanel } from "../shared/panel";
import { ROLE_HELP, ROLE_RANK, ROLES, type ClientMsg, type Ev, type Meta, type Role, type ServerMsg } from "../shared/types";
import { useAccount } from "./account-ctx";
import { Composer, type ComposerCtl } from "./run/composer";
import { Conversation } from "./run/conversation";
import { RunProject } from "./projects";
import { Room } from "./run/room";
import { Side, type SideTab } from "./run/side";
import { runtime } from "./runtime";
import { myName, setMyName } from "./store";
import { Tour, type TourCtl } from "./tour";
import { Avatar } from "./ui/avatar";
import { Badge } from "./ui/badge";

export interface Identity {
  name: string;
  role: Role;
}

/** Server mode only: choose a name and role before joining a shared run. */
export function Join({ id, onJoin }: { id: string; onJoin: (me: Identity) => void }) {
  const account = useAccount();
  const [name, setName] = useState(myName);
  const [role, setRole] = useState<Role>(account ? account.maxRole : "commenter");
  const roles = account ? ROLES.filter((r) => ROLE_RANK[r] <= ROLE_RANK[account.maxRole]) : ROLES;
  return (
    <section className="card narrow">
      <h1>Join this run</h1>
      <p className="muted">
        Run <span className="mono">{id}</span>.{" "}
        {account
          ? account.maxRole === "approver"
            ? "As a team admin you can join with any role."
            : "Team members can join up to steerer; admins approve."
          : "Roles are self-declared in this prototype."}
      </p>
      <div className="form">
        {account ? (
          <p>
            Joining as <b>{account.name}</b>
          </p>
        ) : (
          <label>
            Your name
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} autoFocus />
          </label>
        )}
        <fieldset className="roles">
          <legend>Role</legend>
          {roles.map((r) => (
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
            if (account) return onJoin({ name: account.name, role });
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
  const [you, setYou] = useState<{ name: string; role: Role } | null>(null);
  const conn = useRef<ReturnType<typeof runtime.connect> | null>(null);
  useEffect(() => {
    const c = runtime.connect(id, me, (m: ServerMsg) => {
      if (m.type === "snapshot") {
        setYou(m.you);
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
  return { meta, events, error, gone, send, you, clearError: () => setError("") };
}

const STATUS: Record<Meta["status"], { label: string; tone: "neutral" | "info" | "warning" }> = {
  ready: { label: "Ready", tone: "neutral" },
  running: { label: "Running", tone: "info" },
  paused: { label: "Paused", tone: "warning" },
  waiting: { label: "Needs approval", tone: "warning" },
  done: { label: "Done", tone: "neutral" },
};

export function SessionView({ id, me, onSwitch, tour }: { id: string; me: Identity; onSwitch: (me: Identity) => void; tour?: TourCtl }) {
  const { meta, events, error, gone, send, you, clearError } = useSession(id, me);
  const [tab, setTab] = useState<SideTab>("plan");
  const [sideOpen, setSideOpen] = useState(() => innerWidth >= 1000);
  const [handOpen, setHandOpen] = useState(false);
  const [handTo, setHandTo] = useState("");
  const [handNote, setHandNote] = useState("");
  const [replyTo, setReplyTo] = useState<number | null>(null);
  const [roomSignal, setRoomSignal] = useState(0);
  const composer = useRef<ComposerCtl | null>(null);
  const panel = useMemo(() => derivePanel(events, meta?.pendingGates ?? []), [events, meta]);

  if (gone)
    return (
      <section className="card narrow">
        <h1>This run isn't here</h1>
        <p className="muted">
          {runtime.mode === "local"
            ? "Runs are saved in the browser that started them, so a link opened in another browser or on another device has nothing to show. The guided tour isn't saved."
            : "Baton has no run at this link for the team you have open. Check the link, or switch teams from the account menu."}
        </p>
        <p>
          <a className="btn primary" href="#/">
            Start a new run
          </a>
        </p>
      </section>
    );
  if (!meta) return <p className="muted">Connecting…</p>;

  // The run may fix someone's seat (a scenario's "you are the preparer"), so trust the role it reports.
  const rank = ROLE_RANK[you?.name === me.name ? you.role : me.role];
  const isOwner = meta.owner === me.name;
  const canSteer = isOwner && rank >= ROLE_RANK.steerer && meta.status !== "done";
  const owner = meta.participants.find((p) => p.name === meta.owner);
  const handCandidates = meta.participants.filter((p) => p.name !== me.name && ROLE_RANK[p.role] >= ROLE_RANK.steerer);
  const pending = meta.pendingGates.length;
  const st = STATUS[meta.status];

  const openTab = (t: SideTab) => {
    setSideOpen(true);
    setTab(t);
  };

  return (
    <div className="run">
      <header className="runhead">
        <div className="runhead__title">
          <a href="#/runs" className="crumb">
            Runs
          </a>
          <h1>{meta.title}</h1>
          <Badge tone={st.tone} dot live={meta.status === "running"}>
            {st.label}
          </Badge>
          <RunProject runId={id} project={meta.project} />
          {meta.context?.kind === "log" && meta.context.source && (
            <span className="tag demo" title="These are the agent's decisions from a real run, replayed here. Policy and approvals apply as it replays.">
              {meta.context.source}
            </span>
          )}
          {runtime.mode === "local" &&
            meta.participants.some((p) => p.simulated) &&
            ((meta.context?.kind === "log" && !meta.context.source) || (meta.context?.kind === "cashrun" && meta.context.agent === "rules")) && (
            <span className="tag demo" title="Runs in your browser with simulated teammates. Sharing with real teammates comes with the hosted version.">
              Preview with simulated teammates
            </span>
          )}
          {pending > 0 && (
            <button className="attnlink" onClick={() => document.querySelector('[data-tour="approvals"]')?.scrollIntoView({ block: "center", behavior: "smooth" })}>
              Go to {pending === 1 ? "the request" : `${pending} requests`}
            </button>
          )}
        </div>

        <div className="runhead__bar">
          <Room meta={meta} me={me.name} onSwitch={onSwitch} openSignal={roomSignal} />

          <div className="control" data-tour={handOpen && isOwner ? undefined : "handoff"}>
            {owner && <Avatar name={owner.name} size={20} shape="square" />}
            <span>
              <b>{meta.owner === me.name ? "You have" : `${meta.owner ?? "Nobody"} has`}</b> control
            </span>
            {isOwner && meta.status !== "done" && (
              <button className="btn small" onClick={() => setHandOpen(!handOpen)} aria-expanded={handOpen}>
                {handOpen ? "Close" : "Hand over"}
              </button>
            )}
            {!isOwner && rank >= ROLE_RANK.steerer && meta.status !== "done" && (
              owner?.online ? (
                <button className="btn small" onClick={() => send({ type: "comment", text: `${meta.owner}, can you hand me control?` })}>
                  Ask for control
                </button>
              ) : (
                <button className="btn small" onClick={() => send({ type: "take" })}>
                  Take control
                </button>
              )
            )}
            {handOpen && isOwner && (
              <div className="popover" role="dialog" aria-label="Hand over control" data-tour="handoff">
                {handCandidates.length === 0 ? (
                  <p className="faint">Nobody else here can take control. They need the steerer or approver role.</p>
                ) : (
                  <>
                    <label>
                      To
                      <select value={handTo} onChange={(e) => setHandTo(e.target.value)}>
                        <option value="">Choose a person…</option>
                        {handCandidates.map((p) => (
                          <option key={p.name} value={p.name}>
                            {p.name} ({p.role}
                            {p.online ? "" : ", offline"})
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Note
                      <input placeholder="What's done, what's open, what's risky" value={handNote} onChange={(e) => setHandNote(e.target.value)} />
                    </label>
                    <div className="row end">
                      <button className="btn" onClick={() => setHandOpen(false)}>
                        Cancel
                      </button>
                      <button
                        className="btn primary"
                        disabled={!handTo}
                        onClick={() => {
                          send({ type: "handoff", to: handTo, note: handNote });
                          setHandOpen(false);
                          setHandTo("");
                          setHandNote("");
                        }}
                      >
                        Hand over control
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>

          <div className="row runhead__actions">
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
            <button className="btn" onClick={() => setSideOpen(!sideOpen)} aria-expanded={sideOpen}>
              {sideOpen ? "Hide details" : "Plan and audit"}
            </button>
          </div>
        </div>
      </header>

      {error && (
        <p className="error" role="alert">
          {error}{" "}
          <button className="link" onClick={clearError}>
            Dismiss
          </button>
        </p>
      )}

      <div className={`rungrid ${sideOpen ? "with-side" : ""}`}>
        <section className="convocol">
          <Conversation
            events={events}
            meta={meta}
            me={me.name}
            canApprove={rank >= ROLE_RANK.approver}
            onDecide={(gate, approve, reason) => send({ type: "decide", gate, approve, reason })}
            onReply={setReplyTo}
          />
          <Composer
            meta={meta}
            me={me.name}
            canSteer={canSteer}
            canComment={rank >= ROLE_RANK.commenter}
            plan={panel.plan}
            replyTo={replyTo}
            clearReply={() => setReplyTo(null)}
            send={(kind, text) => {
              send({ type: kind, text, ...(replyTo ? { ref: replyTo } : {}) });
              setReplyTo(null);
            }}
            ctlRef={composer}
          />
        </section>
        {sideOpen && <Side meta={meta} events={events} tab={tab} setTab={setTab} />}
      </div>

      {tour && (
        <Tour
          ctl={tour}
          meta={meta}
          events={events}
          me={me}
          actions={{
            prefill: (t) => composer.current?.prefill(t),
            prefillHandoff: (to, note) => {
              setHandOpen(true);
              setHandTo(to);
              setHandNote(note);
            },
            openTab,
            openRoom: () => setRoomSignal((n) => n + 1),
            pace: (hold, fast) => send({ type: "pace", hold, fast }),
          }}
        />
      )}
    </div>
  );
}
