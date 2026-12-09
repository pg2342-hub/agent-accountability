// A guided first run, in the style of golive-console's tour. It points at the real interface, and
// most steps wait for the visitor to do the thing (pause, steer, hand off, decide) rather than doing it for them.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { TOUR_BILL } from "../shared/runs";
import type { Ev, Meta } from "../shared/types";
import { go } from "./store";

export interface TourCtl {
  step: number;
  setStep: (n: number) => void;
  start: () => void; // starts the agent
  end: () => void;
  steps?: Step[]; // a scenario's own guide; the built-in tour otherwise
  finish?: ReactNode; // the buttons on the last step
}

export interface TourActions {
  prefill: (t: string) => void;
  prefillHandoff: (to: string, note: string) => void;
  openTab: (t: "plan" | "audit") => void;
  openRoom: () => void;
  pace?: (hold: boolean) => void; // hold the agent while the visitor reads or acts (guided scenarios)
}

export interface Ctx {
  meta: Meta;
  events: Ev[];
  me: string;
  teammate: string;
  lead: string; // the visitor's own person (the run's creator)
}
export interface Step {
  target?: string | string[]; // data-tour value(s) to point at, first one found wins; none = a centred card
  title: string;
  body: (c: Ctx) => ReactNode;
  doneWhen?: (c: Ctx) => boolean; // the visitor's action finishes the step
  waitFor?: (c: Ctx) => boolean; // something else must happen first, then Next appears
  hint?: (c: Ctx) => string;
  onEnter?: (c: Ctx, a: TourActions) => void;
  next?: string; // label for the Next button
  byMe?: boolean; // doneWhen is something the visitor does (so the agent waits for them)
  needsRequest?: boolean; // ...on a request the agent has to make first (approve, deny)
  atStep?: number; // the step of the replayed log where the moment this step waits for happens
  stepMs?: number; // the agent's time per step, to say roughly how long the wait is
}

const has = (c: Ctx, f: (e: Ev) => boolean) => c.events.some(f);
const done = (c: Ctx) => c.meta.status === "done";
const steeredHold = (c: Ctx) => has(c, (e) => e.kind === "human.steer" && new RegExp(`^hold\\s+${TOUR_BILL}\\b`, "i").test(e.text));
const sweptBy = (c: Ctx, who: string) =>
  has(c, (e) => e.kind === "steer.applied" && e.data?.sweep !== undefined && c.events.find((x) => x.seq === e.cause)?.author === who);
const holdApplied = (c: Ctx) => has(c, (e) => e.kind === "steer.applied" && e.data?.bill_id === TOUR_BILL && e.data?.action === "hold");

