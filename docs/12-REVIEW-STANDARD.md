# 12. Principal Review Standard — Vendr Loop

Every PR is reviewed against this document. A PR that violates the specification (docs 01–11) is **rejected**, not patched in review — the spec is the contract; if the spec is wrong, the PR must include a spec diff and say so in the description.

## 12.1 Verdicts and comment format

Each review ends with exactly one verdict:

- **APPROVE** — mergeable as-is.
- **APPROVE WITH NITS** — mergeable; nits at author's discretion.
- **REQUEST CHANGES** — blocking findings listed; re-review required.
- **REJECT** — violates the spec or a non-negotiable below; needs redesign, not iteration.

Every finding uses this format:

```
[BLOCKER|MAJOR|MINOR|NIT|QUESTION] <file>:<line> — <one-sentence defect statement>
Spec: <doc §ref that governs this>
Failure scenario: <concrete inputs/state → wrong outcome>
Suggested direction: <1–2 sentences; no full rewrites in comments>
```

Severity meanings: **BLOCKER** = spec violation, security hole, data-loss/correctness bug, or unguarded LLM output reaching a side effect. **MAJOR** = will bite in production/demo but has a narrow escape. **MINOR** = wrong but contained. **NIT** = style/naming. **QUESTION** = reviewer needs information; author must answer before merge.

## 12.2 Non-negotiables (automatic REJECT)

1. **No model between approval and send.** Execution paths must transmit the approved `finalDraft` byte-for-byte (07-AGENTS §7.7). Any LLM call, template interpolation, or "cleanup" of approved text in the send path is rejected.
2. **`accept_offer` can never auto-approve.** Hard-coded, not settings-driven (07 §7.6). Any code path where a binding action executes without a human-decided approval row is rejected.
3. **Status fields are written only by `internal.loop.transition*` mutations** enforcing the 06-WORKFLOW guards. Agents/routes writing `status` directly: rejected.
4. **LLM output never touches a table unvalidated.** Every agent parses against its schema and rejects/retries per 07 common contract. `JSON.parse` straight into `db.insert` is rejected.
5. **Send-time re-checks:** `pauseAll`, per-negotiation `paused`, and approval validity are checked inside the send mutation at send time, not at schedule time (06 §6.2).
6. **Webhooks verify signatures before any read of the payload** (09 §9.4). Unsigned or unverified webhook handling: rejected.
7. **No business logic in Next.js.** Route handlers validate + forward to Convex only (02 §2.2). Pricing math, state decisions, or policy in a route handler: rejected.
8. **Secrets stay server-side.** `AKASH_API_KEY`, `RESEND_*`, deploy keys never appear in client bundles, public queries, `settings`, or logs.

## 12.3 Review dimensions and what I check

### Architecture compliance (02, 06)
- Loop transitions scheduled from the mutation that records the event (05 §5.2) — no polling loops, no external queues, no `setTimeout` in actions.
- One Convex action per agent; deterministic orchestration around ≤2 LLM calls (07 preamble). Agents free-calling tools in an LLM loop: BLOCKER.
- Cron cadences read `settings.demoMode`; no hard-coded demo timings.

### Security
- Every public function checks `ctx.auth`; role checks match the table in 09 §9.2 (server-side, not just disabled buttons — J8).
- Pomerium JWT verified against JWKS, not decoded-and-trusted. Identity email is the only join key to `users`.
- Prompt-injection surface: inbound vendor email is untrusted input. Evaluate-mode prompts must treat thread content as data; any code that lets email content alter tool selection, recipients, thresholds, or state machine routing: BLOCKER. Outbound recipient must come from `vendors.contactEmail`, never from inbound message content.
- Resend idempotency keys present on sends; webhook dedupe on `messageId`.

