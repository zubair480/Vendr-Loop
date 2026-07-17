"use node";

import { Resend } from "resend";

type SendNegotiationInput = {
  to: string;
  vendorName: string;
  subject: string;
  bodyText: string;
  threadKey: string;
  idempotencyKey: string;
  messageId: string;
  inReplyTo?: string;
  negotiationId: string;
  approvalId: string;
};

export type SendNegotiationResult = {
  emailId: string;
  outboundMessageId?: string;
  mock: boolean;
};

function htmlEscape(value: string): string {
  return value.replace(/[&<>'"]/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[character] ?? character);
}

export async function sendNegotiationEmail(input: SendNegotiationInput): Promise<SendNegotiationResult> {
  if (process.env.RESEND_MODE === "mock") {
    return { emailId: `mock-${input.idempotencyKey}`, outboundMessageId: input.messageId, mock: true };
  }
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.RESEND_FROM_EMAIL;
  const inboundDomain = process.env.RESEND_INBOUND_DOMAIN;
  if (!apiKey || !from || !inboundDomain) throw new Error("RESEND_API_KEY, RESEND_FROM_EMAIL, and RESEND_INBOUND_DOMAIN are required");
  const resend = new Resend(apiKey);
  const result = await resend.emails.send({
    from,
    to: [input.to],
    replyTo: `negotiations+${input.threadKey}@${inboundDomain}`,
    subject: input.subject,
    text: input.bodyText,
    html: `<main style="font-family:Arial,sans-serif;white-space:pre-wrap">${htmlEscape(input.bodyText)}</main>`,
    headers: {
      "Message-ID": input.messageId,
      "X-Vendr-Loop-Thread": input.threadKey,
      ...(input.inReplyTo ? { "In-Reply-To": input.inReplyTo, References: input.inReplyTo } : {}),
    },
    tags: [
      { name: "category", value: "negotiation" },
      { name: "vendor", value: input.vendorName.toLowerCase().replace(/[^a-z0-9_-]/g, "_").slice(0, 256) },
      { name: "negotiation_id", value: input.negotiationId.slice(0, 256) },
      { name: "approval_id", value: input.approvalId.slice(0, 256) },
    ],
  }, { idempotencyKey: input.idempotencyKey.slice(0, 256) });
  if (result.error || !result.data) throw new Error(`Resend failed: ${result.error?.message ?? "missing response data"}`);
  return { emailId: result.data.id, outboundMessageId: input.messageId, mock: false };
}
