import { makeFunctionReference } from "convex/server";
import { NextResponse, type NextRequest } from "next/server";
import { PDFParse } from "pdf-parse";
import { adminClient } from "../../_lib/convex";
import { verifiedEmail } from "../../_lib/pomerium";

export const runtime = "nodejs";
const uploadUrlRef = makeFunctionReference<"mutation">("uploads:generateUploadUrl");
const createRef = makeFunctionReference<"mutation">("uploads:createContract");

function boundedText(text: string) {
  const clean = text.replace(/\0/g, "").trim();
  return clean.length <= 60_000 ? clean : `${clean.slice(0, 30_000)}\n\n[...middle omitted...]\n\n${clean.slice(-30_000)}`;
}

export async function POST(request: NextRequest) {
  let email: string;
  try { email = await verifiedEmail(request); } catch { return NextResponse.json({ error: "forbidden" }, { status: 403 }); }
  const form = await request.formData();
  const file = form.get("file");
  if (!(file instanceof File) || file.size > 10 * 1024 * 1024) return NextResponse.json({ error: "invalid_file" }, { status: 400 });
  const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
  const isText = file.type === "text/plain" || file.name.toLowerCase().endsWith(".txt");
  if (!isPdf && !isText) return NextResponse.json({ error: "invalid_file_type" }, { status: 400 });
  const bytes = new Uint8Array(await file.arrayBuffer());
  let rawText = "";
  if (isPdf) {
    const parser = new PDFParse({ data: bytes });
    try { rawText = (await parser.getText()).text; } finally { await parser.destroy(); }
  } else rawText = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  rawText = boundedText(rawText);
  try {
    const client = adminClient();
    const uploadUrl = await client.mutation(uploadUrlRef, {});
    const stored = await fetch(uploadUrl, { method: "POST", headers: { "content-type": file.type || "application/octet-stream" }, body: bytes });
    if (!stored.ok) throw new Error("storage upload failed");
    const { storageId } = await stored.json() as { storageId: string };
    const vendorId = form.get("vendorId");
    const vendorNameHint = form.get("vendorNameHint");
    const contractId = await client.mutation(createRef, { email, storageId, fileName: file.name, rawText, ...(typeof vendorId === "string" && vendorId ? { vendorId } : {}), ...(typeof vendorNameHint === "string" && vendorNameHint.trim() ? { vendorNameHint: vendorNameHint.trim() } : {}), parseFailed: rawText.length === 0 });
    return NextResponse.json({ contractId, textChars: rawText.length }, { status: rawText ? 200 : 400 });
  } catch { return NextResponse.json({ error: "convex_unavailable" }, { status: 503 }); }
}
