# 1. Product Requirements Document — Vendr Loop

## 1.1 One-liner

Vendr Loop is an autonomous procurement employee that continuously monitors a company's SaaS contracts, invoices, seat usage, renewals, and cloud spend; discovers savings; researches alternatives; drafts and (with approval) executes vendor negotiations over email; verifies realized savings; and improves its own vendor-specific playbooks over time.

## 1.2 Problem

Mid-size companies (50–2,000 employees) run 80–300 SaaS tools. Procurement is reactive: renewals auto-renew at list price, seats go unused, nobody benchmarks pricing, and negotiations happen only when a champion has time. Industry benchmarks put recoverable waste at 20–30% of SaaS spend. Existing tools (Vendr, Tropic, Zip) are dashboards plus human services — they surface data but a human still does the work.

## 1.3 Solution

An agent loop that does the work, not just the reporting:

```
Observe → Analyze → Plan → Approve → Execute → Evaluate → Learn → Repeat
```

Humans stay in the loop at exactly one point — **Approve** — plus optional intervention anywhere. Everything else runs autonomously on schedules and events.

## 1.4 Personas

| Persona | Role in product | Needs |
|---|---|---|
| **Finance Lead (primary)** — "Dana", VP Finance | Approves/rejects negotiation plans, sets policy thresholds | Trust, auditability, clear ROI, one-click approvals |
| **Procurement Manager** — "Sam" | Reviews strategies, edits drafts, manages playbooks | Control over tone/tactics, visibility into threads |
| **CFO / Exec (viewer)** | Reads dashboard, sees verified savings | A single number: verified annualized savings |
| **Vendor rep (external)** | Receives negotiation emails | (Not a user; must experience professional, human-quality email) |

For the hackathon, a single workspace with one admin user (Dana) exercising all internal roles is sufficient; the data model still carries `role` so multi-user is a config change, not a redesign.

## 1.5 Functional requirements

Each requirement has an ID used across the other documents.

### FR-1 Observe

- **FR-1.1** Ingest invoices via CSV upload (columns defined in 09-API-CONTRACT §9.6) and via manual entry form.
- **FR-1.2** Ingest contracts via PDF/text upload; Contract Intelligence Agent extracts structured terms (vendor, ACV, term dates, auto-renew flag, notice window, seat count, price per seat, escalator %).
- **FR-1.3** Ingest seat-usage snapshots via CSV upload (vendor, total seats, active seats 30d, date).
- **FR-1.4** Spend Discovery Agent runs on a schedule (every 6h prod, every 60s demo mode) and normalizes raw ingested rows into canonical `vendors`, `invoices`, `usageSnapshots` records, deduplicating vendors by normalized name + domain.
- **FR-1.5** Renewal radar: every contract with `autoRenew=true` produces a computed renewal deadline = `endDate − noticeWindowDays`; contracts within 90 days of deadline are flagged `renewalWindow=true`.

### FR-2 Analyze

- **FR-2.1** Usage Analysis Agent computes per-vendor waste: unused-seat cost, utilization %, spend trend (3-invoice slope), and overlap candidates (two vendors in the same category).
- **FR-2.2** Every detected saving becomes an `opportunity` record with: type (`unused_seats | renewal_negotiation | duplicate_tool | price_benchmark | plan_downgrade`), estimated annual savings (number, USD), confidence (0–1), evidence (array of human-readable strings citing source records by id).
- **FR-2.3** Opportunities below $500 estimated annual savings are created with status `dismissed_low_value` and never advance (still visible under a filter).

### FR-3 Plan

- **FR-3.1** Market Research Agent produces, per opportunity, a research brief: 2–4 alternative vendors with indicative pricing, public benchmark price range for the incumbent, and leverage points. Sources: the agent's model knowledge plus the org's own historical deals from `playbooks`; the brief must label every figure as `benchmark_estimate` (no live web calls in v1 — see Non-goals).
- **FR-3.2** Negotiation Agent produces a negotiation plan: objective (target price / target terms), walk-away point, opening email draft, tactic list (each tactic tagged with the playbook rule it came from, if any), expected savings range, and risk notes.
- **FR-3.3** Plans reference the current `playbook` version for that vendor (or the category-level default playbook).

### FR-4 Approve

- **FR-4.1** Every plan generates an `approval` record routed by policy:
  - estimated annual impact < `autoApproveThreshold` (default $1,000) AND confidence ≥ 0.8 AND action is non-binding (an inquiry email, not an acceptance) → auto-approved by Approval Agent.
  - Otherwise → human approval required.
  - Accepting any vendor offer (binding) → **always** human approval, no exceptions, regardless of amount.
