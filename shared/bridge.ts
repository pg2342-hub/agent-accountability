// The bridge between a real agent (Claude Code, through its hooks) and a Baton run.
// Each hook call becomes session events, and the answer tells the agent what to do:
//   PreToolUse   waits while the run is paused; delivers the team's messages before the next step
//                (by skipping the call, with the messages as the reason); asks an approver for risky
//                calls and blocks them if denied; otherwise lets the call run.
//   PostToolUse  marks the call done and passes along any message that arrived while it ran.
//   PostToolUseFailure / PermissionDenied  mark the call failed, or refused by Claude Code itself.
//   UserPromptSubmit  records the task the operator typed.
//   Stop / SessionEnd  note that the agent stopped, or end the run.
// Hook formats follow Claude Code's documented hook output (as used in coding-agent-guard).
import { blockRuleFor, type Rule } from "./rules";
import { Session } from "./session";
import type { Ev } from "./types";

export interface HookPayload {
  session_id?: string;
  hook_event_name?: string;
  tool_name?: string;
  tool_input?: Record<string, unknown>;
  tool_response?: unknown;
  prompt?: string;
  cwd?: string;
  error?: string; // PostToolUseFailure
  reason?: string; // PermissionDenied
}
export type HookAnswer = Record<string, unknown>;

export interface BridgeOptions {
  owner: string; // the person running the agent; they start with control
  gateTools?: string[]; // tools that always need approval, e.g. ["Write", "Edit"]
  approvalWaitMs?: number; // give up waiting for an approver after this long, and block
  rules?: () => Rule[]; // the team's saved rules, read fresh on every call
  taken?: (runId: string) => boolean; // run ids already used (saved runs), so a new run picks another
  now?: () => number;
}

/** Shell commands that change things outside the workspace or can't be undone. */
const RISKY = [
  /\brm\s+-[a-z]*r[a-z]*f?\b/i,
  /\bgit\s+(push|reset\s+--hard|clean\s+-[a-z]*f)/i,
  /\bnpm\s+publish\b/i,
  /\bsudo\b/,
  /\bcurl\b[^|]*\s-X\s*(POST|PUT|PATCH|DELETE)\b/i,
  /\b(kubectl|terraform)\s+(apply|delete|destroy)\b/i,
  /\bdrop\s+(table|database)\b/i,
];

export function isRisky(tool: string, input: Record<string, unknown>, gateTools: string[] = []): boolean {
  if (gateTools.includes(tool)) return true;
  if (tool === "Bash") return RISKY.some((r) => r.test(String(input.command ?? "")));
  return false;
}

const clip = (s: string, n = 90) => (s.length > n ? s.slice(0, n - 1) + "…" : s);
const short = (p: unknown) => String(p ?? "").split("/").slice(-2).join("/");

/** One plain line for the tool card. */
export function summarize(tool: string, input: Record<string, unknown>): string {
  switch (tool) {
    case "Bash":
      return clip(String(input.description ?? input.command ?? ""));
    case "Read":
    case "Write":
    case "Edit":
    case "MultiEdit":
    case "NotebookEdit":
      return short(input.file_path ?? input.notebook_path);
    case "Glob":
    case "Grep":
      return clip(String(input.pattern ?? ""));
    case "WebFetch":
      return clip(String(input.url ?? ""));
    case "WebSearch":
      return clip(String(input.query ?? ""));
    case "Task":
    case "Agent":
      return clip(String(input.description ?? input.prompt ?? ""));
    default:
      return clip(JSON.stringify(input));
  }
}

const resultLine = (r: unknown): string => {
  if (r == null) return "";
  if (typeof r === "string") return clip(r.trim().split("\n")[0] ?? "", 140);
  const o = r as Record<string, unknown>;
  for (const k of ["stdout", "output", "content", "result", "message"]) if (typeof o[k] === "string" && o[k]) return clip(String(o[k]).trim().split("\n")[0], 140);
  return clip(JSON.stringify(r), 140);
};

interface Run {
  session: Session;
  owner: string;
  briefed: boolean; // standing guidance given
  open: { seq: number; tool: string; key: string; approvedBy?: string }[]; // calls waiting for their PostToolUse
}

export class Bridge {
  private runs = new Map<string, Run>();
  constructor(private opts: BridgeOptions, private onCreate: (s: Session, agentSession: string) => void = () => {}) {}

  sessionFor(agentSession: string): Session | undefined {
    return this.runs.get(agentSession)?.session;
  }

  private run(p: HookPayload, owner: string): Run {
    const sid = p.session_id || "unknown";
    let r = this.runs.get(sid);
    if (!r) {
      const where = p.cwd ? short(p.cwd) : "a project";
      let id = `cc-${sid.slice(0, 8)}`;
      for (let n = 2; this.opts.taken?.(id); n++) id = `cc-${sid.slice(0, 8)}-${n}`;
      const s = new Session(id, `Claude Code in ${where}`, `Watch Claude Code work in ${where}, steer it between steps, and approve risky commands.`, owner, this.opts.now);
      s.context = { kind: "external", agent: "Claude Code", cwd: p.cwd ?? "" };
      s.start();
      s.emit("agent.note", `Claude Code is connected through its hooks. Messages from whoever has control reach it before its next step; risky commands wait for an approver.`);
      r = { session: s, owner, open: [], briefed: false };
      this.runs.set(sid, r);
      this.onCreate(s, sid);
    }
    return r;
  }

