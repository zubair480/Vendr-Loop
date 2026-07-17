import { NextResponse } from "next/server";
import packageJson from "../../../package.json";

export async function GET() {
  const url = process.env.NEXT_PUBLIC_CONVEX_URL;
  let convex = false;
  try { convex = Boolean(url && (await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(3000) })).ok); } catch { convex = false; }
  return NextResponse.json({ ok: true, convex, version: packageJson.version });
}
