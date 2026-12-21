# Architecture — Dellivery NDR Rescue

## 1. System Overview

Dellivery NDR Rescue is built as a single full-stack **Next.js (App Router, TypeScript)** application deployed on **Vercel** with **Neon Postgres** (via `@neondatabase/serverless` + Drizzle ORM), **Google Gemini (`gemini-3.8-flash`)** for multilingual conversational orchestration, and **Vapi** for outbound voice call fallback on non-responders.

Hosting UI, customer web chat, webhooks, TMS poller, and `/api/eval/*` hooks inside one deployment eliminates cross-service proxy latency, ensures consistent database state, and keeps the live submission URL self-contained.

```mermaid
flowchart TB
    subgraph External [External Systems]
        TMS["Dellivery TMS API (30 rpm, 5xx, Idempotency-Key)"]
        Gemini["Google Gemini API (gemini-3.8-flash)"]
        VapiAPI["Vapi Outbound Voice API"]
    end

    subgraph App [Next.js Full-Stack App on Vercel]
        Ingest["Ingestion Layer (/api/tms/sync, /api/webhooks/tms)"]
        EvalHooks["Eval Test Hooks (/api/eval/conversations)"]
        ChatAPI["Customer & Ops APIs (/api/conversations/*)"]
        VoiceAPI["Voice & Reminder Workers (/api/reminders/run, /api/voice/*)"]

        subgraph Core [Core Domain Engine]
            PII["PII Masker & Rehydrator (src/lib/safety/pii.ts)"]
            Guards["STOP Opt-Out & No-Promise Guardrails"]
            Valid["IST Date & Live Pincode Validators"]
            Orch["Multilingual Agent Orchestrator"]
            Writer["Idempotent TMS Write-Back Engine"]
            Client["Rate-Limited Retrying TMS Client"]
        end

        subgraph UI [Web Interfaces]
            OpsUI["Ops Console & Timeline (/)"]
            ChatUI["WhatsApp-Style Customer Chat (/chat/[id])"]
            BrandUI["Brand Config (/brands)"]
            EvalUI["Eval Harness Dashboard (/evals)"]
        end
    end

    DB[("Neon Postgres")]

    TMS <--> Client
    Ingest --> Client
    Ingest --> Orch
    EvalHooks --> Orch
    ChatAPI --> Orch
    VoiceAPI --> VapiAPI
    VapiAPI -->|"end-of-call webhook"| VoiceAPI
    VoiceAPI --> Writer

    Orch --> Guards
    Orch --> PII
    PII -->|"PII-free prompt"| Gemini
    Orch --> Valid
    Valid --> Client
    Orch --> Writer
    Writer --> Client

    Orch <--> DB
    Writer <--> DB
    OpsUI <--> ChatAPI
    ChatUI <--> ChatAPI
    BrandUI <--> DB
    EvalUI <--> DB
```

---

## 2. Key Architectural Decisions

### A. Idempotent Write-Back Under Lost Responses (`src/lib/tms/writeback.ts`)
The TMS sandbox intentionally simulates flaky 5xx errors and **dropped responses after a write already succeeded**. To guarantee zero double-booked re-attempts:
1. **Write-ahead job record:** Before any `POST /v1/shipments/{awb}/*` call, we compute a deterministic `Idempotency-Key` (`sha256(conversationId:actionType:canonicalPayload)`) and upsert a row in `tms_write_jobs` protected by unique indexes on both `(idempotency_key)` and `(conversation_id, action_type)`.
2. **Idempotent retries:** If a request fails with `5xx`, `429`, or network timeout/reset, every retry sends the **exact same `Idempotency-Key` header**. The TMS deduplicates on its side if the first attempt actually succeeded.
3. **Read-after-write reconciliation:** If retries are exhausted on an ambiguous failure (e.g., dropped TCP connection), the writer queries `GET /v1/shipments/{awb}` and inspects the shipment's live `status` / `next_attempt` / `timeline` to verify whether the mutation landed, marking the job `reconciled` instead of creating a duplicate write.
4. **Confirmation-before-write:** Actionable outcomes (`reattempt`, `address_update`, `prepaid`, `rto`) are stored in `conversations.pending_action` and confirmed back to the customer before executing the write-back (only `STOP` executes `/opt-out` immediately on turn 1).

### B. Rate Limiting & Pagination (`src/lib/tms/client.ts`)
- **Per-API-key sliding-window limiter:** Tracks request timestamps per `Authorization` key with a conservative ceiling of **28 requests per 60 seconds** (safety margin beneath the 30 rpm limit), plus explicit `Retry-After` sleep on `429`.
- **Per-conversation key isolation:** Eval hook conversations store their caller-supplied `tms_api_key` on the conversation record so concurrent eval tenants never interfere with the main pilot tenant's rate-limit bucket or data.
- **Reliable ingestion:** Webhooks (`POST /api/webhooks/tms`) provide low-latency wakeups while paginated polling (`GET /v1/ndr?status=open&page=N&per_page=50` until `next_page === null`) guarantees no NDR is ever missed when webhooks drop.

