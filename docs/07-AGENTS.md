# 7. Agent Specifications — Vendr Loop

Common contract for every agent:

- **Runtime:** one Convex action per agent. Wrapper sequence: create/claim `agentRuns` row → load inputs (internal queries) → call AkashML (model + params below; `response_format: json_object`) → validate output against the agent's JSON schema (reject-and-retry once on schema failure with the validator errors appended to the prompt) → write outputs via internal mutations → append events → mark run `succeeded`.
- **Idempotency:** re-invocation with a `succeeded` runId is a no-op (02-ARCHITECTURE §2.4).
- **Common failure modes (all agents):** AkashML timeout/5xx (retriable); malformed JSON after 1 schema-retry (retriable, counts as attempt); input refs deleted/archived (terminal, run `cancelled`); `pauseAll=true` for send-capable agents (defer, not fail).
- **Retry notation:** `N × backoff` = N total attempts, exponential backoff starting at the given delay, then `agent.failed` terminal event + opportunity `error` where applicable.
- **"Tools"** are internal Convex functions the action composes — the LLM does not free-call tools; the action orchestrates deterministic steps around at most 2 LLM calls. This keeps runs auditable and cheap.

Model shorthand: **R** = `Meta-Llama-3-3-70B-Instruct`, **F** = `Meta-Llama-3-1-8B-Instruct` (02-ARCHITECTURE §2.2).

---

## 7.1 Spend Discovery Agent

- **Objective:** turn raw imported rows into canonical vendors/invoices/usage snapshots; dedupe vendors; keep spend aggregates current.
- **Trigger:** cron (6h / 60s) + `import.received`.
- **Input:** unprocessed `rawImports` rows; existing `vendors` list `{id, name, normalizedName, domain, category}`.
- **Output (writes):** `vendors` (create/update), `invoices`, `usageSnapshots`; per-vendor rollups (`vendors.annualizedSpend`, `lastInvoiceAt`). Events: `vendor.created`, `import.processed`.
- **LLM use:** model **F**, only for vendor-name normalization/matching of names that fail deterministic matching (exact/normalized/domain). Batch ≤50 names per call. `max_tokens 1000`.
- **Prompt (system):**
  > You normalize SaaS vendor names. Given a list of raw billing descriptors and a list of known vendors `{id, name, aliases}`, return JSON `{"matches":[{"raw": string, "vendorId": string|null, "canonicalName": string, "category": one of ["communication","devtools","observability","design","crm","productivity","cloud","security","hr","finance","other"], "confidence": number 0-1}]}`. Match to a known vendor only if you are confident it is the same company (e.g. "DDOG*DATADOG INC" = Datadog). If no match, vendorId is null and canonicalName is the proper company name. Never invent vendors. Confidence below 0.7 must return vendorId null.
- **Tools:** `listUnprocessedImportRows`, `listVendors`, `upsertVendor`, `insertInvoice`, `insertUsageSnapshot`, `markRowProcessed(rejectReason?)`.
- **Failure modes (specific):** ambiguous match (confidence <0.7) → create new vendor and flag `needsReview=true` (user can merge, modal M-7); malformed row → reject with reason, never crash the batch.
- **Retry:** 3 × 30s. A failed batch leaves rows unprocessed; next cron re-picks them.
- **Approval:** none (read/normalize only).

## 7.2 Contract Intelligence Agent

