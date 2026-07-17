import { existsSync } from "node:fs";
import { loadEnvFile } from "node:process";
import { ConvexHttpClient } from "convex/browser";
import { makeFunctionReference } from "convex/server";

if (existsSync(".env.local")) loadEnvFile(".env.local");

const convexUrl = process.env.CONVEX_URL ?? process.env.NEXT_PUBLIC_CONVEX_URL;
const secret = process.env.SEED_SECRET;
if (!convexUrl) throw new Error("CONVEX_URL or NEXT_PUBLIC_CONVEX_URL is required");
if (!secret) throw new Error("SEED_SECRET is required");

const seed = makeFunctionReference<"mutation">("seed:seed");
const client = new ConvexHttpClient(convexUrl);
const result = await client.mutation(seed, { secret, ownerEmail: process.env.SEED_OWNER_EMAIL });
process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);

