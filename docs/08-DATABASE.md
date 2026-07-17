# 8. Database Design — Convex Schema

Conventions: every table implicitly has Convex `_id` and `_creationTime`. All money fields are USD numbers (cents not used; two-decimal floats). All dates are ISO-8601 strings unless named `*At` (epoch ms number). `v.*` types shown as shorthand. Fields marked ⬥ are required; others optional (`v.optional`). "Index" lists Convex indexes as `name(fields…)`.

## users
| Field | Type | Notes |
|---|---|---|
| ⬥email | string | from Pomerium JWT; unique via index lookup |
| ⬥name | string | |
| ⬥role | `"admin"\|"approver"\|"viewer"` | default `viewer` on auto-provision |
| lastSeenAt | number | |

Index: `by_email(email)`

## vendors
| Field | Type | Notes |
|---|---|---|
| ⬥name | string | canonical display name |
| ⬥normalizedName | string | lowercase, alnum-only; dedupe key |
| domain | string | |
| ⬥category | string | enum per 07-AGENTS §7.1 |
| contactName | string | negotiation counterpart |
| contactEmail | string | |
| emailStatus | `"ok"\|"bounced"` | default `"ok"` |
| ⬥annualizedSpend | number | rollup, maintained by Spend Discovery |
| lastInvoiceAt | number | |
| needsReview | boolean | low-confidence normalization (7.1) |
| mergedIntoId | id(vendors) | set on merge; merged vendors excluded from all lists |
| ⬥status | `"active"\|"archived"` | |

Indexes: `by_normalizedName(normalizedName)`, `by_category(category)`, `by_status(status)`

## contracts
| Field | Type | Notes |
|---|---|---|
| ⬥vendorId | id(vendors) | |
| ⬥fileName | string | |
| storageId | id(_storage) | original file |
| ⬥rawText | string | extracted at upload, ≤60k chars |
| ⬥status | `"parsing"\|"parsed"\|"parsed_needs_review"\|"parse_failed"` | |
| extraction | object | schema in 07-AGENTS §7.2 (each field `{value, confidence, sourceQuote}`) |
| ⬥isCurrent | boolean | ≤1 true per vendor (enforced in mutation) |
| renewalDeadline | string | computed: endDate − noticeWindowDays |
| renewalWindow | boolean | within `renewalRadarDays` |
| humanConfirmedAt | number | clears `parsed_needs_review` |

Indexes: `by_vendor(vendorId)`, `by_renewalWindow(renewalWindow)`, `by_status(status)`

## invoices
| Field | Type | Notes |
|---|---|---|
| ⬥vendorId | id(vendors) | |
| ⬥amountUsd | number | |
| ⬥periodStart / ⬥periodEnd | string | |
| ⬥source | `"import"\|"manual"` | |
| importId | id(rawImports) | when source=import |
| externalRef | string | e.g. "INV-2026-041"; cited in evidence |
| memo | string | |

Indexes: `by_vendor(vendorId)`, `by_vendor_period(vendorId, periodStart)`

## usageSnapshots
| Field | Type | Notes |
|---|---|---|
| ⬥vendorId | id(vendors) | |
| ⬥snapshotDate | string | one per vendor per date (upsert) |
| ⬥totalSeats | number | |
| ⬥activeSeats30d | number | |
| importId | id(rawImports) | |

Index: `by_vendor_date(vendorId, snapshotDate)`

## rawImports
| Field | Type | Notes |
|---|---|---|
| ⬥kind | `"invoices"\|"usage"` | |
| ⬥fileName | string | |
| ⬥uploadedBy | id(users) | |
| ⬥rows | array of `{rowNumber, data: object, status:"pending"\|"processed"\|"rejected", rejectReason?}` | ≤2,000 rows/file (upload route enforces) |
| ⬥rowCount / ⬥rejectedCount | number | |

Index: `by_kind(kind)`