- **Objective:** extract structured terms from an uploaded contract document.
- **Trigger:** `contract.uploaded`.
- **Input:** contract text (extracted server-side at upload: PDF → text via `pdf-parse` in the upload route; the agent receives text ≤ 60k chars, truncated middle-out with head/tail preserved); vendor hint from upload form.
- **Output:** `contracts` row updated with `extraction` object: `{vendorName, acvUsd, startDate, endDate, autoRenew, noticeWindowDays, seats, pricePerSeatUsd, escalatorPct, paymentTerms, cancellationClause, keyClauses: [{title, summary, risk: "low"|"medium"|"high"}]}` each field additionally wrapped `{value, confidence 0-1, sourceQuote}`; status `parsed` (or `parse_failed`). Event `contract.parsed`.
- **Model:** **R**, `max_tokens 2500`, one call.
- **Prompt (system):**
  > You are a contracts analyst. Extract terms from the SaaS agreement text provided. Return JSON exactly matching the schema in the user message. For every field give `value` (null if truly absent), `confidence` 0-1, and `sourceQuote` (verbatim ≤200 chars from the document supporting the value; null if value is null). Dates in ISO 8601. Money in USD numbers without symbols. `noticeWindowDays`: convert any notice period to days. Do not guess: absent means null with confidence 0. In `keyClauses` list up to 5 clauses a procurement negotiator must know (price escalators, auto-renewal, termination, usage true-ups, non-standard liability), each with a one-sentence plain-English summary and a risk rating from the buyer's perspective.
- **Tools:** `getContractText`, `saveExtraction`, `recomputeRenewalWindow(vendorId)`.
- **Failure modes:** scanned/empty PDF text (<200 chars) → status `parse_failed`, reason `no_text`, user prompted to paste text manually (modal M-5); low-confidence critical fields (`endDate` or `acvUsd` < 0.6) → status `parsed_needs_review`, banner on contract card.
- **Retry:** 2 × 60s.
- **Approval:** none; but `parsed_needs_review` blocks the contract from feeding renewal-driven opportunities until a human confirms fields (S-6 inline confirm).

## 7.3 Usage Analysis Agent

- **Objective:** detect savings opportunities from spend, usage, contracts, and renewal windows; assign calibrated estimates.
- **Trigger:** cron (after discovery) + `renewal.window_entered` (targeted).
- **Input:** per-vendor bundle: last 6 invoices, latest 3 usage snapshots, current contract extraction, category peers (other vendors in same category with spend), playbook `estimateCalibration`, active/suppressed opportunities for the vendor.
- **Output:** new `opportunities` rows (types & required evidence below). Event `opportunity.detected` / none if nothing found.
- **Deterministic pre-pass (no LLM):** utilization % = activeSeats/totalSeats; unused-seat cost = (total−active) × pricePerSeat × 12; spend slope over last 3 invoices; category-overlap pairs. The LLM judges materiality and writes evidence, it does not do the arithmetic — computed numbers are passed in and must be echoed unchanged.
- **Model:** **R**, `max_tokens 1800`.
- **Prompt (system):**
  > You are a SaaS spend analyst. You receive per-vendor computed metrics (already correct — never recompute or alter numbers) and context. Decide which opportunities are material and return JSON `{"opportunities":[{"type":"unused_seats"|"renewal_negotiation"|"duplicate_tool"|"price_benchmark"|"plan_downgrade","estimatedAnnualSavingsUsd":number,"confidence":number,"evidence":[string],"rationale":string}]}`. Rules: use only provided numbers; estimatedAnnualSavingsUsd must be derived from the provided metrics and you must show the derivation inside rationale; evidence strings must cite record references given in the input (e.g. "Invoice INV-2026-041: $4,400/mo"); do not emit an opportunity that duplicates an active or suppressed one (list provided); renewal_negotiation requires the renewal window flag true; confidence reflects data quality, not optimism. Return an empty list when nothing is material.
- **Tools:** `getVendorAnalysisBundle`, `createOpportunity` (enforces dedupe + `minOpportunityValue` + calibration multiplier), `logNoFindings`.
- **Failure modes:** hallucinated numbers (output savings not derivable within ±5% of a deterministic bound computed by the action) → run marked `validation_failed`, one retry with the bound in the prompt, then drop that opportunity only; missing usage data → only spend/renewal opportunity types allowed (enforced by action, not prompt).
- **Retry:** 3 × 60s per vendor bundle (bundles independent).
- **Approval:** none (detection is side-effect-free beyond records).

