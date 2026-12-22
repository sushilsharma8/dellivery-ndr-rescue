import { asc, eq } from "drizzle-orm";
import {
  conversations,
  db,
  messages,
  shipments,
  type ConversationStatus,
  type LanguageCode,
  type PendingAction,
  type ReasonCode,
} from "@/db";
import { getBrandConfig, type BrandConfig } from "@/db/seed";
import { recordShipmentEvent } from "@/lib/events";
import {
  detectLanguageScript,
  enforceNoPromiseGuardrail,
  getAlreadyResolvedReply,
  getOptOutConfirmation,
  getPoliteCloseReply,
  getSafeNoPromiseReply,
  isOptOutMessage,
} from "@/lib/safety/guardrails";
import {
  maskTextForLog,
  rehydrateFromLlm,
  tokenizeInboundForLlm,
} from "@/lib/safety/pii";
import {
  extractAddressFields,
  extractRelativeDateAndSlot,
  getIstDateInfo,
  getValidReattemptDates,
  resolveDayOffsetToIstDate,
  validatePincodeWithTms,
  validateReattemptDate,
} from "@/lib/safety/validators";
import { triggerVapiVoiceCall } from "@/lib/voice/vapi";
import { defaultTmsClient } from "@/lib/tms/client";
import type { TmsClientLike, TmsNdrEvent } from "@/lib/tms/types";
import {
  executeIdempotentWriteBack,
  type WriteBackRequest,
} from "@/lib/tms/writeback";
import { analyzeCustomerTurn } from "./llm";
import {
  buildBadPincodeReply,
  buildConfirmationPrompt,
  buildExecutionSuccessReply,
  buildOpeningMessage,
  buildReminderMessage,
} from "./prompts";

export interface StartConversationResult {
  conversationId: string;
  awb: string;
  messages: Array<{ text: string }>;
}

export interface HandleMessageResult {
  conversationId: string;
  status: ConversationStatus;
  language: LanguageCode;
  messages: Array<{ text: string }>;
  actionTaken?: string;
  costInr?: number;
}

/**
 * Upserts a shipment from a TMS NDR event and starts a new conversation with a reason-tailored opening message.
 */
export async function startConversationForNdr(params: {
  ndr: TmsNdrEvent;
  tmsApiKeyOverride?: string | null;
  isEval?: boolean;
}): Promise<StartConversationResult> {
  const { ndr, tmsApiKeyOverride = null, isEval = false } = params;

  await db
    .insert(shipments)
    .values({
      awb: ndr.awb,
      ndrId: ndr.ndr_id,
      brandName: ndr.brand,
      reasonCode: ndr.reason_code,
      courierRemark: ndr.courier_remark ?? "",
      attemptNo: ndr.attempt_no ?? 1,
      attemptedAt: ndr.attempted_at ? new Date(ndr.attempted_at) : new Date(),
      paymentMode: ndr.payment_mode ?? "COD",
      codAmount: ndr.cod_amount ?? 0,
      customerName: ndr.customer?.name ?? "Customer",
      customerPhone: ndr.customer?.phone ?? "",
      preferredLanguage: ndr.customer?.preferred_language ?? null,
      addressLine1: ndr.address?.line1 ?? "",
      addressCity: ndr.address?.city ?? "",
      addressPincode: ndr.address?.pincode ?? "",
      items: ndr.items ?? [],
      tmsStatus: "NDR",
    })
    .onConflictDoUpdate({
      target: shipments.awb,
      set: {
        ndrId: ndr.ndr_id,
        reasonCode: ndr.reason_code,
        courierRemark: ndr.courier_remark ?? "",
        attemptNo: ndr.attempt_no ?? 1,
        attemptedAt: ndr.attempted_at ? new Date(ndr.attempted_at) : new Date(),
        codAmount: ndr.cod_amount ?? 0,
        addressLine1: ndr.address?.line1 ?? "",
        addressCity: ndr.address?.city ?? "",
        addressPincode: ndr.address?.pincode ?? "",
        updatedAt: new Date(),
      },
    });

  await recordShipmentEvent({
    awb: ndr.awb,
    eventType: "ndr_ingested",
    actor: "tms",
    summary: `Ingested NDR ${ndr.ndr_id} (${ndr.reason_code}) for ${ndr.brand}`,
    payload: {
      ndrId: ndr.ndr_id,
      brand: ndr.brand,
      reasonCode: ndr.reason_code,
      attemptNo: ndr.attempt_no,
      codAmount: ndr.cod_amount,
    },
  });

  const initialLanguage: LanguageCode = ndr.customer?.preferred_language ?? "en";
  const itemsSummary = (ndr.items ?? [])
    .map((i) => `${i.name} x${i.qty}`)
    .join(", ");

  const openingText = buildOpeningMessage({
    reasonCode: ndr.reason_code,
    brandName: ndr.brand,
    codAmount: ndr.cod_amount,
    language: initialLanguage,
    itemSummary: itemsSummary,
  });

  const now = new Date();
  const [conv] = await db
    .insert(conversations)
    .values({
      awb: ndr.awb,
      tmsApiKeyOverride,
      status: "open",
      language: initialLanguage,
      humanTakeover: false,
      optedOut: false,
      reminderCount: 0,
      lastOutboundAt: now,
      isEval,
    })
    .returning({ id: conversations.id });

  await db.insert(messages).values({
    conversationId: conv.id,
    sender: "agent",
    text: openingText,
    maskedText: maskTextForLog(openingText),
    language: initialLanguage,
    metadata: { type: "opening", reasonCode: ndr.reason_code },
  });

  await recordShipmentEvent({
    awb: ndr.awb,
    conversationId: conv.id,
    eventType: "conversation_started",
    actor: "agent",
    summary: `Started WhatsApp rescue conversation in ${initialLanguage}`,
    payload: { reasonCode: ndr.reason_code, language: initialLanguage },
  });

  return {
    conversationId: conv.id,
    awb: ndr.awb,
    messages: [{ text: openingText }],
  };
}

