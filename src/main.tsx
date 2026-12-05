import { StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Build } from "./build";
import { Home } from "./home";
import { ImportLog } from "./import";
import { runtime } from "./runtime";
import { Join, SessionView, type Identity } from "./session-view";
import { go, myName, store } from "./store";
import type { TourCtl } from "./tour";
import "./styles.css";

function useHash(): string {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const on = () => {
      setHash(location.hash);
      scrollTo(0, 0);
    };
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);
  return hash;
}

interface TourState {
  runId: string;
  step: number;
}

function SessionRoute({ id, tour }: { id: string; tour?: TourCtl }) {
  const saved = store.get(`aa.me.${id}`);
  const [me, setMe] = useState<Identity | null>(() =>
    saved ? (JSON.parse(saved) as Identity) : runtime.mode === "local" ? { name: myName(), role: "approver" } : null,
  );
  const choose = (m: Identity) => {
    store.set(`aa.me.${id}`, JSON.stringify(m));
    setMe(m);
  };
  if (!me) return <Join id={id} onJoin={choose} />;
  return <SessionView key={id + me.name} id={id} me={me} onSwitch={choose} tour={tour} />;
}

/** Creates the tour's run and opens it. */
function TourStart({ onReady }: { onReady: (id: string) => void }) {
  const made = useRef(false);
  useEffect(() => {
    if (made.current) return;
    made.current = true;
    runtime.create({ kind: "tour", you: myName() }).then((id) => {
      onReady(id);
      go(`s/${id}`);
    });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return <p className="muted">Setting up the tour…</p>;
}

function App() {
  const hash = useHash();
  const [tour, setTour] = useState<TourState | null>(null);
  const m = /^#\/s\/([\w-]+)/.exec(hash);
  const page = hash.replace(/^#\/?/, "").split("/")[0];

  const ctl: TourCtl | undefined =
    tour && m && m[1] === tour.runId
      ? {
          step: tour.step,
          setStep: (n) => setTour((t) => (t ? { ...t, step: n } : t)),
          start: () => runtime.start(tour.runId),
          end: () => {
            runtime.start(tour.runId); // a skipped tour still lets the run play
            setTour(null);
          },
        }
      : undefined;

  let body;
  if (m) body = <SessionRoute key={m[1]} id={m[1]} tour={ctl} />;
  else if (page === "tour") body = <TourStart onReady={(id) => setTour({ runId: id, step: 0 })} />;
  else if (page === "build") body = <Build />;
  else if (page === "import") body = <ImportLog />;
  else body = <Home />;

  return (
    <div className="app">
      <header className="top">
        <a className="brand" href="#/">
          <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
            <circle cx="5" cy="9" r="3" fill="currentColor" />
            <circle cx="13" cy="5" r="2.2" fill="currentColor" opacity=".7" />
            <circle cx="13" cy="13" r="2.2" fill="currentColor" opacity=".7" />
          </svg>
          Shared agent runs
        </a>
        <div className="row">
          {page !== "tour" && !ctl && (
            <button className="btn" onClick={() => go("tour")}>
              Take the tour
            </button>
          )}
          <ThemeSwitch />
        </div>
      </header>
      <main className="main" id="main">
        {body}
      </main>
    </div>
  );
}

function ThemeSwitch() {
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
    <div className="seg" role="radiogroup" aria-label="Theme">
      {["light", "system", "dark"].map((t) => (
        <button key={t} role="radio" aria-checked={theme === t} aria-pressed={theme === t} onClick={() => setTheme(t)}>
          {t[0].toUpperCase() + t.slice(1)}
        </button>
      ))}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
