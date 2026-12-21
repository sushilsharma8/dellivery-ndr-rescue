# Architecture — Dellivery NDR Rescue

## Overview
Event-driven rescue flow: TMS NDR events -> orchestrator -> WhatsApp-style chat agent -> TMS write-back -> ops console.

```mermaid
flowchart LR
  TMS[TMS Sandbox API\nNDR feed + shipment + write endpoints] -->|poll / webhook| ORCH[Orchestrator]
  ORCH -->|create conversation + first message| CHAT[WhatsApp-style web chat\n+ eval hooks]
  CUST[Customer] <--> CHAT
  CHAT --> AGENT[Conversation Agent\nlanguage detect + policy + state machine]
  AGENT -->|structured outcome confirmed| TMSW[TMS Client\nretry+backoff+rate limit+idempotency]
  TMSW -->|reattempt/address/prepaid/RTO/optout| TMS
  AGENT --> TL[Timeline + Store]
  TMSW --> TL
  TL --> OPS[Ops Console\nlist/filters/takeover/metrics]
  OPS -->|human takeover message| CHAT
```

## Components
- **`src/lib/tms.ts` (TMS client):** wraps TMS sandbox. Rate limit (<=30/min, min interval 2100ms, shared per key in-process), retries with exponential backoff on 500/429/network, pagination (`page/per_page=50`, `next_page`), idempotency via `Idempotency-Key` header and local idempotency cache (protects against "lost response to a write that succeeded").
- **`src/lib/orchestrator.ts`:** starts conversation per AWB (from TMS fetch or local pilot-pack fallback), owns state machine, confirmation gate, write-back execution, reminder/escalation.
- **`src/lib/agent.ts`:** language detection (en/hi/hinglish/ta), reason-specific prompts, slot/address/pincode extraction, policy guards (no refund/discount, STOP, abuse).
- **`src/lib/llm.ts`:** optional Gemini (`gemini-3.5-flash-lite`) intent fallback via `generateContent` with `x-goog-api-key`. Receives only PII-masked text, times out at 6s, and never skips the confirmation gate or triggers writes directly.
- **`src/lib/store.ts`:** JSON store locally; on Vercel, a private Vercel Blob object is the shared source of truth (hydrate per request, flush after writes) so eval turns survive cold starts across instances. Stores conversations, messages, events, timeline, opt-outs, idempotency keys. Masks PII in timeline/log fields.
- **`src/app/api/eval/*`:** required eval hooks (exact paths) that start conversation and deliver customer messages, returning agent replies after action.
- **`src/app/ops`:** ops console (filters, conversation view, human takeover, metrics).
- **`src/app/chat/[awb]`:** WhatsApp-style customer chat demo.

## Data model
```mermaid
erDiagram
  NDR_EVENT ||--o| CONVERSATION : starts
  CONVERSATION ||--o{ MESSAGE : has
  CONVERSATION ||--o{ TIMELINE_EVENT : produces
  CONVERSATION {
    string id PK
    string awb
    string reason_code
    string language
    string status
    string outcome
    json outcome_details
    bool reminder_sent
    bool human_takeover
  }
  MESSAGE {
    string id PK
    string conversation_id FK
    string role "agent|customer|system"
    string text
    datetime at
  }
  TIMELINE_EVENT {
    string id PK
    string awb
    string conversation_id
    string type
    string detail
    datetime at
  }
  NDR_EVENT {
    string ndr_id
    string awb
    string reason_code
    json customer_masked
    json address
  }
```

## Key flows
### Reschedule
1. Agent detects unreachable/future-delivery intent, extracts slot+day (today/tomorrow/day after; no Sundays).
2. Agent confirms.
3. On "yes", calls `POST /v1/shipments/{awb}/reattempt` with Idempotency-Key.
4. Records timeline `tms_writeback` + `resolved`.

### Address update
1. Extracts line1, landmark, 6-digit pincode.
2. Validates pincode via `GET /v1/pincodes/{pincode}` before write-back.
3. Confirms, then `POST /v1/shipments/{awb}/address` (idempotent).
4. If pincode not serviceable, asks for correct pincode.

### COD not ready
1. Offers prepaid/UPI switch (no discounts).
2. Confirms, then `POST /v1/shipments/{awb}/payment-mode` with `{"mode":"prepaid"}`.

### Refusal / RTO
1. Confirms intent (handles "never ordered" politely).
2. `POST /v1/shipments/{awb}/rto`.

### STOP / abuse / no reply
- STOP: opt-out endpoint called, conversation closed, no further messages.
- Abuse: polite response, options + STOP; no escalation of tone.
- No reply: one reminder, then escalate to ops (handoff).

## Safety & compliance
- PII masked in timeline/logs (`maskPii`, masked phone). No customer phone/address sent to LLM prompts.
- No refunds/discounts/free-delivery promises (policy guard).
- STOP opt-out enforced.
- Human takeover disables auto-agent replies.

## Trade-offs
- **Rule-based extraction over full LLM dependency:** deterministic for eval outcomes and works without keys; LLM can be added for free-form phrasing (pluggable env). Chose reliability under 5-day deadline.
- **JSON + Vercel Blob over Postgres:** zero-setup local/demo with a single shared blob in production; sufficient for sequential eval turns and the ops console, swappable to Postgres for concurrent multi-agent writes.
- **Web chat over real WhatsApp:** meets "WhatsApp-style chat" requirement and is demoable; same orchestrator can back Twilio/Telegram adapter.
- **Conservative confirmation gate:** every write-back requires explicit confirmation to avoid wrong updates.

## What I'd do next
- Add real WhatsApp Business/Telegram adapter with template compliance.
- Add LLM intent layer (guardrailed) + eval harness scoring on 300 conversations.
- Move store to Postgres + job queue for reminders/SLA.
- Add auth/RBAC for ops console and per-brand config UI.
