// The weekly-cash-run fixtures, bundled into the page so the demo needs no server.
import type { Plan } from "../../shared/agents/cashrun";
import type { Library } from "../../shared/runs";
import type { Week } from "../../shared/types";
import runRaw from "../../fixtures/weekly-cash-run/run_1.jsonl?raw";

const files = import.meta.glob<Week>("../../fixtures/weekly-cash-run/weeks/*.json", { eager: true, import: "default" });

export const WEEKS: Week[] = Object.values(files).sort((a, b) => a.case_id.localeCompare(b.case_id));
const byId = new Map(WEEKS.map((w) => [w.case_id, w]));
const plans = new Map<string, Plan>();
for (const line of runRaw.split("\n")) {
  if (!line.trim()) continue;
  const r = JSON.parse(line) as { case_id: string; plan: Plan };
  plans.set(r.case_id, r.plan);
}

export const library: Library = { week: (id) => byId.get(id), plan: (id) => plans.get(id) };
