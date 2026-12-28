import { describe, expect, it } from "vitest";
import { loadLibrary } from "../server/fixtures";
import { parseSteer, runCashRun } from "./agents/cashrun";
import { play, rulesPlan } from "./agents/forecast";
import { LOG_TEMPLATE, parseLog, runLog } from "./agents/steps";
import { derivePanel } from "./panel";
import { buildRun } from "./runs";
import { Session } from "./session";
import type { Ev } from "./types";

const tick = () => new Promise((r) => setTimeout(r, 0));
const make = () => {
  const s = new Session("t", "Test", "Goal", "alice", () => 0);
  s.join("alice", "approver");
  s.join("bob", "steerer");
  s.join("carol", "commenter");
  s.join("vic", "viewer");
  s.start();
  return s;
};
/** Approves (or, when `deny` says so, denies) every gate as it appears. */
const autoDecide = (s: Session, who: string, deny: (e: Ev) => string | null = () => null) =>
  s.subscribe((sig) => {
    if (sig.type !== "event" || sig.ev.kind !== "gate.requested") return;
    const ev = sig.ev;
    setTimeout(() => {
      if (!s.isPending(ev.seq)) return;
      const why = deny(ev);
      s.decide(who, ev.seq, !why, why ?? "");
    }, 0);
  });
const lib = loadLibrary();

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

  it("keeps simulated teammates present", () => {
    const s = make();
    s.addSimulated("marco", "steerer");
    s.leave("marco");
    expect(s.meta().participants.find((p) => p.name === "marco")).toMatchObject({ online: true, simulated: true });
  });
});

