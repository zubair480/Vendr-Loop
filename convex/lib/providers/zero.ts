/** Zero is intentionally read-side only. Vendr Loop never sends or purchases research through Zero. */
export function zeroThreadUrl(messageId: string): string {
  const base = process.env.ZERO_INBOX_URL ?? "https://app.zero.xyz/mail";
  const url = new URL(base);
  url.searchParams.set("messageId", messageId);
  return url.toString();
}
