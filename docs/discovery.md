# Discovery Note: Dellivery NDR Rescue Pilot

**Prepared by:** Forward Deployed Engineer (5-Day Placement)
**Client:** Dellivery — Last-Mile Operations (Ritu Malhotra, Head of Last-Mile Ops; Fatima, Gurugram NDR Desk Lead; Karan, TMS Engineering)
**Date:** December 2026

---

## 1. Problem & Today's Process

Dellivery delivers for ~2,000 D2C brands across India. Roughly **18% of Cash-on-Delivery (COD) shipments fail on the first delivery attempt**, triggering a Non-Delivery Report (NDR) across five primary reason codes:

| Reason Code | Share (Pilot Dataset) | Root Cause |
| --- | ---: | --- |
| `CUSTOMER_NOT_REACHABLE` | 37.9% | Phone switched off, missed call, no answer at door |
| `ADDRESS_ISSUE` | 23.1% | Missing house/flat number, unclear landmark, wrong/unserviceable pincode |
| `FUTURE_DELIVERY_REQUESTED` | 13.5% | Customer travelling or unavailable on attempt date |
| `CUSTOMER_REFUSED` | 13.3% | "Never ordered", family member ordered, or changed mind |
| `COD_NOT_READY` | 12.3% | Cash unavailable at doorstep; open to paying online |

**Current workflow (manual):**
1. Courier marks an attempt failed in the legacy TMS.
2. A **40-person NDR desk in Gurugram** exports NDR rows into spreadsheets and calls customers manually.
3. Because calls happen hours later, the desk reaches only **~35% of customers** — often *after* the hub/courier has already initiated Return-to-Origin (RTO).
4. Every avoidable RTO costs the D2C brand **INR 150–200** in two-way freight plus lost conversion, driving **~31% RTO rates** on pilot brands and causing brand churn.

---

## 2. Users & Jobs to Be Done

