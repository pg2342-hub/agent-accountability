#!/usr/bin/env node
// The /baton commands: connect (turn Baton on for this project), disconnect, status.
import { isOn, latestSession, projectOf, projects, seenSettings, setProject, settings } from "./lib.mjs";

const [cmd] = process.argv.slice(2);
const dir = projectOf();
const { fromEnv } = settings();
const { url, keySet, seen } = seenSettings();

async function check() {
  // A harmless call: the health check, then whether the key is accepted.
  try {
    const h = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(8000) });
    if (!h.ok) return `Baton at ${url} answered ${h.status}.`;
    const { auth } = await h.json();
    if (auth && !keySet) return `Baton at ${url} needs an agent key. Make one on its Team page, then set it in /plugin under baton's options.`;
    return "";
  } catch {
    return `Baton isn't reachable at ${url} right now. Claude will run without it until it is.`;
  }
}

if (cmd === "connect") {
  setProject(dir, true);
  const problem = seen ? await check() : "";
  console.log(`Baton is on for ${dir}.`);
  console.log(`From the next step on, this session shows up as a run in Baton${seen ? ` at ${url}` : ""}, and its link appears here once it's open.`);
  console.log("Risky commands (rm -rf, git push, npm publish, sudo and the like) will wait for an approver there.");
  if (problem) console.log(`Heads up: ${problem}`);
} else if (cmd === "disconnect") {
  setProject(dir, false);
  console.log(`Baton is off for ${dir}. Claude Code works as usual here.`);
  if (fromEnv) console.log("BATON_URL is set in your environment, which turns Baton on everywhere; unset it to fully turn it off.");
} else {
  const on = isOn(dir);
  console.log(on ? `Baton is on for ${dir}${fromEnv && !projects()[dir] ? " (because BATON_URL is set)" : ""}.` : `Baton is off for ${dir}. Run /baton:connect to turn it on.`);
  if (seen) console.log(`Baton address: ${url}. Agent key: ${keySet ? "set" : "not set"}.`);
  const last = latestSession(dir);
  if (last?.link) console.log(`Latest run here: ${last.link}`);
  if (last?.problem === "key") console.log("Last problem: Baton turned down the agent key.");
  if (last?.problem === "unreachable") console.log("Last problem: Baton wasn't reachable.");
  if (on && seen) {
    const problem = await check();
    if (problem) console.log(problem);
  }
}
