import { eq } from "drizzle-orm";
import { conversations, db } from "@/db";
import { recordShipmentEvent } from "@/lib/events";
import { maskTextForLog } from "@/lib/safety/pii";
import { validateReattemptDate } from "@/lib/safety/validators";
import { executeIdempotentWriteBack } from "@/lib/tms/writeback";
import { voiceCallIsActive } from "@/lib/voice/status";

export type VoiceAction = "reattempt" | "prepaid" | "rto" | "opt_out" | "no_answer";

export interface VoiceStructured {
  action?: VoiceAction;
  date?: string;
  slot?: "morning" | "afternoon" | "evening";
  reason?: string;
}

export interface ParsedVoiceWebhook {
  provider: "bolna" | "omni" | "unknown";
  callIds: string[];
  conversationId?: string;
  awb?: string;
  status: string;
  completed: boolean;
  summary: string;
  structured: VoiceStructured | null;
}

const TERMINAL = new Set([
  "completed",
  "no-answer",
  "busy",
  "failed",
  "canceled",
  "cancelled",
  "voicemail_detected",
  "end-of-call-report",
]);

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function textValue(value: unknown): string | undefined {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  const rec = asRecord(value);
  if (!rec) return undefined;
  return textValue(rec.objective) || textValue(rec.subjective) || textValue(rec.value);
}

function collectFields(value: unknown, out: Record<string, string>, depth = 0): void {
  if (depth > 6 || value == null) return;
  const rec = asRecord(value);
  if (!rec) return;
  for (const [key, child] of Object.entries(rec)) {
    const normalized = key.toLowerCase().replace(/[\s-]+/g, "_");
    const extracted = textValue(child);
    if (extracted && !out[normalized]) out[normalized] = extracted;
    if (asRecord(child)) collectFields(child, out, depth + 1);
  }
}

function normalizeAction(raw?: string): VoiceAction | undefined {
  if (!raw) return undefined;
  const value = raw.toLowerCase().replace(/[\s-]+/g, "_");
  if (["reattempt", "reschedule", "schedule", "redeliver"].includes(value)) return "reattempt";
  if (["prepaid", "pay_online", "online_payment"].includes(value)) return "prepaid";
  if (["rto", "cancel", "cancellation", "return"].includes(value)) return "rto";
  if (["opt_out", "stop", "do_not_call"].includes(value)) return "opt_out";
  if (["no_answer", "noanswer", "unanswered"].includes(value)) return "no_answer";
  return undefined;
}

function normalizeSlot(raw?: string): VoiceStructured["slot"] | undefined {
  if (!raw) return undefined;
  const value = raw.toLowerCase();
  if (value.includes("morning") || value.includes("subah")) return "morning";
  if (value.includes("afternoon") || value.includes("dopahar")) return "afternoon";
  if (value.includes("evening") || value.includes("shaam") || value.includes("sham")) return "evening";
  return undefined;
}

function normalizeDate(raw?: string): string | undefined {
  if (!raw) return undefined;
  const match = raw.match(/\d{4}-\d{2}-\d{2}/);
  return match?.[0];
}

export function parseVoiceWebhook(payload: unknown): ParsedVoiceWebhook {
  const root = asRecord(payload) ?? {};
  const idFields: Record<string, string> = {};
  collectFields(root.metadata, idFields);
  collectFields(root.user_data, idFields);
  collectFields(root.context_details, idFields);
  collectFields(root.call_context, idFields);
  collectFields(asRecord(root.message)?.call && asRecord(asRecord(root.message)?.call)?.metadata, idFields);

  const extractFields: Record<string, string> = {};
  collectFields(root.extracted_data, extractFields);
  collectFields(root.node_extracted_data, extractFields);
  collectFields(asRecord(root.call_report)?.extracted_variables, extractFields);
  collectFields(asRecord(asRecord(root.message)?.analysis)?.structuredData, extractFields);
  collectFields(asRecord(asRecord(asRecord(root.message)?.call)?.analysis)?.structuredData, extractFields);

  const isOmni = Boolean(root.call_status || root.call_report || root.call_request_id);
  const isBolna = Boolean(root.execution_id || (root.id && root.agent_id) || root.extracted_data);
  const provider = isOmni ? "omni" : isBolna ? "bolna" : "unknown";

  const status = String(
    root.status || root.call_status || asRecord(root.message)?.status || asRecord(root.message)?.type || "updated"
  );
  const completed = TERMINAL.has(status) || status === "completed";

  const structured: VoiceStructured = {
    action: normalizeAction(extractFields.action || extractFields.outcome || extractFields.call_outcome),
    date: normalizeDate(extractFields.date || extractFields.reattempt_date || extractFields.delivery_date),
    slot: normalizeSlot(extractFields.slot || extractFields.delivery_slot),
    reason: extractFields.reason,
  };

  const callIds = [
    root.id,
    root.execution_id,
    root.call_id,
    root.call_request_id,
    asRecord(root.message)?.call && asRecord(asRecord(root.message)?.call)?.id,
  ]
    .map((value) => (value == null ? "" : String(value)))
    .filter(Boolean);

  return {
    provider,
    callIds,
    conversationId: idFields.conversation_id || idFields.conversationid,
    awb: idFields.awb,
    status,
    completed,
    summary:
      textValue(root.summary) ||
      textValue(asRecord(root.call_report)?.summary) ||
      `${provider} outbound voice call ${status}`,
    structured: structured.action ? structured : null,
  };
}

