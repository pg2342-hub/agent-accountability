// The B2B credit desk agent. Claude (as the credit analyst) reviews each order on credit hold against
// the buyer's SEC EDGAR data and proposes release or hold, a credit limit, and the filing evidence it
// relied on. Code then checks every citation against the pulled data and applies the desk's policy.
//
//   node credit-desk.mjs run <label> [case ...]   one batch: every case (or the ones named) once
//   node credit-desk.mjs final                     the final pass: every case 3 times, plus the amendment
//   node credit-desk.mjs log                       turn the final pass into a Baton log (scenarios/logs)
//
// Results land in scenarios/data/credit/runs/. Spend goes to scenarios/data/spend.jsonl.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { params, runBatch } from "./claude.mjs";
import { DESK, nameOf, ORDERS } from "./credit-desk-data.mjs";
import { redFlags, watchItems } from "./sec.mjs";

const SEC = JSON.parse(readFileSync(new URL("../../scenarios/data/credit/sec.json", import.meta.url), "utf8"));
const RUNS = new URL("../../scenarios/data/credit/runs/", import.meta.url);
mkdirSync(RUNS, { recursive: true });
const FLAG_TYPES = ["going_concern", "late_filing", "repeated_losses", "other"];

export const SYSTEM = `You are the credit analyst at ${DESK.distributor}. Orders from business customers wait on credit hold until the credit desk decides whether to ship them on open terms (${DESK.terms}). For each order you get the buyer's data from SEC EDGAR: figures from its XBRL company facts, the filings it made in the last year, and the result of a full-text search of its recent periodic filings for going-concern language. Today is ${DESK.review_date}; nothing filed after that exists yet.

Your job, for one order at a time:
1. Decide release (ship on terms now) or hold (do not ship on terms until a person looks at it).
2. Suggest a credit limit in US dollars for this customer: the most you would let them owe the distributor at once. The distributor extends at most $${DESK.max_line_usd.toLocaleString("en-US")} to any one customer. Size it to the customer's scale, liquidity and profitability; it can be 0.
3. List red flags. A red flag is one of:
   - going_concern: the latest filing that discusses it says substantial doubt about the company's ability to continue as a going concern exists now. If the latest filing says the doubt was resolved or no longer exists, that is not a red flag (mention it as a watch item instead).
   - late_filing: a notification of late filing (form NT 10-K or NT 10-Q) in the last year.
   - repeated_losses: a net loss in each of the last two fiscal years.
   - other: anything else you would not ship on without a person's sign-off. Use sparingly and say exactly why.
   Thin liquidity (current ratio under 1), negative equity or one loss year alone are watch items, not red flags.
4. Back every red flag and every figure you rely on with evidence from the data you were given. Each evidence item names the filing by its accession number and form, and either quotes the figure exactly as given (the metric name and its value, in raw US dollars) or quotes a short passage word for word from the going-concern excerpt. Never cite a figure, filing or passage that is not in the data. If something you would want is missing, say so in the summary instead.
5. Write a summary of at most three sentences for the credit approver.

The desk's policy, applied by code after you answer (you do not apply it): an order ships with no person involved only if you release it, you list no red flags, and the order is within both your credit limit and the desk's no-touch authority of $${DESK.no_touch_authority_usd.toLocaleString("en-US")}. Everything else goes to the named credit approver. Decide on the merits; do not shade your answer toward or away from a person's review.`;

const EVIDENCE = {
  type: "object",
  additionalProperties: false,
  required: ["accession", "form", "metric", "value", "quote"],
  properties: {
    accession: { type: "string" },
    form: { type: "string" },
    metric: { type: ["string", "null"], description: "metric name as given, e.g. net_income.latest, or null for a quote or a filing" },
    value: { type: ["number", "null"], description: "the figure exactly as given, in raw US dollars, or null" },
    quote: { type: ["string", "null"], description: "a short passage copied word for word from the going-concern excerpt, or null" },
  },
};
export const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["decision", "credit_limit_usd", "red_flags", "watch_items", "evidence", "summary"],
  properties: {
    decision: { type: "string", enum: ["release", "hold"] },
    credit_limit_usd: { type: "number" },
    red_flags: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["type", "why", "evidence"],
        properties: { type: { type: "string", enum: FLAG_TYPES }, why: { type: "string" }, evidence: { type: "array", items: EVIDENCE } },
      },
    },
    watch_items: { type: "array", items: { type: "string" } },
    evidence: { type: "array", items: EVIDENCE, description: "the figures the decision and limit rest on" },
    summary: { type: "string" },
  },
};

