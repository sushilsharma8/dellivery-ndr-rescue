# Dellivery NDR Rescue (India AI Open — Round 2, FDE Build)

WhatsApp-style AI agent that reaches customers after a failed delivery, collects a fix in their language (EN/HI/Hinglish/Tamil), confirms it, and writes the outcome back to the Dellivery TMS. Includes an ops console with timeline and human takeover.

## What it does (3 lines)
- Detects NDR shipments (TMS poll/eval hook), starts a WhatsApp-style chat, and resolves the issue in the customer’s language (reschedule, address fix + pincode check, prepaid switch, or RTO).
- Confirms the outcome, then writes it back to the TMS idempotently (retries/backoff/rate-limit safe) and logs a per-shipment timeline.
- Gives ops a live console to filter conversations, view transcripts/timelines, take over manually, and track contacted/resolved/rescued metrics.

## Setup
```bash
npm install
cp .env.example .env.local
# set TMS_API_KEY (or pass via eval/demo)
npm run dev
```
Open http://localhost:3000

## Environment (.env.example)
- `TMS_BASE_URL` — TMS sandbox (default: https://d2fx6o52qv8n2b.cloudfront.net)
- `TMS_API_KEY` — sandbox key (create via `POST /v1/sandbox/tenants`)
- `EVAL_MODE=true` — enables eval behavior
- `GEMINI_API_KEY` — optional Google AI Studio key (enables PII-masked Gemini fallback for messy messages; agent works rule-based without it)
- `GEMINI_MODEL` — optional (default: `gemini-3.5-flash-lite`)
- `BLOB_READ_WRITE_TOKEN` — optional locally; on Vercel it backs the shared conversation/timeline store so eval turns survive cold starts

## Test logins
- No login required for pilot demo. Ops console: `/ops`. Demo chat: `/demo`.

## Feature status
| Feature | Status |
|---|---|
| M1 Discovery note (`docs/discovery.md`) | ✅ |
| M2 TMS integration (retry/backoff/rate limit/pagination/idempotent write-backs) | ✅ |
| M3 Conversation agent (reason-aware, multilingual, structured outcome, confirm, 1 reminder, polite close) | ✅ |
| M4 Write-back + per-shipment timeline | ✅ |
| M5 Ops console (filters, conversation view, human takeover, metrics) | ✅ |
| M6 Safety (PII masked, no refund/discount promises, STOP opt-out) | ✅ |
| G1 Eval harness (300 sample conversations) | 🔶 next |
| G2 Brand config (tone/actions/languages) | 🔶 next |
| Bonus: outbound voice call | ⬜ |
| Bonus: pincode serviceability check | ✅ (TMS pincode endpoint) |
| Bonus: Tamil/Hindi script replies | ✅ |

## Required eval endpoints (kept exact)
- `POST /api/eval/conversations` body `{"awb","tms_api_key"}` -> `{"conversation_id","messages":[{"text"}]}`
- `POST /api/eval/conversations/{id}/messages` body `{"text"}` -> `{"messages":[{"text"}]}`

## AI usage log
- Used AI coding assistant (OpenCode/Big Pickle) to scaffold Next.js app, draft discovery/architecture docs, and generate initial agent copy/state-machine code.
- Human decisions: scope, TMS safety rules (idempotency/rate limit), confirmation-before-write policy, no-refund/STOP guardrails, and submission checklist.
- All generated code reviewed and adjusted for the exact eval contract and pilot constraints.

## Docs
- `docs/discovery.md` — discovery note
- `ARCHITECTURE.md` — architecture, data model, trade-offs
- `PLAN.md` — build plan/checklist