- **FR-4.2** Human approvers can: approve, reject (with reason), or edit-then-approve (modifying the email draft and/or target numbers; edits are stored as a diff for the Learning Agent).
- **FR-4.3** Approval requests are delivered in-app (Approvals queue, real-time badge) and by email via Resend with deep link.
- **FR-4.4** Approvals expire after 7 days (prod) / never (demo); expired approvals set the opportunity to `stalled`.

### FR-5 Execute

- **FR-5.1** On approval, Execution Agent sends the negotiation email to the vendor contact through the negotiation mailbox (Zero.xyz thread, delivered via Resend). Every send is recorded as a `negotiationMessage` with full body, direction `outbound`.
- **FR-5.2** Inbound vendor replies arrive via inbound-email webhook and are appended to the thread as direction `inbound`, triggering evaluation (FR-6).
- **FR-5.3** If no vendor reply within `followUpDays` (default 4), Execution Agent sends one follow-up (pre-approved as part of the plan). Max 2 follow-ups, then negotiation state `stalled`.
- **FR-5.4** Kill switch: a global `pauseAll` setting immediately prevents any outbound send; per-negotiation `paused` flag does the same for one thread.

### FR-6 Evaluate

- **FR-6.1** Each inbound reply is classified by the Negotiation Agent (evaluation mode): `offer | counter_needed | rejection | question | out_of_office | unrelated`, with extracted offer terms when present.
- **FR-6.2** An extracted offer is compared to the plan's target and walk-away: at-or-better-than-target → recommend accept; between target and walk-away → draft counter; below walk-away → recommend accept-with-flag or escalate, per plan risk notes. Every recommendation goes through FR-4 approval routing (accepting is always human-approved per FR-4.1).
- **FR-6.3** Savings Verification Agent compares post-negotiation invoices/contract terms against the pre-negotiation baseline and writes a `savingsRecord`: `projected` at deal close, upgraded to `verified` when a subsequent invoice at the new price is ingested. Dashboard shows the two numbers separately; only `verified` feeds the headline metric.

### FR-7 Learn

- **FR-7.1** On every negotiation close (accepted, rejected, stalled), the Learning Agent writes a structured outcome summary and proposes playbook rule changes (add/modify/retire rules such as "Datadog: quote committed-use alternative pricing; discounts of 18–25% observed at renewal").
- **FR-7.2** Playbooks are versioned; each rule carries provenance (`negotiationId` list) and a confidence that increases with corroborating outcomes.
- **FR-7.3** Human plan edits (FR-4.2 diffs) are also learning inputs ("approver consistently softens opening tone for vendor X").

### FR-8 Observability & audit

- **FR-8.1** Every agent run is recorded: agent name, trigger, input refs, output refs, model, token counts, latency, status, error.
- **FR-8.2** Every state transition of every opportunity/negotiation is an immutable `event`; the UI Activity feed renders `events`, newest first, in real time.
- **FR-8.3** The dashboard renders the live loop: which stage each active opportunity is in, animated on transitions.

## 1.6 Non-goals (v1 / hackathon)

- No live web scraping or third-party pricing APIs (research uses model knowledge + own history, labeled as estimates).
- No direct accounting-system integrations (QuickBooks/NetSuite) — CSV upload stands in; the ingestion layer is shaped so an integration is an additional producer, not a redesign.
- No phone/voice negotiation. Email only.
- No multi-currency: USD everywhere.
- No SOC2-grade retention/PII handling beyond Pomerium access control and the audit log.
- No mobile layouts below 768px (desktop-first; must not break at tablet width).

## 1.7 Success metrics

| Metric | Target (demo) |
|---|---|
| Time from data ingest → first opportunity on screen | < 60 s |
| Full loop (observe→learn) demonstrable end-to-end | Yes, in < 5 min with vendor simulator |
| Verified savings computed correctly on seeded data | Exactly matches seed fixture expectations (11-DEMO-SCRIPT §11.6) |
| Human approval round-trip | ≤ 2 clicks from email or queue |
| Every agent action visible in Activity feed | 100% (FR-8.2) |

## 1.8 Policy defaults (single source of truth — `settings` table)

| Key | Default | Meaning |
|---|---|---|
| `autoApproveThreshold` | 1000 | USD annual impact under which non-binding actions auto-approve |
| `minOpportunityValue` | 500 | USD; below → `dismissed_low_value` |
| `followUpDays` | 4 | Days before follow-up email |
| `maxFollowUps` | 2 | Then stall |
| `approvalExpiryDays` | 7 | Then stall |
| `renewalRadarDays` | 90 | Window before notice deadline |
| `pauseAll` | false | Global outbound kill switch |
| `demoMode` | true | Fast schedules + vendor simulator |