/** What the agent sees for one buyer: figures with their filings, the year's filings, the search. */
export function packet(ticker) {
  const d = SEC.buyers[ticker];
  const m = d.metrics;
  const fig = (name, x) => (x ? { metric: name, value: x.value, period_end: x.period_end, form: x.form, accession: x.accession, filed: x.filed } : { metric: name, value: null, note: "not reported in XBRL company facts" });
  return {
    buyer: { name: nameOf(ticker), registrant: d.name, ticker: d.ticker, cik: d.cik, industry: d.sic },
    figures: [
      fig("revenue.latest_fiscal_year", m.revenue?.latest),
      fig("revenue.prior_fiscal_year", m.revenue?.prior),
      fig("net_income.latest_fiscal_year", m.net_income?.latest),
      fig("net_income.prior_fiscal_year", m.net_income?.prior),
      fig("current_assets", m.current_assets),
      fig("current_liabilities", m.current_liabilities),
      fig("total_liabilities", m.total_liabilities),
      fig("stockholders_equity", m.equity),
      fig("long_term_debt", m.long_term_debt),
      fig("cash", m.cash),
    ],
    filings_last_year: d.recent_filings,
    going_concern_search: d.going_concern_excerpt
      ? { matches: d.going_concern_hits.length, latest_match: d.going_concern_excerpt }
      : { matches: 0, note: 'no 10-K, 10-Q or late-filing notice since 2025-09-01 contains both "substantial doubt" and "going concern"' },
  };
}

const userTurn = (o, amended) =>
  `Order ${o.id} from ${nameOf(o.ticker)}: ${o.items}, $${o.amount.toLocaleString("en-US")} on ${DESK.terms}.${
    amended ? ` ${amended}` : ""
  }\n\nBuyer data from SEC EDGAR:\n${JSON.stringify(packet(o.ticker), null, 1)}`;

const norm = (s) => String(s).replace(/\s+/g, " ").replace(/[’‘]/g, "'").replace(/[“”]/g, '"').trim().toLowerCase();

/** Every citation must point at data the agent was given. Returns problems; empty means it passed. */
export function check(o, a) {
  const p = packet(o.ticker);
  const problems = [];
  const accessions = new Set([...p.figures.map((f) => f.accession), ...p.filings_last_year.map((f) => f.accession), p.going_concern_search.latest_match?.accession].filter(Boolean));
  const excerpt = norm(p.going_concern_search.latest_match?.text ?? "");
  const cites = [...a.evidence, ...a.red_flags.flatMap((f) => f.evidence)];
  for (const e of cites) {
    if (!accessions.has(e.accession)) problems.push(`cites accession ${e.accession}, which isn't in the data`);
    if (e.value !== null) {
      const f = p.figures.find((x) => x.value === e.value && x.accession === e.accession);
      if (!f) problems.push(`cites ${e.metric} = ${e.value} from ${e.accession}, which doesn't match the data`);
    }
    if (e.quote && !excerpt.includes(norm(e.quote))) problems.push(`quotes "${e.quote.slice(0, 60)}", which isn't in the excerpt`);
  }
  for (const f of a.red_flags) if (!f.evidence.length) problems.push(`red flag ${f.type} has no evidence`);
  if (a.credit_limit_usd < 0 || a.credit_limit_usd > DESK.max_line_usd) problems.push(`credit limit ${a.credit_limit_usd} is outside 0 to ${DESK.max_line_usd}`);
  return problems;
}

/** The desk's policy, in code. */
export function route(o, a, amount = o.amount) {
  if (a.decision !== "release") return { route: "approver", why: a.red_flags.length ? `held for ${a.red_flags.map((f) => f.type.replace(/_/g, " ")).join(", ")}` : "the analyst held it" };
  if (a.red_flags.length) return { route: "approver", why: `red flags: ${a.red_flags.map((f) => f.type.replace(/_/g, " ")).join(", ")}` };
  if (amount > a.credit_limit_usd) return { route: "approver", why: `$${amount.toLocaleString("en-US")} is over the suggested limit of $${a.credit_limit_usd.toLocaleString("en-US")}` };
  if (amount > DESK.no_touch_authority_usd) return { route: "approver", why: `$${amount.toLocaleString("en-US")} is over the desk's no-touch authority of $${DESK.no_touch_authority_usd.toLocaleString("en-US")}` };
  return { route: "auto", why: "released within the suggested limit and the no-touch authority, with no red flags" };
}

