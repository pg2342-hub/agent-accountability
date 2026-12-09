// Scenarios in the interface: the collections page, one collection (the link to send someone),
// starting a scenario with its guide or on your own, and turning a written guide into tour steps.
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import book from "../scenarios/scenarios.json";
import type { AgentLog } from "../shared/agents/steps";
import type { RunSpec } from "../shared/runs";
import { anyMatch, fill, type Collection, type Match, type Scenario, type ScenarioBook, type StepSpec } from "../shared/scenarios";
import { TargetLine } from "./projects";
import { runtime } from "./runtime";
import { go, myName } from "./store";
import type { Step } from "./tour";

export const BOOK = book as ScenarioBook;
// Saved agent logs that scenarios replay (scenarios/logs/*.json), by file name.
const LOGS: Record<string, AgentLog> = Object.fromEntries(
  Object.entries(import.meta.glob("../scenarios/logs/*.json", { eager: true, import: "default" })).map(([path, log]) => [path.split("/").pop()!.replace(/\.json$/, ""), log as AgentLog]),
);
export const scenarioById = (id: string) => BOOK.scenarios.find((s) => s.id === id);
const collectionById = (id: string) => BOOK.collections.find((c) => c.id === id);

/** **bold** in written text. */
function rich(t: string): ReactNode {
  return t.split(/(\*\*[^*]+\*\*)/).map((part, i) => (part.startsWith("**") && part.endsWith("**") ? <b key={i}>{part.slice(2, -2)}</b> : <Fragment key={i}>{part}</Fragment>));
}

/** A written guide as tour steps. */
/** The step of a replayed log where a guide step's moment happens, so the guide can say how far off it is. */
function stepOf(m: Match | undefined, log: AgentLog | undefined): number | undefined {
  if (!m || !log || m.by === "me") return undefined;
  const kinds = [m.kind ?? []].flat();
  if (kinds.includes("gate.withdrawn")) {
    const i = log.steps.findIndex((s) => s.amends);
    return i < 0 ? undefined : i + 1;
  }
  if (!m.text || !kinds.some((k) => k === "agent.action" || k === "gate.requested")) return undefined;
  const re = new RegExp(m.text, "i");
  const i = log.steps.findIndex((s, j) => (kinds.includes("agent.action") && re.test(`Step ${j + 1}: ${s.text}`)) || (kinds.includes("gate.requested") && re.test(`Step ${j + 1}: ${s.summary ?? s.text}`)));
  return i < 0 ? undefined : i + 1;
}

export function guideSteps(spec: StepSpec[], sc?: Scenario): Step[] {
  const log = sc?.log ? LOGS[sc.log] : undefined;
  const stepMs = sc?.stepMs ?? 1800;
  return spec.map((g) => ({
    ...(() => {
      const at = stepOf(g.wait, log); // only a "wait": an "until" step is usually the visitor's to finish
      return at !== undefined ? { atStep: at, stepMs } : {};
    })(),
    target: g.target,
    title: g.title,
    body: (c) => rich(fill(g.body, c)),
    ...(g.until ? { doneWhen: (c) => anyMatch(g.until!, c.events, c), byMe: g.until.by === "me", needsRequest: [g.until.kind ?? []].flat().some((k) => k === "gate.approved" || k === "gate.denied") } : {}),
    ...(g.wait ? { waitFor: (c) => anyMatch(g.wait!, c.events, c) } : {}),
    ...(g.hint ? { hint: (c) => fill(g.hint!, c) } : {}),
    ...(g.prefill || g.open || g.handoff
      ? {
          onEnter: (c, a) => {
            if (g.prefill) a.prefill(fill(g.prefill, c));
            if (g.handoff) a.prefillHandoff(fill(g.handoff.to, c), fill(g.handoff.note, c));
            if (g.open === "room") a.openRoom();
            else if (g.open) a.openTab(g.open);
          },
        }
      : {}),
    ...(g.next ? { next: g.next } : {}),
  }));
}

/** The run a scenario starts: a recorded week, or a saved agent log. */
export function scenarioSpec(s: Scenario, guided: boolean): RunSpec {
  const scenario = { teammates: s.teammates, script: s.script, hold: guided && Array.isArray(s.guide), ...(s.youRole ? { youRole: s.youRole } : {}) };
  const stepMs = s.stepMs ?? (guided ? 1800 : 1500);
  if (s.log) {
    const log = LOGS[s.log];
    if (!log) throw new Error(`The log ${s.log} for this scenario is missing.`);
    return { kind: "log", log, you: myName(), stepMs, scenario };
  }
  return { kind: "recorded", caseId: s.caseId!, you: myName(), stepMs, scenario };
}

