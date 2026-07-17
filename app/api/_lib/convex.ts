import { ConvexHttpClient } from "convex/browser";

export function adminClient() {
  const url = process.env.NEXT_PUBLIC_CONVEX_URL;
  const key = process.env.CONVEX_DEPLOY_KEY;
  if (!url || !key) throw new Error("Convex server credentials are not configured");
  const client = new ConvexHttpClient(url, { logger: false });
  (client as unknown as { setAdminAuth(token: string): void }).setAdminAuth(key);
  return client;
}
