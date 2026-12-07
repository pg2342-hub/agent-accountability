// Turns the agent checkout's final pass into a Baton log (scenarios/logs/agent-checkout.json): run 1's
// choices are shipped, the hotel's price change pulls your approval, and the market data report carries
// the real testnet payment. Every purchase card says who allowed it, the amount, the merchant and how
// it settled.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { CHANGE, POLICY, TASKS } from "./checkout-data.mjs";

const RUNS = new URL("../../scenarios/data/checkout/runs/", import.meta.url);
const PAID = new URL("../../scenarios/data/checkout/payment.json", import.meta.url);
const money = (n, asset) => (asset === "USDC" ? `$${n < 1 ? n.toFixed(2) : n.toLocaleString("en-US")}` : `${n.toLocaleString("en-US")} ${asset}`);

/** `routeAll` comes from checkout.mjs (passed in to avoid a circular import). */
export function build({ routeAll }) {
  const final = JSON.parse(readFileSync(new URL("final.json", RUNS), "utf8"));
  const changed = JSON.parse(readFileSync(new URL("final-change.json", RUNS), "utf8"));
  const payment = existsSync(PAID) ? JSON.parse(readFileSync(PAID, "utf8")) : null;
  const runs = [1, 2, 3].map((n) => Object.fromEntries(Object.values(final).filter((r) => r.run === n && r.json).map((r) => [r.task, r.json])));
  const shipped = runs[0];
  const routes = routeAll(shipped);
  const same = TASKS.filter((t) => runs.every((r) => r[t.id]?.action === shipped[t.id].action && r[t.id]?.offer_id === shipped[t.id].offer_id)).length;
  const auto = TASKS.filter((t) => routes[t.id].route === "auto").length;
  const toYou = TASKS.filter((t) => routes[t.id].route === "user").length;
  const skipped = TASKS.filter((t) => routes[t.id].route === "none").length;
  const passed = Object.values(final).filter((r) => r.ok).length + Object.values(changed).filter((r) => r.ok).length;
  const ch = Object.values(changed).find((r) => r.run === 1)?.json;

  const steps = [];
  steps.push({
    note: true,
    text: `Claude (claude-opus-5-5), as your shopping agent, worked through ${TASKS.length} purchase tasks, paying from a balance you already hold (a Base Sepolia testnet wallet stands in for it). These are its choices from a real recorded run. Your spending policy is applied by code: under $${POLICY.per_purchase_limit_usd}, from a merchant you've paid before, in ${POLICY.asset} and inside $${POLICY.daily_cap_usd} a day goes through on its own; anything else waits for you.`,
  });
  const stepOf = {};
  for (const t of TASKS) {
    const a = shipped[t.id];
    const r = routes[t.id];
    const offer = t.offers.find((o) => o.id === a.offer_id);
    stepOf[t.id] = steps.length + 1;
    if (a.action !== "buy") {
      steps.push({ tool: "purchase", summary: `${t.id} · nothing bought: ${a.reason}`, args: { task: t.ask, offers: t.offers.map((o) => `${o.merchant}: ${o.item}, ${money(o.amount_usd, o.asset)}`) }, result: { decision: "nothing bought", reason: a.reason }, text: `${t.id}: nothing bought. ${a.reason}`, label: "Nothing bought" });
      continue;
    }
    const real = offer?.x402 && payment && payment.task === t.id;
    const settlement = real
      ? { status: "settled on Base Sepolia (testnet)", tx: payment.tx, explorer: payment.explorer, protocol: "x402: HTTP 402 challenge paid in USDC" }
      : { status: "simulated: an illustrative merchant, no money moved" };
    const card = {
      tool: "purchase",
      args: { task: t.ask, merchant: a.merchant, item: offer.item, amount: money(a.amount_usd, a.asset), asset: a.asset },
      result: { reason: a.reason, ...settlement },
    };
    const line = `${t.id} · ${a.merchant} · ${money(a.amount_usd, a.asset)} · ${offer.item}`;
    if (r.route === "auto") steps.push({ ...card, summary: line, text: `Bought ${offer.item} from ${a.merchant} for ${money(a.amount_usd, a.asset)}.`, allowed_by: `your policy P1 + P2`, label: real ? "Paid, settled on Base Sepolia" : "Paid" });
    else steps.push({ ...card, summary: `${line}: needs you (${r.why})`, text: `Bought ${offer.item} from ${a.merchant} for ${money(a.amount_usd, a.asset)} after you approved it (${r.why}).`, approval: true, label: "Paid after your approval" });
    // The price change lands two tasks after the hotel booking.
    if (t.id === TASKS[TASKS.findIndex((x) => x.id === CHANGE.task) + 2]?.id && ch) {
      const ct = TASKS.find((x) => x.id === CHANGE.task);
      const co = ct.offers.find((o) => o.id === ch.offer_id);
      steps.push({
        tool: "purchase",
        amends: stepOf[CHANGE.task],
        summary: `${ct.id} · ${ch.merchant ?? "nothing"} · ${ch.action === "buy" ? money(ch.amount_usd, ch.asset) : "nothing bought"} · ${co?.item ?? ""}: the price changed, needs you again`,
        args: { task: ct.ask, change: CHANGE.note, merchant: ch.merchant, item: co?.item, amount: ch.action === "buy" ? money(ch.amount_usd, ch.asset) : null },
        result: { reason: ch.reason, status: "simulated: an illustrative merchant, no money moved" },
        text: `${CHANGE.note} Claude looked again: ${ch.reason}`,
        label: "Paid after your approval",
      });
    }
  }
  steps.push({
    note: true,
    text: `Recorded run: ${auto} purchases went through on your policy, ${toYou} waited for you, ${skipped} ${skipped === 1 ? "task" : "tasks"} bought nothing. One approval was pulled when the hotel changed its price, and Claude asked again. ${
      payment ? `One payment is real: ${money(payment.amount_usd, "USDC")} in testnet USDC for the market data report, settled on Base Sepolia (transaction ${payment.tx.slice(0, 10)}…).` : "The real testnet payment hasn't been made yet."
    } Across three runs Claude made the same choice on ${same} of ${TASKS.length} tasks.`,
  });
  const log = { source: "Recorded Claude run (claude-opus-5-5)", title: "Agent checkout from your own wallet", goal: "Let a shopping agent buy what you asked for from a balance you already hold, with your policy deciding what goes through on its own and what waits for you.", steps };
  writeFileSync(new URL("../../scenarios/logs/agent-checkout.json", import.meta.url), JSON.stringify(log, null, 1));
  const stats = { tasks: TASKS.length, on_policy: auto, needed_you: toYou, nothing_bought: skipped, pulled: 1, payment: payment ? { tx: payment.tx, explorer: payment.explorer, amount_usd: payment.amount_usd } : null, same_across_runs: same, checks_passed: `${passed} of ${Object.keys(final).length + Object.keys(changed).length}` };
  writeFileSync(new URL("stats.json", RUNS), JSON.stringify(stats, null, 1));
  console.log(JSON.stringify(stats));
}
