# Skyline HQ — Engine 2 (B2B AI Sales & Order-Prep System)

Zero-dependency Node.js (`>=20`, ESM) sales operations engine isolated from live `SkylineApp-frontend.`.

- **4 AI Agents (`draft_only` / `HUMAN_APPROVAL`):**
  1. `agents/01_prospectingAgent.js` — ICP scoring (5 segments, `2–30` staff, US/UK/CA/AU, Founders/Owners first), source URL check, global suppression gate before intake, `100`-agency Phase 1 cap.
  2. `agents/02_conversationAgent.js` — approved **"The Skyline HQ Team"** email template, honest AI answer when asked (`"Are you an AI?"`), permanent `"No thanks"` opt-out, GDPR/legal escalation. Reaching 50 reviewed conversations does **not** automatically unlock auto-send.
  3. `agents/03_salesAgent.js` — locked pricing catalogue only (`$0` / `$299` / `$499` / `$1,500` / `$3,500/mo` / `$10,000/mo`), refuses discounts, escalates custom/private requests & deals `> $1,500`, requires explicit customer acceptance (`deal_agreed`, never `paid`).
  4. `agents/04_orderPrepAgent.js` — Engine 1 feasibility check, sequential `ORD-###` / `INV-###`, country-matched payment rail label (zero bank numbers stored in code), clean Human Notification Card.
- **2 Human Operational Gates:**
  - `human/paymentGate.js` — **Human #1**: manual settled Grey USD/GBP balance verification (rejects screenshots, amount mismatches, duplicate txn IDs). Ready for Phase 2 via `human/paymentWebhook.js` (`ENABLE_PAYMENT_WEBHOOK=true` + `PAYSTACK_SECRET_KEY` HMAC-SHA512).
  - `human/engine1Bridge.js` + standalone `human/qualityGate.mjs` — **Human #2**: blocked until `payment_verified` (except `$0` free sample), generates clean CSV + Rejection Ledger JSON, QA approve → `delivered` → `closed`.
- **11-Tab Control Center:** `dashboard/server.js` + `dashboard/index.html` (Basic Auth password required; zero external CDN dependencies).

## Quick Start (`$0.00` Mock Mode)

```bash
# 1. Run all automated tests (M1 + Slice A + Slice B + Slice C)
npm test

# 2. Launch the 11-tab Control Center Dashboard
DASHBOARD_PASSWORD="your-strong-password" AI_MODE=mock npm start
# Open http://localhost:4321 (any username + your password)
```

## Security Locks
- **Never commit** `.env`, `data/`, API keys, GitHub tokens, or Grey account/routing details.
- **Hard daily API cap:** `$2.00/day` enforced inside `core/auditLog.js` + `agents/llmClient.js`.
- **Role separation:** AI roles cannot call `verify_payment`, `refund`, `release_research_order`, or modify `config/pricing.catalog.json`.
- **Phase 2 live AI (`~$10–$15`):** On Node 22+, install `@openai/agents` + `zod`, set `AI_MODE=live` and `OPENAI_API_KEY` via host env vars (do not use shut-down `gpt-5`/`gpt-5-mini`; default models are `gpt-6-luna` / `gpt-5.4-mini`).
