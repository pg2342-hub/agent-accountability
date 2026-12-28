// Settings and small saved state shared by the hook and the /baton commands.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const DEFAULT_URL = "https://baton.pranavgudise.dev";

/** A plugin option as Claude Code passes it to the plugin's commands (CLAUDE_PLUGIN_OPTION_<field>). */
const option = (name) => process.env[`CLAUDE_PLUGIN_OPTION_${name}`] ?? process.env[`CLAUDE_PLUGIN_OPTION_${name.toUpperCase()}`];

/** BATON_URL / BATON_TOKEN in the environment win over the plugin's options, as with the original hook. */
export function settings() {
  const url = (process.env.BATON_URL || option("url") || DEFAULT_URL).replace(/\/+$/, "");
  const key = process.env.BATON_TOKEN || option("key") || "";
  const hide = String(process.env.BATON_HIDE_CONTENTS ?? option("hide_contents") ?? "true") !== "false";
  return { url, key, hide, fromEnv: Boolean(process.env.BATON_URL) };
}

/**
 * Claude Code gives the plugin's options to its hooks but not to its commands, so the hook notes the
 * address it used (never the key, only whether one is set) and the commands read that note.
 */
export function noteSettings({ url, key }) {
  writeFileSync(join(dataDir(), "last-settings.json"), JSON.stringify({ url, keySet: Boolean(key) }));
}
export function seenSettings() {
  const live = settings();
  if (option("url") || process.env.BATON_URL) return { url: live.url, keySet: Boolean(live.key), seen: true };
  const noted = readJson(join(dataDir(), "last-settings.json"), null);
  return noted ? { ...noted, seen: true } : { url: live.url, keySet: Boolean(live.key), seen: false };
}

// One fixed folder: Claude Code sets CLAUDE_PLUGIN_DATA for hooks but not for commands.
const dataDir = () => {
  const dir = process.env.BATON_PLUGIN_DIR || join(homedir(), ".config", "baton-plugin");
  mkdirSync(join(dir, "sessions"), { recursive: true });
  return dir;
};
const readJson = (file, fallback) => {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
};

export const projectOf = (cwd) => resolve(process.env.CLAUDE_PROJECT_DIR || cwd || process.cwd());

export function projects() {
  return readJson(join(dataDir(), "projects.json"), {});
}
export function setProject(dir, on) {
  const all = projects();
  if (on) all[dir] = { since: new Date().toISOString() };
  else delete all[dir];
  writeFileSync(join(dataDir(), "projects.json"), JSON.stringify(all, null, 2));
}
/** Baton is on for a project after /baton:connect there, or everywhere when BATON_URL is set. */
export const isOn = (dir) => settings().fromEnv || Boolean(projects()[dir]);

const sessionFile = (sid) => join(dataDir(), "sessions", `${String(sid || "unknown").replace(/[^\w-]/g, "")}.json`);
export const sessionState = (sid) => readJson(sessionFile(sid), {});
export function saveSession(sid, patch) {
  const next = { ...sessionState(sid), ...patch, updated: new Date().toISOString() };
  writeFileSync(sessionFile(sid), JSON.stringify(next, null, 2));
  return next;
}
/** The most recent session in this project, for /baton:status. */
export function latestSession(dir) {
  let best;
  for (const f of readdirSync(join(dataDir(), "sessions"))) {
    const s = readJson(join(dataDir(), "sessions", f), null);
    if (s && s.project === dir && (!best || s.updated > best.updated)) best = s;
  }
  return best;
}
export const linkFor = (url, run) => `${url}/#/s/${run}`;
