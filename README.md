# agent-accountability

Shared, live agent runs: open a run, share the link, and watch, steer, approve and hand it off as a team. Every change is credited to the person who made it, and every agent action links to the instruction or approval that caused it.

Working thesis: **the accountability layer for long-running agents.** Multiplayer is how it works; named ownership, approval gates and an audit trail are what it's for. The thinking behind it is in [`docs/process-log.md`](docs/process-log.md).

## What works today

- **Live sessions over WebSockets.** Everyone sees the same append-only event log as it happens, plus who is here.
- **Roles:** viewer, commenter, steerer, approver (self-declared in this prototype).
- **Baton.** One person steers at a time. They hand off with a note; someone can take it only if the holder is offline.
- **Turn boundaries.** Steers wait in an inbox and reach the agent only between steps, never mid-step. Anyone can pause; the baton holder resumes.
- **Approval gates.** Large payments, the remaining payment batch, and the reserve sweep each wait for an approver. A denial needs a reason.
- **Audit links.** Effects carry `cause` (the steer or approval behind them); comments carry `ref` (the event the person was looking at).
- **State panel.** Goal, progress, what's waiting for approval, and decisions credited to people, derived from the log.

## The agent (no model calls yet)

`server/agents/cashrun.ts` replays plans Claude (`claude-opus-5-5`) recorded for [weekly-cash-run](https://github.com/pg2342-hub/weekly-cash-run): one brand's weekly bills, one bill per step. It acts on three steer commands; anything else is recorded but not acted on:

```
hold B0403 vendor changed bank details
pay B0405 2026-06-01
sweep 150000
```

A live Claude agent replaces the replay once API credits arrive. The session API it uses (`emit`, `boundary`, `gate`, `finish`) stays the same.

## Run it

```
npm install
npm run dev          # session server on :8787, web on http://localhost:5173
npm test             # session rules, turn boundaries, gates, replay agent, panel credit
npx tsx scripts/smoke.ts   # two people over real sockets (server must be running)
```

Open http://localhost:5173, start a run, then open the copied link in a second window under another name to see it from both sides.

## Layout

```
shared/types.ts            events, roles, wire protocol
shared/panel.ts            state panel derived from the log
server/session.ts          the session: log, roles, baton, inbox, pause, gates
server/agents/cashrun.ts   replay agent over weekly-cash-run recordings
server/index.ts            HTTP + WebSocket server
src/                       React client (styling from golive-console)
fixtures/weekly-cash-run/  30 synthetic brand-weeks and Claude's recorded plans
```

## Known gaps

- Roles are self-declared and there's no sign-in: anyone with the link can claim approver.
- Sessions live in memory and vanish when the server restarts.
- The replay agent can't interpret free-text steering.
- No fork or rewind, no notifications, no live Claude agent yet.

## License

MIT
