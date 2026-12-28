#!/usr/bin/env node
// Claude Code hook for the Baton plugin: forwards each hook event to Baton and prints its answer.
// Does nothing in projects where Baton isn't turned on (/baton:connect). If Baton can't be reached,
// Claude Code carries on as usual, and the person is told once per session.
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { isOn, linkFor, noteSettings, projectOf, saveSession, sessionState, settings } from "./lib.mjs";

const HIDDEN = "[hidden by the Baton plugin]";
const CONTENT_FIELDS = ["content", "old_string", "new_string", "new_source", "edits"];
const FILE_TOOLS = new Set(["Read", "Write", "Edit", "MultiEdit", "NotebookEdit", "Grep"]);

/** Keeps paths and commands, drops what's written to or read from files. Same input, same output. */
export function hideContents(p) {
  const out = { ...p };
  if (FILE_TOOLS.has(p.tool_name) && p.tool_input) {
    const input = { ...p.tool_input };
    for (const f of CONTENT_FIELDS) if (f in input) input[f] = HIDDEN;
    out.tool_input = input;
  }
  if (FILE_TOOLS.has(p.tool_name) && "tool_response" in p) out.tool_response = HIDDEN;
  return out;
}

const say = (answer) => {
  if (answer && Object.keys(answer).length) process.stdout.write(JSON.stringify(answer));
};
const withMessage = (answer, text) => ({ ...answer, systemMessage: answer.systemMessage ? `${answer.systemMessage}\n${text}` : text });

async function main(raw) {
  let p;
  try {
    p = JSON.parse(raw || "{}");
  } catch {
    return;
  }
  const project = projectOf(p.cwd);
  const { url, key, hide } = settings();
  const sid = p.session_id || "unknown";
  const event = p.hook_event_name || "";
  if (event === "SessionStart") noteSettings({ url, key });
  if (!isOn(project)) return;
  const before = sessionState(sid);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 590_000); // just under the hook's 600s limit
  let answer = {};
  try {
    const r = await fetch(`${url}/api/bridge/claude`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(key ? { authorization: `Bearer ${key}` } : {}) },
      body: JSON.stringify(hide ? hideContents(p) : p),
      signal: ctl.signal,
    });
    if (r.status === 401) {
      if (!before.problem) {
        saveSession(sid, { project, problem: "key" });
        say({ systemMessage: `Baton turned down the agent key, so Claude is running without Baton. Make a key on the Team page at ${url}, then set it in /plugin under baton's options.` });
      }
      return;
    }
    answer = (await r.json()) || {};
    const run = r.headers.get("x-baton-run");
    if (run && !before.announced && event !== "SessionEnd") {
      saveSession(sid, { project, run, link: linkFor(url, run), announced: true, problem: null });
      answer = withMessage(answer, `Baton: your team can watch this session at ${linkFor(url, run)}. Risky commands wait for an approver there.`);
    } else if (run) saveSession(sid, { project, run, link: linkFor(url, run) });
  } catch (e) {
    if (ctl.signal.aborted && event === "PreToolUse") {
      // Held past the hook's time limit (paused, or waiting on an approver): don't let the step run.
      answer = {
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          permissionDecision: "deny",
          permissionDecisionReason: "Baton held this step longer than Claude Code waits for a hook, so it was not run. Check with your team in Baton, then try again.",
        },
      };
    } else if (!before.problem && event !== "SessionEnd") {
      saveSession(sid, { project, problem: "unreachable" });
      answer = { systemMessage: `Baton isn't reachable at ${url}, so Claude is running without it.` };
    }
  } finally {
    clearTimeout(timer);
  }
  say(answer);
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  let input = "";
  process.stdin.on("data", (c) => (input += c));
  process.stdin.on("end", () => main(input).catch(() => {}));
}
