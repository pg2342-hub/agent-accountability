// Sign-in for the hosted Baton (Clerk). Loaded only when the build has a Clerk key, so the demo page
// never pulls it in. Teams are Clerk organizations: admins approve, members watch, comment and steer.
import { ClerkProvider, OrganizationSwitcher, SignIn, useAuth, useClerk, UserButton } from "@clerk/react";
import { Fragment, useEffect, useState, type ReactNode } from "react";
import type { Role } from "../shared/types";
import { AccountCtx, useAccount, type Account } from "./account-ctx";
import { authed, setTokenSource } from "./runtime/auth";
import { Brand } from "./sidebar";
import { setTargetScope } from "./project-target";
import { setAccountName } from "./store";

// Baton uses its own Clerk app directly (teams need its Organizations), not Replit's managed Clerk.
const KEY = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY as string;

// Clerk's components in Baton's tokens, so they follow the theme switch.
const appearance = {
  variables: {
    colorPrimary: "var(--fg)",
    colorPrimaryForeground: "var(--bg)",
    colorBackground: "var(--bg)",
    colorForeground: "var(--fg)",
    colorMutedForeground: "var(--fg2)",
    colorInput: "var(--bg)",
    colorInputForeground: "var(--fg)",
    colorBorder: "var(--rule-strong)",
    colorNeutral: "var(--fg)",
    colorRing: "var(--accent)",
    fontFamily: "var(--sans)",
    borderRadius: "3px",
  },
  // Flat, with hairlines, like the rest of Baton.
  elements: {
    cardBox: { boxShadow: "none", border: "1px solid var(--rule-strong)" },
    card: { boxShadow: "none" },
    footer: { background: "var(--sub)" },
    formButtonPrimary: { backgroundImage: "none", boxShadow: "none" },
    socialButtonsBlockButton: { boxShadow: "none", border: "1px solid var(--rule-strong)" },
  },
};

interface Me {
  name: string;
  team: string;
  maxRole: Role;
}

export function Root({ children }: { children: ReactNode }) {
  return (
    // Every sign-in, sign-up and Google/GitHub round trip comes back to Baton. Left unset, a Clerk
    // development app sends people to its own hosted account page instead.
    <ClerkProvider
      publishableKey={KEY}
      appearance={appearance}
      localization={{
        signIn: { start: { title: "Sign in to Baton", titleCombined: "Continue to Baton" } },
        signUp: { start: { title: "Create your Baton account", titleCombined: "Create your Baton account" } },
      }}
      afterSignOutUrl="/"
      signInUrl="/"
      signUpUrl="/"
      signInFallbackRedirectUrl="/"
      signUpFallbackRedirectUrl="/"
    >
      <Gate>{children}</Gate>
    </ClerkProvider>
  );
}

function Gate({ children }: { children: ReactNode }) {
  const { isLoaded, isSignedIn, getToken, orgId, userId } = useAuth();
  const [me, setMe] = useState<Me | null>(null);
  const [failed, setFailed] = useState("");
  const [attempt, setAttempt] = useState(0);
  const { signOut } = useClerk();

  useEffect(() => {
    setTokenSource(isSignedIn ? () => getToken() : null);
  }, [isSignedIn, getToken]);
  useEffect(() => {
    if (!isSignedIn) {
      setMe(null);
      setAccountName(null);
      return;
    }
    setFailed("");
    // A fresh token, so a just-switched team is in it.
    getToken({ skipCache: true })
      .then((t) => fetch("/api/me", { headers: t ? { authorization: `Bearer ${t}` } : {} }))
      .then(async (r) => {
        if (r.ok) return (await r.json()) as Me;
        const b = (await r.json().catch(() => ({}))) as { error?: string; reason?: string };
        throw new Error(`${b.error ?? "Couldn't reach Baton."}${b.reason ? ` (${b.reason})` : ""}`);
      })
      .then((m) => {
        setAccountName(m.name);
        setTargetScope(m.team);
        setMe(m);
      })
      .catch((e: Error) => setFailed(e.message));
  }, [isSignedIn, orgId, userId, attempt]);

  if (!isLoaded) return <Splash />;
  if (!isSignedIn) return <SignInPage />;
  if (failed)
    return (
      <Splash note={failed}>
        <div className="row">
          <button className="btn" onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </button>
          <button className="btn" onClick={() => signOut()}>
            Sign out
          </button>
        </div>
      </Splash>
    );
  if (!me || me.team !== (orgId ?? userId)) return <Splash />;
  const account: Account = { ...me, personal: !orgId, UserMenu, TeamPage };
  return (
    <AccountCtx.Provider value={account}>
      {/* Switching teams starts the app fresh: runs and rules belong to the team. */}
      <Fragment key={me.team}>{children}</Fragment>
    </AccountCtx.Provider>
  );
}

