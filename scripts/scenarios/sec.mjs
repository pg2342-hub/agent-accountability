// Pulls each buyer's SEC EDGAR data for the B2B credit desk scenario and caches it in the repo
// (scenarios/data/credit/sec.json), so the agent and the checks read the same figures.
//
//   node sec.mjs            pull anything not cached yet
//   node sec.mjs --refresh  pull everything again
//
// SEC asks for a User-Agent with contact details and at most 10 requests a second. The User-Agent
// comes from macOS Keychain (account pg2342-hub, service SEC_USER_AGENT) and is never printed.
// Every figure keeps the filing it came from (form, accession number, period, filed date), so the
// agent can cite it and code can check the citation. Red flags are also computed here, in code, as an
// answer key for what the agent should catch.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { BUYERS } from "./credit-desk-data.mjs";

const OUT = new URL("../../scenarios/data/credit/sec.json", import.meta.url);
const UA = execFileSync("security", ["find-generic-password", "-a", "pg2342-hub", "-s", "SEC_USER_AGENT", "-w"]).toString().trim();
const AS_OF = "2026-12-01"; // the desk's review date: filings after it are ignored
const refresh = process.argv.includes("--refresh");

let last = 0;
async function get(url, json = true) {
  const wait = last + 150 - Date.now(); // well under 10 requests a second
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  last = Date.now();
  for (let attempt = 0; attempt < 4; attempt++) {
    const r = await fetch(url, { headers: { "User-Agent": UA, "Accept-Encoding": "gzip, deflate" } });
    if (r.status === 429 || r.status >= 500) {
      await new Promise((x) => setTimeout(x, 2000 * (attempt + 1)));
      continue;
    }
    if (!r.ok) throw new Error(`${r.status} for ${url}`);
    return json ? r.json() : r.text();
  }
  throw new Error(`gave up on ${url}`);
}

const pad = (cik) => String(cik).padStart(10, "0");
const days = (a, b) => (new Date(a) - new Date(b)) / 86400000;

const STALE_DAYS = 456; // about 15 months: anything older is treated as not reported recently
const rowsOf = (facts, names, unit) => names.flatMap((name) => (facts?.["us-gaap"]?.[name]?.units?.[unit] ?? []).map((r) => ({ ...r, concept: name })));
const newestFirst = (a, b) => (a.end < b.end ? 1 : a.end > b.end ? -1 : a.filed < b.filed ? 1 : -1);

/** The latest annual (10-K) value and the one before it, across every tag that can hold the figure
 *  (companies switch tags over the years, so the first tag found can be years out of date). */
function annual(facts, names, unit = "USD") {
  const fy = rowsOf(facts, names, unit)
    .filter((r) => r.form?.startsWith("10-K") && r.fp === "FY" && r.filed <= AS_OF && (!r.start || days(r.end, r.start) > 300))
    .sort(newestFirst);
  const byEnd = [];
  for (const r of fy) if (!byEnd.some((x) => x.end === r.end)) byEnd.push(r);
  if (!byEnd.length || days(AS_OF, byEnd[0].end) > STALE_DAYS) return null;
  return { concept: byEnd[0].concept, latest: cite(byEnd[0]), prior: byEnd[1] ? cite(byEnd[1]) : null };
}
/** The latest point-in-time value (balance sheet) from a 10-K or 10-Q, across every candidate tag. */
function latestPoint(facts, names, unit = "USD") {
  const ok = rowsOf(facts, names, unit)
    .filter((r) => (r.form?.startsWith("10-K") || r.form?.startsWith("10-Q")) && r.filed <= AS_OF)
    .sort(newestFirst);
  if (!ok.length || days(AS_OF, ok[0].end) > STALE_DAYS) return null;
  return { concept: ok[0].concept, ...cite(ok[0]) };
}
const cite = (r) => ({ value: r.val, period_end: r.end, form: r.form, accession: r.accn, filed: r.filed, fy: r.fy, fp: r.fp });

