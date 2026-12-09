// The run as a familiar agent conversation: narration, tool cards, people's messages, inline
// approvals. Event numbers, times and causes stay out of the way until you hover or open a card.
import { useEffect, useMemo, useRef, useState } from "react";
import { suggestForBill, suggestForCommand } from "../../shared/rules";
import { buildThread, type ApprovalItem, type Item, type MessageItem, type ToolItem } from "../../shared/thread";
import { RuleMaker, type RuleProposal } from "./rule-maker";
import type { Ev, Meta } from "../../shared/types";
import { Avatar } from "../ui/avatar";
import { ThinkingLoader } from "../ui/thinking-loader";
import { ToolCallCard } from "../ui/tool-call-card";

const time = (ts: number) => new Date(ts).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" });
const jump = (seq: number) => {
  const el = document.getElementById(`ev-${seq}`);
  el?.scrollIntoView({ block: "center", behavior: "smooth" });
  el?.classList.add("flash");
  setTimeout(() => el?.classList.remove("flash"), 1400);
};

function Meta_({ seq, ts }: { seq: number; ts: number }) {
  return (
    <span className="when mono" aria-hidden="true">
      #{seq} · {time(ts)}
    </span>
  );
}

function Tool({ t }: { t: ToolItem }) {
  const status = t.state === "running" ? "running" : t.state === "approved" || t.state === "done" ? "success" : t.state === "blocked" ? "error" : "neutral";
  return (
    <div className={`item tool st-${t.state}`} id={`ev-${t.seq}`} data-step={t.key?.startsWith("step:") ? t.key.slice(5) : undefined}>
      <ToolCallCard
        name={t.name}
        summary={t.summary}
        status={status}
        statusText={t.stateText}
        args={t.args}
        result={t.result}
        mark={t.changedBy ? <span className="bymark">{t.changedBy.startsWith("rule ") ? t.changedBy : `changed by ${t.changedBy}`}</span> : undefined}
        footer={
          <p className="toolfoot">
            <span className="mono faint">
              #{t.seq} · {time(t.ts)}
            </span>
            {t.cause !== undefined && (
              <button className="link" onClick={() => jump(t.cause!)}>
                See what caused this
              </button>
            )}
          </p>
        }
      />
    </div>
  );
}

function Message({
  m,
  me,
  onReply,
  tourCredit,
  tourNote,
  proposal,
}: {
  m: MessageItem;
  me: string;
  onReply: (seq: number) => void;
  tourCredit: boolean;
  tourNote: boolean;
  proposal?: RuleProposal;
}) {
  return (
    <div className={`item msg ${m.toAgent ? "to-agent" : "to-team"} ${m.author === me ? "mine" : ""}`} id={`ev-${m.seq}`} data-tour={tourNote ? "note" : undefined}>
      <Avatar name={m.author} size={24} shape="square" />
      <div className="bubble">
        <div className="bubble__head">
          <b>{m.author}</b>
          <span className="faint">{m.toAgent ? "to the agent" : "note to the team"}</span>
          <Meta_ seq={m.seq} ts={m.ts} />
          <button className="link reply" onClick={() => onReply(m.seq)}>
            Reply
          </button>
        </div>
        {m.ref && (
          <button className="quote" onClick={() => jump(m.ref!.seq)}>
            {m.ref.author ? `${m.ref.author}: ` : ""}
            {m.ref.text.length > 90 ? m.ref.text.slice(0, 90) + "…" : m.ref.text}
          </button>
        )}
        <p className="bubble__text">{m.text}</p>
        {m.ack && (
          <p className={`ack ack-${m.ack.state}`} data-tour={tourCredit ? "credit" : undefined}>
            {m.ack.state === "queued" ? "Queued for the agent's next step" : m.ack.state === "applied" ? `Agent: ${m.ack.text}` : `Not acted on. ${m.ack.text}`}
          </p>
        )}
        {proposal && <RuleMaker p={proposal} />}
      </div>
    </div>
  );
}

function Approval({
  a,
  canApprove,
  approvers,
  onDecide,
  tourTarget,
  proposal,
}: {
  a: ApprovalItem;
  canApprove: boolean;
  approvers: string[];
  onDecide: (gate: number, approve: boolean, reason: string) => void;
  tourTarget: boolean;
  proposal?: RuleProposal;
}) {
  const [reason, setReason] = useState("");
  return (
    <div className={`item approval ap-${a.state}`} id={`ev-${a.seq}`} data-tour={tourTarget ? "approvals" : undefined}>
      <div className="approval__head">
        <span className="lock" aria-hidden="true">
          <svg viewBox="0 0 16 16">
            <rect x="3.5" y="7" width="9" height="6.5" rx="1.5" />
            <path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
          </svg>
        </span>
        <span className="faint">Agent wants to</span>
        <Meta_ seq={a.seq} ts={a.ts} />
      </div>
      <p className="approval__ask">{a.ask}</p>
      {a.state === "pending" ? (
        canApprove ? (
          <div className="approval__act">
            <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (needed to deny)" aria-label={`Reason for #${a.seq}`} />
            <button className="btn" onClick={() => onDecide(a.seq, false, reason)}>
              Deny
            </button>
            <button className="btn primary" onClick={() => onDecide(a.seq, true, reason)}>
              Approve
            </button>
          </div>
        ) : (
          <p className="faint">Waiting for an approver{approvers.length ? ` (${approvers.join(", ")})` : ""}.</p>
        )
      ) : a.state === "withdrawn" && a.pulled ? (
        <p className="approval__out">
          {a.by ? (
            <>
              Approved by <b>{a.by}</b>, then pulled:{" "}
            </>
          ) : (
            "Pulled: "
          )}
          {a.pulled} Asked again below.
        </p>
      ) : a.state === "withdrawn" ? (
        <p className="approval__out">Withdrawn after {a.causeAuthor ? `${a.causeAuthor}'s` : "a"} change to the plan. Asked again below.</p>
      ) : (
        <p className={`approval__out ${a.state}`}>
          {a.state === "approved" ? "Approved" : "Denied"} by <b>{a.by}</b>
          {a.reason ? `: ${a.reason}` : ""}
        </p>
      )}
      {proposal && <RuleMaker p={proposal} />}
    </div>
  );
}

