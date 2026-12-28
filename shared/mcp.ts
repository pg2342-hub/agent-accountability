// Baton as a remote MCP server: tools an agent in any MCP client (Claude, Cursor, Claude Code...) can
// call to work with its team in a Baton run. Unlike the Claude Code plugin, nothing here is enforced:
// the agent decides when to call these tools. Everything it does through them is recorded in the run.
//
// Each MCP session becomes one run. Tool calls that wait on people (ask_team, request_approval) wait
// up to `waitMs`, then return "pending" with an id the agent can check later with check_request, so
// no call runs into a client's time limit.
import type { Rule } from "./rules";
import { Session } from "./session";
import type { Ev } from "./types";

export const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

export interface McpOptions {
  rules?: () => Rule[];
  waitMs?: number; // how long ask_team and request_approval wait before answering "pending"
  taken?: (runId: string) => boolean;
  now?: () => number;
}

interface Tool {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: Record<string, boolean | string>;
}
const str = (description: string, maxLength = 2000) => ({ type: "string", description, maxLength });
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: "object", properties, required, additionalProperties: false });
const reads = (title: string) => ({ title, readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false });
const writes = (title: string) => ({ title, readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false });

export const TOOLS: Tool[] = [
  {
    name: "start_task",
    title: "Start a task in Baton",
    description: "Opens a Baton run for the task you were given, so your team can watch your progress live. Returns the run's link to share.",
    inputSchema: obj({ task: str("The task, in a sentence or two.") }, ["task"]),
    annotations: writes("Start a task in Baton"),
  },
  {
    name: "get_team_rules",
    title: "Read the team's rules",
    description: "Returns the standing guidance and blocked actions your team has saved in Baton, each with who added it and why.",
    inputSchema: obj({}),
    annotations: reads("Read the team's rules"),
  },
  {
    name: "report_progress",
    title: "Report progress to the team",
    description: "Adds a short update to the team's run: what you just did or are about to do. Returns any messages the team has sent you.",
    inputSchema: obj({ update: str("One or two sentences.", 1000) }, ["update"]),
    annotations: writes("Report progress to the team"),
  },
  {
    name: "ask_team",
    title: "Ask the team a question",
    description:
      "Posts a question in the team's run and waits up to a minute for someone to answer. Returns the answer, or a request id to check later with check_request if nobody has answered yet.",
    inputSchema: obj({ question: str("The question, with enough context to answer it.") }, ["question"]),
    annotations: writes("Ask the team a question"),
  },
  {
    name: "request_approval",
    title: "Ask an approver before acting",
    description:
      "Asks the team's approvers whether you may take an action, and waits up to a minute for a decision. Returns approved, denied (with the reason), or pending with a request id to check later with check_request. Approval requests also go to the team's Slack channel if one is set up.",
    inputSchema: obj({ action: str("Exactly what you want to do, e.g. the command or the change.", 1000), reason: str("Why it's needed.", 1000) }, ["action"]),
    annotations: writes("Ask an approver before acting"),
  },
  {
    name: "check_request",
    title: "Check a question or approval",
    description: "Returns the current state of a question or approval request you made earlier: answered, approved, denied or still pending.",
    inputSchema: obj({ request_id: { type: "integer", description: "The id from ask_team or request_approval." } }, ["request_id"]),
    annotations: reads("Check a question or approval"),
  },
  {
    name: "finish_task",
    title: "Finish the task",
    description: "Closes the team's run with a summary of what you did. Any open approval requests are withdrawn.",
    inputSchema: obj({ summary: str("What you did, and anything the team should know.") }, ["summary"]),
    annotations: writes("Finish the task"),
  },
];

export const INSTRUCTIONS =
  "Baton connects you to a team of people who oversee your work. At the start of a task, use start_task and get_team_rules. Before an action that is risky, costly or hard to undo, use request_approval and follow the decision. When you're unsure what the team wants, use ask_team. Use report_progress for meaningful steps, and finish_task at the end. Messages from the team may come back with any tool result; take them into account.";

export interface ToolResult {
  content: { type: "text"; text: string }[];
  isError?: boolean;
  /** For Baton's own use (tests, logs); never sent. Some clients show structured results in place of the text, which would hide the team's messages. */
  data?: Record<string, unknown>;
}
const text = (t: string, data?: Record<string, unknown>, isError = false): ToolResult => ({
  content: [{ type: "text", text: t }],
  ...(data ? { data } : {}),
  ...(isError ? { isError: true } : {}),
});

interface Conn {
  as: string; // the person the agent runs as (from its key or sign-in)
  client: string; // e.g. "Claude", "cursor"
  session?: Session;
}

/** One team's MCP sessions. `onCreate` is called with each new run (to save it, notify, count rules). */
export class McpHub {
  private conns = new Map<string, Conn>();
  constructor(private opts: McpOptions, private onCreate: (s: Session) => void = () => {}) {}

