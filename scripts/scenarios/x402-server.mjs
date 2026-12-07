// The "Baton test data shop": a small x402-protected endpoint for the agent checkout scenario. A GET
// without payment gets HTTP 402 with payment requirements; with a valid payment the facilitator
// settles it on Base Sepolia (testnet USDC) and the report comes back. Testnet only.
//
//   node x402-server.mjs     listens on http://localhost:4021
import express from "express";
import { HTTPFacilitatorClient } from "@x402/core/server";
import { ExactEvmScheme } from "@x402/evm/exact/server";
import { paymentMiddleware, x402ResourceServer } from "@x402/express";
import { NETWORK, payeeAddress } from "./wallet.mjs";

export const PORT = 4021;
export const PRICE = "$0.05";
export const PATH = "/reports/daily-market";

export function start() {
  const app = express();
  const facilitator = new HTTPFacilitatorClient({ url: "https://x402.org/facilitator" });
  const server = new x402ResourceServer(facilitator).register(NETWORK, new ExactEvmScheme());
  app.use(
    paymentMiddleware(
      { [`GET ${PATH}`]: { accepts: [{ scheme: "exact", price: PRICE, network: NETWORK, payTo: payeeAddress() }], description: "Daily market data report (test)" } },
      server,
    ),
  );
  app.get(PATH, (_req, res) => {
    res.json({ report: "Daily market data report", note: "A test document served by Baton's x402 test endpoint after payment settled on Base Sepolia.", generated: new Date().toISOString() });
  });
  return new Promise((resolve) => {
    const s = app.listen(PORT, () => resolve(s));
  });
}

if (process.argv[1]?.endsWith("x402-server.mjs")) {
  await start();
  console.log(`x402 test endpoint on http://localhost:${PORT}${PATH} (${PRICE}, ${NETWORK})`);
}