const STEPS: Step[] = [
  {
    title: "Run a week of bill payments as a team",
    body: (c) => (
      <>
        An agent drafts which of a furniture brand&rsquo;s bills to pay this week, replaying a plan <b>Claude</b> wrote. You are <b>{c.me}</b>, the finance
        lead: you have control, so only you can message the agent, and you approve payments. <b>{c.teammate}</b>, a teammate, is here too. About three minutes.
      </>
    ),
    next: "Start the run",
  },
  {
    target: "timeline",
    title: "Looks like any agent",
    body: () => (
      <>
        The agent narrates and works one bill per step; each step is a tool call you can open. Everyone in the run sees this same conversation as it
        happens.
      </>
    ),
  },
  {
    target: "note",
    title: "Someone knows what the agent can't",
    body: (c) => <>{c.teammate} has been on the phone with a vendor. Watch the conversation for his note, and read it when it lands.</>,
    waitFor: (c) => has(c, (e) => e.kind === "human.comment" && e.author === c.teammate),
    hint: (c) => `Waiting for ${c.teammate}'s note`,
  },
  {
    target: "pause",
    title: "Stop it first",
    body: () => (
      <>
        A note on <b>{TOUR_BILL}</b> may be an attempt to redirect a payment. Pause the run so nothing moves while you decide. Anyone who can comment can
        pause.
      </>
    ),
    doneWhen: (c) => c.meta.status === "paused" || steeredHold(c) || done(c),
    hint: () => "Click Pause",
  },
  {
    target: "composer",
    title: "Message the agent",
    body: () => (
      <>
        Tell the agent to hold the bill. The message is written for you: <span className="mono">hold {TOUR_BILL} fraud suspected</span>. Only the person
        with control can message the agent, and that is you. The quick actions above the box write these for you next time.
      </>
    ),
    onEnter: (_c, a) => a.prefill(`hold ${TOUR_BILL} fraud suspected`),
    doneWhen: (c) => steeredHold(c) || done(c),
    hint: () => "Press Send",
  },
  {
    target: "resume",
    title: "It lands between steps",
    body: () => <>Your message is queued. The agent picks it up at its next step, never in the middle of one. Resume the run.</>,
    doneWhen: (c) => holdApplied(c) || done(c),
    hint: () => "Click Resume",
  },
  {
    target: "credit",
    title: "Credited to you",
    body: () => (
      <>
        The agent confirmed it under your message. Its step for {TOUR_BILL} will say <b>changed by</b> you, and opening any step shows what caused it:
        every change points back to who asked for it.
      </>
    ),
  },
  {
    target: "handoff",
    title: "Hand it over",
    body: (c) => (
      <>
        You&rsquo;re leaving for the day. Hand control to {c.teammate} with a note on what&rsquo;s open; it&rsquo;s filled in for you. He can message the
        agent from here; you still approve payments.
      </>
    ),
    onEnter: (c, a) => a.prefillHandoff(c.teammate, `${TOUR_BILL} is on hold until you verify Brightwave. Everything else follows the plan.`),
    doneWhen: (c) => has(c, (e) => e.kind === "baton.handed") || done(c),
    hint: () => "Click Hand over control",
  },
  {
    target: ["room", "presence"],
    title: "See it from Marco's side",
    body: (c) => (
      <>
        Everyone in the run is listed here, with their role and who has control. This demo runs in your browser, so you can take anyone&rsquo;s seat. Click{" "}
        <b>Be {c.teammate}</b>.
      </>
    ),
    onEnter: (_c, a) => a.openRoom(),
    doneWhen: (c) => c.me === c.teammate || done(c),
    hint: (c) => `Click Be ${c.teammate}`,
  },
  {
    target: "composer",
    title: "Now you're Marco",
    body: () => (
      <>
        You have control, so you can message the agent. Marco wants to keep more cash on hand until Brightwave is sorted. Send{" "}
        <span className="mono">sweep 100000</span>; it&rsquo;s filled in. The <b>Adjust the sweep</b> quick action writes the same thing.
      </>
    ),
    onEnter: (_c, a) => a.prefill("sweep 100000"),
    doneWhen: (c) => sweptBy(c, c.teammate) || done(c),
    hint: () => "Press Send",
  },
  {
    target: "chart",
    title: "Watch the forecast move",
    body: () => (
      <>
        This line is projected operating cash for the next four weeks under the plan as it stands; the dashed line is the floor. It moved with Marco&rsquo;s
        change, and it redraws with every change anyone makes.
      </>
    ),
    onEnter: (_c, a) => a.openTab("plan"),
  },
  {
    target: ["room", "presence"],
    title: "Marco can't release money",
    body: (c) => (
      <>
        {c.teammate} is a steerer: he can message the agent, but only approvers can release payments. Switch back to <b>{c.lead}</b>, the approver.
      </>
    ),
    onEnter: (_c, a) => a.openRoom(),
    doneWhen: (c) => c.me === c.lead,
    hint: (c) => `Click Be ${c.lead}`,
  },
  {
    target: "approvals",
    title: "Money waits for an approver",
    body: () => (
      <>
        Approve or deny each request right in the conversation; a denial needs a reason. Approvers decide with or without control. If someone changes the
        plan while a request is open, it is withdrawn and asked again.
      </>
    ),
    doneWhen: done,
    hint: () => "Decide each request until the run is done",
  },
  {
    target: "audit",
    title: "The record",
    body: () => <>Who changed what, who approved what, and who had control when. Anyone can audit the run afterward, without asking around.</>,
    onEnter: (_c, a) => a.openTab("audit"),
  },
  {
    title: "Now try it on your own work",
    body: () => (
      <>
        Enter your own week of bills and a rules agent drafts the plan, or paste any agent&rsquo;s log and replay it with your team watching. Both run in this
        browser; nothing is uploaded.
      </>
    ),
  },
];

function elOf(target?: string | string[]) {
  for (const t of [target ?? []].flat()) {
    // "step:13" points at step 13's card in a replayed log.
    const el = document.querySelector(t.startsWith("step:") ? `[data-step="${t.slice(5)}"]` : `[data-tour="${t}"]`);
    if (el) return el;
  }
  return null;
}
/** The part of the target you can actually see: clipped by every scrolling panel it sits in and by
 *  the window, so an expanded card taller than its panel doesn't get a spotlight past the page. */
