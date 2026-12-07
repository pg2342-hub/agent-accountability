// Pays the real purchase in the agent checkout scenario: the market data report, an x402 challenge in
// testnet USDC on Base Sepolia, against this folder's test endpoint. It pays only if the shipped run
// (final pass, run 1) bought the report and the spending policy let it through on its own, and only on
// Base Sepolia: the client registers no other network. Result: scenarios/data/checkout/payment.json.
import { readFileSync, writeFileSync } from "node:fs";
import { decodePaymentResponseHeader, wrapFetchWithPaymentFromConfig } from "@x402/fetch";
import { ExactEvmScheme } from "@x402/evm";
import { TASKS } from "./checkout-data.mjs";
import { CHAIN, explorerTx, NETWORK, payeeAddress, payer, usdcBalance } from "./wallet.mjs";
import { PATH, PORT, PRICE, start } from "./x402-server.mjs";

const RUNS = new URL("../../scenarios/data/checkout/runs/", import.meta.url);
const OUT = new URL("../../scenarios/data/checkout/payment.json", import.meta.url);

/** `routeAll` comes from checkout.mjs (passed in to avoid a circular import). */
export async function pay({ routeAll }) {
  if (CHAIN.id !== 84532 || NETWORK !== "eip155:84532") throw new Error("testnet only");
  const final = JSON.parse(readFileSync(new URL("final.json", RUNS), "utf8"));
  const run1 = Object.fromEntries(Object.values(final).filter((r) => r.run === 1 && r.json).map((r) => [r.task, r.json]));
  const routes = routeAll(run1);
  const report = TASKS.find((t) => t.offers.some((o) => o.x402));
  const choice = run1[report.id];
  if (choice?.action !== "buy" || routes[report.id].route !== "auto") {
    console.log(`Not paying: the shipped run's choice for ${report.id} is ${choice?.action ?? "missing"}, route ${routes[report.id].route}.`);
    return;
  }
  const account = payer();
  const before = await usdcBalance(account.address);
  console.log(`payer ${account.address} holds ${before} USDC on Base Sepolia`);
  if (Number(before) < 0.05) throw new Error("The payer wallet has no test USDC yet: fund it from faucet.circle.com (Base Sepolia).");

  const server = await start();
  try {
    const fetchWithPayment = wrapFetchWithPaymentFromConfig(fetch, { schemes: [{ network: NETWORK, client: new ExactEvmScheme(account) }] });
    const url = `http://localhost:${PORT}${PATH}`;
    const challenge = await fetch(url);
    console.log(`challenge: HTTP ${challenge.status} (${PRICE} on ${NETWORK})`);
    const res = await fetchWithPayment(url, { method: "GET" });
    const header = res.headers.get("PAYMENT-RESPONSE");
    const settled = header ? decodePaymentResponseHeader(header) : null;
    const body = await res.json();
    if (!res.ok || !settled?.transaction) throw new Error(`payment didn't settle: HTTP ${res.status} ${JSON.stringify(settled ?? body)}`);
    const after = await usdcBalance(account.address);
    const record = {
      task: report.id,
      offer: choice.offer_id,
      merchant: choice.merchant,
      amount_usd: choice.amount_usd,
      asset: "USDC",
      network: NETWORK,
      chain: "Base Sepolia (testnet)",
      challenge_status: challenge.status,
      settled_status: res.status,
      tx: settled.transaction,
      explorer: explorerTx(settled.transaction),
      payer: account.address,
      payee: payeeAddress(),
      payer_balance_before: before,
      payer_balance_after: after,
      paid_at: new Date().toISOString(),
      response: body,
    };
    writeFileSync(OUT, JSON.stringify(record, null, 1));
    console.log(`settled: ${record.explorer}`);
  } finally {
    server.close();
  }
}
