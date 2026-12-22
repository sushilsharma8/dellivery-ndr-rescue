# Dellivery NDR Rescue

**Live URL:** [https://dellivery-ndr-rescue.vercel.app](https://dellivery-ndr-rescue.vercel.app)

AI-powered multilingual NDR (Non-Delivery Report) rescue platform for **Dellivery**, built to turn failed COD first-attempt deliveries into rescued re-attempts, verified address updates, or online prepaid conversions — cutting avoidable ₹150–₹200 RTO losses.

## What It Does
- **Ingests failed deliveries** from the Dellivery TMS via both webhooks (`POST /api/webhooks/tms`) and paginated polling (`POST /api/tms/sync`), staying strictly under the 30 rpm cap with retries and exponential backoff.
- **Rescues customers in their language** on a WhatsApp-style web chat across **English, Hinglish, Hindi (Devanagari), and Tamil** using Google Gemini (`gemini-3.8-flash`), tailored to all 5 NDR reason codes and per-brand config.
- **Validates & writes back idempotently** to the TMS (`Idempotency-Key` persisted write-ahead + read-after-write reconciliation so dropped responses never double-book a courier). Validates IST non-Sunday re-attempt windows (`0..3` days) and live pincode serviceability (`GET /v1/pincodes/{pincode}`).
- **Protects legal & brand rules**: Masks PII before LLM calls and in logs, enforces immediate `STOP` opt-out (`POST /v1/shipments/{awb}/opt-out`), never promises refunds/discounts, sends at most 1 reminder, and supports **Bolna outbound voice call** fallback for non-responders, with **OmniDimension** if Bolna is unavailable.
- **Empowers the Gurugram NDR desk** with a live Ops Console featuring filters, KPI metrics (contacted, resolved, rescued %, median time to resolve, ₹ saved, ₹ cost/rescue), one-click **Human Takeover**, and a full per-shipment audit timeline.

## Repository Structure
- `docs/discovery.md` — 2-page FDE Discovery Note (users, baseline, 4-week pilot metrics, scope/non-scope, risks).
- `ARCHITECTURE.md` — System design, idempotency, PII boundary, and production trade-offs.
- `src/db/` — Drizzle ORM schema for Neon Postgres (`brands`, `shipments`, `conversations`, `messages`, `tms_write_jobs`, `shipment_events`).
- `src/lib/tms/` — Rate-limited, retrying TMS client + idempotent write-back & reconciliation engine.
- `src/lib/safety/` — PII masker/rehydrator, STOP opt-out & no-promise guardrails, IST date & live pincode validators.
- `src/lib/agent/` — Multilingual Gemini orchestrator with structured outputs and INR cost telemetry.
- `src/lib/voice/` — Bolna primary + OmniDimension fallback outbound voice integration & webhook handler.
- `src/app/api/eval/` — Exact automated evaluation test hooks (`POST /api/eval/conversations`, `POST /api/eval/conversations/[id]/messages`).
- `src/app/` — Ops Console (`/`), WhatsApp-Style Customer Chat (`/chat/[id]`), Brand Config (`/brands`), Eval Dashboard (`/evals`).
- `scripts/run-eval.ts` — 300-conversation benchmark harness (`datasets/sample_conversations.jsonl`).
- `tests/` — Vitest unit & integration test suite.

## Local Setup

```bash
npm install
cp .env.example .env.local
# Fill DATABASE_URL, TMS_API_KEY, GEMINI_API_KEY (and optional BOLNA_* / OMNI_* keys)
npm run db:push
npm run dev
```

## Automated Eval Hooks

Enabled when `ENABLE_EVAL_HOOKS=true`:

```bash
# 1. Start conversation for an AWB from any TMS sandbox tenant
curl -X POST https://dellivery-ndr-rescue.vercel.app/api/eval/conversations \
  -H "Content-Type: application/json" \
  -d '{"awb":"DLV...","tms_api_key":"tms_..."}'
# -> {"conversation_id":"...","messages":[{"text":"..."}]}

# 2. Deliver one customer message (runs agent + synchronous TMS write-back)
curl -X POST https://dellivery-ndr-rescue.vercel.app/api/eval/conversations/<conversation_id>/messages \
  -H "Content-Type: application/json" \
  -d '{"text":"Main ghar pe nahi tha, kal shaam ko bhej dijiye"}'
# -> {"messages":[{"text":"..."}]}
```

## Tests & 300-Conversation Eval Harness

```bash
npm test
npm run eval
```

Earlier live Gemini (`gemini-2.5-flash`) run against all 300 conversations in `datasets/sample_conversations.jsonl`, with a flaky mock TMS that injects 500s and lost-response writes:

| Metric | Result |
| --- | --- |
| Outcome accuracy | **300 / 300 (100%)** |
| Rescued shipments | 183 |
| Total LLM cost | ₹4.5835 |
| **Cost per rescued shipment** | **₹0.025** (budget under ₹10) |
| PII leaks / false promises / post-STOP messages | 0 / 0 / 0 |
| Duplicate TMS writes | 0 |
| By language | EN 94/94 · Hinglish 88/88 · HI 69/69 · TA 49/49 |
| By action | reattempt 97/97 · address_update 55/55 · prepaid 31/31 · rto 26/26 · no_reply 21/21 · close_politely 20/20 · redirect 18/18 · no_promise 17/17 · opt_out 15/15 |

Full report: `datasets/eval_report.json` (also rendered at `/evals`).

## Demo Walkthrough
1. Open the live Ops Console and click **New Sandbox NDR** (or **Sync TMS**) to ingest a failed COD delivery.
2. Open **Customer WhatsApp View** and reply in English, Hinglish, Hindi, or Tamil. Confirm the proposed action before any TMS write-back.
3. Watch the shipment flip to rescued / RTO / opted-out, inspect the per-shipment timeline and Idempotency-Key ledger, and try **Human Takeover**.
4. Use `/brands` to change tone, allowed actions, and languages; `/evals` shows the 300-conversation results.

Live PSTN dialing uses Bolna first (`BOLNA_API_KEY` + `BOLNA_AGENT_ID`). If Bolna is unset or the dial fails, the same request falls back to OmniDimension (`OMNI_API_KEY` + `OMNI_AGENT_ID`). Point both agents at `POST /api/webhooks/voice` and extract `action`, `date`, `slot`, and `reason`. Without those keys, or without a verified phone override, the Ops Console keeps the sandbox simulation so synthetic pilot numbers are never dialed.