- **End Customers (Pan-India):** Receive a fast, polite WhatsApp-style chat within minutes of a failed attempt in their own language and script (**English, Hinglish, Hindi Devanagari, Tamil**). Want to fix a delivery slot, share a corrected address + landmark + pincode, switch to an online payment link, or cancel cleanly without harassment.
- **NDR Desk Agents (Fatima's 40-person Gurugram team):** Need a live queue showing every active AI conversation, filters by status/brand/reason/language, instant **human takeover** for escalated/angry/non-responsive cases, and a complete per-shipment timeline so they never re-ask resolved questions.
- **Ops Leadership (Ritu Malhotra):** Needs real-time visibility into contacted count, resolution rate, rescued %, median time to resolve, estimated freight saved, and **cost per rescued shipment (< INR 10)** to justify rollout to Finance.
- **TMS Engineering (Karan's team):** Needs a disciplined client that stays under the **30 requests/minute per key** cap, tolerates frequent 5xx timeouts, validates pincode serviceability before writing addresses, and **never double-books a re-attempt** (couriers are penalised for duplicate run entries).
- **D2C Brands (10 pilot brands: Wakefit, boAt, Plum, Bewakoof, Mamaearth, Snitch, Sugar Cosmetics, The Souled Store, Bombay Shaving Co, Lenskart Lite):** Need brand-specific tone and action controls, and **zero unauthorized promises** (no refunds, discounts, or free delivery waivers).

---

## 3. Success Metrics (4-Week Pilot Targets)

| Metric | Baseline (Today) | 4-Week Pilot Target | Measurement Source |
| --- | --- | --- | --- |
| **Pilot Brand RTO Rate** | 31% | **< 24%** | TMS terminal status (`RTO` vs `DELIVERED`) |
| **Re-attempt Delivery Success** | ~50% (est.) | **> 70%** | TMS outcome on rescued `reattempt` / `address_update` / `prepaid` shipments |
| **Customer Reach Time** | Hours (spreadsheet lag) | **< 30 minutes** from NDR creation | `conversation_started - attempted_at` |
| **Median Time to Resolve** | > 4 hours | **< 2 hours** | `resolved_at - conversation_started` |
| **Cost per Rescued Shipment** | Manual desk labor | **< INR 10** (target < INR 1 AI cost) | Token spend + voice fallback / rescued shipments |
| **Double-Reschedule Rate** | Occasional vendor bugs | **0%** | Unique `Idempotency-Key` + TMS timeline audit |
| **Compliance Violations** | Ad-hoc | **0** (PII leaks, post-STOP msgs, false promises) | Pre-LLM PII redactor + output guardrails + eval harness |

---

## 4. Scope & Non-Scope (5-Day Pilot)

### In Scope
- **TMS ingestion:** Hybrid webhook (`POST /api/webhooks/tms`) + paginated polling (`GET /v1/ndr`, 50/page) with 30 rpm rate limiting and exponential backoff retries.
- **Multilingual rescue agent:** Reason-specific openings and natural replies in **English, Hinglish, Hindi (Devanagari), and Tamil**; confirmation-before-write for all 4 actionable outcomes (`reattempt`, `address_update` with live pincode check, `prepaid` switch, `rto`).
- **Idempotent TMS write-backs & timeline:** Deterministic `Idempotency-Key` persisted prior to write, safe retries under lost responses, read-after-write reconciliation, and per-shipment audit timeline.
- **Escalation & reminders:** Maximum **1 reminder** for non-responders, then Ops escalation + optional **Bolna outbound voice call** fallback (OmniDimension if Bolna fails).
- **Safety & legal:** Strict PII redaction before LLM calls and in logs; deterministic `STOP` opt-out calling `/opt-out` with permanent outbound lock; zero-promise guardrails; polite de-escalation on abuse.
- **Ops Console & Brand Config:** Live metrics, filters, conversation viewer, human takeover, per-brand tone/actions/language config, WhatsApp-style customer web chat, and 300-conversation eval harness.

### Non-Scope (Deferred Post-Pilot)
- Official Meta WhatsApp Business API template approval & BSP billing (web chat simulates WhatsApp UX cleanly for the 5-day pilot; adapter boundary allows drop-in Meta/Gupshup swap).
- Refund processing, coupon/discount issuance, or brand OMS order edits (explicitly prohibited by brands).
- Live courier GPS routing, dynamic hub slot capacity optimization, or carrier penalty dispute workflows.
- Prepaid (non-COD) NDR flows or reverse-pickup quality checks.

---

## 5. Key Risks & Mitigations

| Risk | Impact | Mitigation |
| --- | --- | --- |
| **TMS drops response after a write succeeds** | Naive retry creates duplicate courier run & courier penalty | Persist deterministic `Idempotency-Key` per `(conversation_id, action_type)` before sending; reuse identical key across retries; reconcile against `GET /v1/shipments/{awb}` timeline if timeout persists. |
| **TMS 30 rpm cap & flaky 5xx responses** | Missed NDRs or stalled customer replies | Per-key sliding-window rate limiter capped at 28 rpm, `Retry-After` handling on 429, exponential backoff with jitter on 5xx, and webhook + polling redundancy. |
| **PII exposure to third-party LLM logs** | Legal violation (phone numbers & street addresses) | Strip customer name, phone, and original address before every LLM call; tokenize inbound phone/unit strings locally and rehydrate only inside our backend before TMS write-back; mask all structured logs. |
| **Unauthorized discount/refund promises** | Brand bills Dellivery for unauthorized credits | Hard prompt constraint + deterministic post-LLM multilingual phrase guardrail that blocks/replaces any refund, discount, cashback, or free-delivery commitment. |
| **Unserviceable pincodes & Sunday re-attempts** | TMS rejects write-back or schedules invalid courier run | Validate 6-digit format + live `GET /v1/pincodes/{pincode}` before confirming address updates; enforce IST `today..+3 days` and non-Sunday rule deterministically in code. |
| **Customer spam / opt-out non-compliance** | Legal & WhatsApp account ban | Enforce `reminder_count <= 1` in DB; immediate `STOP` interception writes `/opt-out` and permanently blocks AI, reminders, human replies, and voice calls. |
