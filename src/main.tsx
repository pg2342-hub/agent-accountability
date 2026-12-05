import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Home } from "./home";
import { Join, SessionView, loadIdentity, type Identity } from "./session-view";
import "./styles.css";

function useHash(): string {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const on = () => setHash(location.hash);
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return hash;
}

function SessionRoute({ id }: { id: string }) {
  const [me, setMe] = useState<Identity | null>(() => loadIdentity(id));
  if (!me) return <Join id={id} onJoin={setMe} />;
  return <SessionView key={id + me.name + me.role} id={id} me={me} onSwitch={() => setMe(null)} />;
}

function App() {
  const hash = useHash();
  const m = /^#\/s\/([\w-]+)/.exec(hash);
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
        <ThemeSwitch />
      </header>
      <main className="main">{m ? <SessionRoute id={m[1]} /> : <Home />}</main>
    </div>
  );
}

function ThemeSwitch() {
  const [theme, setTheme] = useState<string>(() => {
    try {
      return localStorage.getItem("aa.theme") ?? "system";
    } catch {
      return "system";
    }
  });
  useEffect(() => {
    if (theme === "system") document.documentElement.removeAttribute("data-theme");
    else document.documentElement.setAttribute("data-theme", theme);
    try {
      localStorage.setItem("aa.theme", theme);
    } catch {
      /* fine */
    }
  }, [theme]);
  return (
    <div className="seg" role="group" aria-label="Theme">
      {["light", "system", "dark"].map((t) => (
        <button key={t} aria-pressed={theme === t} onClick={() => setTheme(t)}>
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
