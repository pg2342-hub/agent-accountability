# Dogfood: run Claude Code through Baton

This folder connects a real Claude Code session to a Baton run through Claude Code's hooks
(`.claude/settings.json` here, calling `../scripts/baton-hook.mjs`). While the agent works:

- every tool call shows up in the run as a live tool card;
- whoever has control can message the agent, and it gets the message before its next step;
- Pause holds the agent at its next tool call until someone resumes;
- risky shell commands (`rm -rf`, `git push`, `npm publish`, `sudo`, writes with `curl -X`, `terraform apply` and the like) wait for an approver, and a denial blocks them with the reason.

If Baton isn't running, the hook says nothing and Claude Code works as usual.

## Try it

1. Start Baton's session server and the web client pointed at it (from the repo root):
   ```
   BATON_USER=Priya npm run dev:multi
   ```
   `BATON_USER` is the name that starts with control; join with the same name.
2. In another terminal, start Claude Code in this folder and give it a small task:
   ```
   cd dogfood
   claude
   ```
   For example: *Write a short haiku about handing off work into haiku.md, then delete sample/tmp with rm -rf.*
3. Open http://localhost:5173, click the Claude Code run under Recent, join as `Priya` with the approver role,
   and watch it work. Message it, pause it, approve or deny the `rm -rf`. Open the same link in another window
   under another name to see it as a teammate.

Optional: `BATON_GATE_TOOLS=Write,Edit` makes those tools wait for approval too.
To use the live Baton instead, sign in at [baton.pranavgudise.dev](https://baton.pranavgudise.dev), make an agent key on the Team page, and start Claude Code here with `BATON_URL=https://baton.pranavgudise.dev BATON_TOKEN=<your key> claude`. Runs open in your team, as you.
`npx tsx scripts/team-sim.ts` plays the team from a script (it messages once and approves everything).

The hooks only apply to Claude Code sessions started in this folder.
