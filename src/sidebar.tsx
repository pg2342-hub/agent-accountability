// The left rail: start something, see your runs, and the small settings.
import { useEffect, useState, type ReactNode } from "react";
import type { Meta } from "../shared/types";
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
};

/** Baton's mark: a relay baton that has swung down from the top right, with three tapered trails
 *  around its handle. Static by default; with swing, it plays the swing once (and again on hover in the sidebar).
 *  A placeholder until a final mark. */
export function Brand({ swing = false, size = 18 }: { swing?: boolean; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className={`brandmark ${swing ? "swing" : ""}`}>
      <g fill="var(--accent)">
        <path className="bm-trail t0" d="M8.23 -0.98 L9.15 -0.72 L10.06 -0.42 L10.94 -0.06 L11.81 0.34 L12.65 0.79 L13.47 1.28 L14.26 1.82 L15.01 2.40 L15.74 3.02 L16.43 3.68 L17.08 4.38 L17.70 5.11 L18.27 5.87 L18.80 6.66 L19.29 7.48 L19.73 8.33 L20.12 9.20 L20.47 10.09 L20.77 10.99 L21.02 11.91 L19.17 12.36 L19.09 11.49 L18.96 10.63 L18.77 9.77 L18.53 8.91 L18.24 8.07 L17.89 7.23 L17.49 6.42 L17.04 5.63 L16.54 4.86 L15.98 4.12 L15.38 3.41 L14.74 2.74 L14.05 2.11 L13.32 1.51 L12.55 0.97 L11.74 0.47 L10.91 0.02 L10.04 -0.37 L9.15 -0.71 L8.23 -0.98Z" opacity="0.95" />
        <path className="bm-trail t1" d="M8.72 3.03 L9.35 3.28 L9.97 3.56 L10.58 3.87 L11.17 4.21 L11.74 4.58 L12.30 4.97 L12.83 5.39 L13.34 5.84 L13.83 6.31 L14.30 6.81 L14.74 7.33 L15.15 7.87 L15.54 8.43 L15.90 9.01 L16.23 9.60 L16.53 10.21 L16.80 10.84 L17.04 11.47 L17.24 12.12 L17.42 12.78 L15.96 13.13 L15.92 12.51 L15.84 11.89 L15.72 11.27 L15.57 10.65 L15.39 10.04 L15.17 9.44 L14.91 8.84 L14.62 8.26 L14.29 7.69 L13.93 7.14 L13.53 6.61 L13.11 6.10 L12.65 5.61 L12.16 5.15 L11.65 4.71 L11.11 4.31 L10.55 3.93 L9.96 3.59 L9.35 3.29 L8.72 3.03Z" opacity="0.6" />
        <path className="bm-trail t2" d="M8.43 6.92 L8.82 7.13 L9.21 7.35 L9.59 7.59 L9.95 7.84 L10.30 8.11 L10.65 8.39 L10.97 8.69 L11.29 9.01 L11.59 9.34 L11.88 9.68 L12.15 10.03 L12.40 10.40 L12.64 10.77 L12.86 11.16 L13.07 11.55 L13.26 11.96 L13.42 12.37 L13.58 12.79 L13.71 13.21 L13.82 13.64 L12.70 13.91 L12.69 13.50 L12.65 13.10 L12.60 12.69 L12.52 12.28 L12.42 11.87 L12.29 11.47 L12.15 11.07 L11.98 10.68 L11.79 10.29 L11.58 9.92 L11.35 9.55 L11.10 9.19 L10.83 8.85 L10.54 8.52 L10.23 8.21 L9.90 7.91 L9.56 7.63 L9.19 7.37 L8.82 7.13 L8.43 6.92Z" opacity="0.32" />
      </g>
      <g className="bm-rod">
        <rect x="2.5" y="13.75" width="19" height="4.5" rx="1.2" fill="var(--accent)" />
        <rect x="5.2" y="13.75" width="1.8" height="4.5" fill="var(--fg)" opacity=".55" />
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

export function Sidebar({ page, runId, open, onClose }: { page: string; runId: string | null; open: boolean; onClose: () => void }) {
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
        <Item href="#/recorded" icon="rec" here={page === "recorded"}>
          Recorded runs
        </Item>
        <Item href="#/build" icon="week" here={page === "build"}>
          Build a week
        </Item>
        <Item href="#/import" icon="log" here={page === "import"}>
          Replay a log
        </Item>
      </div>

      <p className="nav__label">Recent</p>
      <div className="nav__recent" onClick={onClose}>
        {runs.length === 0 ? (
          <p className="faint small nav__empty">No runs yet</p>
        ) : (
          runs.map((r) => (
            <a key={r.id} href={`#/s/${r.id}`} className="nav__run" aria-current={r.id === runId ? "page" : undefined} title={r.title}>
              <i className={`sdot ${DOT[r.status]}`} aria-label={r.status} />
              <span>{r.title.replace(/^Weekly cash run: /, "")}</span>
            </a>
          ))
        )}
      </div>

      <div className="nav__foot">
        {about && (
          <div className="nav__about">
            The brand-weeks are synthetic: fictional brands, vendors, bills and notes written for{" "}
            <a href="https://github.com/pg2342-hub/weekly-cash-run">weekly-cash-run</a>. Their plans were written by Claude (claude-opus-5-5) once and are
            replayed here, so nothing calls a model. Teammates marked simulated are scripted. What you enter stays in this tab.
          </div>
        )}
        <button className="nav__item" onClick={() => setAbout(!about)} aria-expanded={about}>
          <Icon d="M8 7v4M8 5h.01M2.5 8a5.5 5.5 0 1 0 11 0 5.5 5.5 0 0 0-11 0" />
          <span>About the data</span>
        </button>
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
