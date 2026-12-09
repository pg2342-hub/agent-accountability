import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { buildRun } from "./runs";
import { anyMatch, checkBook, matches, type ScenarioBook } from "./scenarios";
import type { Ev } from "./types";

const book = JSON.parse(readFileSync(new URL("../scenarios/scenarios.json", import.meta.url), "utf8")) as ScenarioBook;
const weekIds = readdirSync(new URL("../fixtures/weekly-cash-run/weeks/", import.meta.url)).map((f) => f.replace(".json", ""));
const logIds = readdirSync(new URL("../scenarios/logs/", import.meta.url)).map((f) => f.replace(".json", ""));
const ev = (e: Partial<Ev>): Ev => ({ seq: 1, ts: 0, author: "agent", kind: "agent.action", text: "", ...e });
const ctx = { me: "Priya", teammate: "Marco" };

describe("scenarios", () => {
  it("the scenario book has no mistakes", () => {
    expect(checkBook(book, weekIds, logIds)).toEqual([]);
    expect(book.collections[0].id).toBe("showcase");
  });

  it("catches mistakes a writer could make", () => {
    const bad: ScenarioBook = {
      collections: [{ id: "c", title: "C", blurb: "", scenarios: ["missing"] }],
      scenarios: [{ id: "Bad Id", title: "", summary: "", caseId: "W-99", script: [{ when: { text: "(" }, by: "Zoe", say: "hi" }], guide: [{ title: "", body: "", target: "nowhere" }] }],
    };
    expect(checkBook(bad, weekIds)).toHaveLength(6);
  });

  it("matches events by kind, person, text, bill and action", () => {
    const hold = ev({ data: { bill_id: "B0407", action: "hold" } });
    expect(matches({ kind: "agent.action", bill: "B0407", action: "hold" }, hold, ctx)).toBe(true);
    expect(matches({ kind: "agent.action", bill: "B0407", action: "pay" }, hold, ctx)).toBe(false);
    expect(matches({ kind: "gate.approved", by: "me" }, ev({ kind: "gate.approved", author: "Priya" }), ctx)).toBe(true);
    expect(matches({ kind: "gate.approved", by: "me" }, ev({ kind: "gate.approved", author: "Dana" }), ctx)).toBe(false);
    expect(matches({ text: "^hold b0708" }, ev({ kind: "human.steer", text: "Hold B0708 please" }), ctx)).toBe(true);
    expect(matches({ bill: "B0402" }, ev({ data: { bill_ids: ["B0401", "B0402"] } }), ctx)).toBe(true);
    expect(anyMatch({ status: "done" }, [], { ...ctx, meta: { status: "done" } as never })).toBe(true);
  });

  it("teammates say their lines when the moment comes, under their own names", async () => {
    const lib = { week: () => JSON.parse(readFileSync(new URL("../fixtures/weekly-cash-run/weeks/W-28.json", import.meta.url), "utf8")), plan: () => ({ actions: [], sweep_to_reserve: 0 }) as never };
    const built = buildRun("r", { kind: "recorded", caseId: "W-28", you: "Marco", scenario: { script: [{ when: { kind: "agent.note" }, by: "Marco", say: "Checked it.", delayMs: 0 }], hold: true } }, lib);
    expect(built.autostart).toBe(false);
    const sims = built.session.meta().participants.filter((p) => p.simulated).map((p) => p.name);
    expect(sims).not.toContain("Marco"); // the visitor is Marco, so the teammate got another name
    built.session.start();
    built.session.emit("agent.note", "Reading the week.");
    await new Promise((r) => setTimeout(r, 5));
    const said = built.session.events.find((e) => e.kind === "human.comment");
    expect(said?.text).toBe("Checked it.");
    expect(said?.author).toBe(sims[0]);
  });
});

