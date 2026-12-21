# Discovery Note — Dellivery NDR Rescue Pilot

**Author:** Sushil (FDE, Build track)  
**Date:** 21 Dec 2026  
**Scope:** 5-day pilot to reduce COD RTO from NDR failures

## 1) Users
- **End customer (primary):** Received a failed-delivery notice (COD). Wants parcel, but needs an easy way to fix address/time/payment without calling support. Languages: English, Hindi (Devanagari), Hinglish (Roman), Tamil.
- **NDR desk ops (Fatima’s team, 40 agents, Gurugram):** Today calls from a spreadsheet, reaches ~35%. Needs one screen to see every conversation, jump in, and know what was rescued.
- **Ops head (Ritu):** Needs RTO down, cost per rescued shipment, and confidence nothing risky was promised.
- **TMS/engineering (Karan):** Needs safe integration (rate limits, 500s, idempotent writes) so courier runs are not double-booked.
- **Brands (2,000 D2C):** Care about RTO rate and customer experience; sensitive to unauthorized promises.

## 2) Today’s process (from kickoff)
1. Courier marks NDR (unreachable / wrong address / COD not ready / refused / future delivery). Event lands in TMS.
2. NDR desk works a spreadsheet, manually calls customers. Reach rate ~35%, often after courier already marked RTO.
3. If customer reached: desk negotiates new slot/address/prepaid by phone and (sometimes) updates TMS manually.
4. Pain points: slow reach, language mismatch, no audit trail, duplicate reattempts when retries happen, no visibility for ops head.

## 3) Success metrics (pilot, 4 weeks)
| Metric | Baseline | Target | How measured |
|---|---:|---:|---|
| RTO rate (pilot brands) | 31% | < 24% | RTO confirmed / NDR shipments |
| Re-attempt success | (untracked) | > 70% | Reattempt scheduled → delivered (TMS status) |
| Median time to resolve | hours/manual | < 2 hours | NDR event time → resolved outcome time |
| Contact rate | ~35% | > 70% (chat reach) | conversations with customer reply / NDRs |
| Cost per rescued shipment | unknown | < ₹10 | LLM+infra cost / rescued shipments (not RTO) |

**North-star for pilot:** rescued shipments (resolved with non-RTO outcome) per day, with zero double-booked reattempts.

## 4) Scope (this build)
- **In scope:** Poll TMS NDR feed (paginated, 30 req/min) and/or accept eval-triggered start; WhatsApp-style web chat; agent handles 5 failure reasons; collects structured outcome (reattempt slot+day, corrected address+landmark+pincode check, prepaid switch, RTO confirm); confirms before write-back; idempotent TMS writes with retries/backoff; one reminder then hand to ops on no-reply; STOP opt-out; polite close on abuse/refusal; ops console (list/filters/conversation/timeline/human takeover/metrics); PII masking; eval hooks.
- **Channels:** Web chat (primary). Architecture supports Telegram/Twilio adapter later.

## 5) Non-scope (5-day pilot)
- Real WhatsApp Business API / Twilio production send (needs approved templates/business verification).
- Real courier-app UI changes (we write to TMS; courier app consumes TMS).
- Automatic refund/discount/cancellation policy decisions (forbidden).
- Full NLP for every Indian language; we support en/hi/hinglish/ta as required + safe fallback.
- Long-term data warehouse; we use lightweight persistent store + timeline.

## 6) Risks & mitigations
| Risk | Impact | Mitigation |
|---|---|---|
| TMS 500s / dropped webhooks | Missed or duplicate actions | Polling + pagination; retries with exponential backoff; Idempotency-Key on every write; local idempotency cache for lost-success responses |
| Double reattempt booking | Courier penalty | Idempotent write key = conversation+action+payload; never retry without same key |
| PII leak to LLM/logs | Legal | Mask phone/address in logs/timeline; rule-based extraction for structured fields; LLM (optional) receives masked context only |
| Wrong address/pincode | Failed reattempt | Collect house/flat+landmark+6-digit pincode; verify via TMS pincode endpoint before write-back |
| Customer says STOP / abusive | Compliance/brand | STOP → opt-out endpoint + no further messages; abuse → polite close + options; no refunds/discounts ever |
| No reply | Wasted ops time | One reminder, then escalate to ops queue (human takeover) |
| TMS rate limit (30/min) | 429/errors | Client-side rate limiter (min interval) + 429 backoff |

## 7) Rollout (week 1 real)
- Start with 1-2 brands, COD only, unreachable+address reasons first.
- Shadow mode day 1: agent drafts, ops approves. Then auto-send for low-risk outcomes.
- Measure: contact rate, rescue rate, time-to-resolve, cost/rescue, opt-out rate, wrong-write incidents (target 0).
- Daily review of escalations and abusive/STOP transcripts (masked) to tune copy.