## 7.4 Market Research Agent

- **Objective:** produce the research brief that arms the negotiation: alternatives, benchmark range, leverage.
- **Trigger:** `opportunity.detected`.
- **Input:** opportunity + vendor + contract extraction + playbook (rules + past outcomes for this vendor and category) + org profile (headcount, industry from settings).
- **Output:** `researchBriefs` row: `{alternatives:[{name, indicativePricingUsd, pricingBasis, switchingCost:"low"|"medium"|"high", note}] (2–4), benchmarkRange:{lowPctDiscount, highPctDiscount, basis}, leveragePoints:[string] (3–6), risks:[string], sourcesNote:string}`. Event `research.completed`.
- **Model:** **R**, `max_tokens 2000`.
- **Prompt (system):**
  > You are a SaaS market researcher for a procurement team. Using general market knowledge and the organization's own negotiation history (provided), produce a research brief as JSON per the schema in the user message. Every price or discount figure is an estimate from general knowledge: set pricingBasis / basis to "benchmark_estimate" unless the figure comes from the provided negotiation history, then "own_history" with the negotiation reference. Alternatives must be real, currently-operating products in the same category; never invent products or exact quotes. leveragePoints must be specific to this vendor and contract (renewal date proximity, unused seats, competitor pricing, multi-year willingness, spend growth) — no generic advice. risks lists reasons this negotiation could fail or backfire. sourcesNote is one sentence telling the human approver how much to trust the numbers.
- **Tools:** `getOpportunityContext`, `getPlaybookForVendor`, `saveResearchBrief`.
- **Failure modes:** fabricated alternative (name not plausibly real) — mitigated by the approver review (brief is always shown on the approval card) and by the sourcesNote honesty requirement; category with no known alternatives → `alternatives:[]` allowed, leverage shifts to renewal/usage.
- **Retry:** 3 × 60s.
- **Approval:** none directly; the brief is reviewed as part of plan approval.

## 7.5 Negotiation Agent (plan mode + evaluate mode)

- **Objective:** (plan) turn opportunity+research+playbook into a concrete negotiation plan with a ready-to-send opening email; (evaluate) classify each vendor reply, extract offers, recommend the next move, and draft it.
- **Trigger:** plan: `research.completed` / `plan.revised` request. evaluate: `email.received`.
- **Input (plan):** opportunity, research brief, contract extraction, playbook current version, settings (tone: `settings.emailTone`, default "professional-warm"), org signature block.
- **Output (plan):** `negotiationPlans` row: `{objective:string, targetOutcome:{discountPct?, priceUsd?, seats?, termMonths?}, walkAway:{minDiscountPct?, maxPriceUsd?}, expectedSavingsRangeUsd:{low, high}, tactics:[{tactic, playbookRuleId|null}], openingEmail:{subject, body}, followUpEmail:{subject, body}, riskNotes:[string]}`. Event `plan.created`.
- **Input (evaluate):** full thread (all messages), plan, playbook. First a **F**-model classification call; if `offer|counter_needed|rejection`, a second **R** call for extraction + recommendation + draft.
- **Output (evaluate):** `negotiationMessages.evaluation` on the inbound message: `{classification, extractedOffer:{discountPct?, priceUsd?, termMonths?, conditions:[string]}|null, comparison:"better_than_target"|"between"|"below_walkaway"|null, recommendation:"accept"|"counter"|"decline"|"reply_info"|"escalate", draftReply:{subject, body}|null, reasoning:string}`. Event `evaluation.completed`.
- **Model:** **R** `max_tokens 2200` (plan), **F** 300 + **R** 1800 (evaluate).
- **Prompt (plan, system):**
  > You are a senior procurement negotiator writing on behalf of {orgName}. Produce a negotiation plan as JSON per the provided schema. Ground every number in the opportunity metrics and research brief provided; the target must sit inside the research benchmark range and the walk-away must be defensible from the evidence. Apply the playbook rules provided — for each tactic you use that comes from a rule, cite its playbookRuleId; you may add at most 2 tactics not in the playbook. The openingEmail must: be ≤180 words, sound like a busy human procurement lead (no AI tells, no bullet lists, no "I hope this finds you well"), state the relationship facts (tenure, spend) accurately from input, make a specific ask matching targetOutcome, and never bluff with facts not in the input. It must not commit to anything binding — it opens a conversation. followUpEmail is a ≤80-word polite nudge referencing the first email. Sign with the provided signature block exactly.
