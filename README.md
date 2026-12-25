# Skyline Engine 2 — Control Center

Human-controlled, AI-operated business acquisition and managed research system for Skyline HQ.

One central record per prospect moves through thirteen stages:

```
New Prospect → Contact Approved → Contacted → Responded → Qualified → Negotiating → Deal Agreed
→ Awaiting Payment → Payment Verified → Research Processing → Quality Review → Delivered → Closed
```

Side statuses: `Declined`, `Opted Out`, `Disputed`, `Cancelled`.

**Humans do two jobs only:** (1) payment processing + verification, (2) research quality control + delivery.
AI agents find prospects, communicate, present Skyline, and agree standard deals inside locked rules.
Agents have **no code path** to mark paid, release research, approve quality, or mark delivered.

---

## 1. Quick start — mock mode ($0, deterministic)

Requirements: Node.js >= 22 (ESM). pnpm is used by the scaffold.

```bash
pnpm install
pnpm dev            # http://localhost:3000
```

1. Open the app. With no `DASHBOARD_PASSWORD` set and mode `mock`, the login screen lets you **create a local dashboard password** (stored only as a scrypt hash in `data/db.json`). Set `DASHBOARD_PASSWORD` in `.env` to override it; in live mode a missing password blocks login.
2. You land on **Overview**. Open **Mock Lab** and press **Seed mock prospects** (8 fictional agencies in US, UK, CA, AU, fake `.example` domains, assumptions labelled).
3. Press **Reviewer path** steps in order:
   1. Seed (Mock Lab) → 2. Approve the first outreach (Approvals) → 3. Simulate a reply: *Qualified interest* (Mock Lab) → 4. Approve the Sales quote (Approvals), then **Customer accepts quote** (Mock Lab) → 5. **Mark Paid Verified** (Payments, human Payment Coordinator) → 6. **Complete mock Engine 1 job** (Mock Lab or Research Orders) → **Quality Review** checklist + approve → 7. **Mark Delivered** (Deliveries, human Delivery Coordinator), approve the thank-you follow-up, **Close record**.
4. Watch the record the whole way on its **Deal Card** (full identity, requirement, messages, deal, order card, Grey instructions draft, payment, research, quality, delivery, timeline).

Nothing leaves your machine in mock mode: the brain is deterministic, email is simulated, Engine 1 is the local mock bridge.

### Run the test suite

```bash
pnpm test
# or: node --import tsx --test tests/*.test.ts
```

34 tests cover every line of §7 of the approved spec (see `tests/`). Highlights:

| File | Proves |
| --- | --- |
| `pricing.test.ts` | exact locked prices only; pricing frozen/read-only; no price change action |
| `approval-mode-a.test.ts` | Mode A holds every draft until human approval; duplicate/rejected sends blocked; Mode B gate |
| `optout.test.ts` | suppression checked before create AND before send; opt-out/hostile → permanent suppression, **zero sends**, drafts superseded, escalation |
| `refusal.test.ts` | discount, custom-scope, private-contact demands and non-catalogue acceptance price refused + escalated; standard package quoted, nothing granted |
| `ai-identity.test.ts` | "Are you a human or a bot?" → honest AI-operated answer signed Skyline HQ Team |
| `footer.test.ts` | exact STOP footer last in every outreach/sales draft; first cold email plain text, no links; all four country tones |
| `stop-controls.test.ts` | Pause All, per-agent pause, Take Over, Mode C each provably stop sending |
| `dryrun.test.ts` | simulated outreach + FAQ sends, opt-out never sent, qualified interest held for Sales |
| `deal-flow.test.ts` | New → Deal Agreed → AI stops → human Mark Paid Verified → Engine 1 bridge → quality → human Mark Delivered → closed; agents rejected at paid/delivered; wrong amount / wrong recipient / duplicate / unpaid Engine 1 all blocked |
| `caps.test.ts` | paid $2/day, free daily requests, per-inbox 5/day all block at the limit BEFORE the call and auto-pause |
| `secrets.test.ts` | `.env.example` blanks, `.env` git-ignored, no keys in code, DB, audit, alerts or snapshot; snapshot exposes PRESENT/MISSING only |
| `permissions.test.ts` | permission matrix rows; audit hash chain + tamper detection; every LLM call logged |