function Splash({ note, children }: { note?: string; children?: ReactNode }) {
  return (
    <div className="signin">
      <Brand size={28} />
      {note ? <p className="muted signin__note">{note}</p> : <p className="faint small">Loading…</p>}
      {children}
    </div>
  );
}

function SignInPage() {
  return (
    <div className="signin">
      <div className="signin__head">
        <span className="brand">
          <Brand swing size={22} />
          Baton
        </span>
        <p className="muted">Watch, steer and approve your team&rsquo;s agent runs. Sign in or create an account to start. <a href="/privacy">Privacy</a></p>
      </div>
      <SignIn routing="hash" withSignUp fallbackRedirectUrl="/" signUpFallbackRedirectUrl="/" />
    </div>
  );
}

function UserMenu() {
  return (
    <div className="acct">
      <OrganizationSwitcher afterSelectOrganizationUrl="/#/" afterSelectPersonalUrl="/#/" afterCreateOrganizationUrl="/#/team" />
      <UserButton />
    </div>
  );
}

interface AgentKey {
  id: string;
  label: string;
  name: string;
  created: number;
  lastUsed?: number;
}
const when = (ms?: number) => (ms ? new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "never");

/** Where approval requests from the team's agents are posted. Admins set it; everyone sees whether it's on. */
function Notifications() {
  const admin = useAccount()?.maxRole === "approver";
  const [saved, setSaved] = useState<string | null | undefined>(undefined);
  const [url, setUrl] = useState("");
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const load = () =>
    authed("/api/notify")
      .then((r) => r.json())
      .then((b: { slack: string | null }) => setSaved(b.slack));
  useEffect(() => {
    load();
  }, []);
  const call = async (path: string, init: RequestInit, done: string) => {
    const r = await authed(path, init);
    const b = (await r.json()) as { error?: string; slack?: string | null };
    if (!r.ok) return setNote({ ok: false, text: b.error ?? "That didn't work." });
    setNote({ ok: true, text: done });
    if ("slack" in b) setSaved(b.slack ?? null);
  };
  const save = (slack: string) =>
    call("/api/notify", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ slack }) }, slack ? "Saved. Send a test to check it." : "Turned off.").then(() => setUrl(""));

  return (
    <section className="card">
      <h2>Approval requests in Slack</h2>
      <p className="muted">
        When a connected agent asks to run a risky command, Baton posts it to a Slack channel with a link to the run. Approvers open the link, sign in and
        decide there, so every approval is tied to a person. The decision is posted back to the channel.
      </p>
      {saved === undefined ? null : saved ? (
        <p>
          Posting to <span className="mono">{saved}</span>
        </p>
      ) : (
        <p className="faint">Not set up yet.</p>
      )}
      {admin ? (
        <>
          <div className="row">
            <input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://hooks.slack.com/services/..."
              aria-label="Slack incoming webhook address"
              className="mono"
              type="url"
            />
            <button className="btn primary" onClick={() => save(url.trim())} disabled={!url.trim()}>
              Save
            </button>
          </div>
          <p className="faint small">
            In Slack, add an incoming webhook to the channel you want (Slack apps, Incoming Webhooks) and paste its address. Discord works too: use its webhook
            address with /slack on the end.
          </p>
          {saved && (
            <div className="row">
              <button className="btn" onClick={() => call("/api/notify/test", { method: "POST" }, "Sent. Check the channel.")}>
                Send a test
              </button>
              <button className="btn" onClick={() => save("")}>
                Turn off
              </button>
            </div>
          )}
        </>
      ) : (
        <p className="faint small">Team admins can change this.</p>
      )}
      {note && (
        <p className={note.ok ? "rulesaved" : "error"} role={note.ok ? "status" : "alert"}>
          {note.text}
        </p>
      )}
    </section>
  );
}