- **Prompt (evaluate, classification, system — model F):**
  > Classify the final email in this negotiation thread from the vendor. Return JSON `{"classification":"offer"|"counter_needed"|"rejection"|"question"|"out_of_office"|"unrelated","oooReturnDate":string|null}`. "offer" = contains concrete commercial terms. "counter_needed" = engages but offers nothing concrete or something clearly weak. "question" = asks for information without terms. Use "unrelated" only if it is not about this negotiation.
- **Prompt (evaluate, recommendation, system — model R):**
  > You are the same negotiator continuing the thread. Given the plan (target, walk-away, tactics), the full thread, and the classification, return JSON per the provided schema. Extract offer terms only if explicitly stated — conditions the vendor attached go in conditions verbatim-paraphrased. comparison compares the extracted offer to the plan. recommendation rules: at-or-better-than target → "accept"; between target and walk-away → "counter" with a draft that concedes at most half the remaining gap and trades a concession (term length, case study, timing) for it; below walk-away → "counter" once if the thread has fewer than 2 counters already, else "decline"; rejection → "decline" with a door-open closing draft; question → "reply_info" answering only from provided facts; anything ambiguous or legally loaded → "escalate" with draftReply null. Drafts follow the same human-voice rules as the opening email. reasoning is 2–4 sentences for the human approver, referencing numbers.
- **Tools:** plan: `getPlanContext`, `savePlan`; evaluate: `getThread`, `saveEvaluation`.
- **Failure modes:** target outside benchmark range (action validates; retry with violation named); draft leaks walk-away or internal numbers (action greps draft for walk-away figures; on hit, retry with "never reveal" instruction appended; second hit → `escalate`); classification `unrelated` misfire (human triage flag, J6-style).
- **Retry:** 3 × 30s (plan), 3 × 30s (evaluate).
- **Approval:** every plan and every recommended action routes through the Approval Agent (7.6). The Negotiation Agent itself never sends anything.

## 7.6 Approval Agent

- **Objective:** route each requested action to auto-approval or human approval per policy; enforce that policy in one place.
- **Trigger:** `plan.created`, `evaluation.completed` (recommendation ∈ accept/counter/decline/reply_info), `plan.revised`.
- **Input:** requested action `{kind: "send_opening"|"send_counter"|"accept_offer"|"send_decline"|"send_info_reply", opportunityId, negotiationId?, draft, economics:{estimatedAnnualImpactUsd, confidence}}`, settings thresholds, requesting agentRunId.
- **Output:** `approvals` row `{action, route:"auto"|"human", status:"pending"|"approved"|"rejected"|"expired", decidedBy?, decidedAt?, reason?, editDiff?}`; events `approval.requested` then (auto) `approval.granted`. Human route: Resend notification to all users with role approver/admin.
- **Logic (deterministic — no LLM call):** `accept_offer` → always human. Else if `estimatedAnnualImpactUsd < autoApproveThreshold && confidence ≥ 0.8 && kind ∈ {send_info_reply, send_opening}` → auto-approve. Else → human. If `pauseAll` → force human regardless.
- **Tools:** `createApproval`, `autoDecide`, `notifyApprovers` (Resend template T-1: subject "Approval needed: {vendor} — {action label} — est. ${impact}/yr", body = evidence summary + draft preview + button link `{APP_BASE_URL}/approvals/{id}`).
- **Failure modes:** Resend notify failure → approval still exists in-app (badge is source of truth); notification retried 3 × 5min; no approver users exist → approval created + `agent.failed` event with terminal reason `no_approvers`, surfaced as a red banner on Dashboard.
- **Retry:** 3 × 30s (creation), notification as above.
- **Approval requirements:** this agent *is* the approval mechanism; it can never approve `accept_offer` or any binding action itself (hard-coded, not configurable).

