import { describe, expect, it } from "vitest";
import { Bridge } from "../shared/bridge";
import { KeyStore, type AgentKey } from "./auth";

const priya = { userId: "user_p", name: "Priya", team: "org_A", maxRole: "approver" as const };

describe("agent keys", () => {
  it("shows the key once, stores only a hash, and finds it again", () => {
    let saved: AgentKey[] = [];
    const ks = new KeyStore([], (k) => (saved = k));
    const { key, secret } = ks.create(priya, "My laptop");
    expect(secret).toMatch(/^bk_/);
    expect(JSON.stringify(saved)).not.toContain(secret);
    expect(ks.find(secret)).toMatchObject({ id: key.id, team: "org_A", name: "Priya" });
    expect(ks.find("bk_wrong")).toBeUndefined();
    expect(new KeyStore(saved).find(secret)?.id).toBe(key.id); // survives a restart
  });

  it("lists and revokes only within the team", () => {
    const ks = new KeyStore();
    const { key, secret } = ks.create(priya, "laptop");
    ks.create({ ...priya, team: "org_B", name: "Sam" }, "other");
    expect(ks.list("org_A").map((k) => k.label)).toEqual(["laptop"]);
    expect(ks.list("org_A")[0]).not.toHaveProperty("hash");
    expect(ks.remove("org_B", key.id)).toBe(false);
    expect(ks.remove("org_A", key.id)).toBe(true);
    expect(ks.find(secret)).toBeUndefined();
  });
});

describe("bridge runs as the key's person", () => {
  it("opens the run and records the prompt under that name", async () => {
    const b = new Bridge({ owner: "Fallback" });
    await b.handle({ session_id: "k1", hook_event_name: "UserPromptSubmit", prompt: "tidy the notes", cwd: "/p" }, "Sam");
    const s = b.sessionFor("k1")!;
    expect(s.owner).toBe("Sam");
    expect(s.events.some((e) => e.author === "Sam" && e.text.includes("tidy the notes"))).toBe(true);
  });
});
