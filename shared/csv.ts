// Reads a bills CSV for "Bring your own week". Header names are matched loosely; vendor, amount and
// due_date are required.

export interface BillRow {
  vendor: string;
  amount: string;
  due_date: string;
  approval: string;
  discount_pct: string;
  discount_by: string;
  note: string;
}

/** A small CSV reader: quoted fields, commas and doubled quotes inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let f = "";
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') {
        f += '"';
        i++;
      } else if (ch === '"') q = false;
      else f += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") {
      row.push(f);
      f = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(f);
      if (row.some((x) => x.trim())) rows.push(row);
      row = [];
      f = "";
    } else f += ch;
  }
  row.push(f);
  if (row.some((x) => x.trim())) rows.push(row);
  return rows;
}

export function billsFromCsv(text: string): BillRow[] {
  const rows = parseCsv(text);
  if (rows.length < 2) throw new Error("The CSV needs a header row and at least one bill.");
  const head = rows[0].map((h) => h.trim().toLowerCase().replace(/\s+/g, "_"));
  const col = (name: string) => head.indexOf(name);
  for (const need of ["vendor", "amount", "due_date"]) if (col(need) < 0) throw new Error(`The CSV header needs a "${need}" column.`);
  return rows.slice(1).map((r) => {
    const get = (name: string) => (col(name) >= 0 ? (r[col(name)] ?? "").trim() : "");
    return {
      vendor: get("vendor"),
      amount: get("amount"),
      due_date: get("due_date"),
      approval: get("approval") || "approved",
      discount_pct: get("discount_pct") || "0",
      discount_by: get("discount_by"),
      note: get("note") || get("notes"),
    };
  });
}