---

## 2. Modes & activation stages

`APP_MODE` selects the stage:

| Stage | `APP_MODE` | Brain | Email | Inbox | Notes |
| --- | --- | --- | --- | --- | --- |
| **Mock** | `mock` (default) | deterministic, $0 | simulated | manual + Mock Lab | owner drives from Mock Lab |
| **Dry-run** | `dryrun` | deterministic, zero network | simulated | manual / file | automatic logic runs via `/api/tick` heartbeat or worker; reads `data/prospect-sources.json` |
| **Supervised live (Mode A)** | `live` | provider from `LLM_*` (falls back safely) | `manual` by default, `dryrun`, or `smtp` | `manual` / `file` / `imap` | approval mode A, cap starts 5/day, approve every message |
| **Automatic low-risk (Mode B)** | `live` | live | `smtp` | `imap` / `file` | needs owner reviewed-count threshold, AUTO_SEND/AUTO_REPLY on, inside caps |
| **Phase 2 scale** | — | — | — | — | slots only, blank & disabled (Smartlead, Paystack, verifier, production host, MongoDB) |

Approval modes (Settings):
- **A** — team prepares drafts; owner approves every message/quote before send.
- **B** — only after the owner saves a reviewed-count threshold (≥1) and the human-approved count reaches it: low-risk first outreach (AUTO_SEND_ENABLED) and simple FAQ / identity replies (AUTO_REPLY_ENABLED) may auto-send inside caps. Quotes, sales replies, refusals, follow-ups, escalations and hostile/opt-out always stay human.
- **C** — paused. Nothing sends; agents do not run.

**Stop rules (all honoured instantly at send time):** Pause All, per-agent pause, Take Over, Mode C, suppression re-check, record-state check, duplicate check, approval-mode check, per-inbox daily send cap. Auto-pause on: bounce-rate breach, complaint, daily send cap, paid spend cap, free request cap. Humans only: payment verification, delivery release, discounts, hostile/legal replies, price changes.

---

## 3. Plug slots (owner provides — everything ships blank / OFF)

Copy `.env.example` to `.env` and fill what you own. Never commit `.env`. Keys are shown in the console as **PRESENT / MISSING only**.

