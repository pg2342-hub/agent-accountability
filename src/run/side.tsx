// The side panel: Plan (what the run is deciding, and the cash forecast) and Audit (who did what).
import { usd } from "../../shared/agents/forecast";
import { derivePanel } from "../../shared/panel";
import type { Ev, Meta } from "../../shared/types";
import { CashChart } from "../chart";

const time = (ts: number) => new Date(ts).toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit" });
const md = (iso: string | null) => (iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }) : "");

export type SideTab = "plan" | "audit";

export function Side({ meta, events, tab, setTab }: { meta: Meta; events: Ev[]; tab: SideTab; setTab: (t: SideTab) => void }) {
  const panel = derivePanel(events, meta.pendingGates);
  const week = meta.context?.kind === "cashrun" ? meta.context.week : null;
  const decided = new Map((panel.plan?.actions ?? []).map((a) => [a.bill_id, a]));
  const pendingBills = new Set(panel.pending.flatMap((g) => [g.data?.bill_id, ...((g.data?.bill_ids as string[] | undefined) ?? [])]).filter(Boolean) as string[]);

  return (
    <aside className="runside">
      <div className="seg tabs" role="tablist" aria-label="Run details">
        <button role="tab" aria-selected={tab === "plan"} aria-pressed={tab === "plan"} onClick={() => setTab("plan")}>
          Plan
        </button>
        <button role="tab" aria-selected={tab === "audit"} aria-pressed={tab === "audit"} onClick={() => setTab("audit")}>
          Audit{panel.decisions.length ? ` (${panel.decisions.length})` : ""}
        </button>
      </div>

      {tab === "plan" ? (
        <div className="sidebody" role="tabpanel">
          <section>
            <h3>Goal</h3>
            <p>{panel.goal}</p>
            {panel.progress && (
              <>
                <div className="bar" role="progressbar" aria-valuemin={0} aria-valuemax={panel.progress.total} aria-valuenow={panel.progress.done}>
                  <span style={{ width: `${(100 * panel.progress.done) / Math.max(1, panel.progress.total)}%` }} />
                </div>
                <p className="faint small">
                  {panel.progress.done} of {panel.progress.total} {panel.progress.unit} {panel.progress.unit === "bills" ? "reviewed" : "done"}
                </p>
              </>
            )}
          </section>
          {week && (
            <section data-tour="chart">
              <h3>Operating cash, next 4 weeks</h3>
              <CashChart week={week} plan={panel.plan} />
            </section>
          )}
          {week && (
            <section>
              <h3>Bills</h3>
              <ul className="billlist">
                {week.bills.map((b) => {
                  const a = decided.get(b.id);
                  return (
                    <li key={b.id}>
                      <div className="billrow">
                        <span className="mono faint">{b.id}</span>
                        <span className="grow1">{b.vendor}</span>
                        <span className="mono">{usd(b.amount)}</span>
                      </div>
                      <div className="billrow sub">
                        {!a ? (
                          <span className="faint">not decided yet</span>
                        ) : a.action === "pay" ? (
                          <span>pay {md(a.pay_date)}</span>
                        ) : (
                          <span className="tag hold">held</span>
                        )}
                        {a && a.by !== "agent" && <span className="faint">by {a.by}</span>}
                        {pendingBills.has(b.id) && <span className="tag attn">needs approval</span>}
                        {b.approval !== "approved" && <span className="tag">{b.approval}</span>}
                      </div>
                      {(b.notes ?? []).length > 0 && <p className="billnote">{(b.notes ?? []).map((n) => n.text).join(" ")}</p>}
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
          {panel.done && <p className="donebox">{panel.done.text}</p>}
        </div>
      ) : (
        <div className="sidebody" role="tabpanel" data-tour="audit">
          <section>
            <h3>Decisions by people</h3>
            {panel.decisions.length === 0 ? (
              <p className="faint">None yet. Messages the agent acts on, and every approval, show up here with the person who made them.</p>
            ) : (
              <ol className="audit">
                {panel.decisions.map((d) => (
                  <li key={d.seq}>
                    <b>{d.who}</b> {d.text}
                    <span className="mono faint"> #{d.seq}</span>
                  </li>
                ))}
              </ol>
            )}
          </section>
          <section>
            <h3>Who had control</h3>
            <ol className="audit">
              <li>
                {String(events[0]?.data?.owner ?? "")} started with control <span className="mono faint">#1</span>
              </li>
              {panel.ownership.map((o) => (
                <li key={o.seq}>
                  {o.text.replace("baton", "control")} <span className="mono faint">#{o.seq}</span>
                </li>
              ))}
            </ol>
          </section>
          <details>
            <summary>Full event log ({events.length})</summary>
            <ol className="rawlog">
              {events.map((e) => (
                <li key={e.seq}>
                  <span className="mono faint">
                    #{e.seq} {time(e.ts)}
                  </span>{" "}
                  <b>{e.author}</b> <span className="mono faint">{e.kind}</span>
                  {e.cause !== undefined && <span className="mono faint"> ← #{e.cause}</span>} {e.text}
                </li>
              ))}
            </ol>
          </details>
        </div>
      )}
    </aside>
  );
}
