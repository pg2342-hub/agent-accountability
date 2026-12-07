// The left rail: start something, see your runs, and the small settings.
import { useEffect, useState, type ReactNode } from "react";
import type { Meta } from "../shared/types";
import { useAccount } from "./account-ctx";
import { runLabel } from "../shared/projects";
import { ProjectsNav } from "./projects";
import { runtime } from "./runtime";
import { myName, setMyName, store } from "./store";

const Icon = ({ d }: { d: string }) => (
  <svg viewBox="0 0 16 16" aria-hidden="true" className="ico">
    <path d={d} />
  </svg>
);
const ICONS = {
  plus: "M8 3v10M3 8h10",
  tour: "M3 3.5h10v7H7l-3 2.5v-2.5H3z",
  rec: "M3 4h10M3 8h10M3 12h6",
  week: "M3 4.5h10v8H3zM3 7.5h10M6 3v3M10 3v3",
  log: "M4 3h6l2 2v8H4zM6 7h4M6 10h4",
  rules: "M4 3.5h8v9H4zM6 6.5h4M6 9.5h2.5",
  team: "M5.5 7a2 2 0 1 0 0-4 2 2 0 0 0 0 4M2.5 12.5c0-1.7 1.3-3 3-3s3 1.3 3 3M11 7a1.6 1.6 0 1 0 0-3.2M10.5 9.6c1.6.1 3 1.3 3 2.9",
};

/** Baton's mark: a relay baton that has swung down from the top right, with three tapered trails
 *  around its handle. Static by default; with swing, it plays the swing once (and again on hover in the sidebar).
 *  Drawn in outline, to match the interface's hairlines. A placeholder until a final mark. */
export function Brand({ swing = false, size = 18 }: { swing?: boolean; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className={`brandmark ${swing ? "swing" : ""}`}>
      <g fill="none" stroke="var(--accent)" strokeWidth="1.4" strokeLinecap="round" vectorEffect="non-scaling-stroke">
        <path className="bm-trail t0" d="M8.23 -0.98A16.3 16.3 0 0 1 21.02 11.91" opacity="0.95" />
        <path className="bm-trail t1" d="M8.72 3.03A12.55 12.55 0 0 1 17.42 12.78" opacity="0.6" />
        <path className="bm-trail t2" d="M8.43 6.92A8.85 8.85 0 0 1 13.82 13.64" opacity="0.32" />
      </g>
      <g className="bm-rod">
        <rect x="2.5" y="13.75" width="19" height="4.5" rx="1.2" fill="none" stroke="var(--accent)" strokeWidth="1.4" vectorEffect="non-scaling-stroke" />
        <path d="M6.1 13.75v4.5" fill="none" stroke="var(--accent)" strokeWidth="1.4" vectorEffect="non-scaling-stroke" />
      </g>
    </svg>
  );
}

function Item({ href, icon, children, here }: { href: string; icon: keyof typeof ICONS; children: ReactNode; here: boolean }) {
  return (
    <a className="nav__item" href={href} aria-current={here ? "page" : undefined}>
      <Icon d={ICONS[icon]} />
      <span>{children}</span>
    </a>
  );
}

const DOT: Record<Meta["status"], string> = { ready: "", running: "run", paused: "attn", waiting: "attn", done: "done" };

const RECENT = 8;

