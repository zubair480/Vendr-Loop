import { makeFunctionReference } from "convex/server";
import { NextResponse, type NextRequest } from "next/server";
import { adminClient } from "../../_lib/convex";
import { verifyResend } from "../../_lib/resend";

export const runtime = "nodejs";
const findMessage = makeFunctionReference<"query">("messages:getByResendId");
const bounce = makeFunctionReference<"mutation">("loop:transitionBounce");

export async function POST(request: NextRequest) {
  let event: Record<string, unknown>;
  try { event = await verifyResend(request); } catch { return NextResponse.json({ error: "invalid_signature" }, { status: 401 }); }
  const type = String(event.type ?? "");
  if (!["email.bounced", "email.complained", "email.delivered"].includes(type)) return NextResponse.json({ ok: true, ignored: true });
  const data = (event.data ?? {}) as Record<string, unknown>;
  try {
    const client = adminClient();
    const message = await client.query(findMessage, { resendId: String(data.email_id ?? data.id ?? "") });
    if (message && type !== "email.delivered") await client.mutation(bounce, { messageId: message._id });
    return NextResponse.json({ ok: true, matched: Boolean(message) });
  } catch { return NextResponse.json({ error: "convex_unavailable" }, { status: 503 }); }
}
