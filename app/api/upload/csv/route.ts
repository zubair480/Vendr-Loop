import { makeFunctionReference } from "convex/server";
import { NextResponse, type NextRequest } from "next/server";
import { adminClient } from "../../_lib/convex";
import { verifiedEmail } from "../../_lib/pomerium";

export const runtime = "nodejs";
const createRef = makeFunctionReference<"mutation">("uploads:createImport");

function parseCsv(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = []; let field = ""; let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (quoted && char === '"' && text[index + 1] === '"') { field += '"'; index += 1; }
    else if (char === '"') quoted = !quoted;
    else if (!quoted && char === ",") { row.push(field); field = ""; }
    else if (!quoted && (char === "\n" || char === "\r")) { if (char === "\r" && text[index + 1] === "\n") index += 1; row.push(field); if (row.some(Boolean)) rows.push(row); row = []; field = ""; }
    else field += char;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  if (quoted) throw new Error("unterminated quoted field");
  return rows;
}

export async function POST(request: NextRequest) {
  let email: string;
  try { email = await verifiedEmail(request); } catch { return NextResponse.json({ error: "forbidden" }, { status: 403 }); }
  const kind = request.nextUrl.searchParams.get("type");
  if (kind !== "invoices" && kind !== "usage") return NextResponse.json({ error: "invalid_type" }, { status: 400 });
  const form = await request.formData(); const file = form.get("file");
  if (!(file instanceof File) || file.size > 2 * 1024 * 1024) return NextResponse.json({ error: "invalid_file" }, { status: 400 });
  let parsed: string[][];
  try { parsed = parseCsv(new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer())); } catch { return NextResponse.json({ error: "invalid_csv" }, { status: 400 }); }
  const headers = parsed.shift()?.map((value) => value.trim().toLowerCase()) ?? [];
  const required = kind === "invoices" ? ["vendor", "amount_usd", "period_start", "period_end", "external_ref"] : ["vendor", "snapshot_date", "total_seats", "active_seats_30d"];
  if (required.some((header) => !headers.includes(header)) || parsed.length > 2_000) return NextResponse.json({ error: "invalid_headers_or_row_count" }, { status: 400 });
  const rows = parsed.map((values, index) => {
    const data = Object.fromEntries(headers.map((header, column) => [header, values[column]?.trim() ?? ""]));
    let reason: string | undefined;
    if (!data.vendor) reason = "vendor is required";
    if (kind === "invoices") {
      if (!(Number(data.amount_usd) > 0)) reason = "amount_usd must be greater than zero";
      else if (Number.isNaN(Date.parse(data.period_start!)) || Number.isNaN(Date.parse(data.period_end!))) reason = "period dates must be valid";
    } else {
      const total = Number(data.total_seats); const active = Number(data.active_seats_30d);
      if (!Number.isInteger(total) || total < 0 || !Number.isInteger(active) || active < 0 || active > total) reason = "seat counts must be non-negative integers and active cannot exceed total";
      else if (Number.isNaN(Date.parse(data.snapshot_date!))) reason = "snapshot_date must be valid";
    }
    return { rowNumber: index + 2, data, status: reason ? "rejected" as const : "pending" as const, ...(reason ? { rejectReason: reason } : {}) };
  });
  try {
    const importId = await adminClient().mutation(createRef, { email, kind, fileName: file.name, rows });
    const rejectedRows = rows.filter((row) => row.status === "rejected").map((row) => ({ rowNumber: row.rowNumber, reason: row.rejectReason! }));
    return NextResponse.json({ importId, accepted: rows.length - rejectedRows.length, rejected: rejectedRows.length, rejectedRows });
  } catch { return NextResponse.json({ error: "convex_unavailable" }, { status: 503 }); }
}
