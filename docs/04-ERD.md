# 4. Entity Relationship Diagram — Vendr Loop

Field-level detail lives in 08-DATABASE; this document fixes the entities and relationships.

```mermaid
erDiagram
  USERS ||--o{ APPROVALS : "decides"
  VENDORS ||--o{ CONTRACTS : "has"
  VENDORS ||--o{ INVOICES : "billed by"
  VENDORS ||--o{ USAGE_SNAPSHOTS : "measured for"
  VENDORS ||--o{ OPPORTUNITIES : "subject of"
  VENDORS ||--|| PLAYBOOKS : "has current"
  PLAYBOOKS ||--o{ PLAYBOOK_VERSIONS : "history"
  CONTRACTS ||--o{ OPPORTUNITIES : "evidence for"
  OPPORTUNITIES ||--o| RESEARCH_BRIEFS : "researched by"
  OPPORTUNITIES ||--o| NEGOTIATION_PLANS : "planned as"
  NEGOTIATION_PLANS ||--o{ APPROVALS : "gated by"
  OPPORTUNITIES ||--o| NEGOTIATIONS : "executed as"
  NEGOTIATIONS ||--o{ NEGOTIATION_MESSAGES : "thread"
  NEGOTIATIONS ||--o{ APPROVALS : "in-flight gates"
  NEGOTIATIONS ||--o| SAVINGS_RECORDS : "yields"
  NEGOTIATIONS ||--o{ LEARNINGS : "teaches"
  LEARNINGS }o--|| PLAYBOOK_VERSIONS : "applied in"
  AGENT_RUNS }o--o| OPPORTUNITIES : "operates on"
  EVENTS }o--o| OPPORTUNITIES : "about"
  EVENTS }o--o| NEGOTIATIONS : "about"
  RAW_IMPORTS ||--o{ INVOICES : "normalized into"
  RAW_IMPORTS ||--o{ USAGE_SNAPSHOTS : "normalized into"
```

## Entity glossary

| Entity | One-line definition | Cardinality notes |
|---|---|---|
| **users** | People admitted by Pomerium; role `admin \| approver \| viewer` | provisioned on first login |
| **vendors** | Canonical SaaS/cloud supplier; dedupe target | unique on `normalizedName` |
| **contracts** | One agreement document + extracted terms | many per vendor over time; ≤1 with `isCurrent=true` |
| **invoices** | One billing line (vendor, period, amount) | source: raw import or manual |
| **usageSnapshots** | Point-in-time seat utilization for a vendor | one per vendor per snapshot date |
| **rawImports** | Uploaded file + row-level accept/reject audit | immutable |
| **opportunities** | A detected saving; the unit that travels the loop | ≤1 active per (vendor, type) |
| **researchBriefs** | Market Research output for one opportunity | 1:0..1 (re-runs overwrite, prior kept in `agentRuns`) |
| **negotiationPlans** | Negotiation Agent plan-mode output | 1:0..1 per opportunity; versioned in place with `revision` |
| **approvals** | A gate: requested action, policy route, decision, edit diff | many per opportunity (plan, counters, acceptance) |
| **negotiations** | The live email engagement for an opportunity | 0..1 per opportunity; ≤1 active per vendor |
| **negotiationMessages** | One email in/out, full body + RFC-822 id | ordered by `sentAt` |
| **savingsRecords** | Projected/verified economics of a closed deal | 1 per accepted negotiation |
| **playbooks** | Per-vendor (or per-category fallback) negotiation knowledge; points at current version | exactly one current version |
| **playbookVersions** | Immutable rule-set snapshot | append-only |
| **learnings** | One structured lesson from an outcome or human edit | provenance to negotiation/approval |
| **agentRuns** | Execution record of one agent invocation | append-only, FR-8.1 |
| **events** | Immutable domain event stream (05-EVENT-FLOW) | append-only, FR-8.2 |
| **settings** | Single policy document (PRD §1.8) | exactly one row |

## Key invariants

1. An `opportunity` in any state past `planned` MUST have a `negotiationPlans` row; past `approved` MUST have an `approvals` row with `decision="approved"` for the pending action.
2. A `negotiation` exists iff its opportunity reached `approved` at least once.
3. `savingsRecords.verified*` fields are null until an ingested invoice at the new terms exists; `status` moves `projected → verified` only via Savings Verification Agent.
4. `playbooks.currentVersionId` always points at the highest `playbookVersions.version` for that playbook.
5. Nothing is ever hard-deleted except `rawImports` blobs after 30 days; entities use status fields (`archived`, `dismissed_*`) instead.
