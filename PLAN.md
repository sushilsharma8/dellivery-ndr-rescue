# NDR Rescue - Build Plan

## Deadline
- Submit by: Sun 27 Dec, 11:59 PM IST (dashboard)
- Keep live link up until 31 Jan
- Public GitHub repo, created after 21 Dec 12 AM
- Solo, understand every line

## Required deliverables
- Public GitHub repo + live link + 3-line description
- README.md: setup, .env.example, test logins, feature status, AI usage log
- ARCHITECTURE.md: diagram, data model, trade-offs
- docs/discovery.md (max 2 pages)

## Mandatory (must work on live link)
- M1 Discovery note
- M2 TMS integration: retries+backoff, rate limiting, pagination, idempotent write-backs
- M3 Conversation agent: right conversation per failure reason, replies in customer language, structured outcome (new slot/corrected address+pincode check/landmark/switch to prepaid), confirms back, one reminder if no reply, closes politely on refusal/abuse
- M4 Write-back + timeline: re-attempt scheduled/address updated/RTO confirmed; per-shipment timeline
- M5 Ops console: live list with filters, conversation view, human takeover, metrics (contacted,resolved,rescued %,time to resolve)
- M6 Safety: PII masked in LLM prompts/logs; never promises refunds/discounts; STOP opts out

## Test hooks (keep EXACT)
- POST /api/eval/conversations  body {"awb","tms_api_key"} -> {"conversation_id","messages":[{"text"}]}
- POST /api/eval/conversations/{id}/messages body {"text"} -> {"messages":[{"text"}]} (after agent finished acting incl TMS write-back)
- Enable with env flag on deployment
- Tests run against TMS that sometimes loses response to a write that succeeded (idempotency required)

## Good to have
- G1 Eval harness on 300 sample conversations (outcome accuracy), ₹ cost per rescued shipment
- G2 Config per brand: tone, allowed actions, languages

## Bonus
- Outbound voice call for no-reply
- Pincode serviceability check
- Replies in Tamil or Hindi script

## Stack (chosen)
- Next.js (App Router) + TypeScript + SQLite (local) / Postgres-ready
- LLM: pluggable (OpenAI/Groq/Gemini) via env; rule-based fallback for structured extraction
- Deploy: Vercel

## Architecture
NDR events (TMS poll/webhook) -> orchestrator -> WhatsApp-style web chat -> TMS write-back -> ops console
