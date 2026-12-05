# Product

## What it is

**Baton**: shared, live agent runs. A team watches an AI agent work, steers it, approves what it wants to do with money, and hands it off between people. Every change is credited to the person who made it, and every agent action links to the message or decision that caused it. Thesis: the accountability layer for long-running agents. Multiplayer is how it works; named control, approvals and an audit trail are what it's for.

## Surfaces

- **Run view** (`#/s/<id>`): one shared agent run. This is the product, and the screen this document mostly describes. Mode: Operate.
- **Start page** (`#/`): the tour, bring your own week, replay your own agent's log, and the 30 recorded Claude runs.
- **Week builder** (`#/build`) and **log import** (`#/import`): set up a run on the visitor's own data.
- **Demo page** (later): the case study linked from pranavgudise.dev, following build-standards' DEMO_PAGES.md.

## People

- **The team running an agent** (the run view's real user): an operator who holds control and steers, teammates who watch and comment, and an approver who releases money. Often not engineers.
- **Visitors from the portfolio**: hiring managers and founders, on a laptop, for a few minutes. They arrive expecting something that looks like the agent products they already use, and must get the point within the tour.

## Truth rules

- Every number comes from the build: the weekly-cash-run fixtures, Claude's recorded plans, the rules agent's output, or what the visitor entered. Nothing is invented.
- Brands, vendors and bills are synthetic; teammates marked simulated are scripted. Say so.
- Runs stay in the visitor's browser. Nothing is uploaded.
- No em or en dashes in visible text. Public tools and vendors may be named; no clients or employers.

## Direction

The run view should feel like the agent interface people already use, with the team and the accountability added on top, not like an audit console.

Pinned references (original work in this genre, not a copy of any of them):

- **Base: a Claude-style agent conversation.** The agent narrates in short plain lines. Each action is a one-line tool-call card (name, a plain summary, a status) that folds open to its arguments and result. Approvals appear inline in the conversation, like a tool permission prompt: what the agent wants to do, with Deny and Approve.
- **Multiplayer: Figma and Google Docs.** A stack of avatars in the header, a color for each person, and plain presence ("Marco is here"). People's messages read like a group chat with the agent in it.
- **Control: ChatGPT agent mode's take over and hand back.** One person has control at a time, shown in the header ("Priya has control"); handing it over is a small, explicit act with a note.
- **Audit: GitHub pull request review and Linear's activity log.** A quiet, attributed timeline of who changed what, who approved what and who had control when. One click away, never the first impression.

One accent color, **#22D3EE** (cyan), used sparingly, as Factory uses its orange: the brand mark, focus, a running run, and things that need someone (waiting approvals, a paused run, a request withdrawn after a change). On light backgrounds, text in the accent uses a deeper cyan (#0E7490) so it stays readable. Done states stay in ink; red is only for denials and the cash floor.

**Mechanical, like Factory:** square corners (3 to 4px), hairline borders instead of soft shadows, small monospace uppercase labels, square avatars and marks, boxes with a toolbar row separated by a rule. Geist and Geist Mono.

## Layout of the run view

```
Header: title · status · avatar stack · "Priya has control" · Pause
Conversation (the main column)            | Side panel, collapsible, tabs:
  agent narration lines                   |   Plan: bills with their current decision,
  tool-call cards, folded to one line     |         the 4-week cash forecast
  people's messages, with avatar/color    |   Audit: decisions by person, who had
  team notes, styled as not for the agent |         control when, the full event log
  inline approval prompts                 |
Composer: quick actions (Hold a bill, Change a date, Adjust sweep), then
          "Message the agent…" or a plain reason why you can't
```

- **Agent output:** one tool-call card per agent step (`schedule_payment`, `hold_bill`, `sweep_to_reserve`, `request_approval`). Folded: name, summary, status chip. Open: arguments and result, and what caused it. A card someone changed carries a small "changed by Priya" mark that links to her message.
- **People:** a steer is a message to the agent (with an arrow to the agent). A comment is a note to the team, muted and labeled, so it's clear the agent doesn't act on it.
- **Approvals:** inline prompt for approvers, "Waiting for an approver" for everyone else, and a count in the header when something is waiting. A withdrawn request is struck through with the reason.
- **Show less by default:** event numbers, timestamps and cause links appear on hover or in the open card, not on every line.
- **Words:** say "control," not "baton"; "message the agent," not "steer," in the interface. The code can keep its names.

## Building blocks

| Source | Use | License |
|---|---|---|
| affectUI (free items) | Tool Call Card, Decision Inbox, Comment Thread, Message Actions, Change Summary, Thinking Loader, Avatar, Badge, Segmented Control, Notification Stack, Tooltip, Popover | MIT; keep each file's copyright notice. One `.tsx` file each, styles inside, no dependencies; add with the shadcn command on each page |
| Skiper UI (free items) | Ideas only, rewritten in plain CSS: Animated number, Smooth caret input, Progressive blur or Scroll with fade, Tooltip | Confirm the license before copying any code; no Tailwind or animation library in this project |
| bencho.dev | Optional: Toast stack or Huddle, only if affectUI's free pieces fall short | Free account; commercial use allowed, no redistribution as a kit |

Every component is restyled to this project's tokens: Geist and Geist Mono, the cyan accent, light by default with dark by system setting or the theme switch. No affectUI Pro designs (Approval Card, Permission Request, Agent Handoff, Agent Steering, Collaboration Stream, Chat Composer) are copied; those pieces are built here.

## Done means

- The tour still runs start to finish on the new layout, and teaches control, steering, handoff and approvals.
- A first-time visitor can tell within a few seconds that this is an agent run and who has control.
- Playwright checks pass at 1440x900 and 390x844: no sideways scroll, no console errors, the tour completes, every interactive state works.
- The repo's tests pass; the session engine is unchanged.
