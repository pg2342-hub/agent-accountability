import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Plan, Week } from "./agents/cashrun";

const dir = fileURLToPath(new URL("../fixtures/weekly-cash-run/", import.meta.url));

/** The 30 synthetic brand-weeks from weekly-cash-run. */
export function loadWeeks(): Map<string, Week> {
  const out = new Map<string, Week>();
  for (const f of readdirSync(dir + "weeks").filter((f) => f.endsWith(".json")).sort()) {
    const w = JSON.parse(readFileSync(dir + "weeks/" + f, "utf8")) as Week;
    out.set(w.case_id, w);
  }
  return out;
}

/** Plans Claude (claude-opus-5-5) wrote for each week, recorded once through the API (run 1). */
export function loadPlans(): Map<string, Plan> {
  const out = new Map<string, Plan>();
  for (const line of readFileSync(dir + "run_1.jsonl", "utf8").split("\n")) {
    if (!line.trim()) continue;
    const r = JSON.parse(line) as { case_id: string; plan: Plan };
    out.set(r.case_id, r.plan);
  }
  return out;
}