function rectOf(target?: string | string[]) {
  const el = elOf(target);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  let top = r.top, left = r.left, bottom = r.bottom, right = r.right;
  for (let p = el.parentElement; p; p = p.parentElement) {
    const cs = getComputedStyle(p);
    if (!/(auto|scroll|hidden|clip)/.test(cs.overflowY + cs.overflowX)) continue;
    const pr = p.getBoundingClientRect();
    top = Math.max(top, pr.top);
    left = Math.max(left, pr.left);
    bottom = Math.min(bottom, pr.bottom);
    right = Math.min(right, pr.right);
  }
  top = Math.max(top, 0);
  left = Math.max(left, 0);
  bottom = Math.min(bottom, innerHeight);
  right = Math.min(right, innerWidth);
  if (bottom <= top || right <= left) return null; // out of view: centre the card while the scroll brings the target back
  return new DOMRect(left, top, right - left, bottom - top);
}

/** While the guide waits on the agent: where it is, and how far the next moment is. */
function Waiting({ at, prog, stepMs, done }: { at?: number; prog?: { done: number; total: number }; stepMs?: number; done: boolean }) {
  if (done || !prog) return null;
  const left = at !== undefined ? Math.max(0, at - prog.done) : undefined;
  const secs = left !== undefined && stepMs ? Math.round((left * stepMs) / 1000) : undefined;
  const of = at ?? prog.total;
  return (
    <div className="tour__wait" role="status">
      <p>
        {left === undefined
          ? `The agent is working in real time: step ${prog.done} of ${prog.total}. This moment comes up as it goes; it can take a little while.`
          : left === 0
            ? `The agent is on step ${prog.done} of ${prog.total}. This moment is happening now.`
            : `The agent is working in real time: step ${prog.done} of ${prog.total}. This moment is at step ${at}, ${left} step${left === 1 ? "" : "s"} away${secs ? ` (about ${secs} seconds)` : ""}. Please wait.`}
      </p>
      <div className="tour__bar" aria-hidden="true">
        <span style={{ width: `${Math.min(100, (prog.done / of) * 100)}%` }} />
      </div>
    </div>
  );
}