export function voiceWebhookAuthorized(req: Request): boolean {
  const secret = process.env.VOICE_WEBHOOK_SECRET?.trim() || process.env.VAPI_WEBHOOK_SECRET?.trim();
  if (!secret) return true;
  const url = new URL(req.url);
  return (
    req.headers.get("x-voice-secret") === secret ||
    req.headers.get("x-vapi-secret") === secret ||
    url.searchParams.get("secret") === secret
  );
}

export async function handleVoiceWebhook(payload: unknown): Promise<{ ignored?: boolean }> {
  const parsed = parseVoiceWebhook(payload);

  let conv =
    parsed.conversationId
      ? (
          await db
            .select()
            .from(conversations)
            .where(eq(conversations.id, parsed.conversationId))
            .limit(1)
        )[0]
      : undefined;

  if (!conv) {
    for (const callId of parsed.callIds) {
      const [row] = await db
        .select()
        .from(conversations)
        .where(eq(conversations.voiceCallId, callId))
        .limit(1);
      if (row) {
        conv = row;
        break;
      }
    }
  }

  if (!conv) return { ignored: true };

  const incomingId = parsed.callIds[0];
  if (
    incomingId &&
    conv.voiceCallId &&
    incomingId !== conv.voiceCallId &&
    voiceCallIsActive(conv.voiceCallStatus)
  ) {
    return { ignored: true };
  }

  const awb = parsed.awb || conv.awb;
  const callId = incomingId || conv.voiceCallId;

  await db
    .update(conversations)
    .set({
      voiceCallId: callId ?? conv.voiceCallId,
      voiceCallStatus: parsed.status,
      updatedAt: new Date(),
    })
    .where(eq(conversations.id, conv.id));

  if (!parsed.completed) return {};

  await recordShipmentEvent({
    awb,
    conversationId: conv.id,
    eventType: "voice_call_completed",
    actor: "voice",
    summary: maskTextForLog(parsed.summary),
    payload: {
      callId,
      status: parsed.status,
      provider: parsed.provider,
      structuredData: parsed.structured,
    },
  });

  const structured = parsed.structured;
  if (!structured?.action || conv.optedOut) return {};

  const reattemptDateOk =
    structured.action === "reattempt" &&
    structured.date &&
    structured.slot &&
    validateReattemptDate(structured.date).valid;

  if (reattemptDateOk && structured.date && structured.slot) {
    const wb = await executeIdempotentWriteBack({
      conversationId: conv.id,
      awb,
      request: {
        actionType: "reattempt",
        payload: {
          date: structured.date,
          slot: structured.slot,
          note: `Confirmed via ${parsed.provider} outbound voice call`,
        },
      },
      apiKey: conv.tmsApiKeyOverride ?? undefined,
    });
    if (wb.ok) {
      await db
        .update(conversations)
        .set({
          status: "rescued",
          resolvedAction: { action: "reattempt", channel: "voice", provider: parsed.provider, ...structured },
          resolvedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(conversations.id, conv.id));
    }
  } else if (structured.action === "prepaid") {
    const wb = await executeIdempotentWriteBack({
      conversationId: conv.id,
      awb,
      request: { actionType: "prepaid", payload: { mode: "prepaid" } },
      apiKey: conv.tmsApiKeyOverride ?? undefined,
    });
    if (wb.ok) {
      await db
        .update(conversations)
        .set({
          status: "rescued",
          resolvedAction: { action: "prepaid", channel: "voice", provider: parsed.provider },
          resolvedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(conversations.id, conv.id));
    }
  } else if (structured.action === "rto") {
    const wb = await executeIdempotentWriteBack({
      conversationId: conv.id,
      awb,
      request: {
        actionType: "rto",
        payload: { reason: structured.reason || `Confirmed via ${parsed.provider} voice call` },
      },
      apiKey: conv.tmsApiKeyOverride ?? undefined,
    });
    if (wb.ok) {
      await db
        .update(conversations)
        .set({
          status: "rto_confirmed",
          resolvedAction: { action: "rto", channel: "voice", provider: parsed.provider },
          resolvedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(conversations.id, conv.id));
    }
  } else if (structured.action === "opt_out") {
    await executeIdempotentWriteBack({
      conversationId: conv.id,
      awb,
      request: { actionType: "opt_out", payload: {} },
      apiKey: conv.tmsApiKeyOverride ?? undefined,
    });
    await db
      .update(conversations)
      .set({
        status: "opted_out",
        optedOut: true,
        resolvedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(conversations.id, conv.id));
  }

  return {};
}
