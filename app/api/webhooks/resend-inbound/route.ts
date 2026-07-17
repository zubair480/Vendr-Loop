import { makeFunctionReference } from "convex/server";
import { NextResponse, type NextRequest } from "next/server";
import { adminClient } from "../../_lib/convex";
import { verifyResend } from "../../_lib/resend";

export const runtime = "nodejs";
const resolve = makeFunctionReference<"query">("messages:resolveInboundThread");
const insert = makeFunctionReference<"mutation">("messages:insertInbound");
const transition = makeFunctionReference<"mutation">("loop:transitionInbound");

export async function POST(request: NextRequest) {
  let event: Record<string, unknown>;
  try { event = await verifyResend(request); } catch { return NextResponse.json({ error: "invalid_signature" }, { status: 401 }); }
  const data = (event.data ?? event) as Record<string, unknown>;
  const headers = (data.headers ?? {}) as Record<string, string>;
  const inReplyTo = headers["in-reply-to"] ?? headers["In-Reply-To"];
  const references = [inReplyTo, headers.references, headers.References].filter((value): value is string => Boolean(value)).flatMap((value) => value.match(/<[^>]+>/g) ?? [value]);
  try {
    const client = adminClient();
    const negotiationId = await client.query(resolve, { references });
    if (!negotiationId) return NextResponse.json({ ok: true, matched: false });
    const messageId = headers["message-id"] ?? headers["Message-ID"] ?? `<resend-${String(event.id ?? crypto.randomUUID())}@vendrloop.dev>`;
    const storedId = await client.mutation(insert, { negotiationId, fromEmail: String(data.from ?? ""), toEmail: Array.isArray(data.to) ? String(data.to[0] ?? "") : String(data.to ?? ""), subject: String(data.subject ?? ""), body: String(data.text ?? ""), messageId, ...(inReplyTo ? { inReplyTo } : {}), sentAt: Date.now(), actor: "webhook:resend" });
    await client.mutation(transition, { messageId: storedId, actor: "webhook:resend" });
    return NextResponse.json({ ok: true, matched: true });
  } catch { return NextResponse.json({ error: "convex_unavailable" }, { status: 503 }); }
}
