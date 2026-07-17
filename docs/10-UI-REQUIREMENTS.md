# 10. UI Requirements — Vendr Loop

## 10.1 Design system

- **Base:** Tailwind + shadcn/ui (new-york style, `zinc` base). Dark mode default (demo runs dark), light supported via `next-themes`.
- **Accent:** emerald for savings/positive (`emerald-500`), amber for pending/attention, red for errors/stalls, violet for agent activity. Money is always tabular-nums, right-aligned in tables.
- **Typography:** Geist Sans; Geist Mono for money, ids, and email bodies.
- **shadcn components used (install list):** button, card, table, dialog, sheet, badge, tabs, toast (sonner), tooltip, dropdown-menu, input, textarea, select, switch, separator, skeleton, avatar, scroll-area, alert, progress, command.
- **Charts:** Recharts via shadcn chart wrapper. Exactly three chart types exist in the app (10.3.1, 10.3.2); no others.
- **Layout:** fixed left sidebar (240px, collapsible to 64px), topbar (56px), content max-w-[1400px]. Breakpoint floor 768px (PRD non-goal below that).
- **Real-time rule:** every list/detail binds to a Convex `useQuery` — no refresh buttons anywhere. New rows animate in with a 300ms fade+slide; changed status badges pulse once.

### Global chrome

- **Sidebar nav (order):** Dashboard, Opportunities, Approvals (badge = `approvals.pendingCount`), Negotiations, Vendors, Contracts, Playbooks, Activity, Settings. Bottom: user avatar + role badge.
- **Topbar:** workspace name; global **Pause switch** (Switch + red "PAUSED" badge when on; toggling opens M-6); notifications bell (popover listing `notifications.mine`, click marks read + routes); demo-mode chip ("DEMO" amber badge, visible whenever `settings.demoMode`).

## 10.2 Screens

### S-1 Dashboard `/`
- **KPI row** (4 stat cards): Verified annualized savings (emerald, animated count-up on change), Projected savings, Total annual SaaS spend, Renewals in next 90 days. Each card: value, label, small delta caption.
- **Loop visualizer** (centerpiece, custom component `LoopRing`): the 7 stages (Observe→…→Learn) as a ring of nodes; each node shows count of opportunities currently in that stage (`dashboard.loopState`); on any transition the edge animates a moving dot from stage A to B (600ms) and the target node pulses. Clicking a node opens a popover listing its items, each linking to S-5. Center of ring: "Repeat" glyph + total cycles completed.
- **Savings chart** (10.3.1) — monthly projected vs verified.
- **Activity preview:** latest 8 events (same renderer as S-13) with "View all".
- **Attention strip** (conditional alerts, stacked): pending approvals > 0 (amber, links S-7), stalled negotiations (red), discrepancy records (red), `no_approvers` banner.
- **Empty state:** illustration + "Connect your data" CTA → S-14 Data Sources tab.

### S-2 Opportunities `/opportunities`
- Filter bar: status multi-select, type select, vendor combobox, "show dismissed" toggle.
- **Table T-1:** columns Vendor (avatar+name, link), Type (badge), Est. annual savings (mono, sorted desc default), Confidence (5-dot meter), Status (StatusBadge with stage color), Age, row-action menu (Dismiss…, Retry (error only), View).
- Row click → S-5.

### S-5 Opportunity detail `/opportunities/[id]`
- Header: vendor, type badge, StatusBadge, est. savings; **stage stepper** rendering the 6.1 machine as horizontal steps with the current one highlighted.
- Sections (cards, in order): **Evidence** (bulleted, mono refs); **Research brief** (alternatives table T-2: name, indicative pricing, basis badge `estimate/own history`, switching cost; leverage list; risks; sourcesNote as muted footnote); **Negotiation plan** (objective, target vs walk-away as a labeled range bar, tactics list with playbook-rule chips linking S-12, expected range, risk notes; opening email in a mono email preview block); **Approvals history** (mini table: action, route, decision, decider, when); **Linked negotiation** button → S-10. Error status → red card with `errorInfo` + Retry button.

### S-7 Approvals `/approvals`
- Tabs: Pending (default) / Decided / Expired. Pending renders **ApprovalCards** (not a table): vendor + action label, economics line ("est. $21,120/yr impact · confidence 84%"), draft preview (first 2 lines), buttons **Review** → S-8, quick **Approve** (opens M-2 directly). Decided tab = table with decision, decider, editDiff indicator icon.

