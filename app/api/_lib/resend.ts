import { Resend } from "resend";
import type { NextRequest } from "next/server";

export async function verifyResend(request: NextRequest): Promise<Record<string, unknown>> {
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  const id = request.headers.get("svix-id");
  const timestamp = request.headers.get("svix-timestamp");
  const signature = request.headers.get("svix-signature");
  if (!secret || !id || !timestamp || !signature) throw new Error("invalid_signature");
  const payload = await request.text();
  return new Resend(process.env.RESEND_API_KEY).webhooks.verify({ payload, headers: { id, timestamp, signature }, webhookSecret: secret }) as unknown as Record<string, unknown>;
}
