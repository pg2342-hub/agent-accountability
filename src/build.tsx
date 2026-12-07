// Bring your own week: bills, balances and expected cash, typed in or uploaded as CSV. The rules agent
// drafts the plan, and people steer and approve it. Everything stays in this browser.
import { useMemo, useState } from "react";
import { TargetLine } from "./projects";
import { play, rulesPlan, usd } from "../shared/agents/forecast";
import type { Bill, CashEvent, Week } from "../shared/types";
import { billsFromCsv, type BillRow as Row } from "../shared/csv";
import { NameField, Pace } from "./controls";
import { runtime } from "./runtime";
import { WEEKS } from "./runtime/library";
import { go, myName, takePendingCsv } from "./store";

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const APPROVALS = ["approved", "pending", "disputed"];
const BILL_COLUMNS = ["vendor", "amount", "due_date", "approval", "discount_pct", "discount_by", "note"];
const BILL_TEMPLATE =
  BILL_COLUMNS.join(",") +
  "\n" +
  [
    'Northline Freight,3228.18,2026-06-30,approved,0,,""',
    'Brightwave Media,7754.62,2026-07-01,approved,2,2026-06-20,"New bank details attached, please update before paying"',
    'Cedar Row Woodworks,18400.00,2026-07-08,pending,0,,"Waiting on the PO from operations"',
  ].join("\n") +
  "\n";

interface EventRow {
  date: string;
  label: string;
  amount: string;
}
interface Draft {
  brand: string;
  run_date: string;
  operating: string;
  reserve: string;
  floor: string;
  bills: Row[];
  events: EventRow[];
  notes: string;
}

const fromWeek = (w: Week): Draft => ({
  brand: `${w.brand.label} (my copy)`,
  run_date: w.run_date,
  operating: String(w.balances.operating),
  reserve: String(w.balances.reserve),
  floor: String(w.policy.operating_floor),
  bills: w.bills.map((b) => ({
    vendor: b.vendor,
    amount: b.amount.toFixed(2),
    due_date: b.due_date,
    approval: b.approval,
    discount_pct: String(b.discount_pct ?? 0),
    discount_by: b.discount_by ?? "",
    note: (b.notes ?? []).map((n) => n.text).join(" "),
  })),
  events: w.events.map((e) => ({ date: e.date, label: e.label, amount: e.amount.toFixed(2) })),
  notes: w.week_notes.join(" "),
});

const num = (s: string) => Number(String(s).replace(/[$,\s]/g, ""));

/** Turns the draft into a week, or lists what's wrong. */
function toWeek(d: Draft): { week?: Week; problems: string[] } {
  const p: string[] = [];
  if (!d.brand.trim()) p.push("Give the brand a name.");
  if (!ISO.test(d.run_date)) p.push("Run date must look like 2026-06-15.");
  for (const [k, label] of [["operating", "Operating cash"], ["reserve", "Reserve"], ["floor", "Operating floor"]] as const)
    if (!Number.isFinite(num(d[k]))) p.push(`${label} must be a number.`);
  if (!d.bills.length) p.push("Add at least one bill.");
  if (d.bills.length > 60) p.push("Keep it to 60 bills or fewer.");
  const bills: Bill[] = d.bills.map((r, i) => {
    const n = i + 1;
    if (!r.vendor.trim()) p.push(`Bill ${n}: vendor is empty.`);
    if (!(num(r.amount) > 0)) p.push(`Bill ${n}: amount must be a positive number.`);
    if (!ISO.test(r.due_date)) p.push(`Bill ${n}: due date must look like 2026-06-30.`);
    if (r.discount_by && !ISO.test(r.discount_by)) p.push(`Bill ${n}: discount date must look like 2026-06-20, or be empty.`);
    return {
      id: `B${String(n).padStart(3, "0")}`,
      vendor: r.vendor.trim(),
      amount: Math.round(num(r.amount) * 100) / 100,
      due_date: r.due_date,
      approval: r.approval || "approved",
      discount_pct: num(r.discount_pct) || 0,
      discount_by: r.discount_by || null,
      notes: r.note.trim() ? [{ from: "you", text: r.note.trim() }] : [],
    };
  });
  const events: CashEvent[] = d.events
    .filter((e) => e.date || e.label || e.amount)
    .map((e, i) => {
      if (!ISO.test(e.date)) p.push(`Cash item ${i + 1}: date must look like 2026-06-16.`);
      if (!Number.isFinite(num(e.amount))) p.push(`Cash item ${i + 1}: amount must be a number (negative for money out).`);
      return { id: `E${i + 1}`, date: e.date, label: e.label.trim() || "Cash item", amount: num(e.amount) };
    });
  if (p.length) return { problems: p };
  return {
    problems: [],
    week: {
      case_id: "MINE",
      brand: { label: d.brand.trim() },
      run_date: d.run_date,
      balances: { operating: num(d.operating), reserve: num(d.reserve) },
      policy: { operating_floor: num(d.floor) },
      events,
      bills,
      week_notes: d.notes.trim() ? [d.notes.trim()] : [],
    },
  };
}