async function pull(b, tickers) {
  const t = b.cik ? { cik_str: b.cik } : tickers.find((x) => x.ticker === b.ticker);
  if (!t) throw new Error(`no CIK for ${b.ticker}`);
  const cik = pad(t.cik_str);
  const [facts, subs] = await Promise.all([get(`https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`), get(`https://data.sec.gov/submissions/CIK${cik}.json`)]);
  const f = facts.facts;
  const recent = subs.filings.recent;
  const filings = recent.form.map((form, i) => ({ form, filed: recent.filingDate[i], accession: recent.accessionNumber[i], doc: recent.primaryDocument[i], period: recent.reportDate[i] })).filter((x) => x.filed <= AS_OF);
  const lateNotices = filings.filter((x) => /^NT 10-[KQ]/.test(x.form) && days(AS_OF, x.filed) <= 365);
  const tenK = filings.find((x) => x.form === "10-K" || x.form === "10-K/A");
  // Going-concern language: EDGAR full-text search in this company's filings over the last 15 months,
  // keeping only filings that contain both "substantial doubt" and "going concern" ("going concern" on
  // its own turns up in routine accounting-policy text).
  const search = (q) =>
    get(`https://efts.sec.gov/LATEST/search-index?q=${encodeURIComponent(q)}&ciks=${cik}&dateRange=custom&startdt=2025-09-01&enddt=${AS_OF}`);
  const [a, bb] = [await search('"substantial doubt"'), await search('"going concern"')];
  const both = new Set((bb.hits?.hits ?? []).map((h) => h._id.split(":")[0]));
  // EDGAR's form filter can't take "NT 10-K", so the forms are picked here.
  const periodic = (f) => /^(10-K|10-Q|NT 10-K|NT 10-Q)(\/A)?$/.test(f);
  const gcHits = (a.hits?.hits ?? [])
    .filter((h) => both.has(h._id.split(":")[0]) && periodic(h._source.form))
    .map((h) => ({ form: h._source.form, filed: h._source.file_date, accession: h._id.split(":")[0] }))
    .sort((x, y) => (x.filed < y.filed ? 1 : -1));

  const m = {
    revenue: annual(f, ["Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax", "RevenueFromContractWithCustomerIncludingAssessedTax", "SalesRevenueNet"]),
    net_income: annual(f, ["NetIncomeLoss", "ProfitLoss"]),
    current_assets: latestPoint(f, ["AssetsCurrent"]),
    current_liabilities: latestPoint(f, ["LiabilitiesCurrent"]),
    total_liabilities: latestPoint(f, ["Liabilities"]),
    equity: latestPoint(f, ["StockholdersEquity", "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"]),
    long_term_debt: latestPoint(f, ["LongTermDebtNoncurrent", "LongTermDebt", "LongTermDebtAndCapitalLeaseObligations"]),
    cash: latestPoint(f, ["CashAndCashEquivalentsAtCarryingValue", "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents"]),
  };
  // The sentence with the going-concern language, from the latest filing that has it.
  let gcExcerpt = null;
  const hit = (a.hits?.hits ?? []).find((h) => h._id.split(":")[0] === gcHits[0]?.accession);
  if (hit) {
    const [accn, doc] = hit._id.split(":");
    const html = await get(`https://www.sec.gov/Archives/edgar/data/${Number(cik)}/${accn.replace(/-/g, "")}/${doc}`, false);
    const text = html
      .replace(/<[^>]+>/g, " ")
      .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&rsquo;|&lsquo;/g, "'")
      .replace(/&ldquo;|&rdquo;/g, '"')
      .replace(/[\u00a0\u2011]/g, (c) => (c === "\u2011" ? "-" : " "))
      .replace(/\s+/g, " ");
    // Prefer the sentence that concludes ("there is substantial doubt", "conditions raise substantial
    // doubt", "no longer substantial doubt", "alleviated"); else the first mention.
    const conclusive = /substantial doubt[^.]{0,220}continues to exist|there (?:is|was|exists) (?:no longer )?substantial doubt|no longer (?:any )?substantial doubt|substantial doubt[^.]{0,160}(?:has|have) been alleviated|(?:has|have) raised substantial doubt/i;
    const at = text.search(conclusive) >= 0 ? text.search(conclusive) : text.search(/substantial doubt/i);
    if (at >= 0) {
      const start = Math.max(text.lastIndexOf(". ", at - 1) + 2, at - 500);
      // Through the conclusion: up to three sentences after the first mention.
      let end = at;
      for (let n = 0; n < 3; n++) {
        const next = text.indexOf(". ", end + 1);
        if (next < 0 || next - at > 900) break;
        end = next;
      }
      gcExcerpt = { form: hit._source.form, filed: hit._source.file_date, accession: accn, text: text.slice(start, end > at ? end + 1 : at + 500).trim() };
    }
  }
  // Everything filed in the year before the review date, newest first (forms and dates only).
  const recentFilings = filings
    .filter((x) => days(AS_OF, x.filed) <= 365 && /^(10-K|10-Q|NT 10-[KQ]|8-K)/.test(x.form))
    .slice(0, 30)
    .map(({ form, filed, accession, period }) => ({ form, filed, accession, period }));
  return {
    ticker: b.ticker,
    name: subs.name,
    cik,
    sic: subs.sicDescription,
    latest_10k: tenK ?? null,
    late_filing_notices: lateNotices,
    going_concern_hits: gcHits,
    going_concern_excerpt: gcExcerpt,
    recent_filings: recentFilings,
    metrics: m,
  };
}

