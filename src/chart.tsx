import { addDays, HORIZON, play, usd } from "../shared/agents/forecast";
import type { PlanState, Week } from "../shared/types";

const short = (n: number) => (Math.abs(n) >= 1e6 ? `$${(n / 1e6).toFixed(2)}M` : `$${Math.round(n / 1000)}k`);
const md = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** Projected operating cash for the next 28 days under the plan as it stands, against the floor. */
export function CashChart({ week, plan }: { week: Week; plan: PlanState | null }) {
  const f = play(week, plan ?? { actions: [], sweep: 0 });
  const W = 320;
  const H = 132;
  const L = 44;
  const R = 8;
  const T = 10;
  const B = 22;
  const lo = Math.min(...f.path, f.floor);
  const hi = Math.max(...f.path, week.balances.operating - (plan?.sweep ?? 0), f.floor);
  const pad = (hi - lo) * 0.08 || 1;
  const y = (v: number) => T + (H - T - B) * (1 - (v - (lo - pad)) / (hi - lo + 2 * pad));
  const x = (i: number) => L + ((W - L - R) * i) / (f.path.length - 1);
  const d = f.path.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const lowI = f.path.indexOf(Math.min(...f.path));
  const decided = plan?.actions.length ?? 0;
  const ticks = [lo, (lo + hi) / 2, hi];
  return (
    <figure className="chart" aria-label={`Projected operating cash. Lowest ${usd(f.low)} on ${f.lowDate}; floor ${usd(f.floor)}.`}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} className="grid" />
            <text x={L - 6} y={y(t) + 3} textAnchor="end" className="tick">
              {short(t)}
            </text>
          </g>
        ))}
        <line x1={L} x2={W - R} y1={y(f.floor)} y2={y(f.floor)} className="floor" />
        <text x={W - R} y={y(f.floor) - 4} textAnchor="end" className="tick floorlabel">
          floor
        </text>
        <path d={d} className="line" />
        <circle cx={x(lowI)} cy={y(f.path[lowI])} r={3.5} className={f.floorOk ? "dot" : "dot bad"} />
        <text x={L} y={H - 6} className="tick">
          {md(week.run_date)}
        </text>
        <text x={W - R} y={H - 6} textAnchor="end" className="tick">
          {md(addDays(week.run_date, HORIZON - 1))}
        </text>
      </svg>
      <figcaption>
        Lowest <b className="mono">{usd(f.low)}</b> on {md(f.lowDate)},{" "}
        {f.floorOk ? <span>above the floor</span> : <span className="badtext">below the {usd(f.floor)} floor</span>}. Counts the {decided} bill decision
        {decided === 1 ? "" : "s"} made so far and a {usd(plan?.sweep ?? 0)} sweep to the reserve.
      </figcaption>
    </figure>
  );
}
