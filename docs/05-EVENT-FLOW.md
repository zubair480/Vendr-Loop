# 5. Event Flow — Vendr Loop

Every meaningful state change appends one row to `events` (immutable). Events serve three purposes: (1) they drive the loop — the mutation that writes an event also schedules its consumers; (2) they power the real-time Activity feed; (3) they are the audit trail. Consumers are scheduled explicitly (`ctx.scheduler.runAfter(0, …)`) inside the same mutation transaction — there is no separate broker; the table is the log, the scheduler is the delivery.

## 5.1 Event envelope

Every event: `{ type, at, actor, opportunityId?, negotiationId?, vendorId?, approvalId?, agentRunId?, payload, summary }` — `actor` is `"agent:<name>" | "user:<userId>" | "system:cron" | "webhook"`; `summary` is a human-readable sentence rendered verbatim in the Activity feed; `payload` is the typed detail object per event below.

## 5.2 Event catalog

| Type | Producer | Payload (beyond envelope refs) | Consumers (scheduled) |
|---|---|---|---|
| `import.received` | upload route → mutation | `{importId, kind, rowCount, rejectedCount}` | Spend Discovery (immediate run for this import) |
| `contract.uploaded` | upload route → mutation | `{contractId, fileName}` | Contract Intelligence |
| `contract.parsed` | Contract Intelligence | `{contractId, extraction}` | renewal radar recompute for vendor |
| `vendor.created` / `vendor.merged` | Spend Discovery / user | `{fromVendorId?}` | — |
| `renewal.window_entered` | renewal radar cron | `{contractId, deadline}` | Usage Analysis (targeted at vendor) |
| `opportunity.detected` | Usage Analysis | `{type, estimatedAnnualSavings, confidence}` | Market Research |
| `opportunity.dismissed` | Usage Analysis / user | `{reason}` | Learning (if user-dismissed) |
| `research.completed` | Market Research | `{researchBriefId}` | Negotiation (plan mode) |
| `plan.created` / `plan.revised` | Negotiation Agent | `{planId, revision, targetSavings}` | Approval Agent |
| `approval.requested` | Approval Agent | `{approvalId, route:"auto"\|"human", action}` | if human: Resend notify; if auto: decision immediately |
| `approval.granted` | Approval Agent / user | `{approvalId, edited:boolean}` | Execution Agent |
| `approval.rejected` | user | `{approvalId, reason}` | Learning Agent |
| `approval.expired` | expiry sweep | `{approvalId}` | opportunity → `stalled` |
| `email.sent` | Execution Agent | `{messageId, kind:"opening"\|"follow_up"\|"counter"\|"acceptance"\|"closing"}` | demo mode: simulator reply scheduled |
| `email.received` | inbound webhook mutation | `{messageId, from}` | Negotiation (evaluate mode) |
| `email.bounced` | Resend events webhook | `{messageId}` | negotiation → `stalled`, notify |
| `evaluation.completed` | Negotiation (evaluate) | `{classification, extractedOffer?, recommendation}` | per recommendation: Approval Agent (counter/accept) or Execution (courtesy reply) |
| `negotiation.stalled` | follow-up sweep / bounce | `{cause}` | notify approvers |
| `negotiation.closed` | Execution / user | `{outcome:"accepted"\|"declined"\|"no_response"\|"cancelled"}` | Savings Verification (if accepted), Learning Agent (always) |
| `savings.projected` | Savings Verification | `{savingsRecordId, projectedAnnual}` | — |
| `savings.verified` | Savings Verification | `{savingsRecordId, verifiedAnnual, variance}` | Learning Agent (if variance ≠ 0) |
| `savings.discrepancy` | Savings Verification | `{expected, actual}` | new opportunity (`price_benchmark`), notify |
| `playbook.updated` | Learning Agent | `{playbookId, version, changeSummary}` | — |
| `agent.failed` | any agent wrapper | `{agent, error, retriable, attempt}` | retry scheduler per 07-AGENTS policy |
| `system.paused` / `system.resumed` | user | `{}` | resume: re-schedule paused sends |

## 5.3 Happy-path sequence (one opportunity, end to end)

```mermaid
sequenceDiagram
  autonumber
  participant CR as Cron
  participant UA as UsageAnalysis
  participant MR as MarketResearch
  participant NG as NegotiationAgent
  participant AP as ApprovalAgent
  participant H as Human (Dana)
  participant EX as ExecutionAgent
  participant V as Vendor (or Simulator)
  participant SV as SavingsVerification
  participant LR as LearningAgent

  CR->>UA: run(vendor scope)
  UA->>UA: opportunity.detected
  UA-->>MR: schedule
  MR->>MR: research.completed
  MR-->>NG: schedule (plan mode)
  NG->>NG: plan.created
  NG-->>AP: schedule
  AP->>AP: approval.requested (route=human)
  AP-->>H: Resend email + in-app badge
  H->>AP: approve (with edits)
  AP-->>EX: approval.granted
  EX->>V: opening email (Resend)
  V->>EX: reply (inbound webhook) — email.received
  EX-->>NG: schedule (evaluate mode)
  NG->>NG: evaluation.completed (counter_needed)
  NG-->>AP: approval.requested (counter)
  H->>AP: approve
  AP-->>EX: send counter
  V->>EX: improved offer — email.received
  NG->>NG: evaluation.completed (recommend accept)
  NG-->>AP: approval.requested (binding → human, always)
  H->>AP: approve
  AP-->>EX: send acceptance
  EX->>EX: negotiation.closed (accepted)
  EX-->>SV: schedule
  SV->>SV: savings.projected
  EX-->>LR: schedule
  LR->>LR: playbook.updated
  Note over SV: later, invoice at new price ingested → savings.verified
```

## 5.4 Ordering & delivery guarantees

- Within one opportunity, consumers are scheduled from the mutation that recorded the event, so causal order holds per opportunity. Across opportunities there is no ordering guarantee and none is needed.
- Delivery is at-least-once (action retries); all consumers are idempotent via `agentRunId` (02-ARCHITECTURE §2.4).
- The Activity feed query reads `events` ordered by `at` desc, paginated 50/page, filterable by `vendorId`, `type` prefix, and `actor` kind.
