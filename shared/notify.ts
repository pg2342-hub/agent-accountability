// Tells a team's chat when a real agent's run needs an approver, and what they decided.
// Slack incoming webhooks (and Discord's Slack-compatible ones). The message links to the run; the
// approver signs in there to decide, so every approval stays tied to a named person, and no link in a
// channel can approve on anyone's behalf.
import type { Session } from "./session";
import type { Ev } from "./types";

/** Only chat webhooks, so the server can't be pointed at arbitrary addresses. */
export function webhookProblem(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return "That isn't a web address.";
  }
  // For local testing only: BATON_TEST_WEBHOOKS=1 also allows a sink on this machine.
  if (typeof process !== "undefined" && process.env?.BATON_TEST_WEBHOOKS === "1" && u.hostname === "localhost") return null;
  if (u.protocol !== "https:") return "Use the https address Slack gives you.";
  if (u.hostname === "hooks.slack.com" && u.pathname.startsWith("/services/")) return null;
  if ((u.hostname === "discord.com" || u.hostname === "discordapp.com") && /^\/api\/webhooks\/\d+\/[\w-]+\/slack$/.test(u.pathname)) return null;
  return "Use a Slack incoming webhook (https://hooks.slack.com/services/...) or a Discord webhook ending in /slack.";
}

/** Shows enough of a saved webhook to recognise it, never the secret part. */
export const maskWebhook = (url: string) => {
  try {
    const u = new URL(url);
    return `${u.hostname}${u.pathname.split("/").slice(0, 3).join("/")}/…`;
  } catch {
    return "a saved webhook";
  }
};

export interface Message {
  text: string;
}

/** Safe inside Slack's mrkdwn: no stray code marks, and &, < and > escaped. */
const tick = (s: string) => s.replace(/`/g, "'").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The message for an event, or null when chat doesn't need to hear about it. */
export function messageFor(s: Session, ev: Ev, link: string): Message | null {
  const where = tick(s.title);
  if (ev.kind === "gate.requested") {
    const d = (ev.data ?? {}) as { command?: string };
    const what = d.command ? `run \`${tick(d.command).slice(0, 300)}\`` : tick(ev.text);
    return { text: `:raised_hand: *Approval needed* in ${where}: ${s.creator}'s agent wants to ${what}.\n<${link}|Open the run to approve or deny>. Sign in as an approver.` };
  }
  if (ev.kind === "gate.approved") return { text: `:white_check_mark: ${ev.author} approved it (${where}).` };
  if (ev.kind === "gate.denied") {
    const reason = String((ev.data as { reason?: string } | undefined)?.reason ?? "");
    return { text: `:no_entry: ${ev.author} denied it (${where})${reason ? `: ${tick(reason)}` : "."}` };
  }
  if (ev.kind === "gate.withdrawn") return { text: `:hourglass: The request in ${where} was withdrawn: ${tick(ev.text)}` };
  return null;
}

export type Post = (url: string, msg: Message) => Promise<void>;

export const postToWebhook: Post = async (url, msg) => {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(msg), signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`webhook answered ${r.status}`);
};

/**
 * Watches a run and posts its approval requests and decisions. `webhook` is read on every event, so
 * a change on the Team page applies to runs already going. Failures are logged and never reach the run.
 */
export function watchForApprovals(s: Session, webhook: () => string | undefined, link: () => string, post: Post = postToWebhook, log = console.error) {
  return s.subscribe((sig) => {
    if (sig.type !== "event") return;
    const url = webhook();
    if (!url) return;
    const msg = messageFor(s, sig.ev, link());
    if (msg) post(url, msg).catch((e) => log(`[notify] ${s.id}: ${String((e as Error).message ?? e)}`));
  });
}
