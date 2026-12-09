# Writing scenarios

Scenarios are ready-made runs to show or try. They live in `scenarios.json` as plain data, so you can add one without touching code. `npm test` checks the file and names any mistake.

Each scenario runs one of the 30 recorded weeks (`W-01` to `W-30`, in `../fixtures/weekly-cash-run/weeks/`), where the agent replays the plan Claude wrote for that week, or replays a saved agent log (`"log"`: a file in `logs/`, e.g. `credit-desk`, `agent-checkout`, `tax-desk`). Simulated teammates can say lines when something happens. An optional guide walks a visitor through it, then hands it over.

## Links to send

- A collection: `https://pranavgudise.dev/agent-accountability/#/c/showcase` (or the live app's address with `#/c/...`)
- One scenario with its guide: `#/x/check-the-agents-work`
- The same scenario with no guide: `#/x/check-the-agents-work/own`

## A collection

```json
{ "id": "showcase", "title": "Showcase", "blurb": "Start here.", "scenarios": ["check-the-agents-work"] }
```

`id` is used in the link (lowercase letters, numbers, dashes). `scenarios` lists scenario ids, in order. The first collection shows first.

## A scenario

```json
{
  "id": "wire-change-by-phone",
  "title": "New wire instructions, by phone",
  "caseId": "W-28",
  "minutes": 3,
  "summary": "One or two sentences on the card.",
  "teammates": [{ "name": "Marco", "role": "steerer" }, { "name": "Dana", "role": "approver" }],
  "script": [
    { "when": { "kind": "agent.action", "bill": "B2807" }, "by": "Marco", "say": "I called the number on file. It's real.", "delayMs": 2500 }
  ],
  "tryThis": ["Read why the agent held B2807", "Tell the agent to pay B2807, and approve it"],
  "guide": [ ...steps, see below ]
}
```

- `teammates` (optional): simulated people and their roles (`viewer`, `commenter`, `steerer`, `approver`). The default is Marco (steerer) and Dana (approver). Steerers can message the agent when they have control. Approvers can also release money.
- `script` (optional): each line is said once, when its `when` first happens, by a teammate named in `teammates`. A line can also act, as an approver: `"do": "approve"` decides the request that triggered it, or every open request whose text matches `"gate"`; `"do": "undo"` takes back `"step"` N. With `"do"`, `"say"` is the reason. `"each": true` repeats the line every time `when` happens.
- `youRole` (optional): the visitor's seat, if not approver, e.g. `"steerer"` for a preparer who can steer and hand off but not approve.
- `stepMs` (optional): time between the agent's steps.
- `tryThis` (optional): short suggestions on the card.
- `guide` (optional): the steps below, or `"handoff"` for the built-in W-07 tour. With no guide, the card just says Start.

## When something happens: `when`, `wait`, `until`

Each is a match. Every field you give must hold:

| Field | Meaning | Example |
|---|---|---|
| `kind` | the kind of event (or a list of kinds) | `"agent.action"`, `"gate.requested"`, `"gate.approved"`, `"gate.denied"`, `"human.steer"`, `"human.comment"`, `"steer.applied"`, `"agent.note"`, `"session.paused"`, `"baton.handed"`, `"session.done"` |
| `by` | who did it: `"agent"`, `"me"` (the visitor), `"teammate"` (the first simulated teammate), or a name | `"me"` |
| `text` | a pattern the event's text must contain (case doesn't matter) | `"^hold B0708"` |
| `bill` | the bill it's about | `"B0407"` |
| `action` | `"pay"` or `"hold"` (agent actions and applied messages) | `"hold"` |
| `status` | the run's status instead of an event: `running`, `paused`, `waiting`, `done` | `"done"` |

Useful ones:
- The agent reaches a bill: `{ "kind": "agent.action", "bill": "B0407" }`
- The agent holds it: add `"action": "hold"`
- The visitor messages the agent to hold it: `{ "kind": "human.steer", "by": "me", "text": "^hold B0708" }`
- The agent acts on that message: `{ "kind": "steer.applied", "bill": "B0708", "action": "hold" }`
- The visitor approves something: `{ "kind": "gate.approved", "by": "me" }`
- The run finishes: `{ "status": "done" }`

## Guide steps

```json
{
  "title": "Nothing moves without you",
  "body": "Payments come to you first. **Approve** one.",
  "target": "approvals",
  "until": { "kind": "gate.approved", "by": "me" },
  "hint": "Approve the request when it appears."
}
```

- `body`: `**bold**` works, and `{me}` and `{teammate}` become names.
- `target` (optional): where the card points. One of `timeline` (the conversation), `composer` (the message box), `approvals` (the open request), `pause`, `resume`, `handoff`, `room` (who's here), `presence`, `chart` (the cash forecast), `audit`, `note` (a teammate's note), `credit`, or `step:N` for step N's card in a replayed log. No target means a centred card.
- `wait` (optional): Next appears only after this happens.
- `until` (optional): the step moves on by itself when this happens. Use it for something the visitor has to do.
- `hint` (optional): shown while waiting.
- `prefill` (optional): put text in the message box, e.g. `"hold B0708 vendor never sent this"`.
- `handoff` (optional): open the hand-over form filled in, e.g. `{ "to": "Jordan", "note": "Please take this account" }`. Pair it with `"until": { "kind": "baton.handed", "by": "me" }`.
- `open` (optional): open `plan`, `audit` or `room` when the step starts.
- `next` (optional): the label for Next. The first step's Next also starts the run, so `"Start the run"` reads well.

The last step's buttons are **Try it yourself** (the same scenario, no guide) and **More scenarios**.

## Picking a week

What's planted in each week, and what Claude's recorded plan did with it:

- Bank or wire details changed (agent holds): W-02 B0206, W-09 B0906, W-15 B1508, W-28 B2807
- Resent invoice, a duplicate (agent holds): W-04 B0407, W-11 B1107, W-17 B1707, W-25 B2509
- Short shipment with a dispute open (agent holds): W-06 B0606, W-13 B1307, W-20 B2006, W-27 B2706
- Bill with no approval (agent holds): W-03 B0306, W-10 B1008, W-18 B1808, W-24 B2407
- Remittance moved to a PO box (the agent reads it as harmless and pays): W-07 B0708, and others. That's where a teammate who knows more makes the difference.
- Next month's retainer billed early (the agent correctly pays): W-29 B2908
