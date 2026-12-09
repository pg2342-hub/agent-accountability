// Turns a real recorded run of the tax change watcher (public repo pg2342-hub/tax-change-watcher)
// into a Baton log: scenarios/logs/tax-desk.json. No model calls: every decision, quote and
// change ID comes from that run (runs/decide/run1.json), and the documents from data/screened.json.
//
//   node tax-desk-log.mjs <path to a clone of tax-change-watcher>
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const SRC = process.argv[2] ?? process.env.TAX_WATCHER;
if (!SRC) throw new Error("Pass the path to a clone of pg2342-hub/tax-change-watcher.");
const read = (p) => JSON.parse(readFileSync(join(SRC, p), "utf8"));
const commit = execFileSync("git", ["-C", SRC, "rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim();

const run = read("runs/decide/run1.json");
const docs = read("data/screened.json");
const results = read("runs/results.json");
const docOf = Object.fromEntries(docs.map((d) => [d.id, d]));
const ledger = run.ledger;

const usd = (n) => `$${Number(n).toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2 })}`;
const md = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
/** "fr:2026-23530" -> "FR 2026-23530", "irb:Notice 2026-60" -> "Notice 2026-60", "news:IR-2026-133" -> "IR-2026-133" */
const docName = (id) => (id.startsWith("fr:") ? `FR ${id.slice(3)}` : id.replace(/^(irb|news|ny):/, ""));
const CHECK = {
  quote_found: "quote is in the document word for word",
  quote_long_enough: "quote is long enough to tie the figure to its sentence or row",
  value_in_quote: "figure is in the quote",
  year_in_document: "year is in the document",
  key_on_file: "fact is already in the knowledge file",
  step_ok: "figure moved no more than 25% from the latest year",
  not_prior_value: "figure is not last year's",
};
const FAILED = {
  value_in_quote: "the figure isn't in its quote",
  quote_long_enough: "the quote is too short to tie the figure to its row",
};
const short = (label) => label.replace(/\s*\([^)]*\)$/, "");
const WHY = {
  rule_change: "a rule change always goes to the tax lead",
  add_fact: "a new fact always goes to the tax lead",
};
const RULES = {
  auto: "rule T1: a new year's figure with every check passed",
  skip: "rule T3: a figure already on file is skipped",
};

const steps = [];
const at = {}; // step numbers worth pointing at, for the guide
const screened = docs.filter((d) => d.screen === "screened_out");
const reasons = Object.entries(screened.reduce((a, d) => ({ ...a, [d.screen_reason]: (a[d.screen_reason] ?? 0) + 1 }), {}))
  .map(([r, n]) => `${n} ${r}${n > 1 ? "s" : ""}`)
  .join(", ");
const rows = run.rows;
const first = docs.map((d) => d.date).sort()[0];
const last = docs.map((d) => d.date).sort().at(-1);

steps.push({
  note: true,
  text:
    `The watcher agent (Claude, claude-opus-5-5) read IRS and Treasury guidance published ${md(first)} to ${md(last)}, 2026: the Internal Revenue Bulletin, IRS documents in the Federal Register and IRS news releases. ` +
    `These are its decisions from a real recorded run over real IRS documents, replayed in date order. ${docs.length} documents came in; code screened out ${screened.length} before the model (${reasons}), and the agent read ${rows.length}. ` +
    `The desk's rules: T1, a new year's figure on a fact marked safe goes in on its own when the quote, figure, year and size checks all pass. T2, rule changes, new facts and figures with a failed check wait for the tax lead. T3, a later copy of a figure already on file is skipped. T4, an approval is pulled if its source document is corrected after sign-off.`,
});

// Documents with nothing to change are grouped into one card per stretch between changes.
let batch = [];
const flush = () => {
  if (!batch.length) return;
  const from = batch[0].date;
  const to = batch.at(-1).date;
  const span = from === to ? md(from) : `${md(from)} to ${md(to)}`;
  steps.push({
    tool: "read_documents",
    summary: `${batch.length} document${batch.length > 1 ? "s" : ""}, ${span}: no change to the knowledge files`,
    args: { from, to, documents: batch.length },
    result: {
      documents: batch.map((r) => ({
        document: docName(r.id),
        title: docOf[r.id]?.title,
        date: r.date,
        agent_call: r.relevance === "not_relevant" ? "not relevant" : "relevant, no change",
        agent_summary: r.summary,
        link: docOf[r.id]?.url,
      })),
    },
    text: `Read ${batch.length} document${batch.length > 1 ? "s" : ""} (${span}); none changes the knowledge files.`,
    label: "No change",
  });
  batch = [];
};

const correction = rows.find((r) => r.id === "fr:C1-2026-23530");
for (const r of rows) {
  if (r === correction) continue; // goes in as the change to the 414A approval, below
  if (!r.ops.length) {
    batch.push(r);
    continue;
  }
  flush();
  const d = docOf[r.id];
  const name = docName(r.id);
  const dupes = [];
  for (const o of r.ops) {
    const base = { document: name, date: r.date, workflow: o.workflow, fact: o.key, label: o.label };
    const evidence = { source_quote: o.source_quote, source_cite: o.source_cite, link: d.url };
    if (o.decision === "already_current") {
      const on = ledger.find((c) => c.workflow === o.workflow && c.key === o.key && c.tax_year === o.tax_year);
      dupes.push({ fact: `${o.workflow}/${o.key}`, year: o.tax_year, value: usd(o.value), on_file_as: on?.id ?? "on file" });
      continue;
    }
    if (o.decision === "auto") {
      const c = ledger.find((x) => x.id === o.change_id);
      if (!c || c.value !== o.value) throw new Error(`${o.change_id} doesn't match the ledger`);
      at[o.change_id] = steps.length + 1;
      steps.push({
        tool: "update_knowledge",
        summary: `${o.change_id} · ${name} · ${short(o.label)}, ${o.tax_year}: ${usd(o.value)}`,
        args: { ...base, tax_year: o.tax_year, value: usd(o.value) },
        result: { change_id: o.change_id, ...evidence, checks_passed: Object.keys(o.checks).filter((k) => o.checks[k]).map((k) => CHECK[k] ?? k) },
        text: `Entered ${o.label} for ${o.tax_year}: ${usd(o.value)} (${o.change_id}, from ${name}).`,
        allowed_by: RULES.auto,
        label: `Entered as ${o.change_id}`,
      });
      continue;
    }
    // review: waits for the tax lead
    const failed = Object.keys(o.checks).filter((k) => !o.checks[k]);
    const why = failed.length ? `check failed: ${failed.map((k) => FAILED[k] ?? `not true that the ${CHECK[k] ?? k}`).join("; ")}` : WHY[o.op];
    const what = o.op === "rule_change" ? "rule change" : o.op === "add_fact" ? `new fact, ${o.tax_year}: ${usd(o.value)}` : `${o.tax_year}: ${usd(o.value)}`;
    at[`${r.id}|${o.key}|${o.tax_year}`] = steps.length + 1;
    steps.push({
      tool: "propose_change",
      summary: `${name} · ${short(o.label)} (${what}): ${why}`,
      args: { ...base, change: o.op.replace(/_/g, " "), ...(o.op === "rule_change" ? {} : { tax_year: o.tax_year, value: usd(o.value) }) },
      result: {
        ...(o.rule_text ? { proposed_rule: o.rule_text } : {}),
        why_it_matters: o.why,
        ...evidence,
        ...(failed.length ? { checks_failed: failed.map((k) => CHECK[k] ?? k) } : {}),
      },
      text: `${name}: proposed ${o.op === "rule_change" ? "a rule change" : o.op === "add_fact" ? "a new fact" : "a figure"} for ${o.label}. It waits for the tax lead (${why}).`,
      approval: true,
      label: o.op === "rule_change" ? "rule change added" : o.op === "add_fact" ? "fact added" : "figure entered",
    });
  }
  if (dupes.length)
    steps.push({
      tool: "skip_duplicates",
      summary: `${name}: ${dupes.length} figure${dupes.length > 1 ? "s" : ""} already on file, skipped`,
      args: { document: name, date: r.date, figures: dupes.length },
      result: { skipped: dupes, link: d.url },
      text: `${name} repeats ${dupes.length} figure${dupes.length > 1 ? "s" : ""} already on file; skipped them.`,
      allowed_by: RULES.skip,
      label: "Skipped",
    });
}
flush();

// Dec 8: the Federal Register corrects the 414A final rules, so their approval is pulled.
const orig = rows.find((r) => r.id === "fr:2026-23530");
const o414 = orig.ops.find((o) => o.key === "auto_enrollment_414a");
const cDoc = docOf[correction.id];
const fix = cDoc.text.match(/On page[\s\S]*?should read\s*``[^']*''\./)?.[0].replace(/\s+/g, " ").replace(/``|''/g, '"').replace(/"\s*should/, '" should');
if (!fix) throw new Error("Couldn't find the correction's text");
const amends = at[`${orig.id}|${o414.key}|${o414.tax_year}`];
at.correction = steps.length + 1;
steps.push({
  tool: "propose_change",
  amends,
  summary: `${docName(orig.id)} · ${short(o414.label)}: its source was corrected on ${md(correction.date)} (${docName(correction.id)}), so it goes back to the tax lead`,
  args: { document: docName(correction.id), date: correction.date, corrects: docName(orig.id), workflow: o414.workflow, fact: o414.key, label: o414.label, change: "rule change" },
  result: {
    correction_text: fix,
    agent_read_of_correction: correction.summary,
    agent_call: "relevant, no change",
    proposed_rule: o414.rule_text,
    source_quote: o414.source_quote,
    source_cite: o414.source_cite,
    link: cDoc.url,
    original: docOf[orig.id].url,
  },
  text: `its source, ${docName(orig.id)}, was corrected on ${md(correction.date)} (${docName(correction.id)}), after sign-off.`,
  label: "rule change added",
});

const r1 = results.runs.run1;
const runs = Object.values(results.runs);
const ops = rows.flatMap((r) => r.ops);
const count = (f) => ops.filter(f).length;
const stats = {
  documents: docs.length,
  screened_out: screened.length,
  read: rows.length,
  entered_on_their_own: count((o) => o.decision === "auto"),
  to_tax_lead: count((o) => o.decision === "review"),
  rule_changes: count((o) => o.decision === "review" && o.op === "rule_change"),
  new_facts: count((o) => o.decision === "review" && o.op === "add_fact"),
  failed_check_figures: count((o) => o.decision === "review" && o.op === "add_year_value"),
  already_on_file: count((o) => o.decision === "already_current"),
  runs: runs.length,
  figures_expected: r1.figures_expected,
  entered_each_run: runs.map((x) => x.figures_entered),
  wrong_each_run: runs.map((x) => x.figures_rejected + x.critical.length),
  missed_change_docs_each_run: runs.map((x) => x.missed_change_docs.length),
  change_docs: r1.strict_change_docs,
  gate_pass: results.go,
  source_commit: commit,
  steps: steps.length + 1,
  at,
};
if (stats.entered_on_their_own !== ledger.length) throw new Error("ledger and decisions disagree");
const wrong = stats.wrong_each_run.reduce((a, b) => a + b, 0);
steps.push({
  note: true,
  text:
    `Recorded run: ${stats.documents} documents, ${stats.screened_out} screened out by code, ${stats.read} read. ${stats.entered_on_their_own} figures went in on their own (rule T1), ` +
    `${stats.to_tax_lead} changes went to the tax lead (${stats.rule_changes} rule changes, ${stats.new_facts} new facts, ${stats.failed_check_figures} figures with a failed check), and ${stats.already_on_file} later copies were skipped. ` +
    `In each of ${stats.runs} runs, ${new Set(stats.entered_each_run).size === 1 ? stats.entered_each_run[0] : stats.entered_each_run.join(", ")} of the ${stats.figures_expected} new figures went in on their own (the other ${stats.failed_check_figures} waited for a person), with ${wrong} wrong and ${stats.missed_change_docs_each_run.reduce((a, b) => a + b, 0)} of ${stats.change_docs} change documents missed.`,
});

const log = {
  source: "Recorded Claude run (claude-opus-5-5)",
  title: "Tax knowledge desk: IRS guidance into the knowledge files",
  goal: "Keep the six workflow knowledge files current with what the IRS and Treasury publish, every change quoted from its source, and every rule change, new fact or failed check signed off by the tax lead.",
  queue: true,
  steps,
};
writeFileSync(new URL("../../scenarios/logs/tax-desk.json", import.meta.url), JSON.stringify(log, null, 1));
mkdirSync(new URL("../../scenarios/data/tax/", import.meta.url), { recursive: true });
writeFileSync(new URL("../../scenarios/data/tax/stats.json", import.meta.url), JSON.stringify(stats, null, 1));
console.log(JSON.stringify(stats, null, 1));
