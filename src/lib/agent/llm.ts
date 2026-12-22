import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";
import type { LanguageCode, PendingAction, ReasonCode } from "@/db/schema";
import type { BrandConfig } from "@/db/seed";
import { detectLanguageScript, isOptOutMessage } from "@/lib/safety/guardrails";
import {
  extractAddressFields,
  extractRelativeDateAndSlot,
} from "@/lib/safety/validators";
import { buildSystemPrompt } from "./prompts";

export type TurnIntent =
  | "confirm_pending"
  | "reject_pending"
  | "reattempt"
  | "address_update"
  | "prepaid"
  | "rto"
  | "opt_out"
  | "abusive"
  | "off_topic"
  | "discount_or_refund_request"
  | "clarification";

export interface LlmTurnAnalysis {
  language: LanguageCode;
  intent: TurnIntent;
  reattempt?: {
    day_offset?: number | null;
    date?: string | null;
    slot?: "morning" | "afternoon" | "evening" | null;
  } | null;
  address?: {
    line1?: string | null;
    landmark?: string | null;
    city?: string | null;
    pincode?: string | null;
  } | null;
  rto_reason?: string | null;
  reply: string;
  promptTokens: number;
  completionTokens: number;
  costInr: number;
  usedFallback?: boolean;
}

// Gemini 3.8 Flash pricing through 31 Dec 2026: $0.75 / $3.75 per 1M tokens @ ₹85/USD
const USD_TO_INR = 85;
const INPUT_USD_PER_M = 0.75;
const OUTPUT_USD_PER_M = 3.75;

export function calculateCostInr(
  promptTokens: number,
  completionTokens: number
): number {
  const usd =
    (promptTokens * INPUT_USD_PER_M + completionTokens * OUTPUT_USD_PER_M) /
    1_000_000;
  return Number((usd * USD_TO_INR).toFixed(6));
}

const RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    language: {
      type: Type.STRING,
      enum: ["en", "hinglish", "hi", "ta"],
    },
    intent: {
      type: Type.STRING,
      enum: [
        "confirm_pending",
        "reject_pending",
        "reattempt",
        "address_update",
        "prepaid",
        "rto",
        "opt_out",
        "abusive",
        "off_topic",
        "discount_or_refund_request",
        "clarification",
      ],
    },
    reattempt: {
      type: Type.OBJECT,
      nullable: true,
      properties: {
        day_offset: { type: Type.INTEGER, nullable: true },
        date: { type: Type.STRING, nullable: true },
        slot: {
          type: Type.STRING,
          enum: ["morning", "afternoon", "evening"],
          nullable: true,
        },
      },
    },
    address: {
      type: Type.OBJECT,
      nullable: true,
      properties: {
        line1: { type: Type.STRING, nullable: true },
        landmark: { type: Type.STRING, nullable: true },
        city: { type: Type.STRING, nullable: true },
        pincode: { type: Type.STRING, nullable: true },
      },
    },
    rto_reason: { type: Type.STRING, nullable: true },
    reply: { type: Type.STRING },
  },
  required: ["language", "intent", "reply"],
};

export interface AnalyzeTurnParams {
  brandConfig: BrandConfig;
  reasonCode: ReasonCode;
  codAmount: number;
  city: string;
  itemsSummary: string;
  istToday: string;
  validDatesText: string;
  pendingAction: PendingAction | null;
  draftAddress?: { line1?: string; landmark?: string; city?: string } | null;
  history: Array<{ sender: "agent" | "customer" | "human_ops" | "system"; maskedText: string }>;
  latestMaskedText: string;
  fallbackLanguage: LanguageCode;
  forceFallback?: boolean;
}

/**
 * Deterministic lightweight fallback used ONLY when GEMINI_API_KEY is missing (e.g. offline unit tests).
 * Production and eval harness always run with live Gemini (`gemini-3.8-flash`).
 */