### S-8 Approval detail `/approvals/[id]`
- Two-column. Left: context — evidence, research summary, plan target/walk-away bar; for counters/accepts: the **offer comparison card** (before/after table: current annual, offered, target, walk-away; delta chips) and the vendor's message quoted. Right: **the draft** in an editable email composer (subject input + body textarea, mono; character count; "edited" badge once dirty). Footer bar (sticky): **Reject** (opens M-3), **Approve** / **Approve with edits** (label switches when dirty; opens M-2). Viewer role: composer read-only, buttons disabled with tooltip.

### S-9 Negotiations `/negotiations`
- Filter chips by status group: Active / Awaiting vendor / Stalled / Closed.
- **Table T-3:** Vendor, Status, Last inbound (relative), Last outbound, Follow-ups (n/max), Projected savings, Paused (switch, inline, approver+), actions (Nudge — stalled only, Close…, Open in Zero ↗).

### S-10 Negotiation detail `/negotiations/[id]`
- Left 2/3: **Thread** — chat-style bubbles: outbound right-aligned (violet border, kind badge, "sent via Resend" caption + approval link), inbound left (zinc). Inbound messages with evaluation render an attached **EvaluationCard**: classification badge, extracted offer table, comparison chip (`better than target` emerald / `between` amber / `below walk-away` red), recommendation + reasoning, and if an approval is pending for the next step, an inline **Review** button → S-8. `needsHumanTriage` messages get an amber "Needs triage" banner with Dismiss/Escalate actions.
- Right 1/3: plan summary card (target/walk-away bar, tactics), negotiation meta (status, follow-ups, timestamps), controls: Pause switch, Nudge (stalled), Close… (M-4), Open in Zero ↗, demo-only **Force reply** ghost button.

### S-3 Vendors `/vendors` & S-4 Vendor detail `/vendors/[id]`
- S-3 **Table T-4:** Vendor (avatar initial), Category badge, Annualized spend (sorted desc), Utilization bar (10.3.3) or "—", Renewal deadline (red if < 30d), Contact (email, bounce icon if bounced), Opportunities count, needs-review dot; row menu: Edit contact (M-8), Merge into… (M-7, admin). 
- S-4: header KPIs (spend, utilization, renewal); tabs: Overview (spend trend chart 10.3.2 + usage history), Invoices (table: period, amount, source, ref), Contract (extraction fields as definition list with confidence dots + sourceQuote tooltips; `parsed_needs_review` → inline confirm bar → `contracts.confirmExtraction`), Opportunities (T-1 scoped), Playbook (read-only rule list, link to S-12).

### S-6 Contracts `/contracts`
- Grid of contract cards: vendor, file name, status badge (`parsing` spinner / `parsed` / `needs review` amber / `failed` red), ACV, end date, auto-renew badge, notice window, renewal countdown pill. Card click → side sheet with full extraction + raw text tab. **Upload contract** button (M-5).

### S-11 Savings `/savings` (linked from Dashboard KPI)
- **Table T-5:** Vendor, Agreed terms, Baseline/yr, Projected/yr, Verified/yr, Variance %, Status badge (`projected` amber / `verified` emerald / `discrepancy` red), verifying invoice refs. Unverifiable rows show "set expected…" inline action (admin) opening a small numeric dialog.

### S-12 Playbooks `/playbooks` & detail `/playbooks/[id]`
- List: scope badge (vendor/category), name, version chip "v4", rule count, calibration value, last updated.
- Detail: rule list grouped by kind; each rule: text, confidence meter, provenance links (negotiation ids → S-10), active switch (approver+, → `playbooks.editRule`); **Version history** side panel: versions with changeSummary + author; selecting two versions renders the diff (added emerald / modified amber with before→after / retired red strikethrough); **Revert to vN** button (M-9 confirm).

### S-13 Activity `/activity`
- Full event feed: virtualized list; each row: actor icon (bot/user/clock/webhook), summary sentence, relative time, scope chips (vendor, opportunity) linking out; filter bar (vendor, type prefix, actor kind); live — new events slide in at top.
- Secondary tab **Agent runs** (observability): table of agentRuns — agent, trigger, status badge, attempt, model, tokens (prompt/completion), latency, error (expandable), scope links.

