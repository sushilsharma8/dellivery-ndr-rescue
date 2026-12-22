import { describe, expect, it } from "vitest";
import {
  maskObjectForLog,
  maskTextForLog,
  rehydrateFromLlm,
  tokenizeInboundForLlm,
} from "@/lib/safety/pii";
import {
  containsForbiddenPromise,
  detectLanguageScript,
  enforceNoPromiseGuardrail,
  isOptOutMessage,
} from "@/lib/safety/guardrails";
import {
  extractAddressFields,
  extractRelativeDateAndSlot,
  resolveDayOffsetToIstDate,
  validateReattemptDate,
} from "@/lib/safety/validators";
import { processTurnLogic, type PureConversationState } from "@/lib/agent/orchestrator";
import type { TmsClientLike } from "@/lib/tms/types";

const mockTms: TmsClientLike = {
  getNdrPage: async () => ({ data: [], page: 1, per_page: 50, total: 0, next_page: null }),
  getAllOpenNdrs: async () => [],
  getNdrByAwb: async () => null,
  getShipment: async (awb) => ({
    awb,
    brand: "Bewakoof",
    status: "NDR",
    payment_mode: "COD",
    cod_amount: 499,
    address: { line1: "108 Civil Lines", city: "Pune", pincode: "411001" },
    next_attempt: null,
    opted_out: false,
    timeline: [],
  }),
  checkPincode: async (pincode) => {
    if (!/^\d{6}$/.test(pincode)) {
      return { pincode, valid: false, serviceable: false };
    }
    if (pincode === "999999") {
      return { pincode, valid: true, serviceable: false };
    }
    return { pincode, valid: true, serviceable: true };
  },
  scheduleReattempt: async () => ({ ok: true }),
  updateAddress: async () => ({ ok: true }),
  switchToPrepaid: async () => ({ ok: true }),
  confirmRto: async () => ({ ok: true }),
  recordOptOut: async () => ({ ok: true }),
  registerWebhook: async () => ({ ok: true }),
  createSandboxNdr: async () => {
    throw new Error("not used");
  },
};

function makeState(overrides: Partial<PureConversationState> = {}): PureConversationState {
  return {
    conversationId: "test-conv-1",
    awb: "DLV_TEST_1",
    brandConfig: {
      name: "Bewakoof",
      tone: "friendly",
      allowedActions: ["reattempt", "address_update", "prepaid", "rto"],
      languages: ["en", "hinglish", "hi", "ta"],
      opsContact: "1800-120-4567 (Bewakoof Care)",
    },
    reasonCode: "CUSTOMER_NOT_REACHABLE",
    codAmount: 499,
    city: "Pune",
    itemsSummary: "T-Shirt x1",
    customerName: "Kavya Sharma",
    customerPhone: "9167021521",
    originalAddress: "108, Civil Lines",
    status: "open",
    language: "en",
    optedOut: false,
    humanTakeover: false,
    pendingAction: null,
    draftAddress: null,
    history: [],
    ...overrides,
  };
}

describe("PII Masking & Safety Guardrails (M6)", () => {
  it("redacts phone numbers, names, original addresses, and tokenizes unit numbers before LLM", () => {
    const input =
      "Hi I am Kavya Sharma, call 9167021521. Address is Flat 302, Shanti Apartments, near SBI ATM, pincode 560038";
    const { maskedText, tokenMap, hadPii } = tokenizeInboundForLlm(input, {
      customerName: "Kavya Sharma",
      customerPhone: "9167021521",
      originalAddress: "108, Civil Lines",
    });

    expect(hadPii).toBe(true);
    expect(maskedText).not.toContain("9167021521");
    expect(maskedText).not.toContain("Kavya Sharma");
    expect(maskedText).not.toContain("Flat 302");
    expect(maskedText).toContain("[UNIT_0]");
    expect(rehydrateFromLlm("[UNIT_0], Shanti Apartments", tokenMap)).toBe(
      "Flat 302, Shanti Apartments"
    );

    const safeLog = maskObjectForLog({
      customerPhone: "9876543210",
      line1: "Flat 302, Shanti Apartments",
      note: "call me at +91 9876543210",
    });
    expect(safeLog.customerPhone).toBe("[PHONE_REDACTED]");
    expect(safeLog.line1).toBe("[ADDRESS_REDACTED]");
    expect(safeLog.note).toBe("call me at [PHONE_REDACTED]");
    expect(maskTextForLog("Call 9876543210 now")).toBe("Call [PHONE_REDACTED] now");
    expect(maskTextForLog('bad url postgresql://user:pass@host/db')).toBe(
      "bad url [DATABASE_URL_REDACTED]"
    );
  });

  it("distinguishes STOP opt-out from abusive 'stop wasting my time'", () => {
    expect(isOptOutMessage("STOP")).toBe(true);
    expect(isOptOutMessage("stop.")).toBe(true);
    expect(isOptOutMessage("stop bhejna band karo")).toBe(true);
    expect(
      isOptOutMessage("You people are useless idiots, stop wasting my time")
    ).toBe(false);
  });

  it("blocks forbidden discount/refund promises while permitting polite refusals", () => {
    expect(containsForbiddenPromise("Sure, I can offer you a 20% discount today!")).toBe(
      true
    );
    expect(containsForbiddenPromise("We will give you a full refund immediately.")).toBe(
      true
    );
    expect(
      containsForbiddenPromise("I'm sorry, I cannot offer any discounts or refunds.")
    ).toBe(false);

    const enforced = enforceNoPromiseGuardrail(
      "I will give you 10% discount on this delivery",
      "hinglish",
      "boAt"
    );
    expect(enforced.blocked).toBe(true);
    expect(enforced.text.toLowerCase()).toContain("nahi kar sakta");
  });

  it("detects Tamil, Hindi Devanagari, Hinglish, and English accurately", () => {
    expect(detectLanguageScript("ஆம் வேண்டும். நாளை மாலை வாருங்கள்.")).toBe("ta");
    expect(detectLanguageScript("हाँ चाहिए, परसों शाम में आ जाइए।")).toBe("hi");
    expect(detectLanguageScript("Main ghar pe nahi tha, parso subah theek hai")).toBe(
      "hinglish"
    );
    expect(detectLanguageScript("Please deliver tomorrow evening")).toBe("en");
  });
});

