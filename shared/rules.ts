// Corrections that turn into rules. When people correct an agent (hold a bill, deny a payment,
// block a command, tell it something), they can save the correction as a rule. Future runs
// follow it, credited to the rule and the person and run it came from. Plain conditions, no model.
import type { Bill } from "./types";

export type RuleMatch =
  | { field: "vendor"; value: string } // bill vendor equals (case-insensitive)
  | { field: "note"; value: string } // a bill note contains the phrase
  | { field: "amount_over"; value: number } // bill amount at or above
  | { field: "command"; value: string }; // shell command contains the text

export interface Rule {
  id: string; // R1, R2...
  kind: "hold-bill" | "block-command" | "guidance";
  match?: RuleMatch; // none for guidance
  text: string; // the rule in plain words
  reason: string; // why, from the correction
  by: string; // who made the correction
  from: string; // the run it came from
  created: number;
  applied: number; // times a run followed it
}

export const describeMatch = (m: RuleMatch): string =>
  m.field === "vendor"
    ? `the vendor is ${m.value}`
    : m.field === "note"
      ? `a note mentions "${m.value}"`
      : m.field === "amount_over"
        ? `the amount is ${"$" + m.value.toLocaleString("en-US")} or more`
        : `the command contains \`${m.value}\``;

export function ruleText(kind: Rule["kind"], match: RuleMatch | undefined, guidance = ""): string {
  if (kind === "guidance") return guidance;
  if (!match) return "";
  return kind === "hold-bill" ? `Hold bills when ${describeMatch(match)}.` : `Block commands when ${describeMatch(match)}.`;
}

export function billMatches(m: RuleMatch, b: Bill): boolean {
  if (m.field === "vendor") return b.vendor.trim().toLowerCase() === m.value.trim().toLowerCase();
  if (m.field === "note") return (b.notes ?? []).some((n) => n.text.toLowerCase().includes(m.value.trim().toLowerCase()));
  if (m.field === "amount_over") return b.amount >= m.value;
  return false;
}

export const commandMatches = (m: RuleMatch, command: string) => m.field === "command" && !!m.value.trim() && command.toLowerCase().includes(m.value.trim().toLowerCase());

/** The first hold rule a bill matches, if any. */
export const holdRuleFor = (rules: Rule[], b: Bill) => rules.find((r) => r.kind === "hold-bill" && r.match && billMatches(r.match, b));
export const blockRuleFor = (rules: Rule[], command: string) => rules.find((r) => r.kind === "block-command" && r.match && commandMatches(r.match, command));

// Phrases worth turning into a note rule when they show up in a bill's notes.
const SALIENT = ["bank details", "bank account", "routing", "remittance", "po box", "wire", "new address", "ach", "payment details", "account number", "duplicate", "resent", "disputed"];

/** Conditions to offer when someone corrects the agent about this bill, most specific first. */
export function suggestForBill(b: Bill): RuleMatch[] {
  const notes = (b.notes ?? []).map((n) => n.text).join(" ");
  const lower = notes.toLowerCase();
  const out: RuleMatch[] = [];
  for (const p of SALIENT) if (lower.includes(p)) out.push({ field: "note", value: notes.slice(lower.indexOf(p), lower.indexOf(p) + p.length) });
  out.push({ field: "vendor", value: b.vendor });
  out.push({ field: "amount_over", value: Math.max(1000, Math.floor(b.amount / 1000) * 1000) });
  return out;
}

/** A block condition from a denied command: the command up to its first pipe or chain, trimmed. */
export function suggestForCommand(command: string): RuleMatch {
  const head = command.split(/&&|\|\||;|\|/)[0].trim();
  return { field: "command", value: head.length > 60 ? head.slice(0, 60) : head };
}

export const nextRuleId = (rules: Rule[]) => `R${rules.reduce((n, r) => Math.max(n, Number(r.id.slice(1)) || 0), 0) + 1}`;