## opportunities
| Field | Type | Notes |
|---|---|---|
| ⬥vendorId | id(vendors) | |
| ⬥type | `"unused_seats"\|"renewal_negotiation"\|"duplicate_tool"\|"price_benchmark"\|"plan_downgrade"` | |
| ⬥status | see 06-WORKFLOW §6.1: `"detected"\|"planning"\|"planned"\|"pending_approval"\|"approved"\|"executing"\|"evaluating"\|"won"\|"verified"\|"rejected"\|"stalled"\|"closed_lost"\|"dismissed_low_value"\|"error"` | |
| ⬥estimatedAnnualSavingsUsd | number | post-calibration |
| ⬥confidence | number 0–1 | |
| ⬥evidence | array(string) | citing externalRefs/ids |
| ⬥rationale | string | |
| relatedVendorId | id(vendors) | duplicate_tool pairs |
| suppressedUntil | number | rejection suppression (J5) |
| errorInfo | `{agent, message, retriable}` | when status=error |
| stalledCause | string | |

Indexes: `by_status(status)`, `by_vendor(vendorId)`, `by_vendor_type_status(vendorId, type, status)`

## researchBriefs
| Field | Type | Notes |
|---|---|---|
| ⬥opportunityId | id(opportunities) | 0..1 current per opportunity |
| ⬥alternatives / ⬥benchmarkRange / ⬥leveragePoints / ⬥risks / ⬥sourcesNote | per 07-AGENTS §7.4 | |
| ⬥agentRunId | id(agentRuns) | |

Index: `by_opportunity(opportunityId)`

## negotiationPlans
| Field | Type | Notes |
|---|---|---|
| ⬥opportunityId | id(opportunities) | |
| ⬥revision | number | starts 1; latest wins |
| ⬥objective / ⬥targetOutcome / ⬥walkAway / ⬥expectedSavingsRangeUsd / ⬥tactics / ⬥openingEmail / ⬥followUpEmail / ⬥riskNotes | per 07-AGENTS §7.5 | |
| ⬥playbookVersionId | id(playbookVersions) | provenance |
| ⬥agentRunId | id(agentRuns) | |

Index: `by_opportunity(opportunityId)`

## approvals
| Field | Type | Notes |
|---|---|---|
| ⬥opportunityId | id(opportunities) | |
| negotiationId | id(negotiations) | for in-flight actions |
| ⬥action | `"send_opening"\|"send_counter"\|"accept_offer"\|"send_decline"\|"send_info_reply"` | |
| ⬥route | `"auto"\|"human"` | |
| ⬥status | `"pending"\|"approved"\|"rejected"\|"expired"` | |
| ⬥draft | `{subject, body}` | as proposed |
| finalDraft | `{subject, body}` | after human edits; = draft if untouched |
| editDiff | string | unified diff draft→finalDraft |
| ⬥economics | `{estimatedAnnualImpactUsd, confidence}` | |
| decidedBy | id(users) \| `"auto"` | |
| decidedAt | number | |
| rejectReason | `{code:"bad_timing"\|"wrong_target"\|"keep_both"\|"data_wrong"\|"other", text?}` | |
| expiresAt | number | null in demo |

Indexes: `by_status(status)`, `by_opportunity(opportunityId)`, `by_negotiation(negotiationId)`

## negotiations
| Field | Type | Notes |
|---|---|---|
| ⬥opportunityId | id(opportunities) | unique per opportunity |
| ⬥vendorId | id(vendors) | ≤1 non-terminal per vendor |
| ⬥status | see 06-WORKFLOW §6.2: `"draft"\|"sent"\|"awaiting_vendor"\|"following_up"\|"vendor_replied"\|"evaluating"\|"countering"\|"accepting"\|"declining"\|"accepted"\|"declined"\|"stalled"\|"no_response"` | |
| ⬥planId | id(negotiationPlans) | |
| ⬥paused | boolean | |
| followUpCount | number | default 0 |
| lastOutboundAt / lastInboundAt | number | |
| counterCount | number | for walk-away rule (7.5) |
| closedOutcome | `"accepted"\|"declined"\|"no_response"\|"cancelled"` | |
| zeroThreadUrl | string | deep link, built from first messageId |

Indexes: `by_status(status)`, `by_vendor(vendorId)`, `by_opportunity(opportunityId)`

## negotiationMessages
| Field | Type | Notes |
|---|---|---|
| ⬥negotiationId | id(negotiations) | |
| ⬥direction | `"outbound"\|"inbound"` | |
| kind | `"opening"\|"follow_up"\|"counter"\|"acceptance"\|"decline"\|"info_reply"\|"vendor_reply"` | |
| ⬥subject / ⬥body | string | full text, verbatim |
| ⬥fromEmail / ⬥toEmail | string | |
| ⬥messageId | string | RFC-822; dedupe key |
| inReplyTo | string | threading |
| resendId | string | outbound only |
| approvalId | id(approvals) | outbound only |
| ⬥sentAt | number | |
| evaluation | object | inbound only, per 07-AGENTS §7.5 |
| blockedByPause | boolean | |
| needsHumanTriage | boolean | `unrelated` classification |

