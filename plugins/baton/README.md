# Baton for Claude Code

Your team watches Claude Code work in Baton, messages it between steps, and approves risky commands before
they run. The plugin uses Claude Code's hooks. It makes no model calls and adds no tokens.

## Install

```
claude plugin marketplace add pg2342-hub/agent-accountability
claude plugin install baton@baton
```

Claude Code asks for the plugin's options when you enable it:

- **Baton address**: where your team's Baton runs. The default is the hosted version, https://baton.pranavgudise.dev.
- **Agent key**: make one on the Team page in Baton. Runs open in your team, as you. The key is stored
  in your system's secure storage, not in settings files.
- **Hide file contents**: on by default. See "What Baton sees" below.

You can change these later in `/plugin` under baton.

## Turn it on for a project

Baton is off until you turn it on, project by project. In a Claude Code session in the project:

```
/baton:connect
```

From the next step on, the session shows up as a run in Baton, and Claude Code shows its link. Send the link to
your team. In this project from then on:

- every tool call appears in the run as it happens;
- whoever has control can message Claude, and Claude gets the message before its next step;
- Pause holds Claude at its next tool call until someone resumes;
- risky shell commands (`rm -rf`, `git push`, `npm publish`, `sudo`, writes with `curl -X`, `terraform apply`
  and the like) wait for an approver, and a denial blocks them with the reason;
- the team's saved rules apply: guidance is given to Claude at the start, and block rules stop matching commands.

While a command waits, Claude Code's spinner reads "Checking with Baton (risky commands wait here until an
approver decides)", and when someone decides, a line says who approved or denied it. Claude is told too, so it
can say who signed off.

**Approvers don't need to keep Baton open.** A team admin can add a Slack incoming webhook on the Team page.
Each approval request is posted to that channel with a link to the run; the approver opens it, signs in and
decides there, and the decision is posted back. The link only opens the run, so nobody can approve without
signing in as an approver.

`/baton:status` shows whether Baton is on here and links the latest run. `/baton:disconnect` turns it off.

## What Baton sees

Baton gets each hook event: the task you type, each tool's name and input, and a short line of its result.
With **Hide file contents** on, the plugin removes what's written to or read from files (Write, Edit,
MultiEdit, NotebookEdit, Read and Grep) before sending, and keeps file paths. Shell commands are always sent,
since approvers need to see them. Command output is cut to its first line.

## When Baton can't answer

- **Baton is down or the key is wrong:** Claude Code carries on as usual, and tells you once per session.
- **Nobody approves in time:** after about 9.5 minutes the command is blocked, and Claude is told to ask the
  team or try a safer step.
- **Paused past Claude Code's hook limit (10 minutes):** the step is blocked, not run.

## For development

`BATON_URL` and `BATON_TOKEN` in the environment override the options, and `BATON_URL` turns Baton on in every
project. To run against a local Baton (from the repo root): `BATON_USER=Priya npm run dev:multi`, then start
Claude Code with `claude --plugin-dir plugins/baton` and set the address to `http://localhost:8787`.
