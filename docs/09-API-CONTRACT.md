# 9. API Contract — Vendr Loop

Two surfaces: **Convex functions** (the app's real API — the Next.js client calls these directly over the Convex client; all real-time) and **HTTP route handlers** (webhooks + uploads only). Internal functions (agent plumbing, prefixed `internal.*`) are listed for backend completeness but are never callable from the client.

Auth: every public function reads `ctx.auth.getUserIdentity()`; unauthenticated → throw `ConvexError("UNAUTHENTICATED")`. Role checks as noted; violation → `ConvexError("FORBIDDEN")`. All thrown errors use `ConvexError({code, message})` with codes: `UNAUTHENTICATED | FORBIDDEN | NOT_FOUND | INVALID_STATE | VALIDATION | PAUSED | CONFLICT`.

## 9.1 Public queries (real-time subscriptions)

| Function | Args | Returns |
|---|---|---|
| `dashboard.summary` | — | `{totalAnnualSpendUsd, vendorCount, renewalsInWindow, verifiedAnnualSavingsUsd, projectedAnnualSavingsUsd, activeOpportunities, pendingApprovals, pauseAll, demoMode}` |
| `dashboard.loopState` | — | `{stages:[{stage:"observe"\|"analyze"\|"plan"\|"approve"\|"execute"\|"evaluate"\|"learn", count, items:[{opportunityId, vendorName, status}]}], lastTransitionAt}` — powers the animated loop visual |
| `dashboard.savingsSeries` | `{months: number}` (≤24) | `[{month:"2026-07", projectedUsd, verifiedUsd}]` |
| `vendors.list` | `{status?, category?, search?}` | `[{_id, name, category, annualizedSpend, contactEmail, emailStatus, activeOpportunityCount, utilizationPct \| null, renewalDeadline \| null, needsReview}]` sorted by annualizedSpend desc |
| `vendors.detail` | `{vendorId}` | vendor + `{invoices:[…last 12], usage:[…last 6], currentContract, opportunities:[…], negotiations:[…], playbookSummary:{version, ruleCount, calibration}}` |
| `contracts.list` | `{vendorId?}` | `[{_id, vendorId, vendorName, fileName, status, extractionSummary:{acvUsd, endDate, autoRenew, noticeWindowDays, confidenceMin}, renewalWindow, renewalDeadline}]` |
| `contracts.detail` | `{contractId}` | full contract incl. extraction + rawText |
| `opportunities.list` | `{status?: string[], vendorId?, type?}` | `[{_id, vendorName, vendorId, type, status, estimatedAnnualSavingsUsd, confidence, _creationTime}]` sorted by savings desc |
| `opportunities.detail` | `{opportunityId}` | opportunity + `{researchBrief, plan (latest revision), approvals:[…], negotiationId, events:[…scoped]}` |
| `approvals.pendingCount` | — | `number` (nav badge) |
| `approvals.list` | `{status?}` | `[{_id, action, route, status, vendorName, opportunityId, economics, decidedBy?, decidedAt?, _creationTime, expiresAt}]` |
| `approvals.detail` | `{approvalId}` | approval + `{opportunity, researchBrief, plan, thread:[messages] (if negotiation), evaluation (for counters/accepts)}` — everything the approval card renders |
| `negotiations.list` | `{status?: string[]}` | `[{_id, vendorName, status, lastInboundAt, lastOutboundAt, followUpCount, paused, projectedSavings?}]` |
| `negotiations.thread` | `{negotiationId}` | negotiation + `[{messages incl. evaluation objects}]` + plan summary + `zeroThreadUrl` |
| `playbooks.list` | — | `[{_id, scope, vendorName?/category, version, ruleCount, calibration, lastUpdatedAt}]` |
| `playbooks.detail` | `{playbookId}` | current version rules + `versions:[{version, changeSummary, authoredBy, _creationTime}]` |
| `playbooks.versionDiff` | `{playbookId, fromVersion, toVersion}` | `{added:[rule], modified:[{before, after}], retired:[rule]}` |
| `activity.feed` | `{cursor?, filters?:{vendorId?, typePrefix?, actorKind?}}` | paginated `{page:[event rows with summary], nextCursor}` 50/page |
| `agents.runs` | `{agent?, status?, cursor?}` | paginated agentRuns for the observability screen |
| `savings.records` | `{status?}` | `[savingsRecord + vendorName]` |
| `settings.get` | — | full settings row (viewer-safe; no secrets ever stored here) |
| `notifications.mine` | — | unread-first list for current user |
| `imports.list` | — | `[{_id, kind, fileName, rowCount, rejectedCount, _creationTime, rejectedRows:[{rowNumber, rejectReason}]}]` |

## 9.2 Public mutations

All require role `approver` or `admin` unless noted; `admin`-only marked. Every mutation appends its event(s) per 05-EVENT-FLOW.

| Function | Args | Behavior / Returns |
|---|---|---|
| `approvals.decide` | `{approvalId, decision:"approve"\|"reject", editedDraft?:{subject, body}, rejectReason?:{code, text?}}` | Guards: status pending; approver role; reject requires reason. Computes editDiff. On approve: schedules Execution. Returns `{ok:true}`. Errors: `INVALID_STATE` if already decided, `CONFLICT` if plan revised since approval created. |
| `negotiations.pause` | `{negotiationId, paused:boolean}` | toggles per-thread pause |
| `negotiations.nudge` | `{negotiationId}` | Guard: status stalled. One extra follow-up; returns to awaiting_vendor |
| `negotiations.close` | `{negotiationId, outcome:"no_response"\|"cancelled"}` | Guard: not already terminal. Fires `negotiation.closed` → Learning |
| `opportunities.dismiss` | `{opportunityId, reason:string, suppressDays?:number}` | Guard: status ∉ executing/evaluating/won. Sets rejected + suppressedUntil |
| `opportunities.retry` | `{opportunityId}` | Guard: status error. Re-schedules failed stage |
| `vendors.update` | `{vendorId, contactName?, contactEmail?, category?}` | contactEmail change resets emailStatus to ok |
| `vendors.merge` | `{fromVendorId, intoVendorId}` | admin. Repoints invoices/usage/contracts/opportunities; sets mergedIntoId; event `vendor.merged` |
| `contracts.confirmExtraction` | `{contractId, overrides?:{field: value}}` | clears parsed_needs_review; recomputes renewal window |
| `contracts.setCurrent` | `{contractId}` | flips isCurrent within vendor |
| `invoices.addManual` | `{vendorId, amountUsd, periodStart, periodEnd, externalRef?}` | source=manual; triggers verification check if vendor has accepted deal |
| `settings.update` | `{patch}` | admin. Validates ranges (08-DATABASE). `pauseAll:true` → event `system.paused`; `false` → `system.resumed` + re-schedule blocked sends |
| `playbooks.revert` | `{playbookId, toVersion}` | creates new version copying old rules; authoredBy user |
| `playbooks.editRule` | `{playbookId, ruleId, text?, active?}` | new version with the manual change |
| `notifications.markRead` | `{notificationId?}` | one or all |
| `users.heartbeat` | — | any role; updates lastSeenAt, auto-provisions on first call |
| `demo.forceSimulatorReply` | `{negotiationId}` | admin + demoMode only; re-triggers §7.10 |
| `demo.reset` | — | admin + demoMode only; wipes all tables except users/settings, re-runs seed (11-DEMO §11.6) |

## 9.3 Internal functions (backend reference)

- Internal mutations: `internal.loop.transitionOpportunity`, `internal.loop.transitionNegotiation` (the only writers of status fields; enforce 06-WORKFLOW guards), `internal.messages.insertInbound` (dedupe on messageId), `internal.messages.insertOutbound`, `internal.agents.claimRun / finishRun`, `internal.events.append` (also fans out scheduling per 05-EVENT-FLOW §5.2 consumer column).
- Internal actions (agents): `internal.agents.spendDiscovery.run`, `contractIntelligence.run`, `usageAnalysis.run`, `marketResearch.run`, `negotiation.plan`, `negotiation.evaluate`, `approval.route`, `execution.send`, `savingsVerification.run`, `learning.run`, `simulator.reply` — signatures: `{agentRunId, …scopeIds}`.
- Crons per 02-ARCHITECTURE §2.2.

## 9.4 HTTP endpoints (Next.js route handlers)

### `POST /api/webhooks/resend-inbound`
- Auth: svix signature headers verified with `RESEND_WEBHOOK_SECRET`; failure → 401 `{error:"invalid_signature"}`.
- Body (Resend inbound schema): uses `{from, to, subject, text, headers: {"message-id", "in-reply-to", references}}`.
- Behavior: resolve negotiation by `in-reply-to`/`references` chain against `negotiationMessages.messageId`; unresolvable → store nothing, 200 `{ok:true, matched:false}` (and a `system` notification to admins). Matched → `internal.messages.insertInbound` (idempotent) → 200 `{ok:true, matched:true}`.
- 5xx only on Convex unavailability (Resend will retry).

### `POST /api/webhooks/resend-events`
- Same signature auth. Handles `email.bounced`, `email.complained`, `email.delivered` by `resendId` tag → updates message + vendor `emailStatus`, fires `email.bounced` event when applicable. Unknown types → 200 ignored.

### `POST /api/upload/csv?type=invoices|usage`
- Auth: Pomerium-verified session, role approver/admin.
- Body: `multipart/form-data`, field `file` (UTF-8 CSV, ≤2MB, ≤2,000 data rows).
- Required headers — invoices: `vendor,amount_usd,period_start,period_end,external_ref` (external_ref optional per row); usage: `vendor,snapshot_date,total_seats,active_seats_30d`.
- Per-row validation (amount numeric > 0, dates parseable, seats integers ≥0, active ≤ total); invalid rows recorded as rejected with reason, valid rows stored pending.
- Response 200: `{importId, accepted:number, rejected:number, rejectedRows:[{rowNumber, reason}]}`. 400 `{error}` for wrong headers/size/type. Fires `import.received`.

### `POST /api/upload/contract`
- Auth: as above. `multipart/form-data`: `file` (PDF or .txt, ≤10MB), `vendorId` (optional), `vendorNameHint` (optional string).
- Extracts text (pdf-parse); stores file in Convex storage; creates contract row status `parsing`; fires `contract.uploaded`.
- Response 200: `{contractId, textChars:number}`; 400 with `{error:"no_text_extracted"}` still creates the row as `parse_failed` so the user sees it in the UI.

### `GET /api/health`
- No auth (Pomerium still fronts it). Returns `{ok:true, convex:boolean, version:string}`.

## 9.5 Error & loading conventions (frontend-binding)

- Queries never throw for empty states — they return empty arrays/zeroed objects; screens render designed empty states (10-UI §10.4), not error boundaries.
- Mutations surface `ConvexError.data.code`: `PAUSED` → toast "System is paused — resume in the top bar"; `CONFLICT` → toast + auto-refresh of the stale card; others → destructive-styled toast with message and a "Copy details" action.
- All timestamps rendered with `Intl.RelativeTimeFormat` under 7 days, absolute date beyond.

## 9.6 CSV fixture columns (canonical, referenced by FR-1.1)

Documented above in 9.4; seed fixture files in 11-DEMO-SCRIPT §11.6 use exactly these headers.
