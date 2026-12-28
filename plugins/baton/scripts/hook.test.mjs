import { describe, expect, it } from "vitest";
import { hideContents } from "./hook.mjs";

describe("Baton plugin: hide file contents", () => {
  const write = { session_id: "s", hook_event_name: "PreToolUse", tool_name: "Write", tool_input: { file_path: "/p/a.txt", content: "secret" } };
  it("keeps the path and drops what's written", () => {
    const out = hideContents(write);
    expect(out.tool_input.file_path).toBe("/p/a.txt");
    expect(JSON.stringify(out)).not.toContain("secret");
  });
  it("gives the same input for a call and its result, so Baton can match them", () => {
    const post = { ...write, hook_event_name: "PostToolUse", tool_response: "secret" };
    expect(JSON.stringify(hideContents(post).tool_input)).toBe(JSON.stringify(hideContents(write).tool_input));
    expect(JSON.stringify(hideContents(post))).not.toContain("secret");
  });
  it("leaves shell commands alone, since approvers need to see them", () => {
    const bash = { tool_name: "Bash", tool_input: { command: "rm -rf build" }, tool_response: { stdout: "" } };
    expect(hideContents(bash)).toEqual(bash);
  });
});