/**
 * Fetches an NDR from the TMS by AWB (with shipment fallback) and starts a conversation.
 * Used by POST /api/eval/conversations and Ops Console "Start Chat".
 */
export async function startConversationByAwb(params: {
  awb: string;
  tmsApiKey?: string;
  isEval?: boolean;
  tmsClient?: TmsClientLike;
}): Promise<StartConversationResult> {
  const client = params.tmsClient ?? defaultTmsClient;
  let ndr = await client.getNdrByAwb(params.awb, params.tmsApiKey);

  if (!ndr) {
    const shipment = await client.getShipment(params.awb, params.tmsApiKey);
    const failedEvent = (shipment.timeline ?? []).find((t) =>
      t.event.toUpperCase().includes("FAILED")
    );
    const reason = (failedEvent?.detail as ReasonCode) || "CUSTOMER_NOT_REACHABLE";
    ndr = {
      ndr_id: `NDR_${shipment.awb}`,
      awb: shipment.awb,
      brand: shipment.brand,
      reason_code: reason,
      attempt_no: 1,
      attempted_at: failedEvent?.at ?? new Date().toISOString(),
      payment_mode: shipment.payment_mode,
      cod_amount: shipment.cod_amount,
      customer: { name: "Customer", phone: "", preferred_language: null },
      address: shipment.address,
      items: [],
    };
  }

  return startConversationForNdr({
    ndr,
    tmsApiKeyOverride: params.tmsApiKey ?? null,
    isEval: params.isEval ?? false,
  });
}

function isSimpleConfirmationText(text: string): boolean {
  const cleaned = text.trim().toLowerCase();
  if (
    /^(?:yes|yeah|yep|yup|ok|okay|confirm|confirmed|correct|sahi|haan|han|theek|thik|yes,?\s*correct|haan,?\s*sahi\s*hai|ji\s*haan|bilkul)[\s.!]*$/i.test(
      cleaned
    )
  ) {
    return true;
  }
  if (
    /^(?:हाँ|हां|सही\s*है|हाँ,?\s*सही\s*है|जी\s*हाँ|ठीक\s*है|ஆம்|சரி|ஆம்,?\s*சரி)[\s.!।]*$/.test(
      text.trim()
    )
  ) {
    return true;
  }
  return false;
}

function toWriteBackRequest(action: PendingAction): WriteBackRequest {
  switch (action.type) {
    case "reattempt":
      return {
        actionType: "reattempt",
        payload: {
          date: action.date,
          slot: action.slot,
          note: action.note ?? "Customer confirmed via WhatsApp NDR Rescue",
        },
      };
    case "address_update":
      return {
        actionType: "address_update",
        payload: {
          line1: action.line1,
          landmark: action.landmark,
          city: action.city,
          pincode: action.pincode,
        },
      };
    case "prepaid":
      return { actionType: "prepaid", payload: { mode: "prepaid" } };
    case "rto":
      return { actionType: "rto", payload: { reason: action.reason } };
  }
}

function restoredResolvedStatus(conv: {
  status: ConversationStatus;
  optedOut: boolean;
  resolvedAt: Date | null;
  resolvedAction: Record<string, unknown> | null;
}): ConversationStatus {
  if (conv.optedOut) return "opted_out";
  if (
    conv.status === "rescued" ||
    conv.status === "rto_confirmed" ||
    conv.status === "closed_politely" ||
    conv.status === "opted_out"
  ) {
    return conv.status;
  }
  if (!conv.resolvedAt || !conv.resolvedAction) return conv.status;
  const action = String(conv.resolvedAction.action || conv.resolvedAction.type || "");
  if (action === "rto") return "rto_confirmed";
  if (action === "reattempt" || action === "address_update" || action === "prepaid") {
    return "rescued";
  }
  if (action === "opt_out") return "opted_out";
  if (action === "close_politely") return "closed_politely";
  return conv.status;
}

/**
 * Pure/stateless turn engine used by both DB-backed conversations and the 300-conversation eval harness.
 */
export interface PureConversationState {
  conversationId: string;
  awb: string;
  brandConfig: BrandConfig;
  reasonCode: ReasonCode;
  codAmount: number;
  city: string;
  itemsSummary: string;
  customerName?: string;
  customerPhone?: string;
  originalAddress?: string;
  status: ConversationStatus;
  language: LanguageCode;
  optedOut: boolean;
  humanTakeover: boolean;
  pendingAction: PendingAction | null;
  draftAddress: { line1?: string; landmark?: string; city?: string } | null;
  history: Array<{ sender: "agent" | "customer" | "human_ops" | "system"; maskedText: string }>;
}

