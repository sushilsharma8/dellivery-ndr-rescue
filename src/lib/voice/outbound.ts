import { and, eq, isNull, notInArray, or } from "drizzle-orm";
import { conversations, db, shipments, type LanguageCode } from "@/db";
import { recordShipmentEvent } from "@/lib/events";
import { maskTextForLog } from "@/lib/safety/pii";
import { ACTIVE_VOICE_STATUSES } from "@/lib/voice/status";

export type VoiceProvider = "bolna" | "omni";

export interface TriggerVoiceCallResult {
  ok: boolean;
  mode: "live_bolna" | "live_omni" | "sandbox_simulated";
  provider: VoiceProvider | "sandbox";
  callId: string;
  status: string;
  detail: string;
}

export interface VoiceCallContext {
  conversationId: string;
  awb: string;
  brand: string;
  codAmount: string;
  reasonCode: string;
  city: string;
  language: LanguageCode;
}

export function formatIndianE164(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length === 12 && digits.startsWith("91")) return `+${digits}`;
  return raw.startsWith("+") ? raw : `+${digits}`;
}

export function bolnaConfigured(): boolean {
  return Boolean(process.env.BOLNA_API_KEY?.trim() && process.env.BOLNA_AGENT_ID?.trim());
}

export function omniConfigured(): boolean {
  const agentId = Number(process.env.OMNI_AGENT_ID?.trim());
  return Boolean(process.env.OMNI_API_KEY?.trim() && Number.isInteger(agentId) && agentId > 0);
}

export function voiceLiveDialAllowed(overridePhone?: string): boolean {
  return Boolean(
    overridePhone?.trim() ||
      process.env.VOICE_ALLOW_AUTO_DIAL === "true" ||
      process.env.VAPI_ALLOW_AUTO_DIAL === "true"
  );
}

function publicWebhookUrl(): string | null {
  const appUrl = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (!appUrl || /localhost|127\.0\.0\.1/i.test(appUrl)) return null;
  const url = `${appUrl.replace(/\/+$/, "")}/api/webhooks/voice`;
  const secret = process.env.VOICE_WEBHOOK_SECRET?.trim() || process.env.VAPI_WEBHOOK_SECRET?.trim();
  return secret ? `${url}?secret=${encodeURIComponent(secret)}` : url;
}

function omniLanguages(language: LanguageCode): string {
  switch (language) {
    case "hi":
      return "Hindi";
    case "ta":
      return "Tamil";
    case "hinglish":
      return "Hindi|English";
    default:
      return "English";
  }
}

function voiceVariables(ctx: VoiceCallContext): Record<string, string> {
  return {
    conversation_id: ctx.conversationId,
    awb: ctx.awb,
    order_id: ctx.awb,
    brand: ctx.brand,
    cod_amount: ctx.codAmount,
    reason_code: ctx.reasonCode,
    city: ctx.city,
    language: ctx.language,
  };
}

