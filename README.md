# Baton

**Baton** (this repo: agent-accountability) is for running agents as a team. People watch an AI agent work in a shared, live run, steer it, approve what it wants to do with money, and hand it off to each other. Every change is credited to the person who made it, and every agent action links to the instruction or approval that caused it.

Working thesis: **the accountability layer for long-running agents.** Multiplayer is how it works; named ownership, approval gates and an audit trail are what it's for.

Two ways to use it:

- **Demo: [pranavgudise.dev/agent-accountability](https://pranavgudise.dev/agent-accountability/).** No sign-in. Everything runs in your browser tab, with simulated teammates, and starts with a guided tour.
- **Live: [baton.pranavgudise.dev](https://baton.pranavgudise.dev).** The shared version. Sign in with email, create a team and invite people, run together from a link, save rules for the team, and connect your own agent: Claude Code through the [plugin](#claude-code-plugin), or other agents through the [MCP server](#mcp-server).

**Use it with Claude Code you already have:** install the plugin, then run `/baton:connect` in a project. Your team watches the session live, messages Claude between steps, and approves risky commands before they run ([details](plugins/baton/README.md)).

```
claude plugin marketplace add pg2342-hub/agent-accountability
claude plugin install baton@baton
```

## Three ways in (both versions)

- **Take the tour** (about three minutes). One week of bill payments for a furniture brand, replaying a plan Claude wrote. A simulated teammate, Marco, learns by phone that a note on one bill is an attempt to redirect a payment. You pause the run, tell the agent to hold the bill, and hand control to Marco. Then you take Marco's seat from the room card and trim the reserve sweep as him, find that he can't release money because he's a steerer, switch back to yourself, and approve the payments.
- **Bring your own week.** Type or upload (CSV) your own bills, balances and expected cash. A rules agent drafts the plan: it holds unapproved bills, takes early-pay discounts and pays the rest on the due date. It doesn't read notes, so catching a risky note is the team's job.
- **Replay your own agent's log.** Paste any agent's steps (JSON, JSON lines or plain text), mark risky ones with `"approval": true`, and replay the run with the team watching, skipping steps and approving.

Plus **Scenarios**: ready-made weeks grouped into collections (Showcase, bank and wire changes, resent invoices, short shipments, unapproved bills). Each opens with a short guide (the agent waits while you read a step or do what it asks; between moments it runs in real time, and the guide shows how many steps away the next one is) or on your own, and each collection has a link to send: [the Showcase](https://pranavgudise.dev/agent-accountability/#/c/showcase). Scenarios are plain data in [`scenarios/scenarios.json`](scenarios/scenarios.json); [`scenarios/README.md`](scenarios/README.md) explains how to write one. All 30 recorded Claude runs from weekly-cash-run stay available too, each with a problem hidden in its notes.

In the demo, everything runs in the browser tab: no server, no model calls, nothing uploaded. Open the room card in the run's header ("3 here") to see who's in the run and take anyone's seat, simulated teammates included. On the live version, the same runs live on Baton's server, and the room card copies an invite link for your team instead.

## Real agent runs

Three scenarios replay decisions from real recorded Claude runs (claude-opus-5-5), in industries beyond bill pay. Each opens with a short guide at its own link, with no sign-in:

- **Agent checkout from your own wallet** ([#/x/agent-checkout](https://pranavgudise.dev/agent-accountability/#/x/agent-checkout)): a shopping agent buys ten everyday things from a balance the person already holds. A spending policy in code lets small, familiar USDC purchases through on its own and sends the rest to the person; one approval is pulled when a price changes. One payment is real: an x402 payment-required challenge paid in testnet USDC on Base Sepolia, against a test endpoint in this repo. The other merchants and prices are illustrative.
- **B2B credit desk** ([#/x/credit-desk](https://pranavgudise.dev/agent-accountability/#/x/credit-desk)): Claude, as a distributor's credit analyst, reviews sixteen orders on credit hold against each buyer's real SEC EDGAR filings (XBRL company facts, the year's filings, going-concern language) and proposes release or hold with a credit limit and the filing it relied on. Code checks every citation against the pulled data and applies the desk's policy; clean orders clear on their own, the rest go to the named credit approver. A raised order loses its release; a held account goes to collections. Buyers and their figures are real and cited; the distributor and the order amounts are illustrative.
- **Tax knowledge desk** ([#/x/tax-desk](https://pranavgudise.dev/agent-accountability/#/x/tax-desk)): a firm's tax content team keeps six workflow knowledge files current. A watcher agent read 150 real IRS and Treasury documents (Sep 9 to Dec 8, 2026; 39 screened out by code, 111 read). 34 new-year figures whose quote, figure, year and size checks all passed went in on their own, each with its IRS quote, link and change ID; 21 rule changes, new facts and figures with a failed check went to the tax lead's review queue while the agent kept reading; 25 later copies were skipped. When the Federal Register corrected the 414A automatic enrollment rules after the tax lead had approved them, Baton pulled the approval and sent it back. Payroll items are handed to the payroll lead, and one figure is undone with a reason. The decisions come from the public [tax-change-watcher](https://github.com/pg2342-hub/tax-change-watcher) run, replayed with no new model calls; the visitor plays a preparer, and the tax lead's and payroll lead's clicks are scripted.

The agents run outside Baton (`scripts/scenarios/`, with their own README) and save logs that Baton replays. Replay logs can now carry richer steps: a card's tool name, arguments and result; `allowed_by` for something a policy rule let through; `amends` for a change that pulls an earlier approval and asks again; and `"queue": true` on the log, so steps that need a person go to a review queue while the agent keeps going. An approver can undo a step that already happened, with a reason, and the card and the audit show who and why. Scenarios can give simulated teammates actions as well as lines (approve, undo) and fix the visitor's seat (for example, a preparer who can steer but not approve).

## Teams and sign-in (live version)

- **Sign-in** with email (Clerk). Names in runs come from the account.
- **Teams** are Clerk organizations. Runs, rules and agent keys belong to the team you have open; switch teams from the account menu. A personal space works for one person.
- **Invites and roles.** Team admins invite people by email from the **Team** page. Admins can approve; members can watch, comment and steer. The server caps the role a person can join with, so nobody can pick their way into approving.
- **Agent keys.** The Team page makes a key for an agent. An agent that sends it opens runs in your team, as you. Keys are shown once, stored only as a hash, and can be revoked.
- **No model calls** here either: runs replay recorded plans, run the rules agent, replay pasted logs, or follow your own agent, connected through the Claude Code plugin or the MCP server.

## Projects

Runs can be filed into projects, a team's folders: make one from the sidebar, choose **New run here** and the runs you start go into it, or move any run from its header or from **All runs**, which groups every run by project. In the demo, projects live in your browser; on the live version they belong to the team, anyone can make one and file runs, and admins rename and delete them. Deleting a project keeps its runs, unfiled.

## What a run looks like

Like the agent products people already use, with the team and the accountability on top (direction in [`PRODUCT.md`](PRODUCT.md)):

- **The conversation:** the agent narrates in short lines and each step is a one-line tool card (`schedule_payment`, `hold_bill`, `step_3`) that opens to its arguments, result and cause. A step someone changed says "changed by" them.
- **People:** messages to the agent and notes to the team, each with a face; the agent confirms under a message when it acts on it.
- **Approvals** appear inline, like a tool permission prompt, and resolve in place (approved, denied with a reason, or withdrawn after a change).
- **Header:** who is here, who has control (hand it over with a note, or ask for it), Pause.
- **Composer:** one box. With control you message the agent, and quick actions (hold a bill, change a pay date, adjust the sweep, skip a step) write the command for you; without it, you write to the team.
- **Plan and audit** panel: the bills, the 4-week cash forecast, decisions credited to people, who had control when, and the full event log.

## What the runs do

- **One shared, append-only log**, with presence.
- **Roles:** viewer, commenter, steerer, approver.
- **Baton.** One person steers at a time and hands off with a note; someone can take it only if the holder is offline.
- **Turn boundaries.** Steers reach the agent between steps, never mid-step. Anyone can pause; the baton holder resumes.
- **Approval gates.** Payments of $50,000 or more one by one, then the rest as a batch, then the reserve sweep. A denial needs a reason. If a steer changes something an open request covers, the request is withdrawn and asked again; a changed payment needs approving again.
- **Audit links.** Effects carry `cause` (the steer or decision behind them); comments carry `ref` (the event the person was looking at).
- **State panel** for someone joining late: goal, progress, what's waiting for approval, decisions credited to people, who held the baton, and a 28-day projected cash line against the floor that redraws with every change.

Steer commands for the cash agents: `hold B0708 reason`, `pay B0705 2026-06-01`, `sweep 150000`. For log replays: `skip 4 reason`. Anything else is recorded for the team but not acted on.

## Run it

```
npm install
npm run dev          # http://localhost:5173, sessions run in the browser
npm test             # session rules, turn boundaries, gates and re-asking, agents, CSV, panel, rules, bridge, sign-in, agent keys
npm run build        # dist/, a static page
```

Page and tour checks: `scripts/aa-check.mjs` opens every page at 1440 and 390 wide and runs the full tour like a visitor. It needs Playwright, which this repo doesn't install; run it from a folder that has it (for example `~/tools/pw`): `node aa-check.mjs http://localhost:5173 /tmp/aa-shots`.

Real multiplayer across computers uses the optional session server:

```
npm run dev:multi            # session server on :8787 plus the web client pointed at it
npx tsx scripts/smoke.ts     # two people over real sockets (server must be running)
```

### Hosting the shared version

The session server also serves the interface, so the shared version deploys as one service: it builds with `npm run build:hosted` and starts with `npm start` (`npm run start:prod` in production), and `/api/health` reports whether it's up, which commit it runs and whether sign-in is on. Keep it to one instance, since live runs are held in memory and end when the service restarts.

The live version, [baton.pranavgudise.dev](https://baton.pranavgudise.dev), runs on Replit (its Replit address, batonpass.replit.app, redirects there): `.replit` deploys it as a Reserved VM (one always-on machine; Autoscale would split runs across instances or put them to sleep). The Clerk keys are Replit Secrets from Baton's own Clerk app rather than Replit's managed Auth, because teams need Clerk organizations.

With Clerk keys set, people sign in first. Teams are Clerk organizations: runs, rules and agent keys belong to the team that is open, admins can approve, and members can watch, comment and steer. The Team page invites people and makes agent keys; an agent that sends a key runs as the person who made it, in their team. Without Clerk keys, everyone shares one local team and roles are self-declared, as in development.

| Variable | What it does |
|---|---|
| `CLERK_SECRET_KEY` | Turns sign-in on (server). |
| `VITE_CLERK_PUBLISHABLE_KEY` | The same Clerk app's publishable key, read when the interface is built. |
| `DATABASE_URL` | Postgres for runs, rules and agent keys (Replit's database sets it). Without it, they're files in the data folder. |
| `BATON_DATA_DIR` | That data folder (default `.baton-data/`). |
| `CLERK_PUBLISHABLE_KEY` | Optional, the same publishable key; Replit's Clerk setup asks for it. |
| `BATON_ORIGINS` | Optional: the addresses allowed to use sign-in tokens, for example `https://baton.pranavgudise.dev`. |
| `BATON_TOKEN` | Without sign-in only: the one key agents must send. |

Locally, put the two Clerk keys in `.env.local` (git-ignored); both Vite and the server read it.

Deploys ship GitHub's `main`: the deployment build in `.replit` fetches it, records the commit (`/api/health` shows it as `version`), runs `npm ci` and builds, so edits made only in the Replit workspace never ship. After a push, publishing the Replit app is the deploy; Claude Code does it through Replit's connector and waits until the new commit is live. Runs, rules, projects and agent keys are saved in Postgres when `DATABASE_URL` is set (Replit's database), and as JSON files in the data folder otherwise; `/api/health` says which (`store`). If the database can't be reached, the server still starts, on files, and `/api/health` gives the reason (`storeProblem`). Replit creates the deployment's production database on publish only once the development database has data, so run the app in the workspace first. Replit's deployment disk isn't kept between deploys, so the live version needs the database.

## Layout

```
shared/session.ts          the session: log, roles, baton, inbox, pause, gates, withdrawals
shared/agents/cashrun.ts   the cash agent: works a plan bill by bill, gates payments, re-asks on change
shared/agents/forecast.ts  cash forecast and the rules agent (ported from weekly-cash-run)
shared/agents/steps.ts     replay of any agent's log
shared/runs.ts             scenarios, simulated teammates, the tour script
shared/bridge.ts           Claude Code hooks to a Baton run: live cards, steering, pause, approvals
shared/rules.ts            corrections that become rules: conditions, matching, suggestions
shared/projects.ts         projects: grouping runs, run labels
shared/scenarios.ts        scenarios: the format, matching run events, checking the book
scenarios/                 the scenario book (scenarios.json), how to write it, and the saved logs it replays (logs/)
scripts/scenarios/         the agents behind the real-run scenarios, run outside Baton
src/scenarios.tsx          the scenario pages, starting one, and turning a written guide into tour steps
src/projects.tsx           the projects sidebar, project page, All runs and the run header's project picker
shared/persist.ts          saving runs and bringing them back (closing out ones that never finished)
server/store.ts            where the server saves: Postgres, or files
scripts/baton-hook.mjs     the hook Claude Code runs (fails open if Baton isn't running)
plugins/baton/             the Claude Code plugin: the same hooks, opt-in per project, /baton commands
.claude-plugin/            the marketplace that lists the plugin
shared/panel.ts            state panel derived from the log
src/runtime/               in-browser runtime (default) or the session server
shared/thread.ts           turns the event log into the conversation (tool cards, messages, approvals)
src/run/                   the run view: conversation, composer, plan and audit panel
src/ui/                    affectUI components (MIT): Tool Call Card, Thinking Loader, Avatar, Badge
src/                       React client: home, tour, week builder, log import, run view
server/                    session server: runs, rules, sign-in (Clerk) and agent keys per team; serves the hosted build
src/account.tsx            sign-in, the account menu and the Team page (loaded only when sign-in is on)
.replit, replit.md         the Replit deployment and the notes Replit's Agent follows
fixtures/weekly-cash-run/  30 synthetic brand-weeks and Claude's recorded plans
```

## Data

The 30 brand-weeks are synthetic (fictional brands, vendors, bills and notes) from [weekly-cash-run](https://github.com/pg2342-hub/weekly-cash-run). Their plans were written by Claude (`claude-opus-5-5`) through the API once and are replayed here. Teammates marked simulated are scripted. In the demo, weeks and logs a visitor enters, and their runs, stay in their browser; on the live version runs are saved for the team, and only the team can see them.

## Corrections become rules

When someone corrects the agent (holds a bill, denies a payment or a command, or tells Claude something), they can choose **Make it a rule**. Baton suggests conditions from what was corrected (a phrase in the bill's notes, the vendor, an amount, the start of a command), the person picks one and says why, and future runs follow it: the cash agent holds matching bills, Claude Code has matching commands blocked and gets standing guidance at the start. Every time a rule fires, the run credits the rule and the person it came from, and the **Rules** page counts it. People's own messages still override rules. Plain conditions, no model.

## Claude Code plugin

Put Baton on Claude Code you already use. Install the plugin, turn it on in a project, and send your team the run link:

```
claude plugin marketplace add pg2342-hub/agent-accountability
claude plugin install baton@baton
```

Then `/baton:connect` in a Claude Code session in the project. The plugin asks for your team's agent key (from the Team page) when you enable it, is off in every project until you connect it, and hides file contents by default (paths and commands still go to Baton). Tested end to end with a real Claude Code session: the run link appeared at session start and an `rm -rf` waited until a simulated approver said yes. While a command waits, Claude Code says it's checking with Baton, and a line names who approved or denied it. Admins can add a Slack webhook on the Team page so approval requests reach the team's channel with a link to the run (approvers still sign in to decide). Details in [`plugins/baton/README.md`](plugins/baton/README.md).

## MCP server

Agents that don't have Claude Code's hooks (Claude, Cursor, other MCP clients) can work with the team through Baton's MCP server at `/mcp` on the live version (Streamable HTTP). Each MCP session becomes a run. Tools: `start_task` (opens the run and returns its link), `get_team_rules`, `report_progress` (returns any messages the team sent), `ask_team` and `request_approval` (each waits up to a minute, then returns a request id), `check_request` and `finish_task`. Approval requests go to the team's Slack channel like the plugin's do.

This version is advisory: the agent chooses when to ask, and nothing stops it acting without asking. For enforcement, use the Claude Code plugin. Sign in with OAuth:

```
claude mcp add --transport http baton https://baton.pranavgudise.dev/mcp
```

then `/mcp`, baton, Authenticate. In Claude, add a custom connector with that address. An agent key also works (`--header "Authorization: Bearer <your key>"`). OAuth goes through Clerk (Baton's sign-in). A client that connects without a key gets a 401 pointing at `/.well-known/oauth-protected-resource/mcp`, which names Clerk as the authorization server; the person signs in in the browser and the agent works in their team (their first team, or their own space). Tokens are checked with Clerk for this exact address, revocation and expiry. Tested end to end with Claude Code as the client: it started the run, read the team's rule, asked the team, followed the answer, waited for approval and finished the run. OAuth sign-in from Claude Code works against production Clerk.

Privacy policy: https://baton.pranavgudise.dev/privacy

## Run a real agent through Baton

`dogfood/` connects a real Claude Code session to a Baton run through Claude Code's hooks, locally or to the live version with an agent key. Tool calls show up as live cards (and close as failed, refused by Claude Code's own permissions, or didn't run when they never report back), the person with control can message the agent between steps, Pause holds it, and risky commands (`rm -rf`, `git push`, `npm publish` and the like) wait for an approver. Tested end to end: a mid-run message reached Claude and changed its output, and an `rm -rf` waited until Priya approved it. See [`dogfood/README.md`](dogfood/README.md).

## Known gaps

**Simulated teammates are still in every run.** In the demo, "Be Marco" stands in for real people. On the live version real teammates can join from the link, but the scripted ones are still there too.

- In the browser demo, runs are saved in the visitor's browser (the 30 most recent), so another browser or device has nothing to show. Cross-computer multiplayer is the live version.
- A run that's going when the page reloads (demo) or the server restarts (live) can't continue, because its agent lived in memory. It comes back stopped: open approvals withdrawn, running tool calls marked stopped, and a last line saying so.
- The built-in agents act on fixed commands, not free text. To steer a live agent today, connect your own Claude Code. A built-in live Claude agent is next.
- The MCP server is advisory. Only the Claude Code plugin can hold a step.
- No fork or rewind. The only notifications are approval requests and decisions, sent to Slack or Discord once a team admin adds a webhook.

## Next: real multiplayer (after the live agent)

Planned together with a live Claude agent, because steering pays off on an agent that is still working, not on a replay:

1. Done: the session server is hosted, and teammates join a run from its link as themselves.
2. No simulated teammates or seat switching in shared runs.
3. Done: sign-in and teams, with roles set by the team (admins approve, members steer).
4. Done: saved runs, rules and agent keys that survive a restart (Postgres on the live version, the browser in the demo).
5. A live Claude agent in the same session, so messages and approvals change what it does.
6. Built, tested with Claude Code only so far: a remote MCP server, so agents in Claude, ChatGPT and Gemini can join a run without a terminal.

## License

MIT. The files in `src/ui/` come from [affectUI](https://github.com/flohoeller/affectui) under its MIT license; see `THIRD_PARTY_NOTICES.md`.
