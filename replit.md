# Running on Replit

The app's public name is **Baton**, including sign-in and sign-up branding.

**GitHub is the source of truth.** Deployments build from GitHub's `main` branch (see the build in
`.replit`), not from this workspace, so changes made only here don't ship. To change Baton, change
the GitHub repo (pg2342-hub/agent-accountability); to bring this workspace up to date, run
`git fetch https://github.com/pg2342-hub/agent-accountability.git main && git reset --hard FETCH_HEAD && npm ci`.

Follow the existing `.replit` configuration. Do not replace the hosted setup with the browser-only
Vite demo unless the user explicitly requests it.

- Run button/workflow: `npm run build:hosted && npm start`.
- The Node session server serves the hosted frontend and API together on port `8787`, mapped to
  external port `80`.
- Deployment: Reserved VM (the user chose it; do not switch to Autoscale). Shared runs use server
  memory and live WebSocket connections. Build and run commands are in `.replit`.
- Install the locked dependencies with `npm ci`. Toolchain versions (Vite 6, Vitest 4) were chosen to
  pass Replit's package firewall and Node 20.
- Verify with `npm test`; the hosted build also runs TypeScript checks.
- `GET /api/health` reports server health, the deployed commit (`version`), and whether sign-in is on.
- Authentication uses the user's own Clerk app so Organizations (teams) are available. Do not
  provision or migrate to Replit-managed Clerk. Keys live in Secrets (`CLERK_SECRET_KEY`,
  `VITE_CLERK_PUBLISHABLE_KEY`, `CLERK_PUBLISHABLE_KEY`); never put key values in source.
- Clerk's `verifyToken` returns the verified payload directly and throws on failure
  (server/auth.ts; covered by server/token-auth.test.ts).

Runs, rules and agent keys are saved in Postgres when `DATABASE_URL` is set (attach Replit's
PostgreSQL database); without it they go to `.baton-data/`, which a redeploy resets. `/api/health`
reports which (`store`). A run that's going when the server restarts comes back stopped.

Scenarios (ready-made runs grouped into collections) are plain data in `scenarios/scenarios.json`;
`scenarios/README.md` explains the format. Change them in the GitHub repo; `npm test` checks them.