  open(id: string, as: string, client: string) {
    this.conns.set(id, { as, client: clientName(client) });
  }
  has(id: string) {
    return this.conns.has(id);
  }
  sessionFor(id: string): Session | undefined {
    return this.conns.get(id)?.session;
  }

  private run(c: Conn, id: string, task?: string): Session {
    if (c.session && !(task && c.session.status === "done")) return c.session;
    let rid = `mcp-${id.slice(0, 8)}`;
    for (let n = 2; this.opts.taken?.(rid); n++) rid = `mcp-${id.slice(0, 8)}-${n}`;
    const s = new Session(rid, task ? clip(task, 70) : `${c.client} via Baton`, task ?? `Watch ${c.client} work, answer its questions and approve what it asks.`, c.as, this.opts.now);
    s.context = { kind: "external", agent: c.client, cwd: "" };
    s.start();
    s.emit("agent.note", `${c.client} is connected to Baton through MCP. It asks before acting when it judges an action risky; nothing is enforced here.`);
    c.session = s;
    this.onCreate(s);
    return s;
  }

  async call(id: string, name: string, args: Record<string, unknown>, link: (runId: string) => string): Promise<ToolResult> {
    const c = this.conns.get(id);
    if (!c) return text("This connection has expired. Reconnect to Baton.", undefined, true);
    const arg = (k: string) => String(args[k] ?? "").trim();
    const waitMs = this.opts.waitMs ?? 55_000;

    if (name === "get_team_rules") {
      const rules = this.opts.rules?.() ?? [];
      if (!rules.length) return text("Your team hasn't saved any rules in Baton yet.", { rules: [] });
      const lines = rules.map((r) => `- ${r.id} (${r.kind === "guidance" ? "guidance" : r.kind === "block-command" ? "blocked command" : "hold this kind of bill"}, from ${r.by}): ${r.text}${r.reason ? ` Why: ${r.reason}` : ""}`);
      if (c.session) c.session.emit("agent.note", `${c.client} read the team's ${rules.length} rule${rules.length === 1 ? "" : "s"}.`, { rules: rules.map((r) => r.id) });
      return text(`Your team's rules in Baton:\n${lines.join("\n")}`, { rules: rules.map((r) => ({ id: r.id, kind: r.kind, text: r.text, by: r.by, reason: r.reason ?? "" })) });
    }

    if (name === "start_task") {
      const task = arg("task");
      if (!task) return text("Say what the task is.", undefined, true);
      const s = this.run(c, id, task);
      s.record(c.as, task);
      return text(`Started. Your team can follow along at ${link(s.id)}`, { run: s.id, link: link(s.id) });
    }

    const s = this.run(c, id);
    if (s.status === "done") return text("This run has finished. Use start_task to open a new one.", undefined, true);

    if (name === "report_progress") {
      const update = arg("update");
      if (!update) return text("Write the update first.", undefined, true);
      s.emit("agent.action", clip(update, 300), { mcp: true });
      return text("Posted." + messages(s), { posted: true });
    }

    if (name === "ask_team") {
      const question = arg("question");
      if (!question) return text("Write the question first.", undefined, true);
      const q = s.emit("agent.note", `Question for the team: ${clip(question, 600)}`, { question: true });
      await waitFor(s, () => replies(s, q.seq).length > 0, waitMs);
      return answerOf(s, q.seq);
    }

    if (name === "request_approval") {
      const action = arg("action");
      if (!action) return text("Say exactly what you want to do.", undefined, true);
      const reason = arg("reason");
      const req = s.requestGate(clip(action, 300), { kind: "mcp", ...(reason ? { reason: clip(reason, 300) } : {}) });
      await waitFor(s, () => !s.isPending(req.seq), waitMs);
      return approvalOf(s, req.seq);
    }

    if (name === "check_request") {
      const rid = Number(args.request_id);
      const ev = s.events.find((e) => e.seq === rid);
      if (ev?.kind === "gate.requested") return approvalOf(s, rid);
      if (ev?.kind === "agent.note" && (ev.data as { question?: boolean } | undefined)?.question) return answerOf(s, rid);
      return text(`There's no question or approval request ${rid} in this run.`, undefined, true);
    }

    if (name === "finish_task") {
      const summary = arg("summary");
      for (const g of s.meta().pendingGates) s.withdraw(g, "Withdrawn: the agent finished the task.");
      s.finish(summary ? clip(summary, 1000) : `${c.client} finished.`);
      return text(`Closed the run. It stays at ${link(s.id)}`, { run: s.id });
    }

    return text(`Baton has no tool called ${name}.`, undefined, true);
  }
}

const KNOWN: Record<string, string> = { "claude-code": "Claude Code", "claude-ai": "Claude", claude: "Claude", cursor: "Cursor", "cursor-vscode": "Cursor", vscode: "VS Code", windsurf: "Windsurf", codex: "Codex" };
/** "claude-code" reads as "Claude Code" in the run. */
export const clientName = (raw: string) => KNOWN[raw.toLowerCase()] ?? (raw.trim() ? raw.trim().slice(0, 40) : "An agent");

