import { describe, expect, it } from "vitest";
import { maskWebhook, watchForApprovals, webhookProblem, type Message } from "./notify";
import { Session } from "./session";

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("approval notifications", () => {
  it("only accepts Slack and Discord chat webhooks", () => {
    expect(webhookProblem("https://hooks.slack.com/services/T000/B000/xyz")).toBeNull();
    expect(webhookProblem("https://discord.com/api/webhooks/123/abc-DEF/slack")).toBeNull();
    expect(webhookProblem("http://hooks.slack.com/services/T000/B000/xyz")).toMatch(/https/);
    expect(webhookProblem("https://example.com/services/x")).toMatch(/Slack/);
    expect(webhookProblem("https://169.254.169.254/latest")).toMatch(/Slack/);
    expect(webhookProblem("not a url")).toMatch(/web address/);
    expect(maskWebhook("https://hooks.slack.com/services/T000/B000/secret")).not.toContain("secret");
  });

  it("posts the request with a link to the run, then the decision", async () => {
    const s = new Session("cc-abc", "Claude Code in work/demo", "goal", "pranav", () => 0);
    s.join("priya", "approver");
    const sent: Message[] = [];
    let url: string | undefined = "https://hooks.slack.com/services/T/B/x";
    watchForApprovals(s, () => url, () => "https://baton.test/#/s/cc-abc", async (_u, m) => void sent.push(m));
    const req = s.requestGate("Run `rm -rf build`", { kind: "tool", tool: "Bash", command: "rm -rf build" });
    s.decide("priya", req.seq, true, "");
    await tick();
    expect(sent[0].text).toContain("Approval needed");
    expect(sent[0].text).toContain("rm -rf build");
    expect(sent[0].text).toContain("<https://baton.test/#/s/cc-abc|");
    expect(sent[1].text).toContain("priya approved it");
    // a denial carries the reason; with no webhook nothing is sent
    const req2 = s.requestGate("Run `git push`", { kind: "tool", tool: "Bash", command: "git push <origin>" });
    s.decide("priya", req2.seq, false, "not yet");
    await tick();
    expect(sent[2].text).toContain("git push &lt;origin&gt;");
    expect(sent[3].text).toContain("denied it");
    expect(sent[3].text).toContain("not yet");
    url = undefined;
    s.requestGate("Run `sudo ls`", { kind: "tool", tool: "Bash", command: "sudo ls" });
    await tick();
    expect(sent).toHaveLength(4);
  });

  it("never lets a failed post reach the run", async () => {
    const s = new Session("cc-x", "t", "g", "pranav", () => 0);
    const logged: string[] = [];
    watchForApprovals(s, () => "https://hooks.slack.com/services/T/B/x", () => "l", async () => Promise.reject(new Error("404")), (m) => logged.push(m));
    s.requestGate("Run `rm -rf a`", { kind: "tool", command: "rm -rf a" });
    await tick();
    expect(logged[0]).toContain("404");
  });
});
