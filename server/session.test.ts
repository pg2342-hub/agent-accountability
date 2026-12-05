import { describe, expect, it } from "vitest";
import { derivePanel } from "../shared/panel";
import { parseSteer, runCashRun } from "./agents/cashrun";
import { loadPlans, loadWeeks } from "./fixtures";
import { Session } from "./session";

const tick = () => new Promise((r) => setTimeout(r, 0));
const make = () => {
  const s = new Session("t", "Test", "Goal", "alice", () => 0);
  s.join("alice", "approver");
  s.join("bob", "steerer");
  s.join("carol", "commenter");
  s.join("vic", "viewer");
  return s;
};

describe("roles and baton", () => {
  it("lets only the baton holder steer", () => {
    const s = make();
    expect(s.steer("alice", "hold B0101").ok).toBe(true);
    expect(s.steer("bob", "hold B0102")).toMatchObject({ ok: false });
    expect(s.steer("carol", "hold B0102")).toMatchObject({ ok: false });
  });

  it("moves the baton on handoff, and the old owner can no longer steer", () => {
    const s = make();
    expect(s.handoff("alice", "carol", "")).toMatchObject({ ok: false }); // commenters can't hold it
    expect(s.handoff("alice", "bob", "Taking lunch; watch the sweep").ok).toBe(true);
    expect(s.owner).toBe("bob");
    expect(s.steer("alice", "sweep 1")).toMatchObject({ ok: false });
    expect(s.steer("bob", "sweep 1").ok).toBe(true);
    expect(s.events.at(-2)!.text).toContain("watch the sweep");
  });

  it("only lets someone take the baton from an owner who is offline", () => {
    const s = make();
    expect(s.take("bob")).toMatchObject({ ok: false });
    s.leave("alice");
    expect(s.take("bob").ok).toBe(true);
    expect(s.events.at(-1)!.text).toContain("offline");
  });

  it("keeps viewers read-only", () => {
    const s = make();
    expect(s.comment("vic", "hi")).toMatchObject({ ok: false });
    expect(s.pause("vic")).toMatchObject({ ok: false });
    expect(s.comment("carol", "hi", 1).ok).toBe(true);
    expect(s.events.at(-1)).toMatchObject({ kind: "human.comment", ref: 1 });
  });
});

describe("turn boundaries", () => {
  it("holds steers in the inbox until the agent reaches a boundary, in order", async () => {
    const s = make();
    s.steer("alice", "one");
    s.steer("alice", "two");
    const got = await s.boundary();
    expect(got.map((e) => e.text)).toEqual(["one", "two"]);
    expect(await s.boundary()).toEqual([]);
  });

  it("blocks the agent while paused; only the owner resumes", async () => {
    const s = make();
    s.pause("carol");
    let passed = false;
    s.boundary().then(() => (passed = true));
    await tick();
    expect(passed).toBe(false);
    expect(s.resume("carol")).toMatchObject({ ok: false });
    expect(s.resume("alice").ok).toBe(true);
    await tick();
    expect(passed).toBe(true);
  });
});

describe("gates", () => {
  it("waits for an approver and records who decided", async () => {
    const s = make();
    const p = s.gate("Release $1?", { kind: "payment" });
    const gate = s.meta().pendingGates[0];
    expect(s.status).toBe("waiting");
    expect(s.decide("bob", gate, true, "")).toMatchObject({ ok: false });
    expect(s.decide("alice", gate, false, "")).toMatchObject({ ok: false }); // denial needs a reason
    expect(s.decide("alice", gate, false, "Vendor changed bank details by email").ok).toBe(true);
    expect(await p).toMatchObject({ approved: false, by: "alice" });
    expect(s.events.at(-1)).toMatchObject({ kind: "gate.denied", cause: gate });
  });
});

describe("cash-run replay agent", () => {
  const weeks = loadWeeks();
  const plans = loadPlans();

  it("parses the three steer commands", () => {
    expect(parseSteer("hold b0403 vendor bank change")).toEqual({ kind: "hold", bill: "B0403", reason: "vendor bank change" });
    expect(parseSteer("pay B0405 on 2026-06-01")).toEqual({ kind: "pay", bill: "B0405", date: "2026-06-01" });
    expect(parseSteer("sweep $150,000")).toEqual({ kind: "sweep", amount: 150000 });
    expect(parseSteer("be careful with Brightwave")).toBeNull();
  });

  it("applies a steer at the next boundary and credits it to the person", async () => {
    const s = make();
    const run = runCashRun(s, weeks.get("W-04")!, plans.get("W-04")!);
    s.steer("alice", "hold B0403 confirm the PO first");
    s.steer("alice", "be careful with Brightwave");
    // Approve every gate as it appears.
    const approver = s.subscribe((sig) => {
      if (sig.type === "event" && sig.ev.kind === "gate.requested") queueMicrotask(() => s.decide("alice", sig.ev.seq, true, ""));
    });
    const plan = await run;
    approver();
    const b3 = plan.actions.find((a) => a.bill_id === "B0403")!;
    expect(b3).toMatchObject({ action: "hold", by: "alice", reason: "confirm the PO first" });
    const steerSeq = s.events.find((e) => e.kind === "human.steer" && e.text.startsWith("hold"))!.seq;
    expect(b3.cause).toBe(steerSeq);
    expect(s.events.some((e) => e.kind === "steer.noted" && e.cause === steerSeq + 1)).toBe(true);
    expect(s.status).toBe("done");
    const panel = derivePanel(s.events, []);
    expect(panel.decisions[0]).toMatchObject({ who: "alice" });
    expect(panel.progress).toEqual({ done: 9, total: 9 });
  });

  it("holds a payment when its gate is denied, and keeps the audit link", async () => {
    const s = make();
    const run = runCashRun(s, weeks.get("W-04")!, plans.get("W-04")!);
    s.subscribe((sig) => {
      if (sig.type !== "event" || sig.ev.kind !== "gate.requested") return;
      const deny = sig.ev.data?.kind === "sweep";
      queueMicrotask(() => s.decide("alice", sig.ev.seq, !deny, deny ? "Keep cash until the payout lands" : ""));
    });
    const plan = await run;
    expect(plan.sweep).toBe(0);
    expect(plan.sweepBy).toBe("alice");
    const revised = s.events.find((e) => e.kind === "agent.revised")!;
    expect(s.events[revised.cause! - 1].kind).toBe("gate.denied");
    // Approvals are credited to the approver, not to the agent that asked.
    const decisions = derivePanel(s.events, []).decisions;
    expect(decisions.length).toBeGreaterThan(0);
    expect(decisions.every((d) => d.who === "alice")).toBe(true);
    expect(decisions.at(-1)!.text).toMatch(/^denied: Sweep .* \(Keep cash until the payout lands\)$/);
  });
});