describe("replaying logs with policy and pulled approvals", () => {
  it("lets policy steps through, pulls an approval when a step changes, and asks again", async () => {
    const { Session } = await import("./session");
    const { runLog, parseLog } = await import("./agents/steps");
    const log = parseLog(
      JSON.stringify({
        title: "t",
        goal: "g",
        steps: [
          { text: "Buy credits", tool: "purchase", allowed_by: "policy P1", result: { status: "settled" } },
          { text: "Book hotel $120", approval: true, tool: "purchase" },
          { text: "Hotel now $95", amends: 2, tool: "purchase" },
          { text: "Release order", allowed_by: "desk policy" },
          { text: "Order raised", amends: 4 },
        ],
      }),
    );
    expect(log.steps[0]).toMatchObject({ allowed_by: "policy P1", tool: "purchase", result: { status: "settled" } });
    const s = new Session("r", "t", "g", "Priya");
    s.start();
    const done = runLog(s, log);
    const decideNext = async () => {
      for (let i = 0; i < 50 && !s.meta().pendingGates.length; i++) await new Promise((r) => setTimeout(r, 2));
      s.decide("Priya", s.meta().pendingGates[0], true, "");
    };
    await decideNext(); // the hotel
    await decideNext(); // asked again after its approval was pulled
    await decideNext(); // the raised order, after its release was pulled
    await done;
    const kinds = s.events.map((e) => `${e.kind}${e.data?.pulled ? ":pulled" : ""}${e.data?.allowed_by ? ":allowed" : ""}`);
    expect(kinds.filter((k) => k.endsWith(":allowed"))).toHaveLength(2);
    expect(kinds).toContain("gate.withdrawn:pulled");
    expect(s.events.filter((e) => e.kind === "agent.revised" && e.data?.pulled_of !== undefined).map((e) => e.data?.label)).toEqual(["Approval pulled", "Release pulled"]);
    expect(s.events.at(-1)!.text).toBe("Replay finished: 5 of 5 steps run, 0 skipped by people, 3 approved, 2 let through by policy, 2 pulled after a change and asked again.");
    const { buildThread } = await import("./thread");
    const items = buildThread(s.events);
    const pulled = items.find((i) => i.type === "approval" && i.state === "withdrawn");
    expect(pulled).toMatchObject({ by: "Priya", pulled: "Hotel now $95" });
    expect(items.find((i) => i.type === "tool" && i.summary === "Buy credits")).toMatchObject({ name: "purchase", stateText: "Allowed by policy P1" });
  });
});

