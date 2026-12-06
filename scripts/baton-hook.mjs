#!/usr/bin/env node
// Claude Code hook: forwards each hook event to a running Baton session server and prints its answer.
// If Baton isn't reachable, it prints nothing, so Claude Code carries on as if Baton weren't there.
// Settings: see dogfood/.claude/settings.json. Env: BATON_URL (default http://localhost:8787), and BATON_TOKEN
// when the server is hosted.
let input = "";
process.stdin.on("data", (c) => (input += c));
process.stdin.on("end", async () => {
  const url = (process.env.BATON_URL || "http://localhost:8787") + "/api/bridge/claude";
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 590_000); // just under the hook's 600s limit
  try {
    const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...(process.env.BATON_TOKEN ? { authorization: `Bearer ${process.env.BATON_TOKEN}` } : {}) }, body: input, signal: ctl.signal });
    const answer = await r.json();
    if (answer && Object.keys(answer).length) process.stdout.write(JSON.stringify(answer));
  } catch {
    // Baton is not running: say nothing and let the agent continue.
  } finally {
    clearTimeout(timer);
  }
});
