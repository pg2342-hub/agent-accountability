// Projects in the interface: the sidebar list, a project's page, all runs grouped by project, the
// picker in a run's header, and the line on start pages saying where new runs go.
import { useEffect, useState } from "react";
import { groupByProject, projectOf, runLabel, type Project } from "../shared/projects";
import type { RunSummary } from "../shared/persist";
import type { Meta } from "../shared/types";
import { useAccount } from "./account-ctx";
import { getTarget, onTarget, setTarget } from "./project-target";
import { runtime } from "./runtime";
import { go } from "./store";

// One list for every component, refreshed together after a change.
const subscribers = new Set<(p: Project[]) => void>();
let cache: Project[] = [];
export async function refreshProjects() {
  cache = await runtime.projects.list().catch(() => cache);
  for (const f of subscribers) f(cache);
}
export function useProjects(): Project[] {
  const [list, setList] = useState(cache);
  useEffect(() => {
    subscribers.add(setList);
    refreshProjects();
    const t = setInterval(refreshProjects, 4000);
    return () => {
      subscribers.delete(setList);
      clearInterval(t);
    };
  }, []);
  return list;
}
export function useRuns(): RunSummary[] {
  const [runs, setRuns] = useState<RunSummary[]>([]);
  useEffect(() => {
    const load = () => runtime.list().then(setRuns).catch(() => {});
    load();
    const t = setInterval(load, 1500);
    return () => clearInterval(t);
  }, []);
  return runs;
}
function useTarget(): string | null {
  const [t, setT] = useState(getTarget);
  useEffect(() => onTarget(() => setT(getTarget())), []);
  return t;
}

/** Admins rename and delete projects on the live version; in the demo it's all yours. */
const useCanManage = () => {
  const account = useAccount();
  return !account || account.maxRole === "approver";
};

const DOT: Record<Meta["status"], string> = { ready: "", running: "run", paused: "attn", waiting: "attn", done: "done" };
const ago = (ms: number) => {
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  if (m < 60 * 24) return `${Math.round(m / 60)} h ago`;
  return new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric" });
};

const FOLDER = "M2.5 4.5h4l1.2 1.5h5.8v6.5h-11z";