describe("a review queue, scripted teammates and undo", () => {
  it("queues approvals while the agent keeps going, and ends when the queue is empty", async () => {
    const { Session } = await import("./session");
    const { runLog, parseLog } = await import("./agents/steps");
    const log = parseLog(
      JSON.stringify({
        title: "t",
        goal: "g",
        queue: true,
        steps: [
          { text: "Rule change A", approval: true, tool: "propose_change" },
          { text: "Figure B", allowed_by: "rule T1", tool: "update_knowledge" },
          { text: "Fact C", approval: true, tool: "propose_change" },
          { text: "A's source was corrected", amends: 1, tool: "propose_change" },
        ],
      }),
    );
    expect(log.queue).toBe(true);
    const s = new Session("r", "t", "g", "Priya");
    s.start();
    const done = runLog(s, log, { stepMs: 15 });
    const wait = async (f: () => boolean) => {
      for (let i = 0; i < 200 && !f(); i++) await new Promise((r) => setTimeout(r, 2));
    };
    await wait(() => s.meta().pendingGates.length === 1);
    const a = s.meta().pendingGates[0];
    // The agent gets past step 1 without a decision: C is asked while A is still open.
    await wait(() => s.meta().pendingGates.length === 2);
    expect(s.events.some((e) => e.kind === "agent.action" && e.data?.allowed_by === "rule T1")).toBe(true);
    const c = s.meta().pendingGates[1];
    s.decide("Priya", a, true, "read it");
    // Step 4 pulls A's approval and asks again; C is still open.
    await wait(() => s.events.some((e) => e.data?.pulled));
    await wait(() => s.meta().pendingGates.length === 2);
    s.decide("Priya", c, false, "not ours");
    s.decide("Priya", s.meta().pendingGates[0], true, "the correction changes nothing");
    await done;
    expect(s.events.at(-1)!.text).toBe("Replay finished: 3 of 4 steps run, 1 skipped by people, 2 approved, 1 let through by policy, 1 pulled after a change and asked again.");
  });

  it("scripted teammates approve and undo; the visitor's seat is fixed", async () => {
    const lib = { week: () => undefined, plan: () => undefined };
    const log = {
      title: "t",
      goal: "g",
      queue: true,
      steps: [
        { text: "Figure B", allowed_by: "rule T1", tool: "update_knowledge", summary: "CHG-1 · B" },
        { text: "Rule A", approval: true, tool: "propose_change", summary: "Doc 1 · A" },
      ],
    };
    const built = buildRun(
      "r",
      {
        kind: "log",
        log,
        you: "Priya",
        stepMs: 0,
        scenario: {
          youRole: "steerer",
          teammates: [{ name: "Renee", role: "approver" }],
          script: [
            { when: { kind: "gate.requested" }, each: true, by: "Renee", do: "approve", delayMs: 0, say: "read it" },
            { when: { kind: "gate.approved", by: "Renee" }, by: "Renee", do: "undo", step: 1, delayMs: 0, say: "wrong year label" },
          ],
        },
      },
      lib,
    );
    const s = built.session;
    s.join("Priya", "approver");
    expect(s.roleOf("Priya")).toBe("steerer");
    expect(s.decide("Priya", 99, true, "").ok).toBe(false);
    built.session.start();
    await built.run();
    await new Promise((r) => setTimeout(r, 5));
    const undo = s.events.find((e) => e.kind === "human.undo");
    expect(undo).toMatchObject({ author: "Renee", data: { step: 1, reason: "wrong year label" } });
    expect(s.undo("Renee", 1, "again").ok).toBe(false);
    const { buildThread } = await import("./thread");
    const card = buildThread(s.events).find((i) => i.type === "tool" && i.summary === "CHG-1 · B");
    expect(card).toMatchObject({ state: "undone", stateText: "Undone by Renee", result: { undone_by: "Renee", reason: "wrong year label" } });
  });

  it("the tax desk runs start to finish: 34 in on their own, 21 to the tax lead, one approval pulled, one undo", async () => {
    vi.useFakeTimers();
    try {
      const sc = book.scenarios.find((s) => s.id === "tax-desk")!;
      const log = JSON.parse(readFileSync(new URL("../scenarios/logs/tax-desk.json", import.meta.url), "utf8"));
      const built = buildRun("r", { kind: "log", log, you: "Priya", stepMs: 1500, scenario: { teammates: sc.teammates, script: sc.script, youRole: sc.youRole, hold: true } }, { week: () => undefined, plan: () => undefined });
      const s = built.session;
      s.start();
      const done = built.run();
      let steered = false;
      let handed = false;
      for (let i = 0; i < 400 && s.status !== "done"; i++) {
        await vi.advanceTimersByTimeAsync(1000);
        if (!steered && s.events.some((e) => e.data?.step === 20)) steered = s.steer("Priya", "Checked a few; keep going.").ok;
        if (!handed && s.events.some((e) => e.kind === "gate.requested" && /PCORI/.test(e.text))) handed = s.handoff("Priya", "Omar", "Payroll items for you.").ok;
      }
      await done;
      const ev = s.events;
      expect(ev.filter((e) => e.kind === "agent.action" && /^rule T1/.test(String(e.data?.allowed_by ?? "")))).toHaveLength(34);
      expect(ev.filter((e) => e.kind === "gate.requested")).toHaveLength(22); // 21 + the 414A rule asked again
      expect(ev.filter((e) => e.kind === "gate.approved").every((e) => e.author === "Renee")).toBe(true);
      expect(ev.filter((e) => e.kind === "gate.withdrawn" && e.data?.pulled)).toHaveLength(1);
      expect(ev.find((e) => e.kind === "human.undo")).toMatchObject({ author: "Renee", data: { step: 54 } });
      expect(ev.find((e) => e.kind === "human.comment" && e.author === "Omar")?.text).toMatch(/^Picked up/);
      // The payroll items were approved after Omar picked them up, citing him.
      const payroll = ev.filter((e) => e.kind === "gate.approved" && /Omar/.test(e.text));
      expect(payroll).toHaveLength(7);
      expect(ev.at(-1)!.text).toBe("Replay finished: 73 of 73 steps run, 0 skipped by people, 22 approved, 36 let through by policy, 1 pulled after a change and asked again.");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("a guide sets the pace", () => {
  it("holds the agent while the visitor reads, fast-forwards while waiting, and only for its own visitor", async () => {
    const { Session } = await import("./session");
    const s = new Session("r", "t", "g", "Priya");
    s.start();
    s.pace("Priya", true, false);
    expect(s.meta().held).toBeUndefined(); // not a guided run: ignored
    s.guided = true;
    s.pace("Omar", true, false);
    expect(s.meta().held).toBeUndefined(); // not the guide's visitor
    s.pace("Priya", true, false);
    expect(s.meta().held).toBe(true);
    let through = false;
    const b = s.boundary().then(() => (through = true));
    await new Promise((r) => setTimeout(r, 5));
    expect(through).toBe(false);
    s.pace("Priya", false, true);
    await b;
    expect(s.pace_).toBeLessThan(1);
    expect(s.events.some((e) => /pace|held/.test(e.kind))).toBe(false); // not part of the team's record
  });
});