/** #/x/<id> (guided) and #/x/<id>/own: makes the run and opens it. */
export function ScenarioStart({ id, own, onGuided }: { id: string; own: boolean; onGuided: (runId: string, s: Scenario) => void }) {
  const s = scenarioById(id);
  const made = useRef(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!s || made.current) return;
    made.current = true;
    const guided = !own && !!s.guide;
    const create =
      guided && s.guide === "handoff"
        ? runtime.create({ kind: "tour", you: myName() })
        : Promise.resolve()
            .then(() => scenarioSpec(s, guided))
            .then((spec) => runtime.create(spec));
    create
      .then((runId) => {
        if (guided) onGuided(runId, s);
        go(`s/${runId}`);
      })
      .catch((e: Error) => setError(e.message));
  }, [id, own]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!s)
    return (
      <section className="card narrow">
        <h1>No such scenario</h1>
        <p className="muted">The link may be out of date.</p>
        <a className="btn" href="#/scenarios">
          See all scenarios
        </a>
      </section>
    );
  return error ? <p className="error">{error}</p> : <p className="muted">Setting up {s.title}…</p>;
}

function ScenarioCard({ s }: { s: Scenario }) {
  return (
    <li className="card scenario">
      <div className="row spread">
        <h3>{s.title}</h3>
        <span className="faint small mono">
          {s.caseId ?? "real agent run"}
          {s.minutes ? ` · ${s.minutes} min` : ""}
        </span>
      </div>
      <p className="muted">{s.summary}</p>
      {s.tryThis?.length ? (
        <ul className="trythis">
          {s.tryThis.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      ) : null}
      <div className="row">
        {s.guide ? (
          <>
            <a className="btn primary small" href={`#/x/${s.id}`}>
              Start with a guide
            </a>
            <a className="btn small" href={`#/x/${s.id}/own`}>
              On your own
            </a>
          </>
        ) : (
          <a className="btn primary small" href={`#/x/${s.id}/own`}>
            Start
          </a>
        )}
      </div>
    </li>
  );
}

function CollectionSection({ c, link }: { c: Collection; link?: boolean }) {
  const list = c.scenarios.map(scenarioById).filter((s): s is Scenario => !!s);
  return (
    <section className="collection">
      <div className="collection__head">
        <h2>{link ? <a href={`#/c/${c.id}`}>{c.title}</a> : c.title}</h2>
        <p className="muted">{c.blurb}</p>
      </div>
      <ul className="scenarios">
        {list.map((s) => (
          <ScenarioCard key={s.id} s={s} />
        ))}
      </ul>
    </section>
  );
}

export function ScenariosPage() {
  return (
    <div className="page">
      <div className="head">
        <div>
          <h1>Scenarios</h1>
          <p className="lead">
            Ready-made weeks of bill payments, each with a problem in it. Start one with a short guide, or on your own. The agent replays a plan Claude wrote
            for that week, so you can see what it caught and what it missed.
          </p>
          <TargetLine />
        </div>
      </div>
      {BOOK.collections.map((c) => (
        <CollectionSection key={c.id} c={c} link />
      ))}
      <p className="muted small">
        Or pick from <a href="#/recorded">all 30 recorded weeks</a>.
      </p>
    </div>
  );
}

/** One collection on its own page: the link to send someone. */
export function CollectionPage({ id }: { id: string }) {
  const c = collectionById(id);
  const [copied, setCopied] = useState(false);
  if (!c)
    return (
      <section className="card narrow">
        <h1>No such collection</h1>
        <a className="btn" href="#/scenarios">
          See all scenarios
        </a>
      </section>
    );
  return (
    <div className="page">
      <div className="crumb">
        <a href="#/scenarios">Scenarios</a> / {c.title}
      </div>
      <div className="head">
        <div>
          <h1>{c.title}</h1>
          <p className="lead">{c.blurb}</p>
          <TargetLine />
        </div>
        <button
          className="btn small"
          onClick={() =>
            navigator.clipboard?.writeText(location.href).then(
              () => {
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              },
              () => {},
            )
          }
        >
          {copied ? "Link copied" : "Copy link"}
        </button>
      </div>
      <ul className="scenarios">
        {c.scenarios
          .map(scenarioById)
          .filter((s): s is Scenario => !!s)
          .map((s) => (
            <ScenarioCard key={s.id} s={s} />
          ))}
      </ul>
    </div>
  );
}

/** The last step of a scenario's guide: carry on alone, or pick another. */
export function finishFor(s: Scenario, end: () => void): ReactNode {
  return (
    <>
      <button
        type="button"
        className="btn"
        onClick={() => {
          end();
          go("scenarios");
        }}
      >
        More scenarios
      </button>
      <button
        type="button"
        className="btn primary"
        onClick={() => {
          end();
          go(`x/${s.id}/own`);
        }}
      >
        Try it yourself
      </button>
    </>
  );
}