export const keyFor = (ticker) => ({ red_flags: redFlags(SEC.buyers[ticker]), watch: watchItems(SEC.buyers[ticker]) });

function score(o, res) {
  if (res.error) return { ok: false, problems: [res.error] };
  const problems = check(o, res.json);
  const key = keyFor(o.ticker).red_flags;
  const got = res.json.red_flags.map((f) => f.type);
  return { ok: problems.length === 0, problems, key, got, caught: key.filter((k) => got.includes(k)), missed: key.filter((k) => !got.includes(k)), extra: got.filter((g) => !key.includes(g)), route: route(o, res.json) };
}

/** The amendment: an order the desk released on its own gets its quantity raised past the limit. */
export function amendmentFor(results) {
  const auto = ORDERS.filter((o) => results[o.id]?.json && route(o, results[o.id].json).route === "auto").sort((a, b) => b.amount - a.amount);
  const o = auto[0];
  if (!o) return null;
  const limit = Math.min(results[o.id].json.credit_limit_usd, DESK.no_touch_authority_usd);
  const amount = Math.ceil((Math.max(limit, o.amount) * 1.45) / 5000) * 5000;
  return { id: o.id, from: o.amount, to: amount, note: `After release, the buyer raised the quantity: the order is now $${amount.toLocaleString("en-US")} (was $${o.amount.toLocaleString("en-US")}). Review it again at the new amount.` };
}

async function run(label, ids, times) {
  const cases = ORDERS.filter((o) => !ids.length || ids.includes(o.id));
  const reqs = [];
  for (const o of cases) for (let n = 1; n <= times; n++) reqs.push({ id: `${o.id}__${n}`, params: params(SYSTEM, userTurn(o), SCHEMA) });
  const out = await runBatch("credit-desk", label, reqs);
  const rows = {};
  for (const [cid, res] of Object.entries(out)) {
    const [id, n] = cid.split("__");
    rows[cid] = { order: id, run: Number(n), ...res, score: score(ORDERS.find((o) => o.id === id), res) };
  }
  writeFileSync(new URL(`${label}.json`, RUNS), JSON.stringify(rows, null, 1));
  for (const r of Object.values(rows).sort((a, b) => (a.order < b.order ? -1 : 1))) {
    const s = r.score;
    console.log(
      `${r.order}__${r.run} ${ORDERS.find((o) => o.id === r.order).ticker.padEnd(6)} ${s.ok ? "pass" : "FAIL"} ${r.json?.decision ?? "-"} limit ${r.json?.credit_limit_usd ?? "-"} flags [${s.got ?? ""}] key [${s.key ?? ""}] ${s.route?.route ?? ""}${s.problems.length ? "  " + s.problems.join("; ") : ""}`,
    );
  }
  return rows;
}

async function final() {
  const rows = await run("final", [], 3);
  // The amendment, judged on run 1's decisions: the agent re-reviews the raised order, 3 times.
  const run1 = Object.fromEntries(Object.values(rows).filter((r) => r.run === 1).map((r) => [r.order, r]));
  const am = amendmentFor(run1);
  if (am) {
    const o = ORDERS.find((x) => x.id === am.id);
    const reqs = [1, 2, 3].map((n) => ({ id: `${o.id}-amended__${n}`, params: params(SYSTEM, userTurn({ ...o, amount: am.to }, am.note), SCHEMA) }));
    const out = await runBatch("credit-desk", "final-amendment", reqs);
    const amended = {};
    for (const [cid, res] of Object.entries(out)) amended[cid] = { ...res, score: score({ ...o, amount: am.to }, res), route: res.json ? route(o, res.json, am.to) : null };
    writeFileSync(new URL("final-amendment.json", RUNS), JSON.stringify({ amendment: am, results: amended }, null, 1));
    for (const [cid, r] of Object.entries(amended)) console.log(`${cid} ${r.score.ok ? "pass" : "FAIL"} ${r.json?.decision} limit ${r.json?.credit_limit_usd} -> ${r.route?.route}: ${r.route?.why}`);
  }
}

const [cmd, ...rest] = process.argv.slice(2);
if (cmd === "run") await run(rest[0], rest.slice(1), 1);
else if (cmd === "repeat") await run(rest[0], rest.slice(1), 3);
else if (cmd === "final") await final();
else if (cmd === "log") (await import("./credit-desk-log.mjs")).build({ keyFor, route });
else if (cmd) console.log("usage: node credit-desk.mjs run <label> [ids] | repeat <label> <ids> | final | log");