| Slot | Env vars | Purpose |
| --- | --- | --- |
| Core | `APP_MODE`, `DASHBOARD_PORT`, `DATA_DIR` | mode, port, JSON store location |
| Dashboard password | `DASHBOARD_PASSWORD` | owner login (blank → local first-run hash in mock/dry-run; live blocks) |
| Brain | `LLM_PROVIDER`, `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL_FAST`, `LLM_MODEL_SALES`, `OPENAI_API_KEY` | `groq` (default model `openai/gpt-oss-120b`, free), `openrouter` (`openrouter/free`), `ollama`, or `openai` (paid; needs an explicit `LLM_MODEL_FAST`). Live calls use the **OpenAI Agents SDK** (`@openai/agents`, `OpenAIChatCompletionsModel`) against the OpenAI-compatible endpoint. Mock/dry-run always use the deterministic brain. |
| Budgets | `LLM_PAID_DAILY_CAP_USD`, `LLM_PAID_EST_COST_PER_CALL_USD`, `LLM_FREE_DAILY_REQUEST_CAP`, `PER_INBOX_DAILY_SEND_CAP`, `BOUNCE_RATE_AUTO_PAUSE` | defaults $2.00/day, $0.02 est/call, 100 req/day, 5 sends/inbox/day, 5% |
| SMTP | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM_NAME`, `SMTP_FROM_ADDRESS` | secondary mailbox only; sending from `skylinehq.app` or off the secondary domain is blocked in code |
| IMAP | `IMAP_HOST`, `IMAP_PORT`, `IMAP_USER`, `IMAP_PASS` | polls unseen replies on the secondary mailbox |
| Inbox | `INBOX_MODE`, `INBOX_FILE_PATH` | `manual` / `file` (JSON export) / `imap`; `smartlead` is a disabled Phase 2 slot |
| Transport | `EMAIL_TRANSPORT` | `manual` (hold for human), `dryrun` (simulate), `smtp` (live, secondary only). Mock/dry-run force simulated. |
| Domain / owner | `SECONDARY_DOMAIN`, `OWNER_ALERT_EMAIL`, `SUPPORT_FROM_ADDRESS`, `GREY_ACCOUNT_DETAILS` | sender domain guard, owner alerts, Grey instructions draft details |
| Engine 1 | `ENGINE1_OUTPUT_DIR` | blank → local mock bridge; set → file bridge |
| Storage | `DB_ADAPTER`, `MONGODB_URI`, `DATA_DIR` | `json` now; `mongodb` adapter slot (Phase 2) |
| Phase 2 (blank/disabled) | `SMARTLEAD_API_KEY`, `SMARTLEAD_WEBHOOK_ENABLED`, `PAYSTACK_SECRET_KEY`, `PAYSTACK_WEBHOOK_ENABLED`, `EMAIL_VERIFIER_KEY`, `PRODUCTION_HOST` | slots only. Webhook routes return 501 while disabled; if Paystack is ever enabled it only raises an alert and **never** unlocks research. |

Live-services note: `AUTH_SECRET` is optional for signing the session cookie; if absent a random secret is generated in `data/.session-secret` (git-ignored, mode 600).

---

## 4. Engine 1 bridge

Engine 2 does **not** contain a research engine. After a human marks payment verified, `system:engine1` writes the approved order to a folder and polls for results.

- **Hand-off**: `<ENGINE1_OUTPUT_DIR>/inbox/<jobId>.json` — job id, order/deal ids, customer, quantity, industry/target/location, required field ids + labels, deadline, expected output dir.
- **Result contract**: `<ENGINE1_OUTPUT_DIR>/out/<jobId>/result.json`
  ```json
  {
    "jobId": "JOB-0001",
    "status": "completed",
    "completedAt": "2026-01-01T10:00:00.000Z",
    "summary": { "companies": 50, "unavailableFields": 2, "rejectedCompanies": 3 },
    "files": [
      { "name": "report.pdf", "kind": "pdf" },
      { "name": "research.csv", "kind": "csv" },
      { "name": "rejections.csv", "kind": "rejections" }
    ]
  }
  ```
  Missing files are omitted from review; `status: "failed"` with `error` raises an alert. A human quality review follows, then human delivery.
- **Mock bridge** (`ENGINE1_OUTPUT_DIR` blank or `APP_MODE=mock`): writes jobs under `data/engine1-mock/` and generates clearly-marked MOCK `report.pdf`, `research.csv`, `rejections.csv` (unavailable values marked `UNAVAILABLE`, never fabricated) so the full flow can be exercised.

**Live prospecting sources**: dry-run/live prospecting reads `data/prospect-sources.json` (array of `{name, website, industry, country, contactEmail, contactRole?, description, researchNeed?, sourceUrls[], assumptions[]}`). No scraping provider is in the approved slots; this file is the source queue.

**Worker (24/7 host, Phase 2)**: `node --import tsx scripts/worker.ts` calls the same orchestration pass every 15s (`WORKER_INTERVAL_MS`). While the Control Center is open, dry-run/live also heartbeats `/api/tick` every 9s.

---

## 5. How it fits together

- `lib/engine/` — pure TypeScript domain (no Next imports), fully testable:
  - `pricing.ts` (frozen catalogue) · `kb.ts` (approved Knowledge Base) · `permissions.ts` (matrix) · `lifecycle.ts` (transitions)
  - `store.ts` (JSON adapter + MongoDB slot, atomic mutations) · `audit.ts` (hash-chained, redacted) · `suppression.ts` · `budget.ts` · `alerts.ts`
  - `brain.ts` (mock deterministic + live Agents SDK, budget check before call, output validation, fallback)
  - `agents/prospecting.ts`, `agents/conversation.ts`, `agents/sales.ts`, `agents/orderPrep.ts`
  - `approvals.ts` (Mode A/B/C, edit/reject, manual queue) · `comms.ts` (send guards + transport) · `inbox.ts` (manual/file/imap)
  - `engine1.ts` (bridge + mock engine) · `humanOps.ts` (payment, quality, delivery, side statuses) · `orchestrator.ts` · `actions.ts` · `snapshot.ts` · `report.ts`
- `app/api/*` — authenticated routes: `/api/state`, `/api/actions`, `/api/tick`, `/api/files/[recordId]/[name]`, `/api/auth/*`, disabled webhook slots.
- `app/(console)/*` — Control Center: Overview, Approvals, Prospects, Conversations, Pipeline, Agreed Deals, Payments, Research Orders, Quality Review, Deliveries, Deal Cards (+ detail), AI Activity & Audit, Suppression, Daily Report, Settings, Mock Lab.
- `tests/` — Node test runner suite (§7).

Security: password login (scrypt + signed HttpOnly cookie, rate-limited), all API routes require the session, secrets only in `.env`, audit redacts anything key-like, snapshot strips `passwordHash`, security headers in `next.config.mjs` (CSP report-only starter).

---

## 6. Handover note

**Built** — everything in §1–§8: single central record + lifecycle, permission matrix enforced in code, hash-chained audit, suppression (pre-create + pre-send), budgets/auto-pause, four agents, approval modes A/B/C + Pause All + per-agent pause + Take Over, manual/dry-run/SMTP transport and manual/file/IMAP inbox, human payment page (Grey draft, Mark Paid Verified), Engine 1 bridge + mock engine, quality review, delivery, daily report, owner alerts, full Control Center, `.env.example`, test suite, README.

**Tested** — `pnpm test`: 34/34 pass (mock + dry-run + live-provider cap guards). Type-check clean (`pnpm typecheck`). UI verified in the browser in mock mode.

**Remains for the owner** — plug the slots in §3: dashboard password, Groq key (or OpenRouter/Ollama/OpenAI), secondary domain + Zoho mailbox SMTP/IMAP app password, DNS, Grey account details, `ENGINE1_OUTPUT_DIR`, owner alert email, GitHub repo + Codespace, prospect source file for live prospecting. Then follow the activation stages in §2.

**Notes / gaps to settle with the owner**
- No existing Engine 1 code, Skyline prototype files, Knowledge Base or pricing catalogue were present in this workspace, so Engine 2 was built fresh with an explicit Engine 1 file-bridge contract (above). The Knowledge Base in `lib/engine/kb.ts` contains only facts from the approved document and locked catalogue — review it before live activation.
- Pricing and field support are enforced from the approved catalogue and `engine1Capabilities.ts` manifest (8 fields: company name, website, industry, location, description, public business contact, source URLs, date verified; Phase 1 countries US/UK/CA/AU). Adjust the manifest only if Engine 1 supports a different set.
- Live paths that need real credentials (Groq/OpenRouter/OpenAI calls, SMTP send, IMAP poll, real Engine 1 folder) are implemented but cannot be exercised without keys/mailboxes; they fail safe (deterministic fallback, alerts, no partial sends).
- Phase 1 payment is manual Grey; for the $0 Free Sample a human still presses **Confirm free sample** so every order passes the human payment gate.
- Phase 2 (Smartlead, Paystack, verifier, production host, MongoDB) is slots only — not activated, not built beyond the adapter/webhook stubs.