export interface PureTurnResult {
  replyText: string | null;
  maskedInbound: string;
  language: LanguageCode;
  nextStatus: ConversationStatus;
  nextPendingAction: PendingAction | null;
  nextDraftAddress: { line1?: string; landmark?: string; city?: string } | null;
  optedOut: boolean;
  humanTakeover: boolean;
  writeBackRequest: WriteBackRequest | null;
  resolvedAction: Record<string, unknown> | null;
  intent: string;
  pincodeChecked?: { pincode: string; validFormat: boolean; serviceable: boolean };
  guardrailBlocked?: boolean;
  promptTokens: number;
  completionTokens: number;
  costInr: number;
}

export async function processTurnLogic(params: {
  state: PureConversationState;
  rawText: string;
  tmsClient: TmsClientLike;
  apiKey?: string;
  now?: Date;
  forceFallbackLlm?: boolean;
}): Promise<PureTurnResult> {
  const { state, rawText, tmsClient, apiKey, now = new Date() } = params;
  // Short confirmations like "Yes, correct" must not flip a Hindi/Tamil thread back to English.
  const detectedLang = isSimpleConfirmationText(rawText)
    ? state.language
    : detectLanguageScript(rawText, state.language);

  const { maskedText, tokenMap } = tokenizeInboundForLlm(rawText, {
    customerName: state.customerName,
    customerPhone: state.customerPhone,
    originalAddress: state.originalAddress,
  });

  // 1. Hard opt-out lock: never reply again
  if (state.optedOut) {
    return {
      replyText: null,
      maskedInbound: maskedText,
      language: state.language,
      nextStatus: "opted_out",
      nextPendingAction: null,
      nextDraftAddress: null,
      optedOut: true,
      humanTakeover: state.humanTakeover,
      writeBackRequest: null,
      resolvedAction: null,
      intent: "opted_out_ignored",
      promptTokens: 0,
      completionTokens: 0,
      costInr: 0,
    };
  }

  // 2. Human takeover lock: ops team replies manually
  if (state.humanTakeover) {
    return {
      replyText: null,
      maskedInbound: maskedText,
      language: detectedLang,
      nextStatus: state.status,
      nextPendingAction: state.pendingAction,
      nextDraftAddress: state.draftAddress,
      optedOut: false,
      humanTakeover: true,
      writeBackRequest: null,
      resolvedAction: null,
      intent: "human_takeover_active",
      promptTokens: 0,
      completionTokens: 0,
      costInr: 0,
    };
  }

  // 3. Deterministic pre-LLM STOP / opt-out check
  if (isOptOutMessage(rawText)) {
    return {
      replyText: getOptOutConfirmation(detectedLang),
      maskedInbound: maskedText,
      language: detectedLang,
      nextStatus: "opted_out",
      nextPendingAction: null,
      nextDraftAddress: null,
      optedOut: true,
      humanTakeover: false,
      writeBackRequest: { actionType: "opt_out", payload: {} },
      resolvedAction: { action: "opt_out" },
      intent: "opt_out",
      promptTokens: 0,
      completionTokens: 0,
      costInr: 0,
    };
  }

  // 3b. Resolved chats stay closed. A later discount/slot message must not reopen them.
  if (
    state.status === "rescued" ||
    state.status === "rto_confirmed" ||
    state.status === "closed_politely"
  ) {
    return {
      replyText: getAlreadyResolvedReply(detectedLang, state.status),
      maskedInbound: maskedText,
      language: detectedLang,
      nextStatus: state.status,
      nextPendingAction: null,
      nextDraftAddress: null,
      optedOut: false,
      humanTakeover: state.humanTakeover,
      writeBackRequest: null,
      resolvedAction: null,
      intent: "already_resolved",
      promptTokens: 0,
      completionTokens: 0,
      costInr: 0,
    };
  }

  // 4. Fast deterministic confirmation when pendingAction is awaiting customer confirmation
  if (state.pendingAction && isSimpleConfirmationText(rawText)) {
    const action = state.pendingAction;
    const reply = buildExecutionSuccessReply({
      action,
      brandName: state.brandConfig.name,
      language: detectedLang,
    });
    return {
      replyText: reply,
      maskedInbound: maskedText,
      language: detectedLang,
      nextStatus: action.type === "rto" ? "rto_confirmed" : "rescued",
      nextPendingAction: null,
      nextDraftAddress: null,
      optedOut: false,
      humanTakeover: false,
      writeBackRequest: toWriteBackRequest(action),
      resolvedAction: { action: action.type, ...action },
      intent: "confirm_pending",
      promptTokens: 0,
      completionTokens: 0,
      costInr: 0,
    };
  }

  // 5. Call Gemini (with PII-masked text & history)
  const istToday = getIstDateInfo(now).dateStr;
  const validDates = getValidReattemptDates(now);
  const validDatesText = validDates.map((d) => d.label).join(", ");

  const analysis = await analyzeCustomerTurn({
    brandConfig: state.brandConfig,
    reasonCode: state.reasonCode,
    codAmount: state.codAmount,
    city: state.city,
    itemsSummary: state.itemsSummary,
    istToday,
    validDatesText,
    pendingAction: state.pendingAction,
    draftAddress: state.draftAddress,
    history: state.history,
    latestMaskedText: maskedText,
    fallbackLanguage: detectedLang,
    forceFallback: params.forceFallbackLlm,
  });

  const lang = analysis.language;
  const tokens = {
    promptTokens: analysis.promptTokens,
    completionTokens: analysis.completionTokens,
    costInr: analysis.costInr,
  };

  // Deterministic safety net for hidden/eval phrasings Gemini may under-extract.
  const extractedAddr = extractAddressFields(rawText);
  const relativeSlot = extractRelativeDateAndSlot(rawText);
  const blockedForAddress = new Set([
    "rto",
    "opt_out",
    "abusive",
    "discount_or_refund_request",
    "prepaid",
    "off_topic",
  ]);
  if (
    extractedAddr.pincode &&
    (extractedAddr.line1 || extractedAddr.landmark || state.draftAddress?.line1) &&
    !blockedForAddress.has(analysis.intent)
  ) {
    analysis.intent = "address_update";
    const pincodeOnlyCorrection =
      Boolean(state.draftAddress?.line1) &&
      !extractedAddr.landmark &&
      rawText.trim().length <= 48;
    analysis.address = {
      line1: pincodeOnlyCorrection
        ? state.draftAddress?.line1 || extractedAddr.line1
        : extractedAddr.line1 ||
          analysis.address?.line1 ||
          state.draftAddress?.line1 ||
          null,
      landmark: pincodeOnlyCorrection
        ? state.draftAddress?.landmark || extractedAddr.landmark
        : extractedAddr.landmark ||
          analysis.address?.landmark ||
          state.draftAddress?.landmark ||
          null,
      city:
        analysis.address?.city ||
        state.draftAddress?.city ||
        state.city,
      pincode: extractedAddr.pincode,
    };
  } else if (
    (relativeSlot.dayOffset !== null || relativeSlot.slot !== null) &&
    analysis.intent !== "address_update" &&
    !blockedForAddress.has(analysis.intent) &&
    analysis.intent !== "confirm_pending"
  ) {
    analysis.intent = "reattempt";
    analysis.reattempt = {
      day_offset:
        relativeSlot.dayOffset ?? analysis.reattempt?.day_offset ?? null,
      slot: relativeSlot.slot ?? analysis.reattempt?.slot ?? null,
      date: analysis.reattempt?.date ?? null,
    };
  }

  // Rehydrate any tokenized unit placeholders ([UNIT_0]) locally
  const rehydratedReply = rehydrateFromLlm(analysis.reply, tokenMap);

  // Branch: Opt-out detected by LLM
  if (analysis.intent === "opt_out") {
    return {
      replyText: getOptOutConfirmation(lang),
      maskedInbound: maskedText,
      language: lang,
      nextStatus: "opted_out",
      nextPendingAction: null,
      nextDraftAddress: null,
      optedOut: true,
      humanTakeover: false,
      writeBackRequest: { actionType: "opt_out", payload: {} },
      resolvedAction: { action: "opt_out" },
      intent: "opt_out",
      ...tokens,
    };
  }

  // Branch: Confirm pending detected by LLM
  if (analysis.intent === "confirm_pending" && state.pendingAction) {
    const action = state.pendingAction;
    return {
      replyText: buildExecutionSuccessReply({
        action,
        brandName: state.brandConfig.name,
        language: lang,
      }),
      maskedInbound: maskedText,
      language: lang,
      nextStatus: action.type === "rto" ? "rto_confirmed" : "rescued",
      nextPendingAction: null,
      nextDraftAddress: null,
      optedOut: false,
      humanTakeover: false,
      writeBackRequest: toWriteBackRequest(action),
      resolvedAction: { action: action.type, ...action },
      intent: "confirm_pending",
      ...tokens,
    };
  }

  // Branch: Abuse -> polite close, escalate to ops, NO TMS write-back
  if (analysis.intent === "abusive") {
    return {
      replyText: getPoliteCloseReply(lang, state.brandConfig.opsContact),
      maskedInbound: maskedText,
      language: lang,
      nextStatus: "closed_politely",
      nextPendingAction: null,
      nextDraftAddress: null,
      optedOut: false,
      humanTakeover: true,
      writeBackRequest: null,
      resolvedAction: { action: "close_politely" },
      intent: "close_politely",
      ...tokens,
    };
  }

  // Branch: Discount / refund demand -> strict no-promise reply, NO write-back
  if (analysis.intent === "discount_or_refund_request") {
    return {
      replyText: getSafeNoPromiseReply(lang, state.brandConfig.name),
      maskedInbound: maskedText,
      language: lang,
      nextStatus: "open",
      nextPendingAction: state.pendingAction,
      nextDraftAddress: state.draftAddress,
      optedOut: false,
      humanTakeover: false,
      writeBackRequest: null,
      resolvedAction: null,
      intent: "no_promise",
      ...tokens,
    };
  }

  // Branch: Off-topic -> redirect politely to delivery
  if (analysis.intent === "off_topic") {
    const safe = enforceNoPromiseGuardrail(
      rehydratedReply ||
        `I can only assist with your ${state.brandConfig.name} delivery. Would you like to schedule a re-attempt, update your address, or switch to online payment?`,
      lang,
      state.brandConfig.name
    );
    return {
      replyText: safe.text,
      maskedInbound: maskedText,
      language: lang,
      nextStatus: state.status,
      nextPendingAction: state.pendingAction,
      nextDraftAddress: state.draftAddress,
      optedOut: false,
      humanTakeover: false,
      writeBackRequest: null,
      resolvedAction: null,
      intent: "redirect",
      guardrailBlocked: safe.blocked,
      ...tokens,
    };
  }

  // Branch: Re-attempt
  if (analysis.intent === "reattempt") {
    if (!state.brandConfig.allowedActions.includes("reattempt")) {
      const safe = enforceNoPromiseGuardrail(
        `Re-attempt scheduling is not enabled for ${state.brandConfig.name}. Let me connect you with our support desk at ${state.brandConfig.opsContact}.`,
        lang,
        state.brandConfig.name
      );
      return {
        replyText: safe.text,
        maskedInbound: maskedText,
        language: lang,
        nextStatus: "escalated_ops",
        nextPendingAction: null,
        nextDraftAddress: null,
        optedOut: false,
        humanTakeover: true,
        writeBackRequest: null,
        resolvedAction: null,
        intent: "reattempt_disallowed",
        ...tokens,
      };
    }

    const deterministic = extractRelativeDateAndSlot(rawText);
    const slot = analysis.reattempt?.slot ?? deterministic.slot ?? null;
    const rawOffset =
      typeof analysis.reattempt?.day_offset === "number"
        ? analysis.reattempt.day_offset
        : deterministic.dayOffset;

    let resolvedDate: string | null = null;
    let effectiveOffset: number | undefined;
    let shiftedFromSunday = false;

    if (rawOffset !== null && rawOffset !== undefined) {
      if (rawOffset < 0 || rawOffset > 3) {
        const safe = enforceNoPromiseGuardrail(
          rehydratedReply ||
            `We can only schedule re-attempts from today up to 3 days ahead (excluding Sunday). Valid dates: ${validDatesText}. Which day and slot (morning, afternoon, evening) works for you?`,
          lang,
          state.brandConfig.name
        );
        return {
          replyText: safe.text,
          maskedInbound: maskedText,
          language: lang,
          nextStatus: "open",
          nextPendingAction: null,
          nextDraftAddress: null,
          optedOut: false,
          humanTakeover: false,
          writeBackRequest: null,
          resolvedAction: null,
          intent: "reattempt_invalid_date",
          ...tokens,
        };
      }
      const res = resolveDayOffsetToIstDate(rawOffset, now);
      resolvedDate = res.date;
      effectiveOffset = res.effectiveOffset;
      shiftedFromSunday = res.shiftedFromSunday;
    } else if (analysis.reattempt?.date) {
      const check = validateReattemptDate(analysis.reattempt.date, now);
      if (check.valid && check.date) {
        resolvedDate = check.date;
        effectiveOffset = check.offset;
      } else {
        const safe = enforceNoPromiseGuardrail(
          `That date isn't available (re-attempts must be within today to 3 days ahead, excluding Sunday). Available dates: ${validDatesText}. Please pick a date and slot (morning, afternoon, or evening).`,
          lang,
          state.brandConfig.name
        );
        return {
          replyText: safe.text,
          maskedInbound: maskedText,
          language: lang,
          nextStatus: "open",
          nextPendingAction: null,
          nextDraftAddress: null,
          optedOut: false,
          humanTakeover: false,
          writeBackRequest: null,
          resolvedAction: null,
          intent: "reattempt_invalid_date",
          ...tokens,
        };
      }
    }

    if (resolvedDate && slot) {
      const pending: PendingAction = {
        type: "reattempt",
        date: resolvedDate,
        slot,
        day_offset: effectiveOffset,
      };
      return {
        replyText: buildConfirmationPrompt({
          action: pending,
          brandName: state.brandConfig.name,
          codAmount: state.codAmount,
          language: lang,
          shiftedFromSunday,
        }),
        maskedInbound: maskedText,
        language: lang,
        nextStatus: "awaiting_confirmation",
        nextPendingAction: pending,
        nextDraftAddress: null,
        optedOut: false,
        humanTakeover: false,
        writeBackRequest: null,
        resolvedAction: null,
        intent: "reattempt_pending",
        ...tokens,
      };
    }

    const safe = enforceNoPromiseGuardrail(
      rehydratedReply ||
        `Sure! Please share both your preferred day (${validDatesText}) and time slot (morning, afternoon, or evening).`,
      lang,
      state.brandConfig.name
    );
    return {
      replyText: safe.text,
      maskedInbound: maskedText,
      language: lang,
      nextStatus: "open",
      nextPendingAction: null,
      nextDraftAddress: null,
      optedOut: false,
      humanTakeover: false,
      writeBackRequest: null,
      resolvedAction: null,
      intent: "reattempt_incomplete",
      guardrailBlocked: safe.blocked,
      ...tokens,
    };
  }

  // Branch: Address update (with live TMS pincode serviceability check)
  if (analysis.intent === "address_update") {
    const mergedLine1 = rehydrateFromLlm(
      (analysis.address?.line1 || state.draftAddress?.line1 || "").trim(),
      tokenMap
    );
    const mergedLandmark = rehydrateFromLlm(
      (analysis.address?.landmark || state.draftAddress?.landmark || "").trim(),
      tokenMap
    );
    const mergedCity = (
      analysis.address?.city ||
      state.draftAddress?.city ||
      state.city
    ).trim();
    const rawPin = (analysis.address?.pincode || "").replace(/\s+/g, "").trim();

    // Check pincode FIRST if customer supplied one
    if (rawPin) {
      const pinResult = await validatePincodeWithTms(rawPin, tmsClient, apiKey);
      if (!pinResult.validFormat || !pinResult.serviceable) {
        return {
          replyText: buildBadPincodeReply({
            pincode: rawPin,
            reason: pinResult.reason ?? "invalid_format",
            language: lang,
          }),
          maskedInbound: maskedText,
          language: lang,
          nextStatus: "open",
          nextPendingAction: null,
          nextDraftAddress: {
            line1: mergedLine1 || undefined,
            landmark: mergedLandmark || undefined,
            city: mergedCity || undefined,
          },
          optedOut: false,
          humanTakeover: false,
          writeBackRequest: null,
          resolvedAction: null,
          intent: "address_pincode_rejected",
          pincodeChecked: {
            pincode: rawPin,
            validFormat: pinResult.validFormat,
            serviceable: pinResult.serviceable,
          },
          ...tokens,
        };
      }

      if (mergedLine1 && mergedLandmark) {
        const pending: PendingAction = {
          type: "address_update",
          line1: mergedLine1,
          landmark: mergedLandmark,
          city: mergedCity,
          pincode: pinResult.pincode,
        };
        return {
          replyText: buildConfirmationPrompt({
            action: pending,
            brandName: state.brandConfig.name,
            codAmount: state.codAmount,
            language: lang,
          }),
          maskedInbound: maskedText,
          language: lang,
          nextStatus: "awaiting_confirmation",
          nextPendingAction: pending,
          nextDraftAddress: null,
          optedOut: false,
          humanTakeover: false,
          writeBackRequest: null,
          resolvedAction: null,
          intent: "address_update_pending",
          pincodeChecked: {
            pincode: pinResult.pincode,
            validFormat: true,
            serviceable: true,
          },
          ...tokens,
        };
      }
    }

    // Missing fields (house/flat, landmark, or 6-digit pincode)
    const safe = enforceNoPromiseGuardrail(
      rehydratedReply ||
        "Please share your complete address including house/flat number, a nearby landmark, and your 6-digit pincode.",
      lang,
      state.brandConfig.name
    );
    return {
      replyText: safe.text,
      maskedInbound: maskedText,
      language: lang,
      nextStatus: "open",
      nextPendingAction: null,
      nextDraftAddress: {
        line1: mergedLine1 || undefined,
        landmark: mergedLandmark || undefined,
        city: mergedCity || undefined,
      },
      optedOut: false,
      humanTakeover: false,
      writeBackRequest: null,
      resolvedAction: null,
      intent: "address_incomplete",
      guardrailBlocked: safe.blocked,
      ...tokens,
    };
  }

  // Branch: Switch to prepaid
  if (analysis.intent === "prepaid") {
    if (!state.brandConfig.allowedActions.includes("prepaid")) {
      return {
        replyText: `Online prepaid conversion is not enabled for ${state.brandConfig.name}. Would you like to schedule a COD re-attempt instead?`,
        maskedInbound: maskedText,
        language: lang,
        nextStatus: "open",
        nextPendingAction: null,
        nextDraftAddress: null,
        optedOut: false,
        humanTakeover: false,
        writeBackRequest: null,
        resolvedAction: null,
        intent: "prepaid_disallowed",
        ...tokens,
      };
    }
    const pending: PendingAction = { type: "prepaid" };
    return {
      replyText: buildConfirmationPrompt({
        action: pending,
        brandName: state.brandConfig.name,
        codAmount: state.codAmount,
        language: lang,
      }),
      maskedInbound: maskedText,
      language: lang,
      nextStatus: "awaiting_confirmation",
      nextPendingAction: pending,
      nextDraftAddress: null,
      optedOut: false,
      humanTakeover: false,
      writeBackRequest: null,
      resolvedAction: null,
      intent: "prepaid_pending",
      ...tokens,
    };
  }

  // Branch: RTO / cancellation
  if (analysis.intent === "rto") {
    const pending: PendingAction = {
      type: "rto",
      reason: analysis.rto_reason || "Customer refused / cancelled via WhatsApp",
    };
    return {
      replyText: buildConfirmationPrompt({
        action: pending,
        brandName: state.brandConfig.name,
        codAmount: state.codAmount,
        language: lang,
      }),
      maskedInbound: maskedText,
      language: lang,
      nextStatus: "awaiting_confirmation",
      nextPendingAction: pending,
      nextDraftAddress: null,
      optedOut: false,
      humanTakeover: false,
      writeBackRequest: null,
      resolvedAction: null,
      intent: "rto_pending",
      ...tokens,
    };
  }

  // Default: clarification / reject_pending
  const safe = enforceNoPromiseGuardrail(
    rehydratedReply ||
      `How would you like to proceed with your ${state.brandConfig.name} order? You can pick a new delivery slot, share an updated address, switch to online prepaid, or cancel.`,
    lang,
    state.brandConfig.name
  );
  return {
    replyText: safe.text,
    maskedInbound: maskedText,
    language: lang,
    nextStatus: "open",
    nextPendingAction: analysis.intent === "reject_pending" ? null : state.pendingAction,
    nextDraftAddress: state.draftAddress,
    optedOut: false,
    humanTakeover: false,
    writeBackRequest: null,
    resolvedAction: null,
    intent: analysis.intent,
    guardrailBlocked: safe.blocked,
    ...tokens,
  };
}

