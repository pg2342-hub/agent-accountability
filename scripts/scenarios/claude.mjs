// Calling Claude for the scenario agents: Message Batches (half price) with a cached shared prompt,
// structured JSON output, and a spend ledger. The API key comes from macOS Keychain (account
// pg2342-hub, service ANTHROPIC_API_KEY) and is never printed.
import Anthropic from "@anthropic-ai/sdk";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync } from "node:fs";

export const MODEL = "claude-opus-5-5"; // the model that makes the shipped decisions; never downgraded
const PRICE = { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 }; // $ per million tokens, standard
const BATCH = 0.5; // Message Batches bill at half price

const key = execFileSync("security", ["find-generic-password", "-a", "pg2342-hub", "-s", "ANTHROPIC_API_KEY", "-w"]).toString().trim();
export const client = new Anthropic({ apiKey: key });

const LEDGER = new URL("../../scenarios/data/spend.jsonl", import.meta.url);
mkdirSync(new URL(".", LEDGER), { recursive: true });

export function cost(u, batch) {
  const k = batch ? BATCH : 1;
  return (
    k *
    ((u.input_tokens * PRICE.input + u.output_tokens * PRICE.output + (u.cache_creation_input_tokens ?? 0) * PRICE.cacheWrite + (u.cache_read_input_tokens ?? 0) * PRICE.cacheRead) / 1e6)
  );
}
function record(scenario, phase, id, u, batch) {
  const row = { at: new Date().toISOString(), scenario, phase, id, model: MODEL, batch, usage: u, usd: Number(cost(u, batch).toFixed(6)) };
  appendFileSync(LEDGER, JSON.stringify(row) + "\n");
  return row.usd;
}

/** One request's params: shared system prompt (cached), the case as the user turn, JSON out. */
export function params(system, user, schema) {
  return {
    model: MODEL,
    max_tokens: 16000,
    system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
    messages: [{ role: "user", content: user }],
    output_config: { effort: "high", format: { type: "json_schema", schema } },
  };
}

const textOf = (m) => m.content.filter((b) => b.type === "text").map((b) => b.text).join("");

/** Runs requests as one batch; returns {id: {json, error}} and logs spend. */
export async function runBatch(scenario, phase, requests) {
  const batch = await client.messages.batches.create({ requests: requests.map((r) => ({ custom_id: r.id, params: r.params })) });
  process.stdout.write(`batch ${batch.id} (${requests.length} requests) `);
  for (;;) {
    const b = await client.messages.batches.retrieve(batch.id);
    if (b.processing_status === "ended") break;
    process.stdout.write(".");
    await new Promise((r) => setTimeout(r, 20_000));
  }
  const out = {};
  let usd = 0;
  for await (const r of await client.messages.batches.results(batch.id)) {
    if (r.result.type !== "succeeded") {
      out[r.custom_id] = { error: r.result.type === "errored" ? JSON.stringify(r.result.error) : r.result.type };
      continue;
    }
    const m = r.result.message;
    usd += record(scenario, phase, r.custom_id, m.usage, true);
    if (m.stop_reason === "refusal") out[r.custom_id] = { error: "refusal" };
    else if (m.stop_reason === "max_tokens") out[r.custom_id] = { error: "max_tokens" };
    else
      try {
        out[r.custom_id] = { json: JSON.parse(textOf(m)), usage: m.usage };
      } catch {
        out[r.custom_id] = { error: "unparseable output" };
      }
  }
  console.log(` done, $${usd.toFixed(4)}`);
  return out;
}