### S-14 Settings `/settings`
- Tabs: **Policies** (numeric inputs with descriptions for every PRD §1.8 key; save per-field on blur, admin only), **Organization** (orgName, headcount, industry, email tone select, signature block textarea), **Data Sources** (CSV upload dropzones for invoices/usage with per-file result panel incl. rejected-row list; contract upload; imports history table), **Users** (list with role select, admin only), **Demo** (visible when demoMode: Reset demo data button — double confirm).

## 10.3 Charts (complete list)

1. **SavingsChart** (S-1): stacked-to-grouped bar, monthly, two series: Verified (emerald solid), Projected (emerald 30% + dashed border); Y = USD compact notation; tooltip shows both + total; legend toggles series.
2. **SpendTrendChart** (S-4): line, per-invoice amounts over time, dots on data points, reference line at contract-implied monthly rate when known.
3. **UtilizationBar** (inline component, T-4/S-4): horizontal bar active/total seats, color: ≥80% zinc, 50–79% amber, <50% red; label "93/150".

## 10.4 States, loading, errors

- Every screen defines: **loading** = skeletons matching final layout (never spinners except contract `parsing` badge); **empty** = icon + one sentence + one CTA; **error** (mutation) per 09-API §9.5. Tables paginate client-side at 50 rows (data volumes are small); Activity uses cursor pagination.

## 10.5 Modals (complete list)

| ID | Trigger | Content & actions |
|---|---|---|
| M-2 | Approve (S-7/S-8) | Summary of action + economics; if edited: collapsible diff view; checkbox appears only for `accept_offer`: "I understand this accepts binding commercial terms" (required); buttons Cancel / Confirm approve |
| M-3 | Reject (S-8) | Reason radio group (codes per 08-DATABASE approvals) + textarea (required when `other`); optional "suppress re-detection for 180 days" checkbox (pre-checked for `keep_both`); Cancel / Reject |
| M-4 | Close negotiation (S-9/S-10) | Outcome radio (`no_response`/`cancelled`) + note; warns Learning will record it; Cancel / Close |
| M-5 | Upload contract (S-6) / paste-text fallback (parse_failed card) | Dropzone (PDF/txt) + vendor combobox + name hint; fallback mode: big textarea "Paste contract text"; Cancel / Upload |
| M-6 | Pause toggle (topbar) | On pausing: "Blocks all outbound email immediately. In-flight approvals remain open." / On resuming: "Blocked sends will be re-scheduled." Cancel / Confirm |
| M-7 | Merge vendor (S-3, admin) | Source vendor fixed; target combobox; preview counts of records to repoint; irreversible warning; Cancel / Merge |
| M-8 | Edit vendor contact (S-3/S-4) | contactName, contactEmail inputs (email validated); note "changing email resets bounce status"; Cancel / Save |
| M-9 | Revert playbook (S-12) | Shows diff current→target version; Cancel / Revert |
| M-10 | Reset demo (S-14) | Type "RESET" to enable confirm; Cancel / Reset |

## 10.6 Custom components (beyond shadcn)

`LoopRing` (S-1 spec above), `StatusBadge` (single mapping table status→color/label, shared everywhere), `StageStepper` (S-5), `EmailPreview` (mono block with subject line + rendered plain-text body, "copy" action), `EvaluationCard` (S-10), `OfferComparisonTable` (S-8), `ConfidenceMeter` (5 dots), `TargetRangeBar` (walk-away→target gradient with marker for current offer), `MoneyText` (formats USD compact/full, tabular-nums), `ActorIcon`, `DiffView` (unified, add/remove coloring).

## 10.7 Keyboard & interaction details

- `⌘K` command palette (shadcn command): jump to vendor/opportunity/negotiation by name.
- In S-8: `⌘Enter` = approve (opens M-2), `Esc` closes modals.
- Approval quick-approve from S-7 skips S-8 but still passes through M-2.
- All destructive/irreversible confirms are modals, never toasts; all successes are toasts, never modals.
- Optimistic UI only on: pause switches, notification read, rule active toggle. Everything else waits for the mutation (loop correctness > snappiness).