### Agent behavior & prompt quality (07)
- Prompts match the spec'd prompts semantically; deviations must be called out in the PR description with rationale.
- Output schemas validated field-by-field (types, enums, ranges 0–1 for confidence); the schema-retry-once-with-validator-errors pattern implemented.
- Deterministic pre-pass rule respected: arithmetic done in code, echoed by the LLM, and re-checked (±5% bound, 07 §7.3). Any savings number originating in an LLM without a code-side bound: BLOCKER.
- Draft-leak grep for walk-away figures before saving plans/counters (07 §7.5).

### Deterministic logic
- Money math: no float accumulation surprises in rollups (sum then round, 2dp); calibration clamp 0.5–1.5; ±3% verification tolerance exact per 07 §7.8.
- Approval routing is a pure function of `(action, economics, settings)` — unit-testable, no I/O inside the decision.

### API compatibility (09)
- Function names, args, and return shapes match 09 exactly — frontend builds against the contract, not the implementation. Breaking a listed shape without a 09 diff in the PR: REJECT.
- Errors use `ConvexError({code, message})` with the enumerated codes; queries return empty shapes, never throw for empty state (09 §9.5).

### Convex best practices
- Indexes from 08 used for every filtered query — no `.filter()` full scans on tables that have a matching index; new query patterns require a schema PR adding the index.
- Actions never touch `db` directly; they call internal queries/mutations. Mutations stay small and transactional; no network calls in mutations.
- Pagination via cursor for unbounded lists (events, agentRuns); bounded lists may load whole.
- Scheduler usage: `runAfter(0, …)` for event fan-out; no unawaited floating promises in actions.

### Event flow (05)
- Every state change appends its event with correct envelope + human `summary`; consumers scheduled per the catalog's consumer column — missing consumer scheduling is a MAJOR (silent loop stall).
- Event `summary` strings are written for the Activity feed (a sentence, not a JSON dump).

### Race conditions
- Idempotency via pre-created `agentRunId`; re-entry no-op verified (02 §2.4).
- Guards that must be transactional: ≤1 active negotiation per vendor, ≤1 `isCurrent` contract, approval `CONFLICT` on plan revision, duplicate `messageId` drop — all enforced inside mutations (Convex serializability), never check-then-act across an action boundary.
- Approve-vs-reject race on the same approval; pause flipped during in-flight send; simulator reply racing follow-up sweep — PR must state how each relevant race resolves.

### Failure recovery
- Retry counts/backoffs per agent match 07; retriable vs terminal classified; terminal failures set `opportunity.error` with `errorInfo` and never poison other opportunities.
- Bounce path (`email.bounced` → stall + notify), OOO rescheduling, `no_approvers` banner, `unverifiable` savings — all reachable, not dead spec.

### Edge cases (minimum set every relevant PR must handle or test)
- Empty CSV / header-only / >2,000 rows; duplicate vendor names differing by punctuation; contract with no end date; two inbound webhook deliveries of the same message; vendor replying after negotiation closed (store + triage flag, no state change); approval decided at the same moment it expires; savings verification when multiple invoices land in one period.

## 12.4 Tests required per area

- Pure logic (routing, comparison, calibration, CSV validation): unit tests, exhaustive on boundaries.
- State machines: transition-table tests — every legal transition succeeds, every illegal one throws `INVALID_STATE`.
- Agents: prompt-fixture tests with canned LLM responses (valid, schema-invalid, hallucinated-number) asserting validate/retry/drop behavior. No live-LLM tests in CI.
- Webhooks: signature pass/fail, dedupe, unmatched-thread cases.
- A PR touching the loop must include or update the end-to-end seeded-loop test (detected → verified on fixture data, simulator stubbed).

## 12.5 PR hygiene (rejected without it)

- Description states: spec sections implemented, deviations (or "none"), races considered, and test evidence (paste output).
- One concern per PR (an agent, a screen, a webhook). Schema changes ship alone or first.
- No drive-by refactors mixed with features; no commented-out code; no `TODO` without an issue link.