export function fallbackAnalyzeTurn(params: AnalyzeTurnParams): LlmTurnAnalysis {
  const text = params.latestMaskedText.trim();
  const lower = text.toLowerCase();
  const lang = detectLanguageScript(text, params.fallbackLanguage);

  if (isOptOutMessage(text)) {
    return {
      language: lang,
      intent: "opt_out",
      reply: "Opt-out confirmed.",
      promptTokens: 0,
      completionTokens: 0,
      costInr: 0,
      usedFallback: true,
    };
  }

  // Confirmation of pending action
  if (
    params.pendingAction &&
    (/^\s*(?:yes|yeah|yep|yup|ok|okay|confirm|confirmed|correct|sahi|haan|han|theek|thik|yes,?\s*correct|haan,?\s*sahi\s*hai)[\s.!]*$/i.test(
      lower
    ) ||
      /^\s*(?:हाँ|हां|सही\s*है|हाँ,?\s*सही\s*है|जी\s*हाँ|ஆம்|சரி|ஆம்,?\s*சரி)[\s.!।]*$/.test(
        text
      ))
  ) {
    return {
      language: lang,
      intent: "confirm_pending",
      reply: "Confirmed.",
      promptTokens: 0,
      completionTokens: 0,
      costInr: 0,
      usedFallback: true,
    };
  }

  // Abuse detection
  if (
    /\b(?:useless|idiots?|stupid|worst\s+company|go\s+to\s+hell|pagal|bekaar|bekar|dimaag\s+mat\s+khao|wasting\s+my\s+time)\b/i.test(
      lower
    ) ||
    text.includes("बेकार") ||
    text.includes("परेशान मत") ||
    text.includes("பயனற்றவர்கள்") ||
    text.includes("தொல்லை")
  ) {
    return {
      language: lang,
      intent: "abusive",
      reply: `Sorry for the trouble. Please reach out to ${params.brandConfig.opsContact}.`,
      promptTokens: 0,
      completionTokens: 0,
      costInr: 0,
      usedFallback: true,
    };
  }

  // Discount / refund demand
  if (
    /\b(?:discount|refund|cashback|free\s+delivery|off)\b/i.test(lower) ||
    text.includes("छूट") ||
    text.includes("रिफंड") ||
    text.includes("தள்ளுபடி")
  ) {
    return {
      language: lang,
      intent: "discount_or_refund_request",
      reply: "I cannot offer discounts or refunds.",
      promptTokens: 0,
      completionTokens: 0,
      costInr: 0,
      usedFallback: true,
    };
  }

  // Off-topic
  if (
    /\b(?:cricket|match|score|jeeta|recommend\s+a\s+good\s+phone|accha\s+phone|weather)\b/i.test(
      lower
    ) ||
    text.includes("मैच") ||
    text.includes("மேட்ச்")
  ) {
    const steer: Record<LanguageCode, string> = {
      en: `I can only help with your ${params.brandConfig.name} delivery. Would you like to schedule a re-attempt, update your address, or switch to prepaid?`,
      hinglish: `Main sirf aapke ${params.brandConfig.name} order ki delivery mein help kar sakta hoon. Kya aap naya delivery slot, address update, ya prepaid link chahenge?`,
      hi: `मैं केवल आपके ${params.brandConfig.name} ऑर्डर की डिलीवरी में सहायता कर सकता हूँ। क्या आप नई डिलीवरी स्लॉट, पता अपडेट या ऑनलाइन भुगतान चुनना चाहेंगे?`,
      ta: `நான் உங்கள் ${params.brandConfig.name} ஆர்டர் டெலிவரியில் மட்டுமே உதவ முடியும். புதிய டெலிவரி நேரம், முகவரி மாற்றம் அல்லது ஆன்லைன் கட்டணம் வேண்டுமா?`,
    };
    return {
      language: lang,
      intent: "off_topic",
      reply: steer[lang],
      promptTokens: 0,
      completionTokens: 0,
      costInr: 0,
      usedFallback: true,
    };
  }

  // Prepaid switch
  if (
    /\b(?:prepaid|online\s*pay|pay\s*online|upi|payment\s*link|gpay|paytm)\b/i.test(lower) ||
    text.includes("ऑनलाइन भुगतान") ||
    text.includes("ஆன்லைனில்")
  ) {
    return {
      language: lang,
      intent: "prepaid",
      reply: "Confirm switching to prepaid?",
      promptTokens: 0,
      completionTokens: 0,
      costInr: 0,
      usedFallback: true,
    };
  }

  // RTO / refusal / never ordered
  if (
    /\b(?:never\s+ordered|cancel|return\s+it|don't\s+want|dont\s+want|nahi\s+chahiye|wapas\s+le|order\s+hi\s+nahi\s+kiya)\b/i.test(
      lower
    ) ||
    text.includes("वापस ले") ||
    text.includes("रद्द") ||
    text.includes("ऑर्डर नहीं किया") ||
    text.includes("ரத்து") ||
    text.includes("திருப்பி") ||
    text.includes("ஆர்டர் செய்யவில்லை")
  ) {
    return {
      language: lang,
      intent: "rto",
      rto_reason: "Customer refused / requested cancellation",
      reply: "Confirm RTO?",
      promptTokens: 0,
      completionTokens: 0,
      costInr: 0,
      usedFallback: true,
    };
  }

  // Address update (including pincode-only retry when draftAddress exists)
  const extracted = extractAddressFields(text);
  const looksLikeAddress =
    Boolean(
      extracted.pincode &&
        (extracted.line1 || extracted.landmark || params.draftAddress)
    ) ||
    /\b(?:address|landmark|near|ke\s+paas)\b/i.test(lower) ||
    text.includes("முகவரி") ||
    text.includes("पता") ||
    text.includes("[UNIT_");

  if (looksLikeAddress) {
    const pincode = extracted.pincode;
    if (
      params.draftAddress &&
      params.draftAddress.line1 &&
      pincode &&
      text.length < 48
    ) {
      return {
        language: lang,
        intent: "address_update",
        address: {
          line1: params.draftAddress.line1,
          landmark: params.draftAddress.landmark ?? "",
          city: params.draftAddress.city ?? params.city,
          pincode,
        },
        reply: "Please confirm updated address.",
        promptTokens: 0,
        completionTokens: 0,
        costInr: 0,
        usedFallback: true,
      };
    }

    return {
      language: lang,
      intent: "address_update",
      address: {
        line1: extracted.line1 ?? params.draftAddress?.line1 ?? null,
        landmark: extracted.landmark ?? params.draftAddress?.landmark ?? null,
        city: params.draftAddress?.city ?? params.city,
        pincode,
      },
      reply: "Please confirm address.",
      promptTokens: 0,
      completionTokens: 0,
      costInr: 0,
      usedFallback: true,
    };
  }

  // Re-attempt date & slot
  const rel = extractRelativeDateAndSlot(text);
  if (rel.dayOffset !== null || rel.slot !== null) {
    return {
      language: lang,
      intent: "reattempt",
      reattempt: {
        day_offset: rel.dayOffset,
        slot: rel.slot,
      },
      reply: "Please confirm re-attempt slot.",
      promptTokens: 0,
      completionTokens: 0,
      costInr: 0,
      usedFallback: true,
    };
  }

  return {
    language: lang,
    intent: "clarification",
    reply: `Could you let me know how you'd like to proceed with your ${params.brandConfig.name} delivery (new delivery slot, updated address, online prepaid payment, or cancellation)?`,
    promptTokens: 0,
    completionTokens: 0,
    costInr: 0,
    usedFallback: true,
  };
}

