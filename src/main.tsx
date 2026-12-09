import { StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { authOn, useAccount } from "./account-ctx";
import { Build } from "./build";
import { Home } from "./home";
import { ImportLog } from "./import";
import { Recorded } from "./recorded";
import { AllRuns, ProjectPage } from "./projects";
import { Rules } from "./rules";
import { CollectionPage, finishFor, guideSteps, ScenarioStart, ScenariosPage, scenarioById } from "./scenarios";
import { Brand, Sidebar } from "./sidebar";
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
  scenario?: string; // a scenario's guide; the built-in tour otherwise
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
  const [menu, setMenu] = useState(false);
  const account = useAccount();
  const m = /^#\/s\/([\w-]+)/.exec(hash);
  const page = hash.replace(/^#\/?/, "").split("/")[0];

  const sc = tour?.scenario ? scenarioById(tour.scenario) : undefined;
  const end = () => {
    if (!tour) return;
    runtime.start(tour.runId); // a skipped tour still lets the run play
    setTour(null);
  };
  const ctl: TourCtl | undefined =
    tour && m && m[1] === tour.runId
      ? {
          step: tour.step,
          setStep: (n) => setTour((t) => (t ? { ...t, step: n } : t)),
          start: () => runtime.start(tour.runId),
          end,
          ...(sc && Array.isArray(sc.guide) ? { steps: guideSteps(sc.guide, sc) } : {}),
          ...(sc ? { finish: finishFor(sc, end) } : {}),
        }
      : undefined;

  let body;
  if (m) body = <SessionRoute key={m[1]} id={m[1]} tour={ctl} />;
  else if (page === "tour") body = <TourStart onReady={(id) => setTour({ runId: id, step: 0 })} />;
  else if (page === "build") body = <Build />;
  else if (page === "import") body = <ImportLog />;
  else if (page === "recorded") body = <Recorded />;
  else if (page === "rules") body = <Rules />;
  else if (page === "runs") body = <AllRuns />;
  else if (page === "scenarios") body = <ScenariosPage />;
  else if (page === "c" && hash.split("/")[2]) body = <CollectionPage key={hash} id={hash.split("/")[2]} />;
  else if (page === "x" && hash.split("/")[2])
    body = <ScenarioStart key={hash} id={hash.split("/")[2]} own={hash.split("/")[3] === "own"} onGuided={(runId, sc2) => setTour({ runId, step: 0, scenario: sc2.id })} />;
  else if (page === "p" && hash.split("/")[2]) body = <ProjectPage key={hash.split("/")[2]} id={hash.split("/")[2]} />;
  else if (page === "team" && account) body = <account.TeamPage />;
  else body = <Home />;

  return (
    <div className="shell">
      <Sidebar page={m ? "run" : page} runId={m ? m[1] : null} projectId={page === "p" ? (hash.split("/")[2] ?? null) : null} open={menu} onClose={() => setMenu(false)} />
      {menu && <div className="scrim" onClick={() => setMenu(false)} />}
      <div className="content">
        <header className="mobilebar">
          <button className="iconbtn" onClick={() => setMenu(true)} aria-label="Open menu">
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11" />
            </svg>
          </button>
          <a className="brand" href="#/">
            <Brand />
            Baton
          </a>
        </header>
        <main className={`main ${page === "" && !m ? "main--home" : ""}`} id="main">
          {body}
        </main>
      </div>
    </div>
  );
}

const root = createRoot(document.getElementById("root")!);
// The hosted build with a Clerk key signs people in first; everything else renders straight away.
if (authOn)
  import("./account").then(({ Root }) =>
    root.render(
      <StrictMode>
        <Root>
          <App />
        </Root>
      </StrictMode>,
    ),
  );
else
  root.render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
