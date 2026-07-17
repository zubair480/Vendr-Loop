import { createRemoteJWKSet, jwtVerify } from "jose";
import { NextResponse, type NextRequest } from "next/server";

const issuer = process.env.POMERIUM_ISSUER;
const audience = process.env.POMERIUM_AUDIENCE;
const jwksUrl = process.env.POMERIUM_JWKS_URL;
const jwks = jwksUrl ? createRemoteJWKSet(new URL(jwksUrl)) : null;

export async function middleware(request: NextRequest) {
  if (request.nextUrl.pathname === "/api/health" || request.nextUrl.pathname.startsWith("/api/webhooks/")) return NextResponse.next();
  const token = request.headers.get("x-pomerium-jwt-assertion");
  if (!token || !issuer || !audience || !jwks) return NextResponse.json({ error: "Pomerium authentication required" }, { status: 401 });
  try {
    await jwtVerify(token, jwks, { issuer, audience });
    return NextResponse.next();
  } catch {
    return NextResponse.json({ error: "Invalid Pomerium assertion" }, { status: 401 });
  }
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