function TeamPage() {
  const clerk = useClerk();
  const { orgId } = useAuth();
  const [keys, setKeys] = useState<AgentKey[] | null>(null);
  const [label, setLabel] = useState("");
  const [fresh, setFresh] = useState<string | null>(null);
  const load = () =>
    authed("/api/keys")
      .then((r) => r.json())
      .then(setKeys);
  useEffect(() => {
    load();
  }, []);

  const make = async () => {
    const r = await authed("/api/keys", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ label }) });
    const b = (await r.json()) as { secret: string };
    setFresh(b.secret);
    setLabel("");
    load();
  };

  return (
    <div className="page">
      <div className="head">
        <div>
          <h1>Team</h1>
          <p className="lead">Runs, rules and agent keys belong to the team you have open. Admins can approve; members can watch, comment and steer.</p>
        </div>
      </div>

      <section className="card">
        <h2>People</h2>
        {orgId ? (
          <>
            <p className="muted">Invite people by email and set who is an admin.</p>
            <button className="btn" onClick={() => clerk.openOrganizationProfile()}>
              Manage people
            </button>
          </>
        ) : (
          <>
            <p className="muted">This is your personal space, so only you can see its runs. Create a team to invite people.</p>
            <button className="btn primary" onClick={() => clerk.openCreateOrganization({ afterCreateOrganizationUrl: "/#/team" })}>
              Create a team
            </button>
          </>
        )}
      </section>

      <section className="card">
        <h2>Connect an agent</h2>
        <p className="muted">
          An agent key lets an agent open runs here as you. The easiest way to connect Claude Code is the Baton plugin: install it with{" "}
          <span className="mono">claude plugin marketplace add pg2342-hub/agent-accountability</span> and{" "}
          <span className="mono">claude plugin install baton@baton</span>, paste the key when it asks, then run <span className="mono">/baton:connect</span> in a
          project. Or start Claude Code with the key and this address:
        </p>
        <pre className="mono codeblock">{`BATON_URL=${location.origin} BATON_TOKEN=${fresh ?? "<your key>"} claude`}</pre>
        <p className="muted">
          Other agents (Claude, Cursor, or Claude Code without the plugin) can connect to Baton as an MCP server. They get tools to start a task, read the
          team's rules, ask the team, and ask an approver before acting. Nothing is enforced this way: the agent decides when to ask. In Claude Code:
        </p>
        <pre className="mono codeblock">{`claude mcp add --transport http baton ${location.origin}/mcp --header "Authorization: Bearer ${fresh ?? "<your key>"}"`}</pre>
        <p className="faint small">
          In Claude, add a custom connector with the address <span className="mono">{location.origin}/mcp</span> and a request header{" "}
          <span className="mono">Authorization</span> set to <span className="mono">Bearer</span> followed by your key.
        </p>
        {fresh && <p className="rulesaved">This is the only time the key is shown. Copy it now.</p>}
        <div className="row">
          <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Name it, e.g. My laptop" aria-label="Key name" maxLength={60} />
          <button className="btn primary" onClick={make}>
            Make a key
          </button>
        </div>
        {keys && keys.length > 0 && (
          <ul className="keylist">
            {keys.map((k) => (
              <li key={k.id} className="row spread">
                <span>
                  <b>{k.label}</b>{" "}
                  <span className="faint small">
                    runs as {k.name} · made {when(k.created)} · last used {when(k.lastUsed)}
                  </span>
                </span>
                <button
                  className="btn small"
                  onClick={async () => {
                    await authed(`/api/keys/${k.id}`, { method: "DELETE" });
                    load();
                  }}
                >
                  Revoke
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <Notifications />
    </div>
  );
}
