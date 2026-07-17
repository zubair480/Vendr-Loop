# 2. Architecture Document — Vendr Loop

## 2.1 Topology

```mermaid
flowchart LR
  subgraph EDGE["Pomerium (identity-aware proxy)"]
    P[pomerium-proxy]
  end
  subgraph APP["Next.js 15 (App Router)"]
    UI[React UI — Tailwind + shadcn/ui]
    RT[Route handlers /api/webhooks/*]
  end
  subgraph CVX["Convex deployment"]
    Q[Queries — real-time subscriptions]
    M[Mutations — state transitions]
    A[Actions — agent runners, email senders]
    CR[Crons + scheduler]
    DB[(Convex tables)]
  end
  LLM[AkashML — OpenAI-compatible chat completions]
  RS[Resend — outbound email + inbound webhook]
  ZR[Zero.xyz — negotiation inbox]
  SIM[Vendor Simulator — demo mode only]

  Browser -->|HTTPS| P --> UI
  UI <-->|Convex client, websocket| Q & M
  RT -->|verified payloads| M
  A --> LLM
  A --> RS
  RS -->|inbound email webhook| RT
  ZR <-->|IMAP/API sync of negotiation mailbox| RS
  CR --> A
  A --> DB
  SIM -.->|auto-replies via Resend inbound| RT
```

## 2.2 Stack responsibilities (explicit)

### Next.js 15
- App Router, all UI routes under `/ (app)` (see 10-UI-REQUIREMENTS).
- Server components only for the shell/layout; every data view is a client component subscribed to Convex queries (real-time is a core demo feature — no polling, no manual refresh anywhere).
- Route handlers (Node runtime) exist **only** for webhooks and file upload pre-processing: `/api/webhooks/resend-inbound`, `/api/webhooks/resend-events`, `/api/upload/contract`, `/api/upload/csv`. All of them validate, then call Convex mutations via `ConvexHttpClient` with a server-side deploy key. No business logic lives in Next.js.

### Convex
- **System of record**: all tables in 08-DATABASE.
- **Orchestrator**: the loop is implemented as Convex scheduled functions + event-driven scheduling (`ctx.scheduler.runAfter(0, …)`) — every state transition mutation schedules the next agent action. There is no external queue.
- **Crons** (prod cadence / demo cadence):
  - `spendDiscovery` — every 6h / 60s
  - `usageAnalysis` — every 6h / 90s (offset so discovery lands first)
  - `renewalRadar` — daily / 120s
  - `followUpSweep` — hourly / 60s (checks negotiations awaiting vendor past `followUpDays`)
  - `approvalExpirySweep` — daily / disabled in demo
- **Actions** are the only place with network access; each agent = one Convex action (`agents/<name>.ts` conceptually) that (1) loads inputs via internal queries, (2) calls AkashML, (3) validates the JSON output against the agent's output schema, (4) writes results via internal mutations, (5) appends an `agentRun` + `events` records. Agents never write tables directly from unvalidated LLM text.

### AkashML
- OpenAI-compatible endpoint: base URL `https://chatapi.akash.network/api/v1`, env var `AKASH_API_KEY`.
- Model assignments (single source of truth, `lib` constant `MODELS`):
  - `REASONING = "Meta-Llama-3-3-70B-Instruct"` — all agents.
  - `FAST = "Meta-Llama-3-1-8B-Instruct"` — classification-only calls (inbound email classification first pass, vendor name normalization).
- All calls: `temperature 0.2`, `response_format {type:"json_object"}` where the output schema demands JSON, max_tokens per-agent (07-AGENTS). Timeout 60s per call.

### Resend
- Outbound: negotiation emails (from `deals@<domain>`), approval notifications (from `vendrloop@<domain>`), all with tags `{negotiationId | approvalId}` for event correlation.
- Inbound: Resend inbound routing on `deals@<domain>` POSTs full parsed messages to `/api/webhooks/resend-inbound` (signature-verified with `RESEND_WEBHOOK_SECRET`, svix headers).
- Delivery events (delivered, bounced, complained) POST to `/api/webhooks/resend-events`; bounces mark the vendor contact `emailStatus="bounced"` and stall the negotiation.