async function placeBolnaCall(params: {
  to: string;
  ctx: VoiceCallContext;
}): Promise<{ callId: string; status: string }> {
  const apiKey = process.env.BOLNA_API_KEY!.trim();
  const body: Record<string, unknown> = {
    agent_id: process.env.BOLNA_AGENT_ID!.trim(),
    recipient_phone_number: params.to,
    user_data: voiceVariables(params.ctx),
  };
  const from = process.env.BOLNA_FROM_NUMBER?.trim();
  if (from) body.from_phone_number = from;

  const res = await fetch("https://api.bolna.ai/call", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as {
    execution_id?: string;
    status?: string;
    message?: string;
  };
  if (!res.ok || !data.execution_id) {
    throw new Error(`Bolna API error (${res.status}): ${data.message || JSON.stringify(data)}`);
  }
  return { callId: data.execution_id, status: data.status || "queued" };
}

async function placeOmniCall(params: {
  to: string;
  ctx: VoiceCallContext;
}): Promise<{ callId: string; status: string }> {
  const apiKey = process.env.OMNI_API_KEY!.trim();
  const body: Record<string, unknown> = {
    agent_id: Number(process.env.OMNI_AGENT_ID!.trim()),
    to_number: params.to,
    call_context: voiceVariables(params.ctx),
    metadata: {
      conversationId: params.ctx.conversationId,
      awb: params.ctx.awb,
    },
    __languages: omniLanguages(params.ctx.language),
  };
  const fromId = Number(process.env.OMNI_FROM_NUMBER_ID?.trim());
  if (Number.isInteger(fromId) && fromId > 0) body.from_number_id = fromId;

  const webhookUrl = publicWebhookUrl();
  if (webhookUrl) {
    body.__post_call_actions = {
      webhook: {
        enabled: true,
        url: webhookUrl,
        include: ["summary", "extracted_variables"],
        extracted_variables: [
          {
            key: "action",
            prompt:
              "Final customer decision: reattempt, prepaid, rto, opt_out, or no_answer. Use those exact tokens.",
          },
          {
            key: "date",
            prompt: "Agreed re-attempt date as YYYY-MM-DD in Asia/Kolkata, else empty.",
          },
          {
            key: "slot",
            prompt: "Agreed slot: morning, afternoon, or evening. Empty if none.",
          },
          {
            key: "reason",
            prompt: "Short cancellation or opt-out reason, else empty.",
          },
        ],
      },
    };
  }

  const res = await fetch("https://omnidim.io/api/v1/calls/dispatch", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as {
    success?: boolean;
    status?: string;
    requestId?: number;
    error?: string;
    error_description?: string;
  };
  if (!res.ok || data.success === false || data.requestId == null) {
    throw new Error(
      `OmniDimension API error (${res.status}): ${data.error_description || data.error || JSON.stringify(data)}`
    );
  }
  return { callId: String(data.requestId), status: data.status || "dispatched" };
}

/**
 * Places an outbound rescue call for non-responders.
 * Bolna is primary; OmniDimension is used when Bolna is unset or the Bolna dial fails.
 * Live PSTN requires a verified override phone or VOICE_ALLOW_AUTO_DIAL=true.
 */
export async function triggerVoiceCall(params: {
  conversationId: string;
  overridePhone?: string;
}): Promise<TriggerVoiceCallResult> {
  const [conv] = await db
    .select()
    .from(conversations)
    .where(eq(conversations.id, params.conversationId))
    .limit(1);

  if (!conv) throw new Error("Conversation not found");
  if (conv.optedOut) {
    throw new Error("Customer has opted out (STOP); outbound voice calls are blocked");
  }

  const [ship] = await db
    .select()
    .from(shipments)
    .where(eq(shipments.awb, conv.awb))
    .limit(1);
  if (!ship) throw new Error("Shipment not found");

  const [claimed] = await db
    .update(conversations)
    .set({ voiceCallStatus: "placing", updatedAt: new Date() })
    .where(
      and(
        eq(conversations.id, conv.id),
        or(
          isNull(conversations.voiceCallStatus),
          notInArray(conversations.voiceCallStatus, [...ACTIVE_VOICE_STATUSES])
        )
      )
    )
    .returning({ id: conversations.id });
  if (!claimed) {
    throw new Error("A voice call is already in progress for this conversation");
  }

  try {
    return await placeClaimedVoiceCall({
      conv,
      ship,
      overridePhone: params.overridePhone,
    });
  } catch (err) {
    await db
      .update(conversations)
      .set({ voiceCallStatus: "failed", updatedAt: new Date() })
      .where(and(eq(conversations.id, conv.id), eq(conversations.voiceCallStatus, "placing")));
    throw err;
  }
}

async function placeClaimedVoiceCall(params: {
  conv: typeof conversations.$inferSelect;
  ship: typeof shipments.$inferSelect;
  overridePhone?: string;
}): Promise<TriggerVoiceCallResult> {
  const { conv, ship } = params;
  const targetE164 = formatIndianE164(params.overridePhone?.trim() || ship.customerPhone);
  const ctx: VoiceCallContext = {
    conversationId: conv.id,
    awb: conv.awb,
    brand: ship.brandName,
    codAmount: String(ship.codAmount),
    reasonCode: ship.reasonCode,
    city: ship.addressCity,
    language: conv.language,
  };

  const canDialLive =
    targetE164.length >= 11 &&
    voiceLiveDialAllowed(params.overridePhone) &&
    (bolnaConfigured() || omniConfigured());

  if (canDialLive) {
    const errors: string[] = [];
    const attempts: Array<{ provider: VoiceProvider; place: typeof placeBolnaCall }> = [];
    if (bolnaConfigured()) attempts.push({ provider: "bolna", place: placeBolnaCall });
    if (omniConfigured()) attempts.push({ provider: "omni", place: placeOmniCall });

    for (const attempt of attempts) {
      try {
        const placed = await attempt.place({ to: targetE164, ctx });
        await db
          .update(conversations)
          .set({
            voiceCallId: placed.callId,
            voiceCallStatus: placed.status,
            updatedAt: new Date(),
          })
          .where(eq(conversations.id, conv.id));

        const fallbackNote =
          attempt.provider === "omni" && errors.length > 0
            ? ` Bolna failed (${errors[0]}); used OmniDimension fallback.`
            : "";
        await recordShipmentEvent({
          awb: conv.awb,
          conversationId: conv.id,
          eventType: "voice_call_initiated",
          actor: "voice",
          summary: `Live ${attempt.provider} outbound voice rescue call queued (${placed.callId})`,
          payload: {
            callId: placed.callId,
            status: placed.status,
            provider: attempt.provider,
            language: conv.language,
            bolnaError: errors[0] ? maskTextForLog(errors[0]) : null,
          },
        });

        return {
          ok: true,
          mode: attempt.provider === "bolna" ? "live_bolna" : "live_omni",
          provider: attempt.provider,
          callId: placed.callId,
          status: placed.status,
          detail: `Live ${attempt.provider} outbound call initiated (${placed.callId}).${fallbackNote} Webhook will update the shipment timeline on completion.`,
        };
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err));
      }
    }

    await db
      .update(conversations)
      .set({ voiceCallStatus: "failed", updatedAt: new Date() })
      .where(eq(conversations.id, conv.id));
    throw new Error(errors.join(" | ") || "No voice provider could place the call");
  }

  const simCallId = `voice_sim_${Date.now().toString(36)}`;
  await db
    .update(conversations)
    .set({
      voiceCallId: simCallId,
      voiceCallStatus: "simulated_queued",
      updatedAt: new Date(),
    })
    .where(eq(conversations.id, conv.id));

  await recordShipmentEvent({
    awb: conv.awb,
    conversationId: conv.id,
    eventType: "voice_call_initiated",
    actor: "voice",
    summary: `Voice rescue call prepared in sandbox mode (${simCallId})`,
    payload: {
      callId: simCallId,
      mode: "sandbox_simulated",
      language: conv.language,
    },
  });

  const configured = bolnaConfigured() || omniConfigured();
  return {
    ok: true,
    mode: "sandbox_simulated",
    provider: "sandbox",
    callId: simCallId,
    status: "simulated_queued",
    detail: configured
      ? "Voice keys detected—provide a verified E.164 phone override in the Ops Console to place a real PSTN call (sandbox customer numbers are simulated for safety)."
      : "Sandbox simulation queued. Set BOLNA_API_KEY + BOLNA_AGENT_ID (OmniDimension fallback: OMNI_API_KEY + OMNI_AGENT_ID) to place live PSTN rescue calls.",
  };
}
