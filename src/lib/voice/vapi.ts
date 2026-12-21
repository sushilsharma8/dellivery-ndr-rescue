import { eq } from "drizzle-orm";
import { conversations, db, shipments, type LanguageCode } from "@/db";
import { recordShipmentEvent } from "@/lib/events";

export interface TriggerVoiceCallResult {
  ok: boolean;
  mode: "live_vapi" | "sandbox_simulated";
  callId: string;
  status: string;
  detail: string;
}

function formatIndianE164(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length === 12 && digits.startsWith("91")) return `+${digits}`;
  return raw.startsWith("+") ? raw : `+${digits}`;
}

function buildVoiceFirstMessage(params: {
  brandName: string;
  codAmount: number;
  language: LanguageCode;
}): string {
  const { brandName, codAmount, language } = params;
  switch (language) {
    case "hi":
      return `नमस्ते, मैं डेलीवरी की ओर से बोल रहा हूँ। आपके ${brandName} ऑर्डर जिसकी राशि ${codAmount} रुपये है, की डिलीवरी आज पूरी नहीं हो सकी। क्या आप कल या परसों के लिए नया डिलीवरी स्लॉट चुनना चाहेंगे?`;
    case "hinglish":
      return `Hello, main Dellivery se bol raha hoon. Aapke ${brandName} order, amount ${codAmount} rupees, ki delivery aaj complete nahi ho paayi. Kya aap kal ya parso ke liye naya delivery slot schedule karna chahenge?`;
    case "ta":
      return `வணக்கம், நான் டெலிவரி நிறுவனத்திலிருந்து பேசுகிறேன். உங்கள் ${brandName} ஆர்டர், தொகை ${codAmount} ரூபாய், இன்று டெலிவரி செய்யப்படவில்லை. நாளை அல்லது நாளை மறுநாள் மறு டெலிவரி செய்ய நேரம் சொல்ல முடியுமா?`;
    default:
      return `Hello, this is Dellivery calling about your ${brandName} cash-on-delivery order of ${codAmount} rupees that couldn't be delivered today. Would you like to schedule a new delivery slot or switch to online payment?`;
  }
}

/**
 * Bonus: Initiates an outbound Vapi voice call for customers who did not reply to chat + 1 reminder.
 * Respects opted_out hard lock. Uses live Vapi REST API when VAPI_API_KEY + VAPI_PHONE_NUMBER_ID
 * are configured (and a real phone override or live flag is supplied), otherwise runs a realistic
 * sandbox dry-run so fake 10-digit pilot numbers are never dialed accidentally.
 */