  /** `as` is the person the agent runs as (from its key); it defaults to the bridge's owner. */
  async handle(p: HookPayload, as?: string): Promise<HookAnswer> {
    const r = this.run(p, as || this.opts.owner);
    const s = r.session;
    const event = p.hook_event_name ?? "";
    const tool = p.tool_name ?? "";
    const input = p.tool_input ?? {};
    const key = `${tool}:${JSON.stringify(input)}`;

    if (event === "UserPromptSubmit") {
      if (p.prompt?.trim()) s.record(r.owner, p.prompt.trim());
      const guidance = (this.opts.rules?.() ?? []).filter((x) => x.kind === "guidance");
      if (r.briefed || !guidance.length) return {};
      r.briefed = true;
      s.emit("agent.note", `Gave Claude ${guidance.length} standing rule${guidance.length === 1 ? "" : "s"} from the team: ${guidance.map((g) => g.id).join(", ")}.`, { rules: guidance.map((g) => g.id) });
      return {
        hookSpecificOutput: {
          hookEventName: "UserPromptSubmit",
          additionalContext: `Standing guidance from your team in Baton:\n${guidance.map((g) => `- ${g.id} (${g.by}): ${g.text}`).join("\n")}`,
        },
      };
    }

    if (event === "PreToolUse") {
      // Waits here while the run is paused; then hands over the team's messages.
      const steers = await s.boundary();
      if (steers.length) {
        for (const st of steers) s.emit("steer.applied", "Delivered to Claude before its next step.", { delivered: true }, st.seq);
        const lines = steers.map((st: Ev) => `- ${st.author}: ${st.text}`).join("\n");
        return deny(`Message from your team in Baton, sent before this step:\n${lines}\nTake it into account, then continue.`);
      }
      const card = s.emit("agent.action", `${tool}: ${summarize(tool, input)}`, { call: true, tool, summary: summarize(tool, input), input });
      r.open.push({ seq: card.seq, tool, key });
      const blocked = tool === "Bash" ? blockRuleFor(this.opts.rules?.() ?? [], String(input.command ?? "")) : undefined;
      if (blocked) {
        this.close(r, card.seq, { denied: true, by: `rule ${blocked.id} · ${blocked.by}`, reason: blocked.reason, rule: blocked.id }, `Blocked by rule ${blocked.id}.`);
        return deny(`Blocked by your team's Baton rule ${blocked.id} (from ${blocked.by}): ${blocked.text}${blocked.reason ? ` Why: ${blocked.reason}` : ""}`);
      }
      if (!isRisky(tool, input, this.opts.gateTools)) return {};

      const ask = tool === "Bash" ? `Run \`${clip(String(input.command ?? ""), 160)}\`` : `${tool} ${summarize(tool, input)}`;
      const req = s.requestGate(ask, { kind: "tool", tool, call: card.seq, ...(tool === "Bash" ? { command: String(input.command ?? "") } : {}) });
      const wait = this.opts.approvalWaitMs ?? 570_000;
      const d = await Promise.race([req.decision, new Promise<null>((res) => setTimeout(() => res(null), wait))]);
      if (!d) {
        s.withdraw(req.seq, "No approver answered in time, so the command was blocked.");
        this.close(r, card.seq, { denied: true, reason: "No approver answered in time" }, "Blocked: nobody approved in time.");
        return deny("No approver answered in Baton in time, so this command was not run. Ask the team or try a safer step.");
      }
      if (!d.approved) {
        this.close(r, card.seq, { denied: true, by: d.by, reason: d.reason }, `Blocked: ${d.by} denied it.`);
        return { ...deny(`Denied in Baton by ${d.by}: ${d.reason}`), systemMessage: `Baton: ${d.by} denied this command: ${d.reason}` };
      }
      const o = r.open.find((x) => x.seq === card.seq);
      if (o) o.approvedBy = d.by;
      return { systemMessage: `Baton: ${d.by} approved this command.` };
    }

    if (event === "PostToolUse") {
      const i = r.open.findIndex((o) => o.key === key);
      const open = i >= 0 ? r.open.splice(i, 1)[0] : undefined;
      if (open) this.close(r, open.seq, { result: resultLine(p.tool_response) }, "");
      // Tell Claude who approved the command, and pass along any message that arrived while it ran.
      const notes = open?.approvedBy ? [`${open.approvedBy} approved this command in Baton before it ran.`] : [];
      const steers = await s.boundary();
      for (const st of steers) s.emit("steer.applied", "Delivered to Claude with its last result.", { delivered: true }, st.seq);
      if (steers.length) notes.push(`Message from your team in Baton:\n${steers.map((st) => `- ${st.author}: ${st.text}`).join("\n")}`);
      if (!notes.length) return {};
      return { hookSpecificOutput: { hookEventName: "PostToolUse", additionalContext: notes.join("\n") } };
    }

    if (event === "PostToolUseFailure" || event === "PermissionDenied") {
      const open = r.open.find((o) => o.key === key);
      const why = clip(String((event === "PostToolUseFailure" ? p.error : p.reason) ?? ""), 200);
      if (open) this.close(r, open.seq, { failed: true, label: event === "PostToolUseFailure" ? "Failed" : "Not allowed in Claude Code", ...(why ? { reason: why } : {}) }, "");
      return {};
    }

    if (event === "Stop") {
      // The turn is over, so nothing is still running: close any card that never heard back.
      for (const o of [...r.open]) this.close(r, o.seq, { failed: true, label: "Didn't run" }, "");
      s.emit("agent.note", "Claude finished its turn and is waiting for the operator.");
      return {};
    }
    if (event === "SessionEnd") {
      if (s.status !== "done") s.finish("Claude Code session ended.");
      return {};
    }
    return {};
  }

  private close(r: Run, seq: number, data: Record<string, unknown>, text: string) {
    r.open = r.open.filter((o) => o.seq !== seq);
    r.session.emit("agent.revised", text || "Done.", { done_of: seq, ...data });
  }
}

const deny = (reason: string): HookAnswer => ({
  hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason },
});
