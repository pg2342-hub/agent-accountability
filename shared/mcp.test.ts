import { describe, expect, it } from "vitest";
import { answerRpc, initializeResult, McpHub, TOOLS } from "./mcp";
import type { Rule } from "./rules";
import type { Session } from "./session";

const link = (id: string) => `https://baton.test/#/s/${id}`;
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
const rule: Rule = { id: "R1", kind: "guidance", text: "List files before deleting them", reason: "We lost a folder once", by: "Priya", from: "cc-1", created: 0, applied: 0 };

function setup(waitMs = 40) {
  const made: Session[] = [];
  const hub = new McpHub({ rules: () => [rule], waitMs, now: () => 0 }, (s) => made.push(s));
  hub.open("conn-1234abcd", "Pranav", "Claude");
  const call = (name: string, args: Record<string, unknown> = {}) => hub.call("conn-1234abcd", name, args, link);
  return { hub, made, call };
}

describe("Baton over MCP", () => {
  it("opens a run for the task, with a link, and reads the team's rules", async () => {
    const { made, call } = setup();
    const r = await call("start_task", { task: "Clean up old build folders" });
    expect(r.content[0].text).toContain("https://baton.test/#/s/mcp-conn-123");
    expect(made).toHaveLength(1);
    expect(made[0].title).toBe("Clean up old build folders");
    const rules = await call("get_team_rules");
    expect(rules.content[0].text).toContain("R1 (guidance, from Priya): List files before deleting them Why: We lost a folder once");
  });

  it("asks the team and returns the answer, or a request id to check later", async () => {
    const { hub, call } = setup();
    await call("start_task", { task: "t" });
    const s = hub.sessionFor("conn-1234abcd")!;
    s.join("Priya", "approver");
    const asking = call("ask_team", { question: "Which folder is safe to delete?" });
    await tick();
    s.comment("Priya", "Only build/, never dist/");
    const a = await asking;
    expect(a.data).toMatchObject({ status: "answered" });
    expect(a.content[0].text).toContain("Priya: Only build/, never dist/");
    // nobody answers in time: pending, then answered later
    const p = await call("ask_team", { question: "And the cache?" });
    expect(p.data).toMatchObject({ status: "pending" });
    const id = p.data!.request_id as number;
    s.comment("Priya", "Leave the cache");
    expect((await call("check_request", { request_id: id })).content[0].text).toContain("Leave the cache");
  });

  it("asks an approver: approved, denied with the reason, or pending", async () => {
    const { hub, call } = setup();
    await call("start_task", { task: "t" });
    const s = hub.sessionFor("conn-1234abcd")!;
    s.join("Priya", "approver");
    const one = call("request_approval", { action: "rm -rf build", reason: "stale" });
    await tick();
    s.decide("Priya", s.meta().pendingGates[0], true, "");
    expect((await one).data).toMatchObject({ status: "approved", by: "Priya" });
    const two = call("request_approval", { action: "git push --force" });
    await tick();
    s.decide("Priya", s.meta().pendingGates[0], false, "Not on main");
    const denied = await two;
    expect(denied.data).toMatchObject({ status: "denied", reason: "Not on main" });
    expect(denied.content[0].text).toContain("Don't take the action");
    const three = await call("request_approval", { action: "drop table users" });
    expect(three.data).toMatchObject({ status: "pending" });
    expect(s.meta().pendingGates).toHaveLength(1); // still open for an approver
    await call("finish_task", { summary: "Done" });
    expect(s.meta().pendingGates).toHaveLength(0);
    expect(s.status).toBe("done");
  });

  it("hands over the team's messages with a progress update, and says when it's paused", async () => {
    const { hub, call } = setup();
    await call("start_task", { task: "t" });
    const s = hub.sessionFor("conn-1234abcd")!;
    s.steer("Pranav", "Skip the tests folder");
    expect((await call("report_progress", { update: "Deleting build/" })).content[0].text).toContain("Pranav: Skip the tests folder");
    s.pause("Pranav");
    expect((await call("report_progress", { update: "Next step" })).content[0].text).toContain("paused you");
  });

  it("speaks MCP: initialize, tools with titles and hints, errors for unknown tools", async () => {
    expect(initializeResult("2025-06-18", "x")).toMatchObject({ protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "baton" } });
    expect(initializeResult("1999-01-01", "x").protocolVersion).toBe("2025-11-25");
    for (const t of TOOLS) {
      expect(t.annotations.title).toBeTruthy();
      expect(typeof t.annotations.readOnlyHint).toBe("boolean");
      expect(t.name.length).toBeLessThanOrEqual(64);
    }
    const { hub } = setup();
    const list = await answerRpc(hub, "conn-1234abcd", { jsonrpc: "2.0", id: 1, method: "tools/list" }, link);
    expect((list!.result as { tools: unknown[] }).tools).toHaveLength(TOOLS.length);
    expect(await answerRpc(hub, "conn-1234abcd", { jsonrpc: "2.0", method: "notifications/initialized" }, link)).toBeNull();
    const called = await answerRpc(hub, "conn-1234abcd", { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "get_team_rules", arguments: {} } }, link);
    expect(Object.keys(called!.result as object)).toEqual(["content"]); // text only goes out
    const bad = await answerRpc(hub, "conn-1234abcd", { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "nope" } }, link);
    expect(bad!.error?.code).toBe(-32602);
  });
});
