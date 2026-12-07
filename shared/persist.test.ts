import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FileStore } from "../server/store";
import { openCalls, openGates, recordRun, restoreRun, type SavedRun } from "./persist";
import { Session } from "./session";
import type { Ev, Meta } from "./types";

function waitingRun(): Session {
  const s = new Session("r1", "Week 7", "Pay the week", "Priya");
  s.addSimulated("Marco", "steerer");
  s.start();
  s.emit("agent.note", "Working through the bills.");
  s.emit("agent.action", "Bash: ls", { call: true, tool: "Bash" });
  s.requestGate("Release $74,510.60?", { kind: "pay" });
  return s;
}
const save = (s: Session): SavedRun => ({ meta: s.meta(), events: [...s.events], team: "org_A", created: 1, updated: 2 });

describe("saved runs", () => {
  it("finds approvals and tool calls still open", () => {
    const s = waitingRun();
    expect(openGates(s.events)).toEqual([4]);
    expect(openCalls(s.events)).toEqual([3]);
  });

  it("closes out a run that never finished, without inventing anything", () => {
    const back = restoreRun(save(waitingRun()));
    expect(back.status).toBe("done");
    const added = back.events.slice(4).map((e) => [e.kind, e.data?.gate ?? e.data?.done_of]);
    expect(added).toEqual([
      ["gate.withdrawn", 4],
      ["agent.revised", 3],
      ["session.done", undefined],
    ]);
    expect(back.events.at(-1)!.text).toMatch(/^Stopped: Baton restarted/);
    expect(back.meta().pendingGates).toEqual([]);
    expect(back.meta().participants.every((p) => !p.online)).toBe(true);
  });

  it("brings a finished run back as it was", () => {
    const s = new Session("r2", "Done", "goal", "Priya");
    s.start();
    s.finish("All paid.");
    const back = restoreRun(save(s));
    expect(back.events).toEqual(s.events);
    expect(back.status).toBe("done");
  });

  it("takes comments on a restored run but not steering", () => {
    const back = restoreRun(save(waitingRun()));
    back.join("Marco", "commenter");
    expect(back.comment("Marco", "Looked at this after the restart").ok).toBe(true);
    expect(back.steer("Priya", "hold B0707").ok).toBe(false);
  });

  it("saves only what's new, in order, and retries a failed write", async () => {
    const s = new Session("r3", "t", "g", "Priya");
    const writes: { status: string; seqs: number[] }[] = [];
    let fail = true;
    const rec = recordRun(
      s,
      (meta: Meta, fresh: Ev[]) => {
        if (fail) {
          fail = false;
          throw new Error("database away");
        }
        writes.push({ status: meta.status, seqs: fresh.map((e) => e.seq) });
      },
      { debounceMs: 1, onError: () => {} },
    );
    s.start();
    s.emit("agent.note", "one");
    await rec.flush(); // fails
    await rec.flush(); // retried
    s.emit("agent.note", "two");
    await rec.flush();
    await rec.flush(); // nothing new
    rec.stop();
    expect(writes).toEqual([
      { status: "running", seqs: [1, 2] },
      { status: "running", seqs: [3] },
    ]);
  });
});

describe("file store", () => {
  it("keeps runs per team, appends events once, and finds unfinished runs", async () => {
    const store = new FileStore(mkdtempSync(join(tmpdir(), "baton-store-")));
    const s = waitingRun();
    await store.saveRun("r1", "org_A", s.meta(), s.events.slice(0, 2));
    await store.saveRun("r1", "org_A", s.meta(), s.events); // overlaps: no duplicates
    await store.saveRun("b1", "org_B", new Session("b1", "Other", "g", "Sam").meta(), []);
    expect((await store.loadRun("r1"))!.events.map((e) => e.seq)).toEqual([1, 2, 3, 4]);
    expect((await store.listRuns("org_A")).map((r) => r.id)).toEqual(["r1"]);
    expect((await store.runIds()).sort()).toEqual(["b1", "r1"]);
    expect((await store.unfinished()).map((r) => r.meta.id).sort()).toEqual(["b1", "r1"]);
    await store.setDoc("rules:org_A", [{ id: "R1" }]);
    expect(await store.getDoc("rules:org_A")).toEqual([{ id: "R1" }]);
    expect(await store.getDoc("rules:nobody")).toBeNull();
  });
});

describe("projects", () => {
  it("files a run, keeps it through a restore, and groups runs", async () => {
    const { groupByProject, runLabel } = await import("./projects");
    const s = waitingRun();
    const seen: string[] = [];
    s.subscribe((x) => x.type === "meta" && seen.push("meta"));
    s.moveTo("p1");
    s.moveTo("p1"); // no change, no signal
    expect(seen).toEqual(["meta"]);
    expect(restoreRun(save(s)).meta().project).toBe("p1");
    const projects = [{ id: "p1", name: "Showcase", by: "Priya", created: 1 }];
    const runs = [{ id: "a", project: "p1" }, { id: "b" }, { id: "c", project: "gone" }];
    expect(groupByProject(projects, runs).map((g) => [g.project?.id ?? null, g.runs.map((r) => r.id)])).toEqual([
      ["p1", ["a"]],
      [null, ["b", "c"]],
    ]);
    expect(runLabel("Weekly cash run: Omnichannel furniture brand (W-04)")).toBe("W-04 · Omnichannel furniture brand");
    expect(runLabel("Claude Code in dogfood")).toBe("Claude Code in dogfood");
  });
});