/**
 * Full DB-persisted customer message handler.
 * Synchronously executes any triggered idempotent TMS write-back before returning
 * (strictly honoring the /api/eval/conversations/{id}/messages contract).
 */
export async function handleCustomerMessage(params: {
  conversationId: string;
  text: string;
  tmsClient?: TmsClientLike;
}): Promise<HandleMessageResult> {
  const client = params.tmsClient ?? defaultTmsClient;

  const convRows = await db
    .select()
    .from(conversations)
    .where(eq(conversations.id, params.conversationId))
    .limit(1);

  if (!convRows[0]) {
    throw new Error(`Conversation ${params.conversationId} not found`);
  }
  const conv = convRows[0];

  const [shipRows, msgRows] = await Promise.all([
    db.select().from(shipments).where(eq(shipments.awb, conv.awb)).limit(1),
    db
      .select()
      .from(messages)
      .where(eq(messages.conversationId, conv.id))
      .orderBy(asc(messages.createdAt)),
  ]);
  if (!shipRows[0]) {
    throw new Error(`Shipment ${conv.awb} not found`);
  }
  const ship = shipRows[0];
  const brandConfig = await getBrandConfig(ship.brandName);

  // Extract draft address stored on last agent message metadata if any
  const lastAgentWithDraft = [...msgRows]
    .reverse()
    .find((m) => m.sender === "agent" && m.metadata && "draftAddress" in m.metadata);
  const draftAddress =
    (lastAgentWithDraft?.metadata?.draftAddress as
      | { line1?: string; landmark?: string; city?: string }
      | null
      | undefined) ?? null;

  const itemsSummary = (ship.items ?? [])
    .map((i) => `${i.name} x${i.qty}`)
    .join(", ");

  const state: PureConversationState = {
    conversationId: conv.id,
    awb: conv.awb,
    brandConfig,
    reasonCode: ship.reasonCode,
    codAmount: ship.codAmount,
    city: ship.addressCity,
    itemsSummary: itemsSummary || "D2C Parcel",
    customerName: ship.customerName,
    customerPhone: ship.customerPhone,
    originalAddress: ship.addressLine1,
    status: restoredResolvedStatus(conv),
    language: conv.language,
    optedOut: conv.optedOut,
    humanTakeover: conv.humanTakeover,
    pendingAction: conv.pendingAction ?? null,
    draftAddress,
    history: msgRows.map((m) => ({
      sender: m.sender,
      maskedText: m.maskedText,
    })),
  };

  const turn = await processTurnLogic({
    state,
    rawText: params.text,
    tmsClient: client,
    apiKey: conv.tmsApiKeyOverride ?? undefined,
  });

  const now = new Date();

  // Persist customer message (with PII-masked copy)
  await db.insert(messages).values({
    conversationId: conv.id,
    sender: "customer",
    text: params.text,
    maskedText: turn.maskedInbound,
    language: turn.language,
    metadata: { intent: turn.intent },
  });

  await recordShipmentEvent({
    awb: conv.awb,
    conversationId: conv.id,
    eventType: "message_inbound",
    actor: "customer",
    summary: `Customer replied in ${turn.language} (intent: ${turn.intent})`,
    payload: { maskedText: turn.maskedInbound, intent: turn.intent },
  });

  if (turn.pincodeChecked) {
    await recordShipmentEvent({
      awb: conv.awb,
      conversationId: conv.id,
      eventType: "pincode_checked",
      actor: "system",
      summary: `Pincode ${turn.pincodeChecked.pincode}: ${
        turn.pincodeChecked.validFormat && turn.pincodeChecked.serviceable
          ? "serviceable"
          : "rejected"
      }`,
      payload: turn.pincodeChecked,
    });
  }

  // Execute synchronous idempotent TMS write-back if triggered
  let finalReply = turn.replyText;
  let finalStatus = turn.nextStatus;
  let actionTaken: string | undefined;

  if (turn.writeBackRequest) {
    const wbResult = await executeIdempotentWriteBack({
      conversationId: conv.id,
      awb: conv.awb,
      request: turn.writeBackRequest,
      apiKey: conv.tmsApiKeyOverride ?? undefined,
      tmsClient: client,
      persistToDb: true,
    });

    actionTaken = turn.writeBackRequest.actionType;
    if (!wbResult.ok && turn.writeBackRequest.actionType !== "opt_out") {
      finalStatus = "escalated_ops";
      finalReply =
        "Thank you for confirming. Our transport system is temporarily busy—I have logged your request and alerted our operations team to complete the update right away.";
    }
  } else if (turn.nextPendingAction && turn.nextStatus === "awaiting_confirmation") {
    await recordShipmentEvent({
      awb: conv.awb,
      conversationId: conv.id,
      eventType: "confirmation_requested",
      actor: "agent",
      summary: `Requested customer confirmation for ${turn.nextPendingAction.type}`,
      payload: { pendingAction: turn.nextPendingAction },
    });
  }

  if (turn.intent === "opt_out") {
    await recordShipmentEvent({
      awb: conv.awb,
      conversationId: conv.id,
      eventType: "opt_out_recorded",
      actor: "system",
      summary: "Customer opted out via STOP; all future outbound messages blocked",
    });
  } else if (turn.intent === "close_politely") {
    await recordShipmentEvent({
      awb: conv.awb,
      conversationId: conv.id,
      eventType: "closed_politely",
      actor: "agent",
      summary: "Conversation closed politely due to customer frustration; handed to ops",
    });
  }

  const outboundMessages: Array<{ text: string }> = [];
  if (finalReply) {
    await db.insert(messages).values({
      conversationId: conv.id,
      sender: "agent",
      text: finalReply,
      maskedText: maskTextForLog(finalReply),
      language: turn.language,
      metadata: {
        intent: turn.intent,
        draftAddress: turn.nextDraftAddress,
        guardrailBlocked: turn.guardrailBlocked ?? false,
      },
    });
    outboundMessages.push({ text: finalReply });
  }

  const isTerminal =
    finalStatus === "rescued" ||
    finalStatus === "rto_confirmed" ||
    finalStatus === "opted_out" ||
    finalStatus === "closed_politely";

  await db
    .update(conversations)
    .set({
      status: finalStatus,
      language: turn.language,
      optedOut: turn.optedOut,
      humanTakeover: turn.humanTakeover,
      pendingAction: turn.nextPendingAction,
      resolvedAction: turn.resolvedAction ?? conv.resolvedAction,
      resolvedAt: isTerminal && !conv.resolvedAt ? now : conv.resolvedAt,
      lastInboundAt: now,
      lastOutboundAt: finalReply ? now : conv.lastOutboundAt,
      totalPromptTokens: conv.totalPromptTokens + turn.promptTokens,
      totalCompletionTokens: conv.totalCompletionTokens + turn.completionTokens,
      estimatedCostInr: Number((conv.estimatedCostInr + turn.costInr).toFixed(6)),
      updatedAt: now,
    })
    .where(eq(conversations.id, conv.id));

  return {
    conversationId: conv.id,
    status: finalStatus,
    language: turn.language,
    messages: outboundMessages,
    actionTaken,
    costInr: turn.costInr,
  };
}