export function Sidebar({ page, runId, projectId = null, open, onClose }: { page: string; runId: string | null; projectId?: string | null; open: boolean; onClose: () => void }) {
  const account = useAccount();
  const [runs, setRuns] = useState<Meta[]>([]);
  const [name, setName] = useState(myName);
  const [about, setAbout] = useState(false);
  useEffect(() => {
    const load = () => runtime.list().then(setRuns).catch(() => {});
    load();
    const t = setInterval(load, 1500);
    return () => clearInterval(t);
  }, []);

  return (
    <nav className={`nav ${open ? "open" : ""}`} aria-label="Main">
      <div className="nav__top">
        <a className="brand" href="#/" onClick={onClose}>
          <Brand />
          Baton
        </a>
        <button className="nav__close" onClick={onClose} aria-label="Close menu">
          ×
        </button>
      </div>
      <div className="nav__group" onClick={onClose}>
        <Item href="#/" icon="plus" here={page === ""}>
          New run
        </Item>
        <Item href="#/tour" icon="tour" here={page === "tour"}>
          Take the tour
        </Item>
        <Item href="#/scenarios" icon="rec" here={["scenarios", "c", "x", "recorded"].includes(page)}>
          Scenarios
        </Item>
        <Item href="#/build" icon="week" here={page === "build"}>
          Build a week
        </Item>
        <Item href="#/import" icon="log" here={page === "import"}>
          Replay a log
        </Item>
        <Item href="#/rules" icon="rules" here={page === "rules"}>
          Rules
        </Item>
        {account && (
          <Item href="#/team" icon="team" here={page === "team"}>
            Team
          </Item>
        )}
      </div>

      <ProjectsNav here={page === "p" ? projectId : null} onNavigate={onClose} />

      <div className="nav__labelrow">
        <p className="nav__label">Recent</p>
        {runs.length > 0 && (
          <a className="nav__all" href="#/runs" onClick={onClose} aria-current={page === "runs" ? "page" : undefined}>
            All runs
          </a>
        )}
      </div>
      <div className="nav__recent" onClick={onClose}>
        {runs.length === 0 ? (
          <p className="faint small nav__empty">No runs yet</p>
        ) : (
          runs.slice(0, RECENT).map((r) => (
            <a key={r.id} href={`#/s/${r.id}`} className="nav__run" aria-current={r.id === runId ? "page" : undefined} title={r.title}>
              <i className={`sdot ${DOT[r.status]}`} aria-label={r.status} />
              <span>{runLabel(r.title)}</span>
            </a>
          ))
        )}
      </div>

      <div className="nav__foot">
        {about && (
          <div className="nav__about">
            The brand-weeks are synthetic: fictional brands, vendors, bills and notes written for{" "}
            <a href="https://github.com/pg2342-hub/weekly-cash-run">weekly-cash-run</a>. Their plans were written by Claude (claude-opus-5-5) once and are
            replayed here, so nothing calls a model. Teammates marked simulated are scripted.{" "}
            {runtime.mode === "local"
              ? "What you enter stays in this browser: runs and rules are saved here, and nowhere else."
              : "Runs, rules and agent keys are saved for your team. A run that's going when Baton restarts stops there, and its log says so."}
          </div>
        )}
        <button className="nav__item" onClick={() => setAbout(!about)} aria-expanded={about}>
          <Icon d="M8 7v4M8 5h.01M2.5 8a5.5 5.5 0 1 0 11 0 5.5 5.5 0 0 0-11 0" />
          <span>About the data</span>
        </button>
        {account ? (
          <account.UserMenu />
        ) : (
          <label className="nav__name">
            <span className="faint small">Your name</span>
            <input
              value={name}
              maxLength={40}
              onChange={(e) => {
                setName(e.target.value);
                setMyName(e.target.value || "Priya");
              }}
            />
          </label>
        )}
        <ThemeSwitch />
      </div>
    </nav>
  );
}

export function ThemeSwitch() {
  const [theme, setTheme] = useState<string>(() => store.get("aa.theme") ?? "system");
  useEffect(() => {
    // Always write the resolved theme, so the affectUI components (which read data-theme) follow it too.
    const mq = matchMedia("(prefers-color-scheme: dark)");
    const apply = () => document.documentElement.setAttribute("data-theme", theme === "system" ? (mq.matches ? "dark" : "light") : theme);
    apply();
    store.set("aa.theme", theme);
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, [theme]);
  return (
    <div className="seg small" role="radiogroup" aria-label="Theme">
      {["light", "system", "dark"].map((t) => (
        <button key={t} role="radio" aria-checked={theme === t} aria-pressed={theme === t} onClick={() => setTheme(t)}>
          {t[0].toUpperCase() + t.slice(1)}
        </button>
      ))}
    </div>
  );
}