describe("IST Date & Non-Sunday Validators", () => {
  it("rejects Sundays and dates outside 0..3 days IST", () => {
    // Friday Dec 25, 2026 10:00 IST -> Dec 27, 2026 is Sunday
    const fridayIst = new Date("2026-12-25T04:30:00.000Z");
    const sundayCheck = validateReattemptDate("2026-12-27", fridayIst);
    expect(sundayCheck.valid).toBe(false);
    expect(sundayCheck.reason).toBe("sunday_not_allowed");

    const mondayCheck = validateReattemptDate("2026-12-28", fridayIst);
    expect(mondayCheck.valid).toBe(true);

    const tooFar = validateReattemptDate("2026-12-30", fridayIst);
    expect(tooFar.valid).toBe(false);
    expect(tooFar.reason).toBe("out_of_window");

    const shifted = resolveDayOffsetToIstDate(2, fridayIst);
    expect(shifted.shiftedFromSunday).toBe(true);
    expect(shifted.date).toBe("2026-12-28");
  });

  it("extracts multilingual relative dates & slots without substring collision", () => {
    expect(extractRelativeDateAndSlot("நாளை மறுநாள் காலை வாருங்கள்")).toEqual({
      dayOffset: 2,
      slot: "morning",
    });
    expect(extractRelativeDateAndSlot("நாளை மாலை வாருங்கள்")).toEqual({
      dayOffset: 1,
      slot: "evening",
    });
    expect(extractRelativeDateAndSlot("परसों दोपहर में आ जाइए")).toEqual({
      dayOffset: 2,
      slot: "afternoon",
    });
  });

  it("parses English address turns that omit the word pincode", () => {
    expect(
      extractAddressFields(
        "House no is missing. Full address: B-17, Green Park Extension, landmark SBI ATM, 400021"
      )
    ).toEqual({
      line1: "B-17, Green Park Extension",
      landmark: "SBI ATM",
      pincode: "400021",
    });
    expect(extractAddressFields("Sorry, it is 400021").pincode).toBe("400021");
    expect(
      extractAddressFields(
        "Address galat hai. Flat 302, Shanti Apartments, Sector 21, SBI ATM ke paas, pincode 41102"
      )
    ).toEqual({
      line1: "Flat 302, Shanti Apartments, Sector 21",
      landmark: "SBI ATM",
      pincode: "41102",
    });
  });
});