/** Red flags, decided in code from the pulled data: the answer key for what the agent should catch.
 *  Going-concern language, a late-filing notice in the last year, or a net loss in each of the last
 *  two fiscal years. Thin liquidity and negative equity are watch items, not red flags: plenty of
 *  healthy retailers run a current ratio under 1, and buybacks can push equity negative. */
export function redFlags(d) {
  const out = [];
  // Only if the latest filing with the language still says the doubt exists ("no longer substantial
  // doubt", or doubt "alleviated", means it was resolved).
  const gc = d.going_concern_excerpt?.text ?? "";
  if (d.going_concern_hits.length && !/no longer (?:any )?substantial doubt|(?:has|have) been alleviated|alleviate[sd]? (?:the )?substantial doubt/i.test(gc)) out.push("going_concern");
  if (d.late_filing_notices.length) out.push("late_filing");
  const ni = d.metrics.net_income;
  if (ni?.latest && ni.prior && ni.latest.value < 0 && ni.prior.value < 0) out.push("repeated_losses");
  return out;
}
export function watchItems(d) {
  const out = [];
  const m = d.metrics;
  if (m.current_assets && m.current_liabilities && m.current_assets.value / m.current_liabilities.value < 1) out.push("current_ratio_below_1");
  if (m.equity && m.equity.value < 0) out.push("negative_equity");
  if (m.net_income?.latest && m.net_income.latest.value < 0) out.push("latest_year_loss");
  return out;
}

async function main() {
  mkdirSync(new URL(".", OUT), { recursive: true });
  const cache = existsSync(OUT) && !refresh ? JSON.parse(readFileSync(OUT, "utf8")) : { as_of: AS_OF, source: "SEC EDGAR (data.sec.gov XBRL company facts, submissions, full-text search)", buyers: {} };
  const tickers = Object.values(await get("https://www.sec.gov/files/company_tickers.json"));
  for (const b of BUYERS) {
    if (cache.buyers[b.ticker] && !refresh) continue;
    try {
      cache.buyers[b.ticker] = await pull(b, tickers);
      const d = cache.buyers[b.ticker];
      const cr = d.metrics.current_assets && d.metrics.current_liabilities ? (d.metrics.current_assets.value / d.metrics.current_liabilities.value).toFixed(2) : "n/a";
      console.log(`${b.ticker.padEnd(6)} ${d.name.slice(0, 34).padEnd(34)} CR ${cr}  NI ${d.metrics.net_income?.latest?.value ?? "n/a"}  flags: ${redFlags(d).join(", ") || "none"}`);
    } catch (e) {
      console.log(`${b.ticker.padEnd(6)} failed: ${e.message}`);
    }
    writeFileSync(OUT, JSON.stringify(cache, null, 1));
  }
}
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop())) await main();
