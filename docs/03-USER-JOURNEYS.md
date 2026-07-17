# 3. User Journeys — Vendr Loop

Screen names reference 10-UI-REQUIREMENTS; states reference 06-WORKFLOW; endpoints reference 09-API-CONTRACT.

## J1 — First-run onboarding (Dana, admin) — target < 3 minutes

1. Dana opens `app.vendrloop.dev`; Pomerium SSO challenge; on success she lands on **Dashboard** (empty state: "No spend data yet — connect your data").
2. Clicks **Get started** → **Settings › Data Sources** screen.
3. Uploads `invoices.csv` (drag-drop → `/api/upload/csv?type=invoices`). Toast: "142 rows accepted, 0 rejected". Rejected rows, if any, are listed with row number + reason in an expandable panel.
4. Uploads `usage.csv` the same way; uploads three contract PDFs (each → `/api/upload/contract` → `contracts` row status `parsing`).
5. Within 60s (demo cadence) the Spend Discovery cron normalizes rows; Dashboard KPIs animate in: Total annual spend, Vendor count, Renewals in window. Contract cards flip from `parsing` → `parsed` as Contract Intelligence completes.
6. Dana reviews **Vendors** table, confirms names deduped correctly (e.g. "Datadog Inc" and "DATADOG" merged). If not, she uses row action **Merge into…** (modal M-7).

**Success:** KPIs populated, ≥1 opportunity visible, zero unexplained rejected rows.

## J2 — Opportunity discovered → plan approved (Dana) — the core loop, human side

1. Usage Analysis runs; creates opportunity "Zoom: 62 of 150 seats active — est. $21,120/yr" (state `detected`). Dashboard loop visual pulses **Analyze**; Activity feed logs the event in real time.
2. Market Research and Negotiation agents run automatically (`detected → planning → planned`). No human involvement.
3. An `approval` is created (impact ≥ threshold → human). Dana gets: badge on **Approvals** nav item (real-time) + Resend email "Approval needed: Zoom seat reduction — est. $21,120/yr" with deep link.
4. Dana opens **Approval detail** (screen S-8): sees evidence list, research brief, full plan (target, walk-away, tactics with playbook citations), and the exact opening email draft.
5. She edits one sentence of the draft (inline editor), clicks **Approve with edits** (modal M-2 confirms). The diff is stored (`approvals.editDiff`).
6. State: `pending_approval → approved`; Execution Agent sends within seconds; **Negotiation detail** (S-10) now shows the outbound message; loop visual advances to **Execute**.

**Success:** ≤ 2 clicks from email to approval; edit preserved verbatim in the sent email.

## J3 — Vendor replies → counter → deal accepted (Sam + Dana)

1. Vendor (simulator in demo) replies with an offer: "12% off if you commit annually." Webhook ingests; classification = `offer`; extracted terms shown as a structured card on S-10.
2. Evaluation: offer is between target (20%) and walk-away (8%) → Negotiation Agent drafts a counter; new approval created (non-binding counter, $21k impact → human).
3. Sam reviews counter on S-8, approves without edits. Counter sent.
4. Vendor replies "18% + we'll hold per-seat price flat for 24 months." Evaluation: at/near target → recommendation **accept**. Accepting is binding → always human. Approval card shows before/after economics table.
5. Dana approves. Execution sends acceptance email; negotiation state `accepted`; Savings Verification writes `savingsRecord` status `projected` ($19,008/yr in the seeded fixture).
6. Learning Agent runs; **Playbooks › Zoom** gains a new rule with provenance link to this negotiation. Toast + Activity entry: "Playbook updated: Zoom v2".

**Success:** projected savings on Dashboard; playbook diff viewable (S-12).

## J4 — Savings verified (automatic; Dana observes)

1. Next month's invoice CSV (or seeded follow-up invoice) is ingested showing the new lower Zoom amount.
2. Savings Verification matches invoice → negotiation baseline, upgrades `savingsRecord` to `verified` with computed actuals.
3. Dashboard headline "Verified annualized savings" increments with animation; the savings chart adds a verified segment.

**Success:** verified number equals fixture expectation exactly; discrepancy path (invoice higher than agreed) instead creates opportunity type `price_benchmark` flagged "agreed price not honored" and notifies Dana.

## J5 — Rejection path (Dana rejects a plan)

1. Duplicate-tool opportunity: "Notion + Confluence overlap — consolidate, est. $9,400/yr".
2. Dana opens approval, clicks **Reject**, must select a reason (`bad_timing | wrong_target | keep_both | data_wrong | other+text`) in modal M-3.
3. Opportunity state `rejected`; Learning Agent records the rejection reason against the playbook ("org intentionally runs both wikis — do not re-raise for 180 days"). A suppression rule prevents re-detection of the same opportunity pair for 180 days (`opportunities.suppressedUntil`).

**Success:** the same opportunity does not reappear on the next analysis cron.

## J6 — Stall and follow-up (no human involved)

1. A negotiation sits `awaiting_vendor` past `followUpDays`.
2. Follow-up sweep cron triggers Execution Agent follow-up #1 (pre-approved text from the plan). Activity logs it.
3. After `maxFollowUps` with no reply, state → `stalled`; Dana sees it under Negotiations filter "Stalled" with actions **Nudge again** (one more manual follow-up) or **Close** (closes as `no_response`; Learning Agent records "vendor unresponsive via this contact").

## J7 — Emergency stop (Sam)

1. Sam notices a badly-toned draft went out (hypothetically). Clicks the global **Pause** switch in the top bar (modal M-6 confirms: "Blocks all outbound email immediately").
2. `settings.pauseAll=true`; any scheduled send re-checks the flag inside the send mutation and aborts to state `paused`. Nothing sends until un-paused; paused sends resume (re-scheduled) on un-pause.

## J8 — Judge/viewer walkthrough (read-only)

1. Judge logs in via Pomerium guest identity → role `viewer`.
2. Can browse every screen, watch the live loop, open threads and playbooks. All mutating controls (approve, pause, upload, merge) are rendered disabled with tooltip "Viewer role". Enforced server-side in every mutation, not just hidden in UI.
