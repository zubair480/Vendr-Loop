# Vendr Loop — Specification Package

Vendr Loop is an autonomous procurement employee: it observes SaaS spend, finds savings, plans negotiations, gets approval, executes them over email, verifies the savings, and learns vendor-specific playbooks — continuously.

This package is the complete, implementation-ready design. Backend and frontend engineers build from these documents independently; if a question isn't answered here, it is a spec bug — file it against this package, do not invent behavior.

## Documents

| # | File | Contents |
|---|------|----------|
| 1 | [01-PRD.md](01-PRD.md) | Product Requirements Document — goals, scope, personas, functional requirements, non-goals, success metrics |
| 2 | [02-ARCHITECTURE.md](02-ARCHITECTURE.md) | System architecture — components, stack mapping, runtime topology, security, demo mode |
| 3 | [03-USER-JOURNEYS.md](03-USER-JOURNEYS.md) | End-to-end user journeys with per-step screen/state references |
| 4 | [04-ERD.md](04-ERD.md) | Entity Relationship Diagram + entity glossary |
| 5 | [05-EVENT-FLOW.md](05-EVENT-FLOW.md) | Canonical event catalog, producers/consumers, sequence diagrams |
| 6 | [06-WORKFLOW.md](06-WORKFLOW.md) | The autonomous loop as a state machine — states, transitions, guards, timers |
| 7 | [07-AGENTS.md](07-AGENTS.md) | Specifications for all 9 agents: objective, I/O, full prompts, tools, failure modes, retries, approval requirements |
| 8 | [08-DATABASE.md](08-DATABASE.md) | Convex schema — every table, every field, every index |
| 9 | [09-API-CONTRACT.md](09-API-CONTRACT.md) | Every Convex query/mutation/action and HTTP endpoint, with full request/response shapes |
| 10 | [10-UI-REQUIREMENTS.md](10-UI-REQUIREMENTS.md) | Every screen, component, modal, table, chart, and interaction |
| 11 | [11-DEMO-SCRIPT.md](11-DEMO-SCRIPT.md) | Timed 5-minute investor/hackathon demo script with seeded data and fallbacks |

## Stack (fixed — do not substitute)

- **Next.js 15** (App Router) — web application
- **Convex** — database, real-time sync, scheduled functions, agent orchestration
- **AkashML** — LLM inference (OpenAI-compatible API) for all agents
- **Resend** — transactional email (approvals, notifications) + outbound negotiation delivery
- **Zero.xyz** — negotiation inbox: two-way vendor email threads surfaced in-app
- **Pomerium** — identity-aware proxy in front of the app; supplies verified user identity via signed JWT
- **Tailwind CSS + shadcn/ui** — UI system

## Reading order for engineers

- **Backend:** 02 → 06 → 05 → 08 → 07 → 09
- **Frontend:** 01 → 03 → 10 → 09
- **Everyone before demo day:** 11