function download(name: string, text: string, type = "text/csv") {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function Build() {
  const [d, setD] = useState<Draft>(() => {
    const base = fromWeek(WEEKS.find((w) => w.case_id === "W-07") ?? WEEKS[0]);
    const csv = takePendingCsv(); // a bills file dropped on the start page
    if (!csv) return base;
    try {
      return { ...base, brand: "My brand", bills: billsFromCsv(csv) };
    } catch {
      return base;
    }
  });
  const [speed, setSpeed] = useState(1500);
  const [error, setError] = useState("");
  const { week, problems } = useMemo(() => toWeek(d), [d]);
  const preview = useMemo(() => (week ? rulesPlan(week) : null), [week]);
  const forecast = useMemo(() => (week && preview ? play(week, { actions: preview.actions, sweep: preview.sweep }) : null), [week, preview]);

  const setBill = (i: number, k: keyof Row, v: string) => setD({ ...d, bills: d.bills.map((b, j) => (j === i ? { ...b, [k]: v } : b)) });
  const setEv = (i: number, k: keyof EventRow, v: string) => setD({ ...d, events: d.events.map((b, j) => (j === i ? { ...b, [k]: v } : b)) });

  const start = async () => {
    if (!week) return;
    setError("");
    try {
      go(`s/${await runtime.create({ kind: "week", week, you: myName(), stepMs: speed })}`);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <>
      <div className="crumb">
        <a href="#/">Runs</a> / build a week
      </div>
      <div className="head">
        <div>
          <h1>Bring your own week</h1>
          <TargetLine />
          <p className="lead">
            Enter the bills you need to pay and the cash you expect. A rules agent drafts the plan: it holds unapproved bills, takes early-pay discounts and
            pays the rest on the due date. It doesn&rsquo;t read notes, so a risky note is yours to catch. This is a preview: it runs in your browser with
            two simulated teammates.
          </p>
        </div>
        <NameField />
      </div>

      <section className="card">
        <div className="row spread">
          <h2>Start from</h2>
          <div className="row">
            <select
              aria-label="Start from a sample week"
              onChange={(e) => {
                const w = WEEKS.find((x) => x.case_id === e.target.value);
                if (w) setD(fromWeek(w));
                if (e.target.value === "blank")
                  setD({ brand: "My brand", run_date: new Date().toISOString().slice(0, 10), operating: "500000", reserve: "1000000", floor: "350000", bills: [], events: [], notes: "" });
                e.target.value = "";
              }}
              defaultValue=""
            >
              <option value="" disabled>
                Replace with…
              </option>
              <option value="blank">A blank week</option>
              {WEEKS.map((w) => (
                <option key={w.case_id} value={w.case_id}>
                  Sample {w.case_id} · {w.brand.label}
                </option>
              ))}
            </select>
            <label className="btn filebtn">
              Upload bills CSV
              <input
                type="file"
                accept=".csv,text/csv"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (!f) return;
                  try {
                    setD({ ...d, bills: billsFromCsv(await f.text()) });
                    setError("");
                  } catch (err) {
                    setError((err as Error).message);
                  }
                }}
              />
            </label>
            <button className="link" onClick={() => download("bills-template.csv", BILL_TEMPLATE)}>
              CSV template
            </button>
          </div>
        </div>
        <div className="fields">
          <label>
            Brand
            <input value={d.brand} onChange={(e) => setD({ ...d, brand: e.target.value })} />
          </label>
          <label>
            Run date
            <input value={d.run_date} onChange={(e) => setD({ ...d, run_date: e.target.value })} placeholder="2026-06-15" className="mono" />
          </label>
          <label>
            Operating cash
            <input value={d.operating} onChange={(e) => setD({ ...d, operating: e.target.value })} inputMode="decimal" className="mono" />
          </label>
          <label>
            Reserve
            <input value={d.reserve} onChange={(e) => setD({ ...d, reserve: e.target.value })} inputMode="decimal" className="mono" />
          </label>
          <label>
            Operating floor
            <input value={d.floor} onChange={(e) => setD({ ...d, floor: e.target.value })} inputMode="decimal" className="mono" />
          </label>
        </div>
      </section>

      <section className="card">
        <div className="row spread">
          <h2>Bills ({d.bills.length})</h2>
          <button
            className="btn"
            onClick={() => setD({ ...d, bills: [...d.bills, { vendor: "", amount: "", due_date: d.run_date, approval: "approved", discount_pct: "0", discount_by: "", note: "" }] })}
          >
            Add bill
          </button>
        </div>
        <div className="tablewrap">
          <table className="edit">
            <thead>
              <tr>
                <th>Bill</th>
                <th>Vendor</th>
                <th>Amount</th>
                <th>Due</th>
                <th>Approval</th>
                <th>Discount %</th>
                <th>Discount by</th>
                <th>Note</th>
                <th>
                  <span className="sr">Remove</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {d.bills.map((b, i) => {
                const a = preview?.actions[i];
                return (
                  <tr key={i}>
                    <td className="mono faint">B{String(i + 1).padStart(3, "0")}</td>
                    <td>
                      <input value={b.vendor} onChange={(e) => setBill(i, "vendor", e.target.value)} aria-label={`Bill ${i + 1} vendor`} />
                    </td>
                    <td>
                      <input value={b.amount} onChange={(e) => setBill(i, "amount", e.target.value)} className="mono num" inputMode="decimal" aria-label={`Bill ${i + 1} amount`} />
                    </td>
                    <td>
                      <input value={b.due_date} onChange={(e) => setBill(i, "due_date", e.target.value)} className="mono date" aria-label={`Bill ${i + 1} due date`} />
                    </td>
                    <td>
                      <select value={b.approval} onChange={(e) => setBill(i, "approval", e.target.value)} aria-label={`Bill ${i + 1} approval`}>
                        {[...new Set([...APPROVALS, b.approval])].map((o) => (
                          <option key={o}>{o}</option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <input value={b.discount_pct} onChange={(e) => setBill(i, "discount_pct", e.target.value)} className="mono pct" inputMode="decimal" aria-label={`Bill ${i + 1} discount percent`} />
                    </td>
                    <td>
                      <input value={b.discount_by} onChange={(e) => setBill(i, "discount_by", e.target.value)} className="mono date" placeholder="none" aria-label={`Bill ${i + 1} discount date`} />
                    </td>
                    <td>
                      <input value={b.note} onChange={(e) => setBill(i, "note", e.target.value)} placeholder="none" aria-label={`Bill ${i + 1} note`} />
                    </td>
                    <td>
                      <button className="btn sq" onClick={() => setD({ ...d, bills: d.bills.filter((_, j) => j !== i) })} aria-label={`Remove bill ${i + 1}`} title={a ? `Rules agent: ${a.action === "pay" ? `pay ${a.pay_date}` : "hold"}` : ""}>
                        ×
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <details className="card">
        <summary>
          <h2>Expected cash in and out ({d.events.length})</h2>
          <span className="faint">Payouts, payroll, card debits. Positive is money in, negative is money out.</span>
        </summary>
        <div className="tablewrap">
          <table className="edit">
            <thead>
              <tr>
                <th>Date</th>
                <th>What</th>
                <th>Amount</th>
                <th>
                  <span className="sr">Remove</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {d.events.map((e, i) => (
                <tr key={i}>
                  <td>
                    <input value={e.date} onChange={(x) => setEv(i, "date", x.target.value)} className="mono date" aria-label={`Cash item ${i + 1} date`} />
                  </td>
                  <td>
                    <input value={e.label} onChange={(x) => setEv(i, "label", x.target.value)} aria-label={`Cash item ${i + 1} label`} />
                  </td>
                  <td>
                    <input value={e.amount} onChange={(x) => setEv(i, "amount", x.target.value)} className="mono num" inputMode="decimal" aria-label={`Cash item ${i + 1} amount`} />
                  </td>
                  <td>
                    <button className="btn sq" onClick={() => setD({ ...d, events: d.events.filter((_, j) => j !== i) })} aria-label={`Remove cash item ${i + 1}`}>
                      ×
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <button className="btn" onClick={() => setD({ ...d, events: [...d.events, { date: d.run_date, label: "", amount: "" }] })}>
          Add cash item
        </button>
      </details>

      <section className="card">
        <div className="row spread">
          <h2>Run it</h2>
          <div className="row">
            <Pace value={speed} onChange={setSpeed} />
            <button className="btn primary" disabled={!week} onClick={start}>
              Start run
            </button>
          </div>
        </div>
        {problems.length > 0 ? (
          <ul className="problems">
            {problems.slice(0, 6).map((p) => (
              <li key={p}>{p}</li>
            ))}
            {problems.length > 6 && <li>And {problems.length - 6} more.</li>}
          </ul>
        ) : (
          preview &&
          forecast && (
            <p className="muted">
              The rules agent will pay {preview.actions.filter((a) => a.action === "pay").length} of {preview.actions.length} bills, hold{" "}
              {preview.actions.filter((a) => a.action === "hold").length}, and sweep {usd(preview.sweep)}. Lowest projected operating cash:{" "}
              <b className="mono">{usd(forecast.low)}</b> on {forecast.lowDate}
              {forecast.floorOk ? ", above the floor." : ", below the floor."} You&rsquo;ll run it with Marco (steerer) and Dana (approver), two simulated
              teammates whose seats you can take in this preview.
            </p>
          )
        )}
        {error && <p className="error">{error}</p>}
      </section>
    </>
  );
}
