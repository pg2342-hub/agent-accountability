import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Plan } from "../shared/agents/cashrun";
import type { Library } from "../shared/runs";
import type { Week } from "../shared/types";

const dir = fileURLToPath(new URL("../fixtures/weekly-cash-run/", import.meta.url));

/** The 30 synthetic brand-weeks from weekly-cash-run, and the plan Claude recorded for each (run 1). */
export function loadLibrary(): Library & { weeks: Week[] } {
  const weeks = readdirSync(dir + "weeks")
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => JSON.parse(readFileSync(dir + "weeks/" + f, "utf8")) as Week);
  const plans = new Map<string, Plan>();
  for (const line of readFileSync(dir + "run_1.jsonl", "utf8").split("\n")) {
    if (!line.trim()) continue;
    const r = JSON.parse(line) as { case_id: string; plan: Plan };
    plans.set(r.case_id, r.plan);
  }
  const byId = new Map(weeks.map((w) => [w.case_id, w]));
  return { weeks, week: (id) => byId.get(id), plan: (id) => plans.get(id) };
}