Indexes: `by_negotiation(negotiationId)`, `by_messageId(messageId)`

## savingsRecords
| Field | Type | Notes |
|---|---|---|
| ⬥negotiationId | id(negotiations) | unique |
| ⬥vendorId | id(vendors) | |
| ⬥baselineAnnualUsd | number | |
| ⬥agreedTerms | string | human-readable |
| ⬥projectedAnnualSavingsUsd | number | |
| verifiedAnnualSavingsUsd | number | |
| variancePct | number | (verified−projected)/projected |
| ⬥status | `"projected"\|"verified"\|"discrepancy"` | |
| unverifiable | boolean | 7.8 |
| expectedPerInvoiceUsd | number | from term normalization |
| verifyingInvoiceIds | array(id(invoices)) | |

Indexes: `by_status(status)`, `by_vendor(vendorId)`

## playbooks
| Field | Type | Notes |
|---|---|---|
| ⬥scope | `"vendor"\|"category"` | |
| vendorId | id(vendors) | when scope=vendor |
| category | string | when scope=category |
| ⬥currentVersionId | id(playbookVersions) | |
| ⬥estimateCalibration | number | 0.5–1.5, default 1.0 |

Indexes: `by_vendor(vendorId)`, `by_category(category)`

## playbookVersions
| Field | Type | Notes |
|---|---|---|
| ⬥playbookId | id(playbooks) | |
| ⬥version | number | monotonic |
| ⬥rules | array of `{id:string, text, kind:"tactic"\|"constraint"\|"calibration"\|"suppression", confidence:number, provenance:array(string), active:boolean}` | ≤25 active |
| ⬥changeSummary | string | |
| ⬥authoredBy | `"agent:learning"\|"user:{id}"` | reverts are user-authored |

Index: `by_playbook_version(playbookId, version)`

## learnings
| Field | Type | Notes |
|---|---|---|
| ⬥trigger | `"deal_closed"\|"rejection"\|"variance"\|"human_edit"\|"stall"` | |
| ⬥insight | string | |
| ⬥evidenceRefs | array(string) | ids |
| appliedInVersionId | id(playbookVersions) | null if no rule change |
| negotiationId | id(negotiations) | |

Index: `by_negotiation(negotiationId)`

## agentRuns
| Field | Type | Notes |
|---|---|---|
| ⬥agent | string | `"spend_discovery"` … `"vendor_simulator"` |
| ⬥trigger | string | event type or `"cron"`/`"manual"` |
| ⬥status | `"running"\|"succeeded"\|"failed"\|"cancelled"\|"validation_failed"` | |
| opportunityId / negotiationId / vendorId | ids | scope refs |
| ⬥attempt | number | |
| inputRefs / outputRefs | array(string) | |
| model | string | |
| promptTokens / completionTokens | number | |
| latencyMs | number | |
| error | string | |

Indexes: `by_agent(agent)`, `by_status(status)`, `by_opportunity(opportunityId)`

## events
Per 05-EVENT-FLOW §5.1 envelope, all fields as columns; `payload` is `v.any()` (typed per event in code).
Indexes: `by_at(at)` (implicit via _creationTime), `by_opportunity(opportunityId)`, `by_negotiation(negotiationId)`, `by_vendor(vendorId)`, `by_type(type)`

## settings
Single row; fields exactly the keys of PRD §1.8 plus `orgName`, `orgHeadcount`, `orgIndustry`, `emailTone`, `signatureBlock`, `approverEmails` (informational; roles live on users). Mutations validate ranges (e.g. `autoApproveThreshold` 0–100,000).

## notifications
| Field | Type | Notes |
|---|---|---|
| ⬥userId | id(users) | |
| ⬥kind | `"approval_needed"\|"stalled"\|"discrepancy"\|"triage"\|"system"` | |
| ⬥title / ⬥body | string | |
| link | string | app path |
| readAt | number | |

Index: `by_user_read(userId, readAt)`