/** The sidebar section: projects with their run counts, and a way to make one. */
export function ProjectsNav({ here, onNavigate }: { here: string | null; onNavigate: () => void }) {
  const projects = useProjects();
  const runs = useRuns();
  const target = useTarget();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const add = async () => {
    if (!name.trim()) return setAdding(false);
    try {
      const p = await runtime.projects.add(name);
      setName("");
      setAdding(false);
      await refreshProjects();
      onNavigate();
      go(`p/${p.id}`);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <>
      <div className="nav__labelrow">
        <p className="nav__label">Projects</p>
        <button className="nav__add" onClick={() => setAdding(true)} aria-label="New project" title="New project">
          +
        </button>
      </div>
      <div className="nav__projects">
        {projects.map((p) => (
          <a key={p.id} href={`#/p/${p.id}`} className="nav__run" aria-current={here === p.id ? "page" : undefined} onClick={onNavigate} title={p.name}>
            <svg viewBox="0 0 16 16" aria-hidden="true" className="ico">
              <path d={FOLDER} />
            </svg>
            <span>{p.name}</span>
            <span className="nav__count">{runs.filter((r) => r.project === p.id).length || ""}</span>
            {target === p.id && <i className="nav__target" title="New runs go here" />}
          </a>
        ))}
        {adding ? (
          <form
            className="nav__newproj"
            onSubmit={(e) => {
              e.preventDefault();
              add();
            }}
          >
            <input autoFocus value={name} maxLength={60} placeholder="Project name" aria-label="Project name" onChange={(e) => setName(e.target.value)} onBlur={add} onKeyDown={(e) => e.key === "Escape" && setAdding(false)} />
          </form>
        ) : (
          !projects.length && <p className="faint small nav__empty">Group runs into projects</p>
        )}
        {error && <p className="error small">{error}</p>}
      </div>
    </>
  );
}

function RunRow({ r, projects }: { r: RunSummary; projects: Project[] }) {
  return (
    <li className="runrow">
      <i className={`sdot ${DOT[r.status]}`} aria-label={r.status} />
      <a href={`#/s/${r.id}`} className="runrow__title">
        {runLabel(r.title)}
      </a>
      <span className="faint small">{ago(r.updated)}</span>
      <MoveSelect runId={r.id} project={r.project} projects={projects} />
    </li>
  );
}

function MoveSelect({ runId, project, projects, label = "Move to project" }: { runId: string; project?: string; projects: Project[]; label?: string }) {
  const current = projectOf(projects, project)?.id ?? "";
  if (!projects.length) return null;
  return (
    <select
      className="moveselect"
      aria-label={label}
      value={current}
      onChange={async (e) => {
        await runtime.projects.move(runId, e.target.value || null).catch(() => {});
        refreshProjects();
      }}
    >
      <option value="">No project</option>
      {projects.map((p) => (
        <option key={p.id} value={p.id}>
          {p.name}
        </option>
      ))}
    </select>
  );
}

/** In a run's header: which project it's in, and moving it. */
export function RunProject({ runId, project }: { runId: string; project?: string }) {
  const projects = useProjects();
  if (!projects.length) return null;
  return <MoveSelect runId={runId} project={project} projects={projects} label="Project" />;
}

export function ProjectPage({ id }: { id: string }) {
  const projects = useProjects();
  const runs = useRuns();
  const target = useTarget();
  const canManage = useCanManage();
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState("");
  const p = projectOf(projects, id);
  if (!p)
    return (
      <section className="card narrow">
        <h1>No such project</h1>
        <p className="muted">It may have been deleted. Its runs are still under All runs.</p>
        <a className="btn" href="#/runs">
          All runs
        </a>
      </section>
    );
  const mine = runs.filter((r) => r.project === p.id);
  const act = async (f: () => Promise<void>) => {
    setError("");
    try {
      await f();
      await refreshProjects();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <div className="page">
      <div className="head">
        <div>
          <p className="room__label">Project</p>
          {renaming ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                act(() => runtime.projects.rename(p.id, name)).then(() => setRenaming(false));
              }}
            >
              <input autoFocus value={name} maxLength={60} onChange={(e) => setName(e.target.value)} aria-label="Project name" className="titleinput" />
            </form>
          ) : (
            <h1>{p.name}</h1>
          )}
          <p className="faint small">
            Made by {p.by}, {new Date(p.created).toLocaleDateString("en-US", { month: "short", day: "numeric" })} · {mine.length} run{mine.length === 1 ? "" : "s"}
          </p>
        </div>
        <div className="row">
          {target === p.id ? (
            <button className="btn" onClick={() => setTarget(null)}>
              Stop adding runs here
            </button>
          ) : (
            <button
              className="btn primary"
              onClick={() => {
                setTarget(p.id);
                go("");
              }}
            >
              New run here
            </button>
          )}
          {canManage && !renaming && (
            <button
              className="btn"
              onClick={() => {
                setName(p.name);
                setRenaming(true);
              }}
            >
              Rename
            </button>
          )}
          {canManage && (
            <button className="btn" onClick={() => setConfirmDelete(true)}>
              Delete
            </button>
          )}
        </div>
      </div>
      {confirmDelete && (
        <section className="card confirm">
          <p>
            Delete <b>{p.name}</b>? Its {mine.length} run{mine.length === 1 ? "" : "s"} stay, without a project.
          </p>
          <div className="row">
            <button className="btn" onClick={() => setConfirmDelete(false)}>
              Keep it
            </button>
            <button
              className="btn primary"
              onClick={() =>
                act(async () => {
                  await runtime.projects.remove(p.id);
                  if (getTarget() === p.id) setTarget(null);
                  go("runs");
                })
              }
            >
              Delete project
            </button>
          </div>
        </section>
      )}
      {error && <p className="error">{error}</p>}
      {mine.length ? (
        <ul className="runlist card">
          {mine.map((r) => (
            <RunRow key={r.id} r={r} projects={projects} />
          ))}
        </ul>
      ) : (
        <section className="card">
          <h2>No runs here yet</h2>
          <p className="muted">
            Choose <b>New run here</b> and start one, or move a run in from its header or from All runs.
          </p>
        </section>
      )}
    </div>
  );
}

export function AllRuns() {
  const projects = useProjects();
  const runs = useRuns();
  const groups = groupByProject(projects, runs).filter((g) => g.runs.length || g.project);
  return (
    <div className="page">
      <div className="head">
        <div>
          <h1>All runs</h1>
          <p className="lead">
            {runtime.mode === "local" ? "Every run saved in this browser" : "Every run your team has saved"}, grouped by project. The guided tour isn&rsquo;t
            saved.
          </p>
        </div>
      </div>
      {!runs.length && (
        <section className="card">
          <h2>No runs yet</h2>
          <p className="muted">Start one from New run or Recorded runs, and it shows up here.</p>
        </section>
      )}
      {runs.length > 0 &&
        groups.map((g) => (
          <section key={g.project?.id ?? "none"} className="rungroup">
            <h2>{g.project ? <a href={`#/p/${g.project.id}`}>{g.project.name}</a> : "Not in a project"}</h2>
            {g.runs.length ? (
              <ul className="runlist card">
                {g.runs.map((r) => (
                  <RunRow key={r.id} r={r} projects={projects} />
                ))}
              </ul>
            ) : (
              <p className="faint small">No runs yet.</p>
            )}
          </section>
        ))}
    </div>
  );
}

/** On start pages: where a new run will be filed. */
export function TargetLine() {
  const projects = useProjects();
  const target = useTarget();
  const p = projectOf(projects, target);
  if (!p) return null;
  return (
    <p className="targetline small">
      New runs go into <a href={`#/p/${p.id}`}>{p.name}</a> ·{" "}
      <button className="link small" onClick={() => setTarget(null)}>
        Don&rsquo;t file them
      </button>
    </p>
  );
}