## 7.7 Execution Agent

- **Objective:** perform approved outbound actions: send opening/counter/acceptance/decline/info emails; send scheduled follow-ups; close negotiations.
- **Trigger:** `approval.granted`, follow-up sweep, user "Nudge again".
- **Input:** approval (with final, possibly human-edited draft), negotiation, vendor contact, settings (`pauseAll`, `NEGOTIATION_FROM`).
- **Output:** Resend send; `negotiationMessages` row (direction outbound, kind, full body, resendId, messageId); negotiation state transition per 06-WORKFLOW §6.2; events `email.sent`, possibly `negotiation.closed`. Demo mode: schedules simulator reply (§7.10).
- **LLM use:** none. Execution is deterministic — it sends exactly the approved text. (This is a deliberate safety property: no model sits between approval and send.)
- **Tools:** `resend.emails.send` (with `reply_to` = negotiation mailbox, `headers.In-Reply-To`/`References` for threading, tags `{negotiationId}`), `insertOutboundMessage`, `transitionNegotiation`, `scheduleSimulatorReply` (demo).
- **Failure modes:** Resend 4xx (bad contact) → negotiation `stalled`, cause `bounce`; Resend 5xx/timeout → retriable; `pauseAll` at send time → message stored `blockedByPause`, not a failure; approval revoked between grant and send (user rejected during in-flight) → abort, event `email.send_cancelled`.
- **Retry:** 5 × 15s (sends are idempotent via a client-generated `Idempotency-Key` = messageId).
- **Approval:** every send requires a granted approval id, verified at send time — except follow-ups, which were pre-approved as part of the plan (FR-5.3) and carry the plan's approvalId.

## 7.8 Savings Verification Agent