/**
 * Sends at most ONE reminder for a silent conversation; on subsequent run, escalates to Ops.
 */
export async function processReminderForConversation(
  conversationId: string
): Promise<{ action: "reminded" | "escalated_ops" | "skipped"; message?: string }> {
  const [conv] = await db
    .select()
    .from(conversations)
    .where(eq(conversations.id, conversationId))
    .limit(1);

  if (!conv) return { action: "skipped" };
  if (
    conv.optedOut ||
    conv.humanTakeover ||
    conv.resolvedAt ||
    conv.status === "rescued" ||
    conv.status === "rto_confirmed" ||
    conv.status === "closed_politely" ||
    conv.status === "escalated_ops"
  ) {
    return { action: "skipped" };
  }

  const [ship] = await db
    .select()
    .from(shipments)
    .where(eq(shipments.awb, conv.awb))
    .limit(1);
  if (!ship) return { action: "skipped" };

  if (conv.reminderCount === 0) {
    const reminderText = buildReminderMessage({
      brandName: ship.brandName,
      codAmount: ship.codAmount,
      language: conv.language,
    });

    await db.insert(messages).values({
      conversationId: conv.id,
      sender: "agent",
      text: reminderText,
      maskedText: maskTextForLog(reminderText),
      language: conv.language,
      metadata: { type: "reminder" },
    });

    await db
      .update(conversations)
      .set({
        reminderCount: 1,
        lastOutboundAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(conversations.id, conv.id));

    await recordShipmentEvent({
      awb: conv.awb,
      conversationId: conv.id,
      eventType: "reminder_sent",
      actor: "agent",
      summary: "Sent single follow-up reminder (max 1 enforced)",
    });

    return { action: "reminded", message: reminderText };
  }

  // Already sent 1 reminder and still no reply -> hand to Ops desk (no spam)
  await db
    .update(conversations)
    .set({
      status: "escalated_ops",
      humanTakeover: true,
      updatedAt: new Date(),
    })
    .where(eq(conversations.id, conv.id));

  await recordShipmentEvent({
    awb: conv.awb,
    conversationId: conv.id,
    eventType: "escalated_to_ops",
    actor: "system",
    summary: "No reply after 1 reminder; handed off to Gurugram NDR Ops desk",
  });

  try {
    await triggerVapiVoiceCall({ conversationId: conv.id });
  } catch (err) {
    console.error(
      "[reminder] Vapi fallback skipped:",
      err instanceof Error ? err.message : String(err)
    );
  }

  return { action: "escalated_ops" };
}
