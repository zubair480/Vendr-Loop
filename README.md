# Vendr Loop

![tests](https://github.com/zubair480/Vendr-Loop/actions/workflows/tests.yml/badge.svg)

Vendr Loop is a Convex-native autonomous SaaS procurement backend built with Next.js 15 and TypeScript. Convex is the only database, scheduler, realtime transport, file store, workflow store, and audit ledger. Pomerium supplies identity, AkashML runs schema-validated agent reasoning, Resend handles negotiation mail, and Zero.xyz is a read-only inbox deep link.

The implementation follows the specifications in `docs/`. The persisted loop is:

```text
Observe -> Analyze Usage -> Read Contract -> Research Alternatives
-> Generate Negotiation -> Await Approval -> Send Email
-> Receive Vendor Reply -> Evaluate -> Verify Savings -> Update Playbook
```

Every agent invocation is an `agentRuns` record. Every state transition and external action appends an immutable `events` record. Event fan-out, retries, follow-ups, approval expiry, renewal scanning, verification, and learning are scheduled in Convex, so interrupted work resumes from durable state.

## Requirements

- Node.js 22+
- A Convex deployment
- A Pomerium route and JWT signing configuration
- AkashML and Resend credentials for live mode
- A Zero inbox URL for thread deep links

## Setup

```bash
npm install
copy .env.example .env.local
npx convex dev
npm run seed
npm run dev
```

Set `POMERIUM_ISSUER` and `POMERIUM_AUDIENCE` in both the Next.js and Convex environments. Set `POMERIUM_JWKS_URL`, `CONVEX_DEPLOY_KEY`, and `RESEND_WEBHOOK_SECRET` only in the Next.js server environment. Provider keys used by Convex actions must be set with `npx convex env set`.

Generate a seed secret, place the same value in the shell that runs `npm run seed` and in Convex, then run:

```bash
npx convex env set SEED_SECRET "<random-secret>"
npm run seed
```

The idempotent seed creates an admin identity, settings, 25 vendors, 25 parsed contracts, 75 invoices, usage snapshots, Pomerium login history events, and the seeded Zoom playbook. The Zoom contact uses the vendor simulator domain when demo mode is enabled.

## Authentication

Pomerium injects `X-Pomerium-Jwt-Assertion`. Next.js middleware verifies its signature using the configured remote JWKS, issuer, and audience. The verified JWT is passed to Convex's custom JWT provider; public Convex functions join the identity to `users` by normalized email. `users.heartbeat` provisions a first-time identity as `viewer`. Seeded or manually assigned `approver` and `admin` roles control mutations.

## Integrations

- AkashML uses `https://chatapi.akash.network/api/v1`, temperature `0.2`, JSON-object responses, Zod validation, bounded retries, 60-second timeouts, and the documented reasoning/fast model assignments. `AKASH_MODE=mock` validates the same fixture shapes without a network call.
- Resend records the exact approved subject and body in Convex before sending and uses stable RFC Message-IDs and idempotency keys. `RESEND_MODE=mock` preserves the same transitions without delivery.
- Signed inbound and delivery webhooks are separated at `/api/webhooks/resend-inbound` and `/api/webhooks/resend-events`.
- Zero.xyz is read-side only. Negotiation threads deep-link by RFC Message-ID through `ZERO_INBOX_URL`; Vendr Loop never purchases research or sends through Zero.
- Contract uploads accept PDF or UTF-8 text up to 10 MB, store the original in Convex storage, and persist bounded extracted text. CSV uploads validate canonical invoice/usage columns, 2 MB, and 2,000 rows.

## Commands

```bash
npm run typecheck
npm run lint
npm test
npm run build
npm run convex:deploy
```

Tests cover deterministic savings calculations and provider validation/mock behavior. The pure calculation layer never delegates arithmetic to an LLM.

## HTTP routes

- `POST /api/webhooks/resend-inbound`
- `POST /api/webhooks/resend-events`
- `POST /api/upload/contract`
- `POST /api/upload/csv?type=invoices|usage`
- `GET /api/health`

Webhook routes authenticate with a Resend/Svix signature before parsing or forwarding. Upload routes re-verify Pomerium identity and forward to internal Convex mutations using the deploy key. No route stores application data outside Convex.
