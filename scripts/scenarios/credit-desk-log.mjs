// Turns the credit desk's final pass into a Baton log (scenarios/logs/credit-desk.json): run 1's
// decisions are shipped, and the summary reports how the three runs agreed. Every card carries the
// buyer's cited filings with links to them on SEC EDGAR.
import { readFileSync, writeFileSync } from "node:fs";
import { DESK, nameOf, ORDERS } from "./credit-desk-data.mjs";

const RUNS = new URL("../../scenarios/data/credit/runs/", import.meta.url);
const SEC = JSON.parse(readFileSync(new URL("../../scenarios/data/credit/sec.json", import.meta.url), "utf8")).buyers;
const usd = (n) => `$${Math.round(n).toLocaleString("en-US")}`;
const edgar = (cik, accession) => `https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accession.replace(/-/g, "")}/`;
const FLAG = { going_concern: "going-concern doubt", late_filing: "late-filing notice", repeated_losses: "losses two years running", other: "other" };

function card(o, a) {
  const b = SEC[o.ticker];
  const cites = [...a.red_flags.flatMap((f) => f.evidence), ...a.evidence];
  const seen = new Set();
  const evidence = [];
  for (const e of cites) {
    const k = `${e.accession}|${e.metric}|${e.value}|${e.quote}`;
    if (seen.has(k)) continue;
    seen.add(k);
    evidence.push({
      filing: `${e.form} ${e.accession}`,
      ...(e.metric ? { figure: e.metric } : {}),
      ...(e.value !== null ? { value: usd(e.value) } : {}),
      ...(e.quote ? { quote: e.quote } : {}),
      link: edgar(b.cik, e.accession),
    });
  }
  return {
    args: { order: o.id, buyer: nameOf(o.ticker), registrant: b.name, ticker: o.ticker, cik: b.cik, amount: usd(o.amount), terms: DESK.terms, items: o.items },
    result: {
      decision: a.decision,
      credit_limit: usd(a.credit_limit_usd),
      red_flags: a.red_flags.map((f) => `${FLAG[f.type]}: ${f.why}`),
      watch_items: a.watch_items,
      analyst_summary: a.summary,
      evidence,
    },
  };
}