const clip = (t: string, n: number) => (t.length > n ? t.slice(0, n - 1) + "…" : t);

/** People's comments and messages after `seq`: the answers to a question. */
const replies = (s: Session, seq: number): Ev[] => s.events.filter((e) => e.seq > seq && (e.kind === "human.comment" || (e.kind === "human.steer" && !(e.data as { direct?: boolean } | undefined)?.direct)));

/** Messages the team has queued for the agent, delivered with this result (unless the run is paused). */
function messages(s: Session): string {
  if (s.status === "paused") return "\n\nThe team has paused you in Baton. Stop here and wait until they resume before doing more.";
  const inbox = s.takeMessages();
  if (!inbox.length) return "";
  for (const st of inbox) s.emit("steer.applied", "Delivered to the agent with a tool result.", { delivered: true }, st.seq);
  return `\n\nMessage from your team in Baton:\n${inbox.map((e) => `- ${e.author}: ${e.text}`).join("\n")}`;
}

function answerOf(s: Session, seq: number): ToolResult {
  const got = replies(s, seq);
  if (!got.length) return text(`Nobody has answered yet. The question is open in the run; check again later with check_request (request_id ${seq}).`, { status: "pending", request_id: seq });
  return text(`Answers from your team:\n${got.map((e) => `- ${e.author}: ${e.text}`).join("\n")}` + messages(s), { status: "answered", request_id: seq, answers: got.map((e) => ({ by: e.author, text: e.text })) });
}

function approvalOf(s: Session, seq: number): ToolResult {
  const d = s.events.find((e) => e.cause === seq && (e.kind === "gate.approved" || e.kind === "gate.denied" || e.kind === "gate.withdrawn"));
  if (!d) return text(`Waiting for an approver. Don't take the action yet; check again later with check_request (request_id ${seq}).`, { status: "pending", request_id: seq });
  if (d.kind === "gate.approved") return text(`Approved by ${d.author}. You may go ahead.` + messages(s), { status: "approved", request_id: seq, by: d.author });
  if (d.kind === "gate.withdrawn") return text(`The request was withdrawn: ${d.text} Don't take the action.`, { status: "withdrawn", request_id: seq });
  const reason = String((d.data as { reason?: string } | undefined)?.reason ?? "");
  return text(`Denied by ${d.author}${reason ? `: ${reason}` : "."} Don't take the action.` + messages(s), { status: "denied", request_id: seq, by: d.author, reason });
}

/** Resolves when `done()` holds, or after `ms`, whichever is first. */
function waitFor(s: Session, done: () => boolean, ms: number): Promise<void> {
  if (done()) return Promise.resolve();
  return new Promise((resolve) => {
    const stop = s.subscribe(() => {
      if (!done()) return;
      finish();
    });
    const timer = setTimeout(finish, ms);
    function finish() {
      clearTimeout(timer);
      stop();
      resolve();
    }
  });
}

// ---- JSON-RPC over Streamable HTTP ---------------------------------------------------------------

export interface Rpc {
  jsonrpc: "2.0";
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}
export type RpcReply = { jsonrpc: "2.0"; id: string | number | null; result?: unknown; error?: { code: number; message: string } };

/** Answers one JSON-RPC message for a known connection. Notifications get null (HTTP 202). */
export async function answerRpc(hub: McpHub, conn: string, m: Rpc, link: (runId: string) => string): Promise<RpcReply | null> {
  const id = m.id ?? null;
  if (m.id === undefined) return null; // a notification, e.g. notifications/initialized
  const ok = (result: unknown): RpcReply => ({ jsonrpc: "2.0", id, result });
  const fail = (code: number, message: string): RpcReply => ({ jsonrpc: "2.0", id, error: { code, message } });
  switch (m.method) {
    case "ping":
      return ok({});
    case "tools/list":
      return ok({ tools: TOOLS });
    case "tools/call": {
      const name = String(m.params?.name ?? "");
      if (!TOOLS.some((t) => t.name === name)) return fail(-32602, `Unknown tool: ${name}`);
      const { data: _data, ...result } = await hub.call(conn, name, (m.params?.arguments as Record<string, unknown>) ?? {}, link);
      return ok(result);
    }
    case "resources/list":
      return ok({ resources: [] });
    case "prompts/list":
      return ok({ prompts: [] });
    default:
      return fail(-32601, `Method not found: ${m.method}`);
  }
}

/** The result for `initialize`. */
export function initializeResult(requested: unknown, version: string) {
  const protocolVersion = PROTOCOL_VERSIONS.includes(String(requested)) ? String(requested) : PROTOCOL_VERSIONS[0];
  return { protocolVersion, capabilities: { tools: { listChanged: false } }, serverInfo: { name: "baton", title: "Baton", version }, instructions: INSTRUCTIONS };
}
