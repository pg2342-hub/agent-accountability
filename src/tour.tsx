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
}

interface Ctx {
  meta: Meta;
  events: Ev[];
  me: string;
  teammate: string;
}
interface Step {
  target?: string; // data-tour value to point at; none = a centred card
  title: string;
  body: (c: Ctx) => ReactNode;
  doneWhen?: (c: Ctx) => boolean; // the visitor's action finishes the step
  waitFor?: (c: Ctx) => boolean; // something else must happen first, then Next appears
  hint?: (c: Ctx) => string;
  onEnter?: (c: Ctx, p: { prefill: (t: string) => void; prefillHandoff: (to: string, note: string) => void }) => void;
  next?: string; // label for the Next button
}

const has = (c: Ctx, f: (e: Ev) => boolean) => c.events.some(f);
const done = (c: Ctx) => c.meta.status === "done";
const steeredHold = (c: Ctx) => has(c, (e) => e.kind === "human.steer" && new RegExp(`^hold\\s+${TOUR_BILL}\\b`, "i").test(e.text));
const holdApplied = (c: Ctx) => has(c, (e) => e.kind === "steer.applied" && e.data?.bill_id === TOUR_BILL && e.data?.action === "hold");

const STEPS: Step[] = [
  {
    title: "Run a week of bill payments as a team",
    body: (c) => (
      <>
        An agent drafts which of a furniture brand&rsquo;s bills to pay this week, replaying a plan <b>Claude</b> wrote. You are <b>{c.me}</b>, the finance
        lead: you hold the baton, so only you can steer, and you approve payments. <b>{c.teammate}</b>, a teammate, is here too. About two minutes.
      </>
    ),
    next: "Start the run",
  },
  {
    target: "timeline",
    title: "One shared log",
    body: () => <>The agent works one bill per step. Everyone in the run sees this same log as it happens, and nothing in it is ever edited.</>,
  },
  {
    target: "presence",
    title: "Someone knows what the agent can't",
    body: (c) => <>{c.teammate} has been on the phone with a vendor. Watch the log for his comment, and read it when it lands.</>,
    waitFor: (c) => has(c, (e) => e.kind === "human.comment" && e.author === c.teammate),
    hint: (c) => `Waiting for ${c.teammate}'s comment`,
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
    title: "Steer the agent",
    body: () => (
      <>
        Tell the agent to hold the bill. The steer box is filled in for you: <span className="mono">hold {TOUR_BILL} fraud suspected</span>. Only the baton
        holder can steer, and that is you.
      </>
    ),
    onEnter: (_c, p) => p.prefill(`hold ${TOUR_BILL} fraud suspected`),
    doneWhen: (c) => steeredHold(c) || done(c),
    hint: () => "Press Send",
  },
  {
    target: "resume",
    title: "It lands between steps",
    body: () => <>Your steer is queued. The agent picks it up at its next step, never in the middle of one. Resume the run.</>,
    doneWhen: (c) => holdApplied(c) || done(c),
    hint: () => "Click Resume",
  },
  {
    target: "decisions",
    title: "Credited to you",
    body: () => (
      <>
        The agent changed {TOUR_BILL} to hold and credited it to you. In the log, its change says <span className="mono">caused by #</span> and the number of your
        steer: every change points back to who asked for it.
      </>
    ),
  },
  {
    target: "handoff",
    title: "Hand it off",
    body: (c) => (
      <>
        You&rsquo;re leaving for the day. Give {c.teammate} the baton with a note on what&rsquo;s open. He can steer from here; you still approve payments.
      </>
    ),
    onEnter: (c, p) => p.prefillHandoff(c.teammate, `${TOUR_BILL} is on hold until you verify Brightwave. Everything else follows the plan.`),
    doneWhen: (c) => has(c, (e) => e.kind === "baton.handed") || done(c),
    hint: () => "Click Hand off baton",
  },
  {
    target: "chart",
    title: "Watch the forecast move",
    body: (c) => (
      <>
        {c.teammate} is trimming the reserve sweep. This line is projected operating cash for the next four weeks under the plan as it stands; the dashed line
        is the floor. It redraws with every change.
      </>
    ),
    waitFor: (c) => has(c, (e) => e.kind === "steer.applied" && e.data?.sweep !== undefined) || done(c),
    hint: (c) => `Waiting for ${c.teammate}'s steer`,
  },
  {
    target: "approvals",
    title: "Money waits for an approver",
    body: () => (
      <>
        Only approvers can release money, with or without the baton. Approve or deny each request; a denial needs a reason. If someone changes the plan
        while a request is open, it is withdrawn and asked again.
      </>
    ),
    doneWhen: done,
    hint: () => "Decide each request until the run is done",
  },
  {
    target: "decisions",
    title: "The record",
    body: () => <>Who changed what, who approved what, and who held the baton when. Anyone can audit the run afterward, without asking around.</>,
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

function rectOf(target?: string) {
  if (!target) return null;
  const el = document.querySelector(`[data-tour="${target}"]`);
  return el ? el.getBoundingClientRect() : null;
}

export function Tour({
  ctl,
  meta,
  events,
  me,
  prefill,
  prefillHandoff,
}: {
  ctl: TourCtl;
  meta: Meta;
  events: Ev[];
  me: { name: string };
  prefill: (t: string) => void;
  prefillHandoff: (to: string, note: string) => void;
}) {
  const { step, setStep } = ctl;
  const s = STEPS[step];
  const teammate = meta.participants.find((p) => p.simulated)?.name ?? "Marco";
  const c: Ctx = { meta, events, me: me.name, teammate };
  const [rect, setRect] = useState<DOMRect | null>(null);

  // run a step's setup once when it opens
  const entered = useRef(-1);
  useEffect(() => {
    if (!s?.onEnter || entered.current === step) return;
    entered.current = step;
    s.onEnter(c, { prefill, prefillHandoff });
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
    const tick = () => {
      const r = rectOf(s.target);
      if (r && !scrolled) {
        scrolled = true;
        if (r.top < 60 || r.bottom > innerHeight - 40) document.querySelector(`[data-tour="${s.target}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" });
      }
      setRect((old) => (old && r && old.x === r.x && old.y === r.y && old.width === r.width && old.height === r.height ? old : r));
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [step]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && ctl.end();
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  });

  if (!s) return null;
  const last = step === STEPS.length - 1;
  const next = () => {
    if (step === 0) ctl.start();
    if (last) ctl.end();
    else setStep(step + 1);
  };

  // card position: beside the target if there is room, else above or below it, else centred
  const pad = 8;
  const W = Math.min(340, innerWidth - 32);
  let style: React.CSSProperties = { width: W, left: "50%", top: "50%", transform: "translate(-50%, -50%)" };
  if (rect && rect.width > 0) {
    const below = rect.bottom + 14;
    const above = rect.top - 14;
    const left = Math.min(Math.max(16, rect.left), innerWidth - W - 16);
    if (innerHeight - below > 230) style = { width: W, left, top: below };
    else if (above > 230) style = { width: W, left, bottom: innerHeight - above };
    else {
      const top = Math.max(16, Math.min(Math.max(rect.top, 16), innerHeight - 300));
      if (rect.left - W - 14 >= 16) style = { width: W, left: rect.left - W - 14, top };
      else if (innerWidth - rect.right - 14 >= W + 16) style = { width: W, left: rect.right + 14, top };
      else style = { width: W, right: 16, bottom: 16 };
    }
  }
  const waiting = !!s.doneWhen || (!!s.waitFor && !s.waitFor(c));

  return (
    <div className="tour" role="dialog" aria-modal="false" aria-labelledby="tour-t">
      {rect && rect.width > 0 ? (
        <div className="tour__spot" style={{ left: rect.left - pad, top: rect.top - pad, width: rect.width + pad * 2, height: rect.height + pad * 2 }} />
      ) : (
        <div className="tour__dim" />
      )}
      <div className="tour__card" style={style}>
        <p className="tour__n">
          {step + 1} of {STEPS.length}
        </p>
        <h2 id="tour-t">{s.title}</h2>
        <p>{s.body(c)}</p>
        {waiting && <p className="tour__do">{s.hint?.(c)}</p>}
        <div className="tour__foot">
          <button type="button" className="tour__skip" onClick={ctl.end}>
            {last ? "Close" : "Skip tour"}
          </button>
          <span>
            {last ? (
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