- **Objective:** turn closed deals into trustworthy numbers: project at close, verify against real invoices, flag discrepancies.
- **Trigger:** `negotiation.closed(accepted)` (projection); invoice ingest for a vendor with an accepted negotiation (verification).
- **Input:** accepted offer terms (from the accepting approval's evaluation), pre-deal baseline (trailing 12-mo spend or ACV from contract), post-deal invoices.
- **Output:** `savingsRecords` `{negotiationId, vendorId, baselineAnnualUsd, agreedTerms, projectedAnnualSavingsUsd, verifiedAnnualSavingsUsd|null, variancePct|null, status:"projected"|"verified"|"discrepancy", verifyingInvoiceIds:[...]}`; events `savings.projected` / `savings.verified` / `savings.discrepancy` (+ auto-opportunity per FR-6.3).
- **LLM use:** model **R** `max_tokens 600`, only to normalize agreed terms into an expected per-invoice amount when terms are non-trivial (e.g., "18% off, price locked 24 months, billed monthly"): 
- **Prompt (system):**
  > Convert negotiated SaaS terms into an expected billing amount. Given baseline billing (amount, period), and the agreed terms text, return JSON `{"expectedPerInvoiceUsd":number,"period":"monthly"|"quarterly"|"annual","effectiveFrom":string|null,"assumptions":[string]}`. Show every assumption you had to make; if the terms are too ambiguous to compute a number, return expectedPerInvoiceUsd null and explain in assumptions.
  The comparison itself (±3% tolerance → verified; invoice above expected+3% → discrepancy) is deterministic in the action.
- **Tools:** `getDealBundle`, `saveSavingsRecord`, `createDiscrepancyOpportunity`, `notifyApprovers`.
- **Failure modes:** ambiguous terms (null expected) → record stays `projected` with flag `unverifiable=true`, banner on S-11, human can set expected manually; multiple invoices in period → sum per period before compare.
- **Retry:** 3 × 60s.
- **Approval:** none; purely evaluative. Discrepancy notifications always go to humans.

## 7.9 Learning Agent

- **Objective:** convert every outcome — deals, rejections, stalls, human edits, verification variance — into playbook improvements and calibration.
- **Trigger:** `negotiation.closed`, `approval.rejected`, `savings.verified` (variance ≠ 0), weekly consolidation cron.
- **Input:** the full artifact chain for the trigger (opportunity → brief → plan revisions → approvals incl. editDiffs → thread → evaluations → savings record); current playbook version for vendor + category.
- **Output:** `learnings` row `{trigger, insight, evidenceRefs}`; proposed playbook change applied as new `playbookVersions` row `{version:n+1, rules:[{id, text, kind:"tactic"|"constraint"|"calibration"|"suppression", confidence, provenance:[negotiationId|approvalId]}], changeSummary}`; `playbooks.currentVersionId` advanced; `estimateCalibration` updated on variance triggers (06-WORKFLOW §6.4). Event `playbook.updated`.
- **Model:** **R**, `max_tokens 1600`.
- **Prompt (system):**
  > You maintain negotiation playbooks. Given the complete record of one procurement outcome and the current playbook rules, return JSON `{"insight":string,"ruleChanges":[{"op":"add"|"modify"|"retire","ruleId":string|null,"text":string,"kind":"tactic"|"constraint"|"calibration"|"suppression","confidence":number,"why":string}]}`. Rules must be specific and actionable for a future negotiation with this vendor or category ("Datadog AE will move 15→18% when offered a 24-month term" — good; "be persistent" — useless, never emit it). Modify or increase confidence of an existing rule rather than adding a near-duplicate — duplicates are the main failure to avoid. Human edits to drafts are strong signals: infer the preference behind the edit, not the literal wording. A rejection with reason creates a constraint or suppression rule. Emit at most 3 changes per outcome; zero is acceptable when nothing generalizes.
- **Tools:** `getOutcomeBundle`, `getPlaybook`, `commitPlaybookVersion` (validates: max 25 active rules per playbook, dedupe by cosine-ish text similarity done deterministically via normalized token overlap ≥0.8 → forced modify).
- **Failure modes:** rule bloat/duplication (mitigated by commit validator); over-generalizing from one outcome (confidence for new rules capped at 0.5; raised only by corroboration); contradictory rules (validator flags pairs sharing kind+topic keywords for human review on S-12).
- **Retry:** 2 × 120s (learning is never urgent; failed runs re-queued by weekly consolidation).
- **Approval:** playbook changes auto-apply but are fully versioned, diffed, and one-click revertible (S-12 "Revert to v{n}"; revert itself is a new version).

## 7.10 Vendor Simulator (demo infrastructure, not a product agent)

- **Objective:** make the demo self-contained: play a believable vendor AE replying to negotiation emails.
- **Trigger:** `email.sent` to `*@vendor-sim.vendrloop.dev`, delayed 20–40s.
- **Input:** thread so far + a per-vendor persona fixture `{personaName, flexibilityPct (max discount it will reach), style:"friendly"|"formal"|"tough", concessionSteps:int}` from seed data.
- **Output:** inbound message injected through the same mutation as the real webhook.
- **Model:** **R**, `max_tokens 600`. Prompt (system):
  > You are {personaName}, an account executive at {vendorName}. Reply to the customer's latest email in the thread. Negotiate realistically per your brief: you may concede up to {flexibilityPct}% total, in about {concessionSteps} steps, and you ask for something in return (longer term, annual prepay, case study) when you concede. Style: {style}. Write only the email body, ≤150 words, human voice, sign as {personaName}. Never mention being an AI or a simulation.
- **Failure/Retry:** 2 × 30s; on terminal failure the demo operator uses the hidden **Force reply** button (S-10, demo-mode only) which re-triggers it.