describe("turn boundaries", () => {
  it("holds steers in the inbox until the agent reaches a boundary, in order", async () => {
    const s = make();
    s.steer("alice", "one");
    s.steer("alice", "two");
    expect((await s.boundary()).map((e) => e.text)).toEqual(["one", "two"]);
    expect(await s.boundary()).toEqual([]);
  });

  it("holds the agent until the run starts", async () => {
    const s = new Session("t", "T", "G", "alice");
    let passed = false;
    s.boundary().then(() => (passed = true));
    await tick();
    expect(s.status).toBe("ready");
    expect(passed).toBe(false);
    s.start();
    await tick();
    expect(passed).toBe(true);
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

describe("cash-run agent", () => {
  it("parses the three steer commands", () => {
    expect(parseSteer("hold b0403 vendor bank change")).toEqual({ kind: "hold", bill: "B0403", reason: "vendor bank change" });
    expect(parseSteer("pay B0405 on 2026-06-01")).toEqual({ kind: "pay", bill: "B0405", date: "2026-06-01" });
    expect(parseSteer("sweep $150,000")).toEqual({ kind: "sweep", amount: 150000 });
    expect(parseSteer("be careful with Brightwave")).toBeNull();
  });

  it("applies a steer at the next boundary and credits it to the person", async () => {
    const s = make();
    const run = runCashRun(s, lib.week("W-04")!, lib.plan("W-04")!);
    s.steer("alice", "hold B0403 confirm the PO first");
    s.steer("alice", "be careful with Brightwave");
    autoDecide(s, "alice");
    const plan = await run;
    const b3 = plan.actions.find((a) => a.bill_id === "B0403")!;
    expect(b3).toMatchObject({ action: "hold", by: "alice", reason: "confirm the PO first" });
    const steerSeq = s.events.find((e) => e.kind === "human.steer" && e.text.startsWith("hold"))!.seq;
    expect(b3.cause).toBe(steerSeq);
    expect(s.events.some((e) => e.kind === "steer.noted" && e.cause === steerSeq + 1)).toBe(true);
    expect(s.status).toBe("done");
    const panel = derivePanel(s.events, []);
    expect(panel.decisions[0]).toMatchObject({ who: "alice" });
    expect(panel.progress).toEqual({ done: 9, total: 9, unit: "bills" });
    expect(panel.plan!.actions.find((a) => a.bill_id === "B0403")!.action).toBe("hold");
  });

  it("holds a payment when its gate is denied, and credits the approver", async () => {
    const s = make();
    const run = runCashRun(s, lib.week("W-04")!, lib.plan("W-04")!);
    autoDecide(s, "alice", (e) => (e.data?.kind === "sweep" ? "Keep cash until the payout lands" : null));
    const plan = await run;
    expect(plan.sweep).toBe(0);
    expect(plan.sweepBy).toBe("alice");
    const revised = s.events.find((e) => e.kind === "agent.revised")!;
    expect(s.events[revised.cause! - 1].kind).toBe("gate.denied");
    const decisions = derivePanel(s.events, []).decisions;
    expect(decisions.every((d) => d.who === "alice")).toBe(true);
    expect(decisions.at(-1)!.text).toMatch(/^denied: Sweep .* \(Keep cash until the payout lands\)$/);
  });

  it("withdraws an open request when a steer changes what it covers, then asks again", async () => {
    const s = make();
    const run = runCashRun(s, lib.week("W-07")!, lib.plan("W-07")!);
    // Approve the large Keystone payment; when the batch is asked, hold one of its bills before anyone decides.
    const batch = await new Promise<Ev>((r) =>
      s.subscribe((sig) => {
        if (sig.type !== "event" || sig.ev.kind !== "gate.requested") return;
        const ev = sig.ev;
        if (ev.data?.kind === "payment") setTimeout(() => s.decide("alice", ev.seq, true, ""), 0);
        if (ev.data?.kind === "batch") r(ev);
      }),
    );
    expect(batch.text).toContain("B0708");
    s.steer("alice", "hold B0708 fraud suspected");
    autoDecide(s, "alice");
    const plan = await run;
    const withdrawn = s.events.find((e) => e.kind === "gate.withdrawn")!;
    expect(withdrawn.data?.gate).toBe(batch.seq);
    expect(s.events[withdrawn.cause! - 1]).toMatchObject({ kind: "human.steer", author: "alice" });
    const again = s.events.filter((e) => e.data?.kind === "batch");
    expect(again.length).toBe(2);
    expect(again[1].text).not.toContain("B0708");
    expect(plan.actions.find((a) => a.bill_id === "B0708")).toMatchObject({ action: "hold", by: "alice" });
  });

  it("asks again when a steer changes a payment that was already approved", async () => {
    const s = make();
    const run = runCashRun(s, lib.week("W-04")!, lib.plan("W-04")!);
    let steered = false;
    s.subscribe((sig) => {
      if (sig.type !== "event" || sig.ev.kind !== "gate.requested") return;
      const ev = sig.ev;
      setTimeout(() => {
        if (!s.isPending(ev.seq)) return;
        if (ev.data?.kind === "sweep" && !steered) {
          steered = true;
          s.steer("alice", "pay B0401 2026-05-28"); // change an approved payment while the sweep waits
          setTimeout(() => s.decide("alice", ev.seq, true, ""), 5);
          return;
        }
        s.decide("alice", ev.seq, true, "");
      }, 0);
    });
    const plan = await run;
    const b1 = plan.actions.find((a) => a.bill_id === "B0401")!;
    expect(b1).toMatchObject({ pay_date: "2026-05-28", by: "alice", approved: true });
    expect(s.events.filter((e) => e.data?.kind === "batch").length).toBe(2);
  });
});

describe("rules agent and forecast", () => {
  it("holds unapproved bills, takes discounts, and sweeps only what stays above the floor", () => {
    const w = lib.week("W-07")!;
    const r = rulesPlan(w);
    expect(r.actions.find((a) => a.bill_id === "B0707")).toMatchObject({ action: "pay", pay_date: "2026-06-17" }); // 2% discount by 6/17
    const after = play(w, { actions: r.actions, sweep: r.sweep });
    expect(after.low).toBeGreaterThanOrEqual(w.policy.operating_floor);
    expect(r.sweep % 1000).toBe(0);
    const unapproved = { ...w, bills: w.bills.map((b, i) => (i === 0 ? { ...b, approval: "pending" } : b)) };
    expect(rulesPlan(unapproved).actions[0]).toMatchObject({ action: "hold" });
  });

  it("runs a visitor's own week end to end", async () => {
    const week = { ...lib.week("W-02")!, case_id: "MINE", brand: { label: "My brand" } };
    const built = buildRun("x", { kind: "week", week, you: "Priya", stepMs: 0 }, lib);
    built.session.start();
    autoDecide(built.session, "Priya");
    await built.run();
    expect(built.session.title).toBe("Your week: My brand");
    expect(built.session.meta().participants.map((p) => p.name)).toEqual(["Priya", "Marco", "Dana"]);
    expect(built.session.status).toBe("done");
  });
});

describe("agent log replay", () => {
  it("reads the template, JSON lines and plain text", () => {
    const t = parseLog(LOG_TEMPLATE);
    expect(t.steps).toHaveLength(6);
    expect(t.steps.filter((s) => s.approval)).toHaveLength(1);
    expect(parseLog('{"text":"a"}\n{"action":"b","risky":true}').steps).toEqual([{ text: "a" }, { text: "b", approval: true }]);
    expect(parseLog("first\nsecond").steps.map((s) => s.text)).toEqual(["first", "second"]);
    expect(parseLog("1. Look up the order\n! Refund $289 to the card\n- Email the customer").steps).toEqual([
      { text: "Look up the order" },
      { text: "Refund $289 to the card", approval: true },
      { text: "Email the customer" },
    ]);
    expect(() => parseLog("{}")).toThrow(/steps/);
  });

  it("skips a step on a steer, withdrawing its open approval", async () => {
    const s = make();
    const log = parseLog(LOG_TEMPLATE);
    const run = runLog(s, log);
    const gate = await new Promise<Ev>((r) => s.subscribe((sig) => sig.type === "event" && sig.ev.kind === "gate.requested" && r(sig.ev)));
    s.steer("alice", "skip 4 over the $200 limit, send to a team lead");
    await run;
    expect(s.events.find((e) => e.kind === "gate.withdrawn")?.data?.gate).toBe(gate.seq);
    expect(s.events.find((e) => e.kind === "agent.revised")!.text).toMatch(/^Skipped step 4 \(alice: over the \$200 limit/);
    expect(s.events.at(-1)!.text).toBe("Replay finished: 5 of 6 steps run, 1 skipped by people, 0 approved.");
  });
});

describe("bills CSV", () => {
  it("reads quoted fields and loose headers, and names what's missing", async () => {
    const { billsFromCsv, parseCsv } = await import("./csv");
    expect(parseCsv('a,"b, c","say ""hi"""\r\n1,2,3\n')).toEqual([["a", "b, c", 'say "hi"'], ["1", "2", "3"]]);
    const rows = billsFromCsv('Vendor,Amount,Due Date,Notes\nAcme,"1,200.50",2026-07-01,"New bank details, call first"\n');
    expect(rows[0]).toMatchObject({ vendor: "Acme", amount: "1,200.50", due_date: "2026-07-01", approval: "approved", note: "New bank details, call first" });
    expect(() => billsFromCsv("vendor,amount\nAcme,5\n")).toThrow(/due_date/);
  });
});

describe("conversation view of a run", () => {
  it("folds acknowledgements, decisions and withdrawals into the items they belong to", async () => {
    const { buildThread } = await import("./thread");
    const s = make();
    const run = runCashRun(s, lib.week("W-07")!, lib.plan("W-07")!);
    const batch = await new Promise<Ev>((r) =>
      s.subscribe((sig) => {
        if (sig.type !== "event" || sig.ev.kind !== "gate.requested") return;
        const ev = sig.ev;
        if (ev.data?.kind === "payment") setTimeout(() => s.decide("alice", ev.seq, true, ""), 0);
        if (ev.data?.kind === "batch") r(ev);
      }),
    );
    s.steer("alice", "hold B0708 fraud suspected");
    s.comment("bob", "agreed", batch.seq);
    autoDecide(s, "alice");
    await run;
    const items = buildThread(s.events);
    const kinds = new Set(items.map((i) => i.type));
    expect([...kinds].sort()).toEqual(["approval", "done", "message", "narration", "system", "tool"]);
    // no raw decision or acknowledgement lines
    expect(items.length).toBeLessThan(s.events.length);
    const steer = items.find((i) => i.type === "message" && i.toAgent);
    expect(steer).toMatchObject({ author: "alice", ack: { state: "applied" } });
    const note = items.find((i) => i.type === "message" && !i.toAgent);
    expect(note).toMatchObject({ author: "bob", ref: { seq: batch.seq } });
    const approvals = items.filter((i) => i.type === "approval");
    expect(approvals.find((a) => a.seq === batch.seq)).toMatchObject({ state: "withdrawn", causeAuthor: "alice" });
    expect(approvals.filter((a) => a.state === "approved").every((a) => a.by === "alice")).toBe(true);
    const b708 = items.filter((i) => i.type === "tool" && i.key === "bill:B0708");
    // It was already planned when Alice held it, so its card changes rather than a new one appearing.
    expect(b708.at(-1)).toMatchObject({ name: "schedule_payment", state: "held", stateText: "Held by alice", changedBy: "alice" });
    const keystone = items.find((i) => i.type === "tool" && i.key === "bill:B0707");
    expect(keystone).toMatchObject({ name: "schedule_payment", state: "approved", stateText: "Approved by alice" });
  });
});

describe("Claude Code bridge", () => {
  const pre = (tool: string, input: Record<string, unknown>) => ({ session_id: "abc12345", hook_event_name: "PreToolUse", tool_name: tool, tool_input: input, cwd: "/work/demo" });
  const post = (tool: string, input: Record<string, unknown>, out: unknown) => ({ session_id: "abc12345", hook_event_name: "PostToolUse", tool_name: tool, tool_input: input, tool_response: out });

  it("lets safe calls run and shows them as live tool cards", async () => {
    const { Bridge } = await import("./bridge");
    const { buildThread } = await import("./thread");
    const b = new Bridge({ owner: "priya", now: () => 0 });
    await b.handle({ session_id: "abc12345", hook_event_name: "UserPromptSubmit", prompt: "Add a hello file", cwd: "/work/demo" });
    expect(await b.handle(pre("Write", { file_path: "/work/demo/hello.txt", content: "hi" }))).toEqual({});
    const s = b.sessionFor("abc12345")!;
    let t = buildThread(s.events).find((i) => i.type === "tool");
    expect(t).toMatchObject({ name: "Write", summary: "demo/hello.txt", state: "running" });
    await b.handle(post("Write", { file_path: "/work/demo/hello.txt", content: "hi" }, { success: true }));
    t = buildThread(s.events).find((i) => i.type === "tool");
    expect(t).toMatchObject({ state: "done" });
    expect(buildThread(s.events).find((i) => i.type === "message")).toMatchObject({ author: "priya", toAgent: true, ack: { state: "applied" } });
  });

  it("closes cards for calls that failed, that Claude Code refused, or that never reported back", async () => {
    const { Bridge } = await import("./bridge");
    const { buildThread } = await import("./thread");
    const b = new Bridge({ owner: "priya", now: () => 0 });
    const ev = (name: string, tool: string, input: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({ session_id: "abc12345", hook_event_name: name, tool_name: tool, tool_input: input, ...extra });
    await b.handle(pre("Bash", { command: "npm test" }));
    await b.handle(pre("Bash", { command: "git log -5" }));
    await b.handle(pre("Read", { file_path: "/work/demo/a.ts" }));
    await b.handle(ev("PostToolUseFailure", "Bash", { command: "npm test" }, { error: "Exit code 1" }));
    await b.handle(ev("PermissionDenied", "Bash", { command: "git log -5" }, { reason: "Not in the allowed tools" }));
    let tools = buildThread(b.sessionFor("abc12345")!.events).filter((i) => i.type === "tool");
    expect(tools.map((t) => t.type === "tool" && t.stateText)).toEqual(["Failed", "Not allowed in Claude Code", "Running"]);
    await b.handle({ session_id: "abc12345", hook_event_name: "Stop" });
    tools = buildThread(b.sessionFor("abc12345")!.events).filter((i) => i.type === "tool");
    expect(tools.map((t) => t.type === "tool" && t.state)).toEqual(["blocked", "blocked", "blocked"]);
    expect(tools.at(-1)).toMatchObject({ stateText: "Didn't run" });
  });

  it("delivers the team's message before the next step by skipping that call", async () => {
    const { Bridge } = await import("./bridge");
    const b = new Bridge({ owner: "priya", now: () => 0 });
    await b.handle(pre("Read", { file_path: "/work/demo/a.ts" }));
    const s = b.sessionFor("abc12345")!;
    s.join("priya", "approver");
    s.steer("priya", "Don't touch the tests folder");
    const a = (await b.handle(pre("Edit", { file_path: "/work/demo/tests/x.ts" }))) as { hookSpecificOutput: { permissionDecision: string; permissionDecisionReason: string } };
    expect(a.hookSpecificOutput.permissionDecision).toBe("deny");
    expect(a.hookSpecificOutput.permissionDecisionReason).toContain("priya: Don't touch the tests folder");
    expect(s.events.some((e) => e.kind === "steer.applied")).toBe(true);
    expect(await b.handle(pre("Edit", { file_path: "/work/demo/src/x.ts" }))).toEqual({}); // next call runs
  });

  it("waits while paused", async () => {
    const { Bridge } = await import("./bridge");
    const b = new Bridge({ owner: "priya", now: () => 0 });
    await b.handle(pre("Read", { file_path: "a" }));
    const s = b.sessionFor("abc12345")!;
    s.join("priya", "approver");
    s.pause("priya");
    let answered = false;
    b.handle(pre("Read", { file_path: "b" })).then(() => (answered = true));
    await tick();
    expect(answered).toBe(false);
    s.resume("priya");
    await tick();
    expect(answered).toBe(true);
  });

  it("asks an approver for risky commands and blocks them on denial or silence", async () => {
    const { Bridge, isRisky } = await import("./bridge");
    expect(isRisky("Bash", { command: "rm -rf build" })).toBe(true);
    expect(isRisky("Bash", { command: "git push origin main" })).toBe(true);
    expect(isRisky("Bash", { command: "ls -la" })).toBe(false);
    expect(isRisky("Write", {}, ["Write"])).toBe(true);
    const b = new Bridge({ owner: "priya", now: () => 0, approvalWaitMs: 30 });
    await b.handle(pre("Read", { file_path: "a" }));
    const s = b.sessionFor("abc12345")!;
    s.join("priya", "approver");
    // approved
    const p1 = b.handle(pre("Bash", { command: "git push origin main" }));
    await tick();
    s.decide("priya", s.meta().pendingGates[0], true, "");
    expect(await p1).toEqual({ systemMessage: "Baton: priya approved this command." });
    // Claude hears who approved it, with the result
    const told = await b.handle(post("Bash", { command: "git push origin main" }, { stdout: "ok" }));
    expect(JSON.stringify(told)).toContain("priya approved this command in Baton");
    expect(await b.handle(post("Read", { file_path: "a" }, "x"))).toEqual({}); // not for calls nobody approved
    // denied, with the reason passed to the agent
    const p2 = b.handle(pre("Bash", { command: "rm -rf dist" }));
    await tick();
    s.decide("priya", s.meta().pendingGates[0], false, "dist is shared");
    expect(JSON.stringify(await p2)).toContain("Denied in Baton by priya: dist is shared");
    // nobody answers: blocked
    const p3 = await b.handle(pre("Bash", { command: "sudo reboot" }));
    expect(JSON.stringify(p3)).toContain("No approver answered");
    expect(s.meta().pendingGates).toEqual([]);
  });
});

describe("corrections that turn into rules", () => {
  const rule = (over: Record<string, unknown>) => ({ id: "R1", kind: "hold-bill", text: "", reason: "fraud attempt", by: "Priya", from: "W-07", created: 0, applied: 0, ...over }) as import("./rules").Rule;

  it("matches bills and commands, and suggests conditions from a correction", async () => {
    const { billMatches, suggestForBill, suggestForCommand, ruleText, nextRuleId } = await import("./rules");
    const b708 = lib.week("W-07")!.bills.find((b) => b.id === "B0708")!;
    expect(billMatches({ field: "note", value: "po box" }, b708)).toBe(true);
    expect(billMatches({ field: "vendor", value: "brightwave media" }, b708)).toBe(true);
    expect(billMatches({ field: "amount_over", value: 10000 }, b708)).toBe(false);
    expect(suggestForBill(b708)[0]).toEqual({ field: "note", value: "remittance" });
    expect(suggestForCommand("rm -rf dist && ls")).toEqual({ field: "command", value: "rm -rf dist" });
    expect(ruleText("hold-bill", { field: "note", value: "PO box" })).toBe('Hold bills when a note mentions "PO box".');
    expect(nextRuleId([rule({ id: "R1" }), rule({ id: "R4" })])).toBe("R5");
  });

  it("the cash agent holds matching bills by rule, and people still win", async () => {
    const { buildThread } = await import("./thread");
    const s = make();
    const r = rule({ match: { field: "note", value: "PO box" }, text: 'Hold bills when a note mentions "PO box".' });
    const run = runCashRun(s, lib.week("W-07")!, lib.plan("W-07")!, { rules: [r] });
    autoDecide(s, "alice");
    const plan = await run;
    expect(plan.actions.find((a) => a.bill_id === "B0708")).toMatchObject({ action: "hold", by: "rule R1 · Priya" });
    expect(s.events.some((e) => e.data?.rule === "R1")).toBe(true);
    const card = buildThread(s.events).find((i) => i.type === "tool" && i.key === "bill:B0708");
    expect(card).toMatchObject({ state: "held", changedBy: "rule R1 · Priya" });
    // a person's message overrides the rule
    const s2 = make();
    const run2 = runCashRun(s2, lib.week("W-07")!, lib.plan("W-07")!, { rules: [r] });
    s2.steer("alice", "pay B0708 2026-06-23");
    autoDecide(s2, "alice");
    expect((await run2).actions.find((a) => a.bill_id === "B0708")).toMatchObject({ action: "pay", by: "alice" });
  });

  it("Claude Code: block rules stop matching commands, guidance arrives once", async () => {
    const { Bridge } = await import("./bridge");
    const rules = [
      rule({ id: "R2", kind: "block-command", match: { field: "command", value: "rm -rf dist" }, text: "Block commands when the command contains `rm -rf dist`.", reason: "dist is shared" }),
      rule({ id: "R3", kind: "guidance", text: "Never touch the migrations folder." }),
    ];
    const b = new Bridge({ owner: "priya", now: () => 0, rules: () => rules });
    const first = (await b.handle({ session_id: "s1", hook_event_name: "UserPromptSubmit", prompt: "clean up", cwd: "/w" })) as { hookSpecificOutput?: { additionalContext: string } };
    expect(first.hookSpecificOutput?.additionalContext).toContain("R3 (Priya): Never touch the migrations folder.");
    expect(await b.handle({ session_id: "s1", hook_event_name: "UserPromptSubmit", prompt: "again" })).toEqual({});
    const a = await b.handle({ session_id: "s1", hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "rm -rf dist" } });
    expect(JSON.stringify(a)).toContain("Blocked by your team's Baton rule R2 (from Priya)");
    const s = b.sessionFor("s1")!;
    expect(s.meta().pendingGates).toEqual([]); // no approver needed: the rule decided
    expect(s.events.some((e) => e.data?.rule === "R2")).toBe(true);
  });
});
