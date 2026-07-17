import { createRemoteJWKSet, jwtVerify } from "jose";
import type { NextRequest } from "next/server";

export async function verifiedEmail(request: NextRequest): Promise<string> {
  const issuer = process.env.POMERIUM_ISSUER;
  const audience = process.env.POMERIUM_AUDIENCE;
  const jwksUrl = process.env.POMERIUM_JWKS_URL;
  const token = request.headers.get("x-pomerium-jwt-assertion");
  if (!issuer || !audience || !jwksUrl || !token) throw new Error("Pomerium authentication required");
  const { payload } = await jwtVerify(token, createRemoteJWKSet(new URL(jwksUrl)), { issuer, audience });
  if (typeof payload.email !== "string") throw new Error("Pomerium assertion has no email");
  return payload.email.trim().toLowerCase();
}
