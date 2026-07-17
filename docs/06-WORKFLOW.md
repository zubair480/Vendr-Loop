# 6. Workflow Diagram — Vendr Loop

Two state machines govern the loop: the **opportunity** (outer loop) and the **negotiation** (inner Execute/Evaluate loop). All transitions are performed by named mutations; agents and users can only request transitions through those mutations, which enforce the guards below.

## 6.1 Opportunity state machine (outer loop)

```mermaid
stateDiagram-v2
  [*] --> detected: UsageAnalysis creates
  detected --> dismissed_low_value: value < minOpportunityValue (auto, on create)
  detected --> planning: MarketResearch scheduled
  planning --> planned: plan.created
  planning --> error: agent failure (retries exhausted)
  planned --> pending_approval: approval.requested
  pending_approval --> approved: approval.granted
  pending_approval --> rejected: approval.rejected
  pending_approval --> stalled: approval.expired
  approved --> executing: negotiation created, opening sent
  executing --> evaluating: email.received
  evaluating --> executing: counter approved & sent
  evaluating --> won: acceptance sent (negotiation.closed accepted)
  executing --> stalled: maxFollowUps exhausted / bounce
  stalled --> executing: user "Nudge again"
  stalled --> closed_lost: user closes / vendor declines
  won --> verified: savings.verified
  rejected --> [*]
  closed_lost --> [*]
  verified --> [*]
  error --> planning: manual retry (user) or auto-retry
```

### Guards and side effects

| Transition | Guard | Side effects |
|---|---|---|
| create → `detected` | no active opportunity for same (vendor, type); not suppressed (`suppressedUntil` in past) | event `opportunity.detected`; schedule Market Research |
| `detected → planning` | none | `agentRuns` row created first |
| `planning → planned` | plan JSON validated against schema | event `plan.created`; schedule Approval Agent |
| `planned → pending_approval` | plan revision matches latest | approval row; route computed (PRD FR-4.1); Resend notify if human |
| `pending_approval → approved` | decider role ∈ {admin, approver} or route=auto; `pauseAll=false` for auto | store `editDiff` if any; schedule Execution |
| `approved → executing` | ≤1 active negotiation per vendor; vendor contact exists & not bounced | negotiation created; opening email sent |
| `executing → evaluating` | inbound message belongs to this negotiation | schedule Negotiation evaluate mode |
| `evaluating → won` | approval with `action="accept_offer"` granted by human | acceptance sent; `negotiation.closed`; schedule Savings Verification + Learning |
| any → `stalled` | per cause | notify approvers; Learning on close |
| `won → verified` | invoice at new terms matched | `savings.verified`; dashboard KPI update |

## 6.2 Negotiation state machine (inner loop)

```mermaid
stateDiagram-v2
  [*] --> draft: plan approved
  draft --> sent: opening email delivered
  sent --> awaiting_vendor
  awaiting_vendor --> vendor_replied: email.received
  awaiting_vendor --> following_up: followUpDays elapsed (sweep)
  following_up --> awaiting_vendor: follow-up sent (count++)
  following_up --> stalled: count > maxFollowUps
  vendor_replied --> evaluating: evaluate scheduled
  evaluating --> countering: recommendation=counter, approved
  countering --> awaiting_vendor: counter sent
  evaluating --> accepting: recommendation=accept, human approved
  accepting --> accepted: acceptance sent
  evaluating --> declining: rejection received / walk-away, approved
  declining --> declined: closing email sent
  stalled --> awaiting_vendor: user nudge
  stalled --> no_response: user closes
  accepted --> [*]
  declined --> [*]
  no_response --> [*]
  note right of evaluating: classification=question → courtesy reply\n(auto if non-binding & under threshold),\nreturn to awaiting_vendor
```

Additional inner-loop rules:

- `paused` is an orthogonal boolean on the negotiation (and globally via `pauseAll`): checked inside every send mutation at send time; a blocked send stores `blockedByPause=true` on the pending message and is re-scheduled on resume.
- `out_of_office` classification: schedule re-evaluation of follow-up timing to the OOO return date if extractable, else `followUpDays × 2`.
- `unrelated` classification: message stored, flagged `needsHumanTriage=true`, no state change, notification to approvers.

## 6.3 Timers (all values from `settings`)

| Timer | Fires | Effect |
|---|---|---|
| Follow-up sweep | hourly (60s demo) | `awaiting_vendor` older than `followUpDays` → `following_up` |
| Approval expiry sweep | daily (off in demo) | `pending` approvals older than `approvalExpiryDays` → `expired` |
| Renewal radar | daily (120s demo) | contracts entering `renewalRadarDays` window → `renewal.window_entered` |
| Suppression check | on detection | opportunities with `suppressedUntil` future are not re-created |

## 6.4 The "Repeat" arc

Learn feeds Repeat concretely: (1) new `playbookVersions` are loaded by the next Plan run for that vendor; (2) suppression rules from rejections gate the next Observe/Analyze pass; (3) verified-vs-projected variance tunes the confidence the Usage Analysis agent assigns to future estimates for that vendor (stored as `playbooks.estimateCalibration`, a multiplier applied to estimated savings, clamped 0.5–1.5). The loop therefore changes behavior between cycles in three measurable ways — this is the "continuously improves" demo beat (11-DEMO-SCRIPT §11.4, minute 4).