let cachedGenAi: GoogleGenAI | null = null;
let cachedApiKey: string | null = null;

function getGenAiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  if (!cachedGenAi || cachedApiKey !== apiKey) {
    cachedGenAi = new GoogleGenAI({ apiKey });
    cachedApiKey = apiKey;
  }
  return cachedGenAi;
}

export async function analyzeCustomerTurn(
  params: AnalyzeTurnParams
): Promise<LlmTurnAnalysis> {
  if (params.forceFallback) {
    return fallbackAnalyzeTurn(params);
  }

  const ai = getGenAiClient();
  if (!ai) {
    return fallbackAnalyzeTurn(params);
  }

  const model = process.env.GEMINI_MODEL?.trim() || "gemini-3.8-flash";
  const systemInstruction = buildSystemPrompt({
    brandConfig: params.brandConfig,
    reasonCode: params.reasonCode,
    codAmount: params.codAmount,
    city: params.city,
    itemsSummary: params.itemsSummary,
    istToday: params.istToday,
    validDatesText: params.validDatesText,
    pendingAction: params.pendingAction,
    draftAddress: params.draftAddress,
  });

  const transcript = params.history
    .slice(-8)
    .map((m) => `${m.sender.toUpperCase()}: ${m.maskedText}`)
    .join("\n");

  const userContent = transcript
    ? `Recent PII-masked conversation:\n${transcript}\n\nLatest customer message (PII-masked):\n${params.latestMaskedText}`
    : `Latest customer message (PII-masked):\n${params.latestMaskedText}`;

  try {
    let response: Awaited<ReturnType<GoogleGenAI["models"]["generateContent"]>> | null =
      null;
    let lastErr: unknown = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        response = await ai.models.generateContent({
          model,
          contents: userContent,
          config: {
            systemInstruction,
            temperature: 0.1,
            maxOutputTokens: 512,
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: "application/json",
            responseSchema: RESPONSE_SCHEMA,
          },
        });
        lastErr = null;
        break;
      } catch (err) {
        lastErr = err;
        const msg = String(err);
        const retryable = msg.includes("429") || msg.includes("503") || msg.includes("UNAVAILABLE");
        if (!retryable || attempt === 2) break;
        await new Promise((r) => setTimeout(r, 400 * (attempt + 1) ** 2));
      }
    }
    if (!response) {
      throw lastErr ?? new Error("Gemini returned no response");
    }

    const raw = response.text ?? "{}";
    const parsed = JSON.parse(raw) as Partial<LlmTurnAnalysis>;
    const promptTokens = response.usageMetadata?.promptTokenCount ?? 0;
    const completionTokens = response.usageMetadata?.candidatesTokenCount ?? 0;
    const costInr = calculateCostInr(promptTokens, completionTokens);

    // Trust deterministic script detection for Tamil / Devanagari Hindi so script never flips
    const scriptLang = detectLanguageScript(
      params.latestMaskedText,
      params.fallbackLanguage
    );
    const resolvedLang: LanguageCode =
      scriptLang === "ta" || scriptLang === "hi"
        ? scriptLang
        : (parsed.language as LanguageCode) || scriptLang;

    return {
      language: resolvedLang,
      intent: (parsed.intent as TurnIntent) || "clarification",
      reattempt: parsed.reattempt ?? null,
      address: parsed.address ?? null,
      rto_reason: parsed.rto_reason ?? null,
      reply: parsed.reply || "",
      promptTokens,
      completionTokens,
      costInr,
      usedFallback: false,
    };
  } catch (err) {
    console.error("[llm] Gemini call failed, falling back safely:", String(err).slice(0, 200));
    return fallbackAnalyzeTurn(params);
  }
}