### Zero.xyz
- Role: the human-readable negotiation inbox. The `deals@` mailbox is connected to Zero so Sam/Dana can read full threads in a real email client with AI assistance.
- Integration is **read-side only**: Vendr Loop never calls Zero APIs to send; sending always goes through Resend so every outbound is recorded in Convex first. The app deep-links "Open in Zero" from a negotiation detail using the thread's RFC-822 `Message-ID` (stored on each `negotiationMessage`).

### Pomerium
- Deployed in front of the Next.js app (hackathon: Pomerium Zero hosted, route `app.vendrloop.dev` → the Vercel/host deployment).
- Policy: allow only listed emails (team + judges guest account). Pomerium injects `X-Pomerium-Jwt-Assertion`; the Next.js middleware verifies it against the Pomerium JWKS and exposes `{email, name}` to the app. The app maps that email onto the `users` table (auto-provision on first visit with role `viewer`; roles `approver`/`admin` set by seed/settings).
- Convex auth: the Next.js server mints a Convex-compatible identity from the verified Pomerium JWT (custom JWT provider configured in Convex auth config). Client Convex calls carry it; all public functions check `ctx.auth`.

### Tailwind + shadcn/ui
- Design tokens, component inventory, and interaction rules: 10-UI-REQUIREMENTS §10.1.

## 2.3 The loop as software (summary; full state machine in 06-WORKFLOW)

Each `opportunity` is the unit of work moving through the loop. Stages map to agents:

| Loop stage | Agent(s) | Trigger |
|---|---|---|
| Observe | Spend Discovery, Contract Intelligence | cron + upload events |
| Analyze | Usage Analysis | cron, after discovery |
| Plan | Market Research → Negotiation (plan mode) | `opportunity.detected` event |
| Approve | Approval Agent (+ human) | `plan.created` event |
| Execute | Execution Agent | `approval.granted` event, follow-up sweep |
| Evaluate | Negotiation (evaluate mode), Savings Verification | inbound email event, invoice ingest |
| Learn | Learning Agent | `negotiation.closed` event |

## 2.4 Idempotency, concurrency, failure isolation

- Every agent action takes an `agentRunId` created by the scheduling mutation **before** the action runs; the action is idempotent on that id (re-running a run id that already has status `succeeded` is a no-op). Convex actions are at-least-once under retry; this makes effects exactly-once.
- One in-flight negotiation per vendor: the Plan stage refuses to create a second active negotiation for a vendor (guard in mutation, not in the agent).
- Inbound webhook dedupe: `negotiationMessages.messageId` (RFC-822) has a uniqueness check in the receiving mutation; duplicate webhook deliveries are dropped.
- Agent failure never blocks the loop for other opportunities: runs are per-opportunity; a failed run marks only its opportunity `error` with a retriable flag (retry policy per agent, 07-AGENTS).

## 2.5 Demo mode & Vendor Simulator

`settings.demoMode=true` switches: fast cron cadences (§2.2), no approval expiry, and the **Vendor Simulator** — a Convex action registered as the reply generator for seeded vendor contacts (`*@vendor-sim.vendrloop.dev`). When Execution sends to a simulator address, Resend inbound is bypassed: the send mutation schedules `simulator.reply` with a 20–40s delay, which calls AkashML with a "you are a vendor account executive" persona prompt (defined in 07-AGENTS §7.10) and appends the reply through the same inbound-message mutation the real webhook uses — so the entire downstream path (classification, evaluation, counter, verification) is identical to production.

## 2.6 Environment variables

| Var | Where | Purpose |
|---|---|---|
| `AKASH_API_KEY` | Convex | AkashML auth |
| `RESEND_API_KEY` | Convex | send email |
| `RESEND_WEBHOOK_SECRET` | Next.js | verify inbound/event webhooks |
| `CONVEX_DEPLOY_KEY` / `CONVEX_URL` | Next.js server | webhook → mutation bridge |
| `POMERIUM_JWKS_URL` | Next.js | verify identity header |
| `APP_BASE_URL` | Convex | deep links in emails |
| `NEGOTIATION_FROM` | Convex | `deals@<domain>` |
