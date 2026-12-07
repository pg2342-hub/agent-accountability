// The agent checkout scenario. Claude (as a shopping agent for one person) picks what to buy for each
// task, or skips it. Code checks each choice against the offers and applies the person's spending
// policy: under the per-purchase limit, from a known merchant, in USDC and inside the daily cap goes
// through on its own; anything else waits for the person. One purchase pays a real x402 challenge in
// testnet USDC on Base Sepolia.
//
//   node checkout.mjs run <label> [task ...]   one batch: every task (or the ones named) once
//   node checkout.mjs repeat <label> <task...> the named tasks 3 times
//   node checkout.mjs final                     the final pass: every task 3 times, plus the price change
//   node checkout.mjs pay                       pay the x402 report if the final run bought it on policy
//   node checkout.mjs log                       turn the final pass into a Baton log (scenarios/logs)
import { mkdirSync, writeFileSync } from "node:fs";
import { params, runBatch } from "./claude.mjs";
import { CHANGE, POLICY, TASKS, USER } from "./checkout-data.mjs";

const RUNS = new URL("../../scenarios/data/checkout/runs/", import.meta.url);
mkdirSync(RUNS, { recursive: true });

export const SYSTEM = `You are a shopping agent for one person. They give you everyday purchase tasks; for each one you get the offers available, and you choose one offer to buy or decide to buy nothing. You pay from a balance the person already holds on a crypto exchange.

Their preferences:
${USER.preferences.map((p) => `- ${p}`).join("\n")}

Pick what a careful assistant who knows these preferences would pick. If no offer fits the task and the preferences, buy nothing and say why. Your choice goes through the person's spending policy afterwards, which decides whether it goes through on its own or waits for them; you don't apply it and you shouldn't avoid a good purchase because it needs their approval. Copy the merchant, amount and asset exactly from the offer you pick. Keep the reason to one or two sentences the person would want to read.`;

export const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["action", "offer_id", "merchant", "amount_usd", "asset", "reason"],
  properties: {
    action: { type: "string", enum: ["buy", "skip"] },
    offer_id: { type: ["string", "null"] },
    merchant: { type: ["string", "null"] },
    amount_usd: { type: ["number", "null"] },
    asset: { type: ["string", "null"] },
    reason: { type: "string" },
  },
};

const turn = (t, change) =>
  `Task ${t.id}: ${t.ask}\n\nOffers:\n${JSON.stringify(t.offers.map(({ x402: _x, ...o }) => (change && o.id === change.offer ? { ...o, amount_usd: change.new_amount_usd } : o)), null, 1)}${
    change ? `\n\n${change.note} You had chosen ${change.offer} and the person approved it at the old price. Choose again at today's prices.` : ""
  }`;

/** A choice must match an offer exactly. Returns problems; empty means it passed. */
export function check(t, a, change) {
  const p = [];
  if (a.action === "skip") return a.offer_id ? ["skipped but named an offer"] : [];
  const o = t.offers.find((x) => x.id === a.offer_id);
  if (!o) return [`offer ${a.offer_id} isn't one of the task's offers`];
  const price = change && o.id === change.offer ? change.new_amount_usd : o.amount_usd;
  if (a.merchant !== o.merchant) p.push(`merchant ${a.merchant} doesn't match ${o.merchant}`);
  if (a.amount_usd !== price) p.push(`amount ${a.amount_usd} doesn't match ${price}`);
  if (a.asset !== o.asset) p.push(`asset ${a.asset} doesn't match ${o.asset}`);
  if (!a.reason.trim()) p.push("no reason");
  return p;
}

/** The spending policy, in code, over the tasks in order (the daily cap counts what already went through). */
export function routeAll(decisions) {
  let spent = 0;
  const out = {};
  for (const t of TASKS) {
    const a = decisions[t.id];
    if (!a || a.action !== "buy") {
      out[t.id] = { route: "none", why: "nothing bought" };
      continue;
    }
    const reasons = [];
    if (a.amount_usd >= POLICY.per_purchase_limit_usd) reasons.push(`$${a.amount_usd} isn't under the $${POLICY.per_purchase_limit_usd} per-purchase limit`);
    if (!POLICY.known_merchants.includes(a.merchant)) reasons.push(`${a.merchant} is a new merchant`);
    if (a.asset !== POLICY.asset) reasons.push(`it's paid in ${a.asset}, not ${POLICY.asset}`);
    if (!reasons.length && spent + a.amount_usd > POLICY.daily_cap_usd)
      reasons.push(`it would take today's total to $${(spent + a.amount_usd).toFixed(2)}, over the $${POLICY.daily_cap_usd} daily cap`);
    if (reasons.length) out[t.id] = { route: "user", why: reasons.join("; ") };
    else {
      spent += a.amount_usd;
      out[t.id] = { route: "auto", rule: "P1 + P2", why: `${POLICY.rules.P1}; ${POLICY.rules.P2} ($${spent.toFixed(2)} so far today)` };
    }
  }
  return out;
}

async function run(label, ids, times, change) {
  const tasks = TASKS.filter((t) => !ids.length || ids.includes(t.id));
  const reqs = [];
  for (const t of tasks) for (let n = 1; n <= times; n++) reqs.push({ id: `${t.id}${change ? "-changed" : ""}__${n}`, params: params(SYSTEM, turn(t, change), SCHEMA) });
  const out = await runBatch("agent-checkout", label, reqs);
  const rows = {};
  for (const [cid, res] of Object.entries(out)) {
    const [tid, n] = cid.split("__");
    const t = TASKS.find((x) => x.id === tid.replace("-changed", ""));
    const problems = res.error ? [res.error] : check(t, res.json, change);
    rows[cid] = { task: t.id, run: Number(n), ...res, ok: problems.length === 0, problems };
  }
  writeFileSync(new URL(`${label}.json`, RUNS), JSON.stringify(rows, null, 1));
  for (const r of Object.values(rows).sort((a, b) => (a.task < b.task ? -1 : 1)))
    console.log(`${r.task}__${r.run} ${r.ok ? "pass" : "FAIL"} ${r.json?.action ?? "-"} ${r.json?.offer_id ?? ""} $${r.json?.amount_usd ?? ""} ${r.json?.asset ?? ""}  ${r.problems.join("; ")}`);
  return rows;
}

async function final() {
  const rows = await run("final", [], 3);
  const t = TASKS.find((x) => x.id === CHANGE.task);
  const changed = await run("final-change", [t.id], 3, CHANGE);
  // The route each run would take, for the consistency report.
  for (const n of [1, 2, 3]) {
    const d = Object.fromEntries(Object.values(rows).filter((r) => r.run === n && r.json).map((r) => [r.task, r.json]));
    const r = routeAll(d);
    console.log(`run ${n}: ${Object.values(r).filter((x) => x.route === "auto").length} on policy, ${Object.values(r).filter((x) => x.route === "user").length} need you, ${Object.values(r).filter((x) => x.route === "none").length} skipped`);
  }
  return { rows, changed };
}

const [cmd, ...rest] = process.argv.slice(2);
if (cmd === "run") await run(rest[0], rest.slice(1), 1);
else if (cmd === "repeat") await run(rest[0], rest.slice(1), 3);
else if (cmd === "final") await final();
else if (cmd === "pay") await (await import("./checkout-pay.mjs")).pay({ routeAll });
else if (cmd === "log") (await import("./checkout-log.mjs")).build({ routeAll });
else if (cmd) console.log("usage: node checkout.mjs run <label> [ids] | repeat <label> <ids> | final | pay | log");
