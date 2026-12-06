import type { Session } from "../../shared/session";

/** Counts a rule each time a run follows it. */
export function countRuleUse(s: Session, bump: (id: string) => void) {
  s.subscribe((sig) => {
    if (sig.type !== "event") return;
    const d = sig.ev.data;
    if (typeof d?.rule === "string") bump(d.rule);
    if (Array.isArray(d?.rules)) for (const id of d.rules) bump(String(id));
  });
}

