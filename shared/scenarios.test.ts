import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildRun } from "./runs";
import { anyMatch, checkBook, matches, type ScenarioBook } from "./scenarios";
import type { Ev } from "./types";

const book = JSON.parse(readFileSync(new URL("../scenarios/scenarios.json", import.meta.url), "utf8")) as ScenarioBook;
const weekIds = readdirSync(new URL("../fixtures/weekly-cash-run/weeks/", import.meta.url)).map((f) => f.replace(".json", ""));
const ev = (e: Partial<Ev>): Ev => ({ seq: 1, ts: 0, author: "agent", kind: "agent.action", text: "", ...e });
const ctx = { me: "Priya", teammate: "Marco" };

describe("scenarios", () => {
  it("the scenario book has no mistakes", () => {
    expect(checkBook(book, weekIds)).toEqual([]);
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