### C. Strict PII Redaction Boundary (`src/lib/safety/pii.ts`)
Legal forbids sending customer phone numbers or street addresses to third-party AI APIs or logs:
1. **Context stripping:** Customer phone numbers, full names, and original TMS street addresses are **never** included in Gemini system/user prompts. Only non-PII metadata (brand, reason code, city, item category, COD amount, attempt number) is passed.
2. **Inbound sanitization & local tokenization:** Before any customer turn reaches Gemini:
   - Indian mobile numbers (`(?:\+91[\s-]?)?[6-9]\d{9}`), emails, and long numeric IDs are permanently redacted (`[PHONE_REDACTED]`, `[EMAIL_REDACTED]`).
   - Street/unit identifiers in new address replies (e.g., `Flat 302`, `House 14`, `Plot 9`, `B-17`) are replaced with reversible placeholders (`[UNIT_0]`) so Gemini can still parse address structure (`line1`, `landmark`, `pincode`) without ever seeing raw house/flat numbers; placeholders are rehydrated locally in our backend before customer confirmation and TMS write-back.
3. **Log redaction:** `maskForLog()` scrubs phone numbers, emails, and street lines from all application logs and `shipment_events.payload`.

### D. Deterministic Guardrails & Validators (`src/lib/safety/`)
- **STOP opt-out:** Evaluated deterministically *before* the LLM runs. Matches standalone `STOP` (case-insensitive) and immediately writes `POST /v1/shipments/{awb}/opt-out`, sends one confirmation, and sets `opted_out = true`, which hard-blocks AI replies, reminders, human takeover replies, and Vapi calls.
- **IST Date & Non-Sunday Validation:** Resolves relative phrases across English, Hinglish, Hindi Devanagari, and Tamil (`today/aaj/आज/இன்று`, `tomorrow/kal/कल/நாளை`, `day after tomorrow/parso/परसों/நாளை மறுநாள்`) in `Asia/Kolkata`, enforces `0 <= offset <= 3` days, and rejects Sundays (prompting for a valid weekday/Saturday).
- **Live Pincode Serviceability Check:** Validates 6-digit Indian pincode format locally first (immediately rejecting 5-digit typos) and then calls `GET /v1/pincodes/{pincode}` to verify `valid && serviceable` before confirming any address update.
- **Post-LLM No-Promise Filter:** Scans every candidate reply across EN/Hinglish/HI/TA to ensure the agent never promises refunds, discounts, cashback, or free delivery.

### E. Outbound Voice Fallback via Vapi (`src/lib/voice/vapi.ts`)
- Non-responders receive **at most 1 chat reminder** (`reminder_count <= 1`).
- If still unanswered, the conversation escalates to `escalated_ops` and can trigger an outbound **Vapi** voice call (`POST https://api.vapi.ai/call`) with a multilingual assistant configured with the same masked context and no-promise constraints.
- Vapi's `end-of-call-report` webhook (`POST /api/webhooks/vapi`) records call status and transcript summary on the shipment timeline and executes an idempotent TMS write-back if the customer confirmed a slot/address/RTO on the call.
- Live calls use the saved Vapi assistant and phone number. When `VAPI_API_KEY` is absent or the shipment uses a synthetic sandbox number, the service runs a clean dry-run simulation so ops reviewers can inspect the full voice escalation workflow without dialing real numbers.

---

## 3. Database Schema (Neon Postgres)

- `brands`: Per-brand tone, allowed actions, languages, and ops support contact.
- `shipments`: Ingested NDR metadata, COD amount, address, items, and synced TMS status.
- `conversations`: State machine state (`open`, `awaiting_confirmation`, `rescued`, `rto_confirmed`, `escalated_ops`, `opted_out`, `closed_politely`), active language, `pending_action`, `human_takeover`, `opted_out`, `reminder_count`, token usage & INR cost, and Vapi call state.
- `messages`: Full chat transcript + `masked_text` audit copy.
- `tms_write_jobs`: Idempotency ledger (`idempotency_key`, unique `(conversation_id, action_type)`, retry count, reconciliation status).
- `shipment_events`: Immutable per-shipment audit timeline merging ingestion, chat, validation, TMS write-backs, reminders, voice calls, and human takeover events.

---

## 4. Production Rollout Trade-Offs & Week-1 Observability

- **Stateless Vercel Serverless + In-Process Rate Limiter:** For the pilot scale (1 tenant, 30 rpm), an in-memory per-key limiter + `429 Retry-After` backoff works reliably; at multi-instance production scale (2,000 brands), move the rate-limit bucket to Upstash Redis and queue polling/write-backs via QStash/SQS.
- **Week-1 Metrics to Track:** Actual delivered rate on rescued re-attempts (verifying courier adherence to slot/address updates), false-positive RTO confirmation rate, pincode rejection recovery rate, human takeover rate by brand/language, and exact INR/rescue (LLM + WhatsApp BSP + Vapi voice minutes).