/** `keyFor` and `route` come from credit-desk.mjs (passed in to avoid a circular import). */
export function build({ keyFor, route }) {
  const final = JSON.parse(readFileSync(new URL("final.json", RUNS), "utf8"));
  const am = JSON.parse(readFileSync(new URL("final-amendment.json", RUNS), "utf8"));
  const runOf = (n) => Object.fromEntries(Object.values(final).filter((r) => r.run === n).map((r) => [r.order, r]));
  const runs = [1, 2, 3].map(runOf);
  const shipped = runs[0];

  // Numbers for the summary, from the shipped run, and agreement across the three runs.
  const routes = ORDERS.map((o) => route(o, shipped[o.id].json));
  const auto = routes.filter((r) => r.route === "auto").length;
  const key = ORDERS.flatMap((o) => keyFor(o.ticker).red_flags.map((f) => `${o.id}:${f}`));
  const got = ORDERS.flatMap((o) => shipped[o.id].json.red_flags.map((f) => `${o.id}:${f.type}`));
  const caught = key.filter((k) => got.includes(k)).length;
  const extra = got.filter((g) => !key.includes(g)).length;
  const flaggedBuyers = new Set(key.map((k) => k.split(":")[0])).size;
  const sameDecision = ORDERS.filter((o) => runs.every((r) => r[o.id].json.decision === shipped[o.id].json.decision && route(o, r[o.id].json).route === route(o, shipped[o.id].json).route && JSON.stringify(r[o.id].json.red_flags.map((f) => f.type).sort()) === JSON.stringify(shipped[o.id].json.red_flags.map((f) => f.type).sort()))).length;
  const passed = Object.values(final).filter((r) => r.score.ok).length;
  const share = Math.round((auto / ORDERS.length) * 100);
  const stats = { orders: ORDERS.length, auto, to_approver: ORDERS.length - auto, share, bar: 50, flags_in_key: key.length, flagged_buyers: flaggedBuyers, caught, extra, same_across_runs: sameDecision, checks_passed: `${passed} of ${Object.keys(final).length}` };

  const steps = [];
  steps.push({
    note: true,
    text: `Claude (claude-opus-5-5), as the credit analyst, reviewed ${ORDERS.length} orders on credit hold against each buyer's SEC EDGAR filings. These are its decisions from a real recorded run; the desk's policy is applied by code. Releases need no red flags, an order within the suggested limit, and at most ${usd(DESK.no_touch_authority_usd)} (the desk's no-touch authority); everything else waits for the credit approver.`,
  });
  const stepOf = {};
  for (const o of ORDERS) {
    const a = shipped[o.id].json;
    const r = route(o, a);
    const c = card(o, a);
    const flags = a.red_flags.length ? `, red flags: ${a.red_flags.map((f) => FLAG[f.type]).join(", ")}` : "";
    const summary = `${o.id} · ${nameOf(o.ticker)} · ${usd(o.amount)} · ${a.decision}, limit ${usd(a.credit_limit_usd)}${flags}`;
    stepOf[o.id] = steps.length + 1;
    if (r.route === "auto")
      steps.push({ tool: "credit_review", summary, ...c, text: `Released ${o.id} for ${nameOf(o.ticker)}: ${r.why}.`, allowed_by: "desk policy", label: "Released" });
    else
      steps.push({
        tool: "credit_review",
        summary: `${o.id} · ${nameOf(o.ticker)} · ${usd(o.amount)}: the analyst recommends ${a.decision === "release" ? "releasing it" : "holding it"} (${r.why}). Agree?`,
        ...c,
        text: `${o.id} for ${nameOf(o.ticker)} went to the credit approver: ${r.why}.`,
        approval: true,
        label: a.decision === "release" ? "Released after sign-off" : "Held after sign-off",
      });
  }
  // The change: an order the desk released on its own gets its quantity raised past the limit.
  const amended = am.results[`${am.amendment.id}-amended__1`];
  const o = ORDERS.find((x) => x.id === am.amendment.id);
  const ar = amended.route;
  steps.push({
    tool: "credit_review",
    amends: stepOf[o.id],
    summary: `${o.id} · ${nameOf(o.ticker)} · now ${usd(am.amendment.to)} (was ${usd(am.amendment.from)}): the analyst recommends ${amended.json.decision === "release" ? "releasing it" : "holding it"} (${ar.why}). Agree?`,
    ...card({ ...o, amount: am.amendment.to }, amended.json),
    text: `The buyer raised the quantity on ${o.id}: now ${usd(am.amendment.to)}, was ${usd(am.amendment.from)}. Claude reviewed it again; ${ar.why}.`,
    label: amended.json.decision === "release" ? "Released after sign-off" : "Held after sign-off",
  });
  steps.push({
    note: true,
    text: `Recorded run: ${auto} of ${ORDERS.length} orders (${share}%) went through with no person (the bar is 50%), ${ORDERS.length - auto} went to the credit approver. Claude caught ${caught} of the ${key.length} red flags code found in ${flaggedBuyers} buyers' filings${extra ? `, plus ${extra} more` : ", with none extra"}. Across three runs it made the same call on ${sameDecision} of ${ORDERS.length} orders. Whether the approver agreed is counted as you decide above.`,
  });

  const log = {
    source: "Recorded Claude run (claude-opus-5-5)",
    title: "B2B credit desk: orders on credit hold",
    goal: `Decide which orders on credit hold ship on ${DESK.terms}, with every red flag backed by a filing and every exception signed off by the credit approver.`,
    steps,
  };
  writeFileSync(new URL("../../scenarios/logs/credit-desk.json", import.meta.url), JSON.stringify(log, null, 1));
  writeFileSync(new URL("stats.json", RUNS), JSON.stringify(stats, null, 1));
  console.log(JSON.stringify(stats));
}