export function Tour({
  ctl,
  meta,
  events,
  me,
  actions,
}: {
  ctl: TourCtl;
  meta: Meta;
  events: Ev[];
  me: { name: string };
  actions: TourActions;
}) {
  const { step, setStep } = ctl;
  const steps = ctl.steps ?? STEPS;
  const s = steps[step];
  const teammate = meta.participants.find((p) => p.simulated)?.name ?? "Marco";
  const lead = String(events.find((e) => e.kind === "session.started")?.data?.owner ?? me.name);
  const c: Ctx = { meta, events, me: me.name, teammate, lead };
  const [rect, setRect] = useState<DOMRect | null>(null);
  // The card's real height, so it's placed where all of it fits (cards differ a lot in length).
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [cardH, setCardH] = useState(260);
  useLayoutEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const measure = () => setCardH((h) => (Math.abs(h - el.offsetHeight) > 1 ? el.offsetHeight : h));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  });

  // run a step's setup once when it opens
  const entered = useRef(-1);
  useEffect(() => {
    if (!s?.onEnter || entered.current === step) return;
    entered.current = step;
    if (s.doneWhen?.(c)) return; // already done, e.g. right after switching seats
    s.onEnter(c, actions);
  });

  // steps the visitor finishes by acting
  useEffect(() => {
    if (s?.doneWhen?.(c)) setStep(step + 1);
  });

  // follow the target as the page lays out and scrolls
  useLayoutEffect(() => {
    if (!s) return;
    let raf = 0;
    let scrolled = false;
    let lastPull = 0;
    const tick = () => {
      const r = rectOf(s.target);
      if (r && !scrolled) {
        scrolled = true;
        if (r.top < 60 || r.bottom > innerHeight - 40) elOf(s.target)?.scrollIntoView({ block: "center", behavior: "smooth" });
      }
      // The target exists but something (new events, the conversation following the newest) moved it
      // out of view: bring it back, at most every couple of seconds so the visitor can still scroll.
      if (!r && elOf(s.target) && performance.now() - lastPull > 2500) {
        lastPull = performance.now();
        elOf(s.target)?.scrollIntoView({ block: "center", behavior: "smooth" });
      }
      setRect((old) => (old && r && old.x === r.x && old.y === r.y && old.width === r.width && old.height === r.height ? old : r));
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [step]); // eslint-disable-line react-hooks/exhaustive-deps

  // A scenario's guide holds the agent while the visitor reads a step or does what it asks; while the
  // guide waits for its next moment, the agent runs in real time and the card says how far it is.
  const paceMode = !ctl.steps || !s || step === 0 ? null : step === steps.length - 1 ? "run" : (s.doneWhen ? !!s.byMe && (!s.needsRequest || c.meta.pendingGates.length > 0) : !(s.waitFor && !s.waitFor(c))) ? "hold" : "run";
  useEffect(() => {
    if (paceMode) actions.pace?.(paceMode === "hold");
  }, [paceMode]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => actions.pace?.(false), []); // eslint-disable-line react-hooks/exhaustive-deps
  // Where the agent is: the newest step it reported.
  const prog = [...events].reverse().find((e) => e.author === "agent" && e.data?.progress)?.data?.progress as { done: number; total: number } | undefined;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && ctl.end();
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  });

  if (!s) return null;
  const last = step === steps.length - 1;
  const next = () => {
    if (step === 0) ctl.start();
    if (last) ctl.end();
    else setStep(step + 1);
  };

  // card position: beside the target if there is room, else above or below it, else centred
  const pad = 8;
  const W = Math.min(340, innerWidth - 32);
  let style: React.CSSProperties = { width: W, left: "50%", top: "50%", transform: "translate(-50%, -50%)" };
  const H = Math.min(cardH, innerHeight - 32);
  if (rect && rect.width > 0) {
    const below = rect.bottom + 14;
    const above = rect.top - 14;
    const left = Math.min(Math.max(16, rect.left), innerWidth - W - 16);
    if (innerHeight - below - 16 >= H) style = { width: W, left, top: below };
    else if (above - 16 >= H) style = { width: W, left, top: above - H };
    else {
      const top = Math.max(16, Math.min(Math.max(rect.top, 16), innerHeight - H - 16));
      if (rect.left - W - 14 >= 16) style = { width: W, left: rect.left - W - 14, top };
      else if (innerWidth - rect.right - 14 >= W + 16) style = { width: W, left: rect.right + 14, top };
      else style = { width: W, right: 16, top: innerHeight - H - 16 };
    }
  }
  const waiting = !!s.doneWhen || (!!s.waitFor && !s.waitFor(c));
  // While the guide waits on the live run, it steps aside to a corner so the run stays in view.
  const docked = paceMode === "run" && waiting && s.atStep !== undefined && !(rect && rect.width > 0);
  if (docked) style = { width: W, right: 16, bottom: 16 };

  return (
    <div className="tour" role="dialog" aria-modal="false" aria-labelledby="tour-t">
      {rect && rect.width > 0 ? (
        <div className="tour__spot" style={{ left: rect.left - pad, top: rect.top - pad, width: rect.width + pad * 2, height: rect.height + pad * 2 }} />
      ) : docked ? null : (
        <div className="tour__dim" />
      )}
      <div className={`tour__card${docked ? " tour__card--docked" : ""}`} style={style} ref={cardRef}>
        <p className="tour__n">
          {step + 1} of {steps.length}
        </p>
        <h2 id="tour-t">{s.title}</h2>
        <p>{s.body(c)}</p>
        {waiting && paceMode !== "hold" && (!ctl.steps || s.doneWhen || s.atStep === undefined) && <p className="tour__do">{s.hint?.(c)}</p>}
        {paceMode === "hold" && (
          <p className="tour__held">
            <svg viewBox="0 0 12 12" aria-hidden="true"><rect x="2.5" y="2" width="2.4" height="8" rx="0.6" /><rect x="7.1" y="2" width="2.4" height="8" rx="0.6" /></svg>{s.doneWhen ? `${s.hint?.(c) ?? "Do this to go on."} The agent waits for you.` : "The agent is paused while you read."}
          </p>
        )}
        {paceMode === "run" && waiting && ctl.steps && s.atStep !== undefined && <Waiting at={s.atStep} prog={prog} stepMs={s.stepMs} done={c.meta.status === "done"} />}
        <div className="tour__foot">
          <button type="button" className="tour__skip" onClick={ctl.end}>
            {last ? "Close" : "Skip tour"}
          </button>
          <span>
            {last && ctl.finish ? (
              ctl.finish
            ) : last ? (
              <>
                <button type="button" className="btn" onClick={() => { ctl.end(); go("import"); }}>
                  Replay a log
                </button>
                <button type="button" className="btn primary" onClick={() => { ctl.end(); go("build"); }}>
                  Build a week
                </button>
              </>
            ) : waiting ? null : (
              <button type="button" className="btn primary" onClick={next}>
                {s.next ?? "Next"}
              </button>
            )}
          </span>
        </div>
      </div>
    </div>
  );
}

export const TOUR_STEPS = STEPS.length;
