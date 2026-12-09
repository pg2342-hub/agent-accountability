# The agents behind the real-run scenarios

Three scenarios replay decisions from real Claude runs: **Agent checkout from your own wallet**, **B2B credit desk** and **Tax knowledge desk**. The agents run here, outside Baton, and save logs to `../../scenarios/logs/`. Baton replays those logs with the policy and approvals around them ("replay any agent's log", extended with policy, pulled approvals and rich cards).

This folder is its own package (`npm install` here), so its dependencies never touch the app or its deploy.

## Secrets

Read from macOS Keychain, account `pg2342-hub`, and never printed or committed:

| Service | Used for |
|---|---|
| `ANTHROPIC_API_KEY` | Claude calls |
| `SEC_USER_AGENT` | the contact User-Agent SEC EDGAR requires |
| `BATON_TESTNET_PAYER_KEY` | the Base Sepolia testnet wallet that pays (fund it at faucet.circle.com) |
| `BATON_TESTNET_PAYEE_KEY` | the testnet wallet the x402 endpoint pays out to |

## B2B credit desk

```
node sec.mjs                 # pull and cache each buyer's EDGAR data (scenarios/data/credit/sec.json)
node credit-desk.mjs run pass1   # every order once
node credit-desk.mjs final       # every order 3 times, plus the raised order
node credit-desk.mjs log         # write scenarios/logs/credit-desk.json from run 1
```

- **Data.** Buyers are real US public companies. Their figures come from XBRL company facts (the newest period across every tag that can hold a figure; nothing older than about 15 months). Their filings list covers the last year, and full-text search finds going-concern language. SEC asks for a User-Agent with contact details and at most 10 requests a second; `sec.mjs` waits 150 ms between requests and caches everything.
- **Answer key.** Red flags are also computed in code (`redFlags` in `sec.mjs`): going-concern doubt that the latest filing says still exists, a late-filing notice in the last year, or losses in each of the last two fiscal years. That is what "caught" is measured against.
- **Checks.** Every figure, filing and quote the agent cites must be in the data it was given (`check` in `credit-desk.mjs`).
- **Policy.** Code applies it: release with no red flags, within the suggested limit and the desk's $250,000 no-touch authority, and nobody needs to look. Everything else goes to the credit approver.
- Order amounts and the distributor are illustrative.

## Agent checkout from your own wallet

```
node checkout.mjs run pass1      # every task once
node checkout.mjs final          # every task 3 times, plus the hotel's price change
node checkout.mjs pay            # pay the market data report over x402 on Base Sepolia (testnet)
node checkout.mjs log            # write scenarios/logs/agent-checkout.json from run 1
node x402-server.mjs             # the x402 test endpoint on its own, for poking at it
node wallet.mjs                  # testnet balances
```

- **Policy.** Code applies it: under $25, from a merchant paid before, in USDC and inside $60 a day goes through on its own. Anything else waits for the person.
- **Real.** The market data report pays a real x402 challenge (HTTP 402) in testnet USDC on Base Sepolia, against `x402-server.mjs`, settled by the public x402.org facilitator. Everything here is pinned to chain 84532; the client registers no other network.
- **Illustrative.** The other merchants, offers and prices.

## Tax knowledge desk

```
git clone --depth 1 https://github.com/pg2342-hub/tax-change-watcher /tmp/tax-change-watcher
node tax-desk-log.mjs /tmp/tax-change-watcher   # write scenarios/logs/tax-desk.json and scenarios/data/tax/stats.json
```

- **No model calls.** The agent ran in the public tax-change-watcher repo (Claude, claude-opus-5-5, three recorded runs over 150 real IRS and Treasury documents, Sep 9 to Dec 8, 2026). This script turns run 1's decisions into a Baton log: every document the agent read, each proposed change with its exact IRS quote, citation, link and checks, and the change ID of every figure that went in on its own. Numbers across the three runs come from that repo's `runs/results.json`.
- **Policy.** As in the watcher: a new year's figure with every check passing goes in on its own (T1); rule changes, new facts and failed checks wait for the tax lead (T2); later copies of a figure on file are skipped (T3). Baton adds T4: an approval is pulled when its source document is corrected after sign-off (FR C1-2026-23530 corrects 2026-23530 on Dec 8).
- **Scripted.** The tax lead's approvals and undo and the payroll lead's pick-up are scenario lines in `scenarios/scenarios.json`. The firm and the people are illustrative.

## Cost

All Claude calls are Message Batches (half price) on `claude-opus-5-5` at high effort. Each call's usage and cost is appended to `../../scenarios/data/spend.jsonl`. Fix loop: every case once (anything that failed runs 3 times), then a full 3-run final pass; run 1 of the final pass is what ships.
