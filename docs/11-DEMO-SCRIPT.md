# 11. Demo Script — 5 Minutes, Investor & Hackathon

**Setup before going on stage (checklist §11.5). Two browser windows:** A = Vendr Loop dashboard (dark mode, 125% zoom), B = Zero.xyz inbox for `deals@`. Presenter clicks; narrator lines are verbatim suggestions — keep the cadence, adjust the words.

## 11.0 Cold open (0:00–0:30) — the problem

*Window A on Dashboard, already seeded (§11.6): spend KPIs populated, loop ring live, one verified deal already in history.*

> "Companies run hundreds of SaaS tools. Twenty to thirty percent of that spend is pure waste — unused seats, auto-renewals at list price, tools nobody benchmarks. Existing procurement software gives you a dashboard and a to-do list. **Vendr Loop is not a dashboard. It's an employee.** It watches your spend, finds the waste, negotiates with vendors over email, and gets better at it every cycle. Humans do exactly one thing: approve."

Point at the loop ring: "Observe, analyze, plan, approve, execute, evaluate, learn — running continuously, right now, live on Convex."

## 11.1 Observe → Analyze (0:30–1:30) — data in, opportunity out

1. Go to **Settings › Data Sources**. Drag in `usage-week2.csv` (the pre-staged file adding a fresh Zoom usage snapshot). Toast: rows accepted.
2. Jump to **Dashboard**. Within ~30s (demo cadence) the loop ring pulses Observe → Analyze; the Activity feed prints the agent's work in real time.

> "I just gave it one usage export. Spend Discovery normalized it; Usage Analysis crossed it against the Zoom contract we ingested earlier — 150 seats, 62 active."

3. The new opportunity card appears: **"Zoom — unused seats — est. $21,120/yr, confidence 84%"**. Click into it (S-5).

> "Every number is evidence-linked — that's the invoice, that's the usage snapshot, that's the contract clause. No black box."

## 11.2 Plan (1:30–2:15) — research and strategy, autonomously

*While talking, the stage stepper advances: planning → planned (agents ran in the background).*

4. Scroll the opportunity detail: **Research brief** (alternatives with benchmark-estimate labels, leverage points: renewal in 41 days, 41% utilization), then the **Negotiation plan**: target 20% reduction, walk-away 8%, tactics — two of them carrying playbook chips.

> "Market Research armed it. The Negotiation agent wrote the strategy — and notice these two tactics are cited from the **Zoom playbook** it learned on a previous deal. This thing has institutional memory."

Show the opening email draft: "And here's the email it wants to send. Sounds like a person, because vendors don't negotiate with robots."

## 11.3 Approve → Execute → Evaluate (2:15–3:45) — the money moment

5. Badge on **Approvals** is lit. Open the approval (S-8). Point at economics + draft. Edit three words in the draft ("to show the human is genuinely in control"). **Approve with edits** → M-2 → confirm.
6. Switch briefly to Window B (Zero inbox): "There it goes — real email, real thread, delivered via Resend, readable in Zero."
7. Back in A, open the **Negotiation** (S-10). Within ~30s the vendor (simulator persona "Priya, Zoom AE") replies with 12% + annual commit. The **EvaluationCard** renders live: classification `offer`, extracted terms, comparison chip amber `between target and walk-away`, recommendation **counter**, drafted counter attached.

> "It read the offer, extracted the terms, compared them to its own walk-away math, and drafted the counter — in seconds. The counter needs approval too."

8. Inline **Review** → approve counter (no edits, 2 clicks). Vendor replies again: **18% + 24-month price lock**. Evaluation: emerald `better than target`, recommendation **accept** — "and accepting is *binding*, so this one can never auto-approve." Open approval: the before/after economics table. Tick the binding checkbox, approve.
9. Acceptance sends; negotiation flips **accepted**; Dashboard now shows **Projected savings +$19,008/yr** animating up.

## 11.4 Verify → Learn → Repeat (3:45–4:30) — why this compounds

10. Click **Demo › advance billing** — actually: drag in `invoices-week6.csv` (contains next Zoom invoice at the new price). Savings record flips `projected → verified`; the headline **Verified annualized savings** counts up.

> "It doesn't claim savings — it verifies them against the next invoice. If a vendor doesn't honor the deal, it catches that too and opens a new case."

11. Open **Playbooks › Zoom**: version bumped, diff view shows the new rule — *"Zoom concedes to ~18% when offered 24-month term; open at 20%+"* — provenance linking to the thread we just watched.

> "That's the Learn step. Every negotiation makes the next one better — per vendor, per category. Playbooks, calibration, even which rejection reasons mean 'don't ask again.' The loop closes, and repeats — on every vendor, every renewal, forever."

## 11.5 Close (4:30–5:00) — the ask

*Back on Dashboard: loop ring, verified number, activity feed still scrolling.*

> "Fully autonomous procurement with one human touchpoint. Built this weekend on Next.js and Convex for the real-time loop, AkashML running open models for every agent, Resend and Zero for the email layer, Pomerium keeping it zero-trust. SaaS spend management is a $2B market growing 30% a year — and everyone else sells dashboards. We built the employee. **Vendr Loop: it doesn't show you the savings. It goes and gets them.**"

## Pre-stage checklist

- [ ] `demo.reset` run fresh; verify Dashboard shows seeded historical deal (Datadog, verified $14,400/yr) so the app never looks empty.
- [ ] `settings.demoMode=true`, `pauseAll=false`; simulator personas seeded; Zoom persona `flexibilityPct=18, concessionSteps=2, style="friendly"`.
- [ ] Files staged on desktop: `usage-week2.csv`, `invoices-week6.csv`.
- [ ] Zero inbox logged in, thread list visible, notifications silenced (OS Do-Not-Disturb on).
- [ ] Dry-run once fully; then reset again. Timer visible to presenter.
- [ ] **Fallbacks:** simulator slow → hidden **Force reply** button on S-10. AkashML down → run the *backup pre-recorded 90s screen capture* of §11.3 (record it during dry-run) and narrate live. Projector light mode → theme toggle in topbar.

## 11.6 Seed fixture (exact numbers so the demo math always agrees)

- **Vendors:** Zoom (150 seats × $22/seat/mo = $39,600/yr, 62 active), Datadog ($48,000/yr, historical deal: 30% committed-use saving = $14,400 verified), Slack ($21,600/yr, 88% utilization — intentionally healthy, appears as "no action"), Figma ($9,360/yr, renewal 130 days out), Notion + Confluence (duplicate pair for the J5 rejection story if judges ask).
- **Zoom deal math shown on stage:** baseline $39,600 → 18% off + lock = $32,472 → **projected/verified $7,128/yr** on price **plus** the plan's seat-reduction to 100 seats: 50 seats × $22 × 12 = $13,200 → headline **$19,008/yr** rounds from combined $20,328 × calibration 0.935. The approval card and savings record must show the same decomposition (price cut + seat cut) so the number is defensible when a judge asks.
- **Historical Zoom playbook v1:** two rules (provenance: seeded negotiation) so §11.2's playbook chips exist on first run.