export function Conversation({
  events,
  meta,
  me,
  canApprove,
  onDecide,
  onReply,
}: {
  events: Ev[];
  meta: Meta;
  me: string;
  canApprove: boolean;
  onDecide: (gate: number, approve: boolean, reason: string) => void;
  onReply: (seq: number) => void;
}) {
  const items = useMemo(() => buildThread(events), [events]);
  const ref = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  useEffect(() => {
    const el = ref.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [items.length, events.length]);

  const approvers = meta.participants.filter((p) => p.role === "approver").map((p) => p.name);
  const week = meta.context?.kind === "cashrun" ? meta.context.week : null;
  const external = meta.context?.kind === "external";
  const billById = (id?: string) => week?.bills.find((b) => b.id === id);
  const forMessage = (m: MessageItem): RuleProposal | undefined => {
    const bill = billById(m.holdBill);
    if (bill) return { kind: "hold-bill", suggestions: suggestForBill(bill), reason: m.text.replace(/^hold\s+\S+\s*/i, ""), by: m.author, from: meta.title };
    if (external && m.toAgent && m.ack?.state === "applied" && m.ack.text.startsWith("Delivered"))
      return { kind: "guidance", suggestions: [], guidance: m.text, reason: "", by: m.author, from: meta.title };
    return undefined;
  };
  const forApproval = (a: ApprovalItem): RuleProposal | undefined => {
    if (a.state !== "denied" || !a.by) return undefined;
    const bill = billById(a.bill);
    if (bill) return { kind: "hold-bill", suggestions: suggestForBill(bill), reason: a.reason ?? "", by: a.by, from: meta.title };
    if (a.command) return { kind: "block-command", suggestions: [suggestForCommand(a.command)], reason: a.reason ?? "", by: a.by, from: meta.title };
    return undefined;
  };
  const firstPending = items.find((i): i is ApprovalItem => i.type === "approval" && i.state === "pending")?.seq;
  const lastApplied = [...items].reverse().find((i): i is MessageItem => i.type === "message" && i.ack?.state === "applied")?.seq;
  const firstTeamNote = items.find((i): i is MessageItem => i.type === "message" && !i.toAgent && i.author !== me)?.seq;
  const pausedBy = [...events].reverse().find((e) => e.kind === "session.paused")?.author;

  const render = (i: Item) => {
    switch (i.type) {
      case "system":
        return (
          <div key={i.seq} id={`ev-${i.seq}`} className={`item sys sys-${i.tone}`}>
            <span>{i.text}</span>
            <Meta_ seq={i.seq} ts={i.ts} />
          </div>
        );
      case "narration":
        return (
          <div key={i.seq} id={`ev-${i.seq}`} className="item narr">
            <Avatar kind="agent" name="Agent" size={24} seed="agent" color="var(--accent)" shape="square" />
            <p>{i.text}</p>
            <Meta_ seq={i.seq} ts={i.ts} />
          </div>
        );
      case "tool":
        return <Tool key={i.seq} t={i} />;
      case "message":
        return <Message key={i.seq} m={i} me={me} onReply={onReply} tourCredit={i.seq === lastApplied} tourNote={i.seq === firstTeamNote} proposal={forMessage(i)} />;
      case "approval":
        return <Approval key={i.seq} a={i} canApprove={canApprove} approvers={approvers} onDecide={onDecide} tourTarget={i.seq === firstPending} proposal={forApproval(i)} />;
      case "done":
        return (
          <div key={i.seq} id={`ev-${i.seq}`} className="item done">
            <b>Run finished</b>
            <p>{i.text}</p>
          </div>
        );
    }
  };

  return (
    <div
      className="convo"
      ref={ref}
      data-tour="timeline"
      onScroll={(e) => {
        const el = e.currentTarget;
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
      }}
    >
      <div className="convo__inner" aria-live="polite">
        {items.map(render)}
        <div className="item status">
          {meta.held ? (
            <span className="statuspill">Paused for the guide. The agent goes on when you continue.</span>
          ) : (
            meta.status === "running" && <ThinkingLoader phases={["Working on the next step"]} size="sm" />
          )}
          {meta.status === "paused" && <span className="statuspill">Paused by {pausedBy ?? "someone"}. The agent waits at its next step.</span>}
          {meta.status === "waiting" && !meta.held && <span className="statuspill attn">Waiting for an approver</span>}
          {meta.status === "ready" && <span className="statuspill">The agent starts when the run starts.</span>}
        </div>
      </div>
    </div>
  );
}