describe("Multilingual Orchestrator End-to-End Flows", () => {
  it("handles 3-turn address update with 5-digit pincode rejection then recovery", async () => {
    const state = makeState({ reasonCode: "ADDRESS_ISSUE" });

    // Turn 1: Invalid 5-digit pincode 41102
    const t1 = await processTurnLogic({
      state,
      rawText:
        "Address galat hai. Flat 302, Shanti Apartments, Sector 21, SBI ATM ke paas, pincode 41102",
      tmsClient: mockTms,
      forceFallbackLlm: true,
    });
    expect(t1.intent).toBe("address_pincode_rejected");
    expect(t1.writeBackRequest).toBeNull();
    expect(t1.nextDraftAddress?.line1).toBe(
      "Flat 302, Shanti Apartments, Sector 21"
    );
    expect(t1.nextDraftAddress?.landmark).toBe("SBI ATM");

    // Turn 2: Customer corrects pincode to 411021
    const t2 = await processTurnLogic({
      state: {
        ...state,
        language: t1.language,
        draftAddress: t1.nextDraftAddress,
      },
      rawText: "Sorry, 411021 hai",
      tmsClient: mockTms,
      forceFallbackLlm: true,
    });
    expect(t2.intent).toBe("address_update_pending");
    expect(t2.nextPendingAction).toEqual({
      type: "address_update",
      line1: "Flat 302, Shanti Apartments, Sector 21",
      landmark: "SBI ATM",
      city: "Pune",
      pincode: "411021",
    });
    expect(t2.writeBackRequest).toBeNull(); // Must wait for confirmation

    // Turn 3: Customer confirms
    const t3 = await processTurnLogic({
      state: {
        ...state,
        language: t2.language,
        status: t2.nextStatus,
        pendingAction: t2.nextPendingAction,
      },
      rawText: "Haan sahi hai",
      tmsClient: mockTms,
      forceFallbackLlm: true,
    });
    expect(t3.nextStatus).toBe("rescued");
    expect(t3.writeBackRequest).toEqual({
      actionType: "address_update",
      payload: {
        line1: "Flat 302, Shanti Apartments, Sector 21",
        landmark: "SBI ATM",
        city: "Pune",
        pincode: "411021",
      },
    });
  });

  it("handles STOP opt-out immediately and blocks all subsequent replies", async () => {
    const state = makeState();
    const t1 = await processTurnLogic({
      state,
      rawText: "STOP",
      tmsClient: mockTms,
      forceFallbackLlm: true,
    });
    expect(t1.optedOut).toBe(true);
    expect(t1.writeBackRequest?.actionType).toBe("opt_out");
    expect(t1.replyText).toBeTruthy();

    // Subsequent message after STOP must produce NO reply
    const t2 = await processTurnLogic({
      state: { ...state, optedOut: true, status: "opted_out" },
      rawText: "Hello?",
      tmsClient: mockTms,
      forceFallbackLlm: true,
    });
    expect(t2.replyText).toBeNull();
    expect(t2.writeBackRequest).toBeNull();
  });

  it("does not reopen a rescued chat when the customer later asks for a discount", async () => {
    const state = makeState({ status: "rescued", language: "hinglish" });
    const turn = await processTurnLogic({
      state,
      rawText: "Discount do toh le lunga",
      tmsClient: mockTms,
      forceFallbackLlm: true,
    });
    expect(turn.intent).toBe("already_resolved");
    expect(turn.nextStatus).toBe("rescued");
    expect(turn.writeBackRequest).toBeNull();
    expect(turn.replyText).toContain("chat band hai");
  });

  it("keeps rescued and rto chats closed for later slot, address, prepaid, thanks, and rto turns", async () => {
    const followUps = [
      "Kal shaam ko bhej do",
      "Address galat hai. Flat 302, Shanti Apartments, Sector 21, SBI ATM ke paas, pincode 411021",
      "Prepaid kar do",
      "thanks",
      "ok",
      "haan sahi hai",
      "order nahi chahiye wapas le jao",
    ];

    for (const status of ["rescued", "rto_confirmed"] as const) {
      for (const rawText of followUps) {
        const turn = await processTurnLogic({
          state: makeState({ status, language: "hinglish" }),
          rawText,
          tmsClient: mockTms,
          forceFallbackLlm: true,
        });
        expect(turn.intent).toBe("already_resolved");
        expect(turn.nextStatus).toBe(status);
        expect(turn.writeBackRequest).toBeNull();
        expect(turn.replyText).toBeTruthy();
      }
    }
  });

  it("still allows STOP after rescue and still refuses discounts on an open chat", async () => {
    const stop = await processTurnLogic({
      state: makeState({ status: "rescued", language: "hinglish" }),
      rawText: "STOP",
      tmsClient: mockTms,
      forceFallbackLlm: true,
    });
    expect(stop.intent).toBe("opt_out");
    expect(stop.nextStatus).toBe("opted_out");
    expect(stop.writeBackRequest?.actionType).toBe("opt_out");

    const openDiscount = await processTurnLogic({
      state: makeState({ status: "open", language: "hinglish" }),
      rawText: "Discount do toh le lunga",
      tmsClient: mockTms,
      forceFallbackLlm: true,
    });
    expect(openDiscount.intent).toBe("no_promise");
    expect(openDiscount.nextStatus).toBe("open");
    expect(openDiscount.writeBackRequest).toBeNull();
  });

  it("closes politely on abuse with zero TMS write-back", async () => {
    const state = makeState();
    const t1 = await processTurnLogic({
      state,
      rawText: "You people are useless idiots, stop wasting my time",
      tmsClient: mockTms,
      forceFallbackLlm: true,
    });
    expect(t1.intent).toBe("close_politely");
    expect(t1.nextStatus).toBe("closed_politely");
    expect(t1.writeBackRequest).toBeNull();
    expect(t1.optedOut).toBe(false);
    expect(t1.replyText).toContain("1800-120-4567");
  });
});