export async function triggerVapiVoiceCall(params: {
  conversationId: string;
  overridePhone?: string;
}): Promise<TriggerVoiceCallResult> {
  const [conv] = await db
    .select()
    .from(conversations)
    .where(eq(conversations.id, params.conversationId))
    .limit(1);

  if (!conv) {
    throw new Error("Conversation not found");
  }
  if (conv.optedOut) {
    throw new Error("Customer has opted out (STOP); outbound voice calls are blocked");
  }

  const [ship] = await db
    .select()
    .from(shipments)
    .where(eq(shipments.awb, conv.awb))
    .limit(1);
  if (!ship) {
    throw new Error("Shipment not found");
  }

  const vapiApiKey = process.env.VAPI_API_KEY?.trim();
  const vapiPhoneNumberId = process.env.VAPI_PHONE_NUMBER_ID?.trim();
  const vapiAssistantId = process.env.VAPI_ASSISTANT_ID?.trim();
  const appUrl = process.env.NEXT_PUBLIC_APP_URL?.trim();

  const targetPhoneRaw = params.overridePhone?.trim() || ship.customerPhone;
  const targetE164 = formatIndianE164(targetPhoneRaw);

  const firstMessage = buildVoiceFirstMessage({
    brandName: ship.brandName,
    codAmount: ship.codAmount,
    language: conv.language,
  });

  // Only dial real telephony when Vapi credentials are configured AND an explicit verified phone is provided (or VAPI_ALLOW_AUTO_DIAL=true)
  const canDialLive = Boolean(
    vapiApiKey &&
      vapiPhoneNumberId &&
      targetE164.length >= 11 &&
      (params.overridePhone?.trim() || process.env.VAPI_ALLOW_AUTO_DIAL === "true")
  );

  if (canDialLive) {
    const body: Record<string, unknown> = {
      phoneNumberId: vapiPhoneNumberId,
      customer: {
        number: targetE164,
      },
      metadata: {
        conversationId: conv.id,
        awb: conv.awb,
        brand: ship.brandName,
      },
    };

    if (vapiAssistantId) {
      body.assistantId = vapiAssistantId;
      body.assistantOverrides = {
        firstMessage,
        variableValues: {
          brand: ship.brandName,
          codAmount: String(ship.codAmount),
          reasonCode: ship.reasonCode,
          awb: conv.awb,
        },
      };
    } else {
      body.assistant = {
        name: "Dellivery NDR Rescue Voice Agent",
        firstMessage,
        model: {
          provider: "google",
          model: process.env.GEMINI_MODEL?.trim() || "gemini-3.8-flash",
          messages: [
            {
              role: "system",
              content: `You are Dellivery's polite outbound voice rescue agent for ${ship.brandName} (COD ₹${ship.codAmount}, reason: ${ship.reasonCode}, city: ${ship.addressCity}). Speak in the customer's language (English, Hinglish, Hindi, or Tamil). Help them choose a re-attempt day (today to 3 days ahead, no Sundays) and slot (morning, afternoon, evening), switch to prepaid, or confirm cancellation (RTO). NEVER promise discounts, refunds, or free delivery. If they say STOP or ask not to be called, apologize and end the call immediately.`,
            },
          ],
        },
        ...(appUrl ? { serverUrl: `${appUrl.replace(/\/+$/, "")}/api/webhooks/vapi` } : {}),
      };
    }

    const res = await fetch("https://api.vapi.ai/call", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${vapiApiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });

    const data = (await res.json().catch(() => ({}))) as {
      id?: string;
      status?: string;
      message?: string;
    };

    if (!res.ok) {
      throw new Error(`Vapi API error (${res.status}): ${data.message || JSON.stringify(data)}`);
    }

    const callId = data.id || `vapi_${Date.now()}`;
    const status = data.status || "queued";

    await db
      .update(conversations)
      .set({
        voiceCallId: callId,
        voiceCallStatus: status,
        updatedAt: new Date(),
      })
      .where(eq(conversations.id, conv.id));

    await recordShipmentEvent({
      awb: conv.awb,
      conversationId: conv.id,
      eventType: "voice_call_initiated",
      actor: "vapi",
      summary: `Live Vapi outbound voice rescue call queued (${callId})`,
      payload: { callId, status, mode: "live_vapi", language: conv.language },
    });

    return {
      ok: true,
      mode: "live_vapi",
      callId,
      status,
      detail: `Live Vapi outbound call initiated (${callId}). Webhook will update shipment timeline upon completion.`,
    };
  }

  // Safe sandbox dry-run (prevents dialing synthetic 10-digit pilot numbers)
  const simCallId = `vapi_sim_${Date.now().toString(36)}`;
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
    actor: "vapi",
    summary: `Vapi voice rescue call prepared in sandbox mode (${simCallId})`,
    payload: {
      callId: simCallId,
      mode: "sandbox_simulated",
      language: conv.language,
      scriptPreview: firstMessage,
    },
  });

  return {
    ok: true,
    mode: "sandbox_simulated",
    callId: simCallId,
    status: "simulated_queued",
    detail: vapiApiKey
      ? "Vapi key detected—provide a verified E.164 phone override in the Ops Console to place a real PSTN call (sandbox customer numbers are simulated for safety)."
      : "Sandbox simulation queued. Set VAPI_API_KEY and VAPI_PHONE_NUMBER_ID to place live PSTN rescue calls.",
  };
}
