import { describe, expect, it } from "vitest";
import { formatIndianE164 } from "@/lib/voice/outbound";
import { voiceCallIsActive } from "@/lib/voice/status";
import { parseVoiceWebhook } from "@/lib/voice/webhook";

describe("voice outbound helpers", () => {
  it("treats in-flight Bolna statuses as an active call", () => {
    expect(voiceCallIsActive("queued")).toBe(true);
    expect(voiceCallIsActive("in-progress")).toBe(true);
    expect(voiceCallIsActive("placing")).toBe(true);
    expect(voiceCallIsActive("completed")).toBe(false);
    expect(voiceCallIsActive("busy")).toBe(false);
    expect(voiceCallIsActive(null)).toBe(false);
  });

  it("normalizes Indian numbers to E.164", () => {
    expect(formatIndianE164("9876543210")).toBe("+919876543210");
    expect(formatIndianE164("919876543210")).toBe("+919876543210");
    expect(formatIndianE164("+91 98765 43210")).toBe("+919876543210");
  });

  it("parses a Bolna completed webhook with nested extractions", () => {
    const parsed = parseVoiceWebhook({
      id: "e7c1a2b3-4d5e-4f60-8a1b-2c3d4e5f6a7b",
      agent_id: "5bc97541-e320-4d95-a3a5-242cfe45621d",
      status: "completed",
      summary: "Customer asked for tomorrow evening",
      created_at: "2026-12-22T06:00:00Z",
      context_details: { conversation_id: "11111111-1111-4111-8111-111111111111", awb: "DLV1" },
      extracted_data: {
        NDR: {
          action: { objective: "reattempt" },
          date: { subjective: "2026-12-23" },
          slot: { objective: "evening" },
        },
      },
    });

    expect(parsed.provider).toBe("bolna");
    expect(parsed.completed).toBe(true);
    expect(parsed.conversationId).toBe("11111111-1111-4111-8111-111111111111");
    expect(parsed.awb).toBe("DLV1");
    expect(parsed.structured).toEqual({
      action: "reattempt",
      date: "2026-12-23",
      slot: "evening",
      reason: undefined,
    });
  });

  it("parses an OmniDimension post-call webhook", () => {
    const parsed = parseVoiceWebhook({
      call_id: 7651752,
      call_request_id: 91422,
      call_status: "completed",
      metadata: { conversationId: "11111111-1111-4111-8111-111111111111", awb: "DLV2" },
      call_report: {
        summary: "Customer switched to prepaid",
        extracted_variables: { action: "prepaid" },
      },
    });

    expect(parsed.provider).toBe("omni");
    expect(parsed.callIds).toContain("91422");
    expect(parsed.structured?.action).toBe("prepaid");
    expect(parsed.awb).toBe("DLV2");
  });

  it("does not treat call timestamps as a re-attempt date", () => {
    const parsed = parseVoiceWebhook({
      id: "e7c1a2b3-4d5e-4f60-8a1b-2c3d4e5f6a7b",
      agent_id: "5bc97541-e320-4d95-a3a5-242cfe45621d",
      status: "completed",
      created_at: "2026-12-22T06:00:00Z",
      extracted_data: { NDR: { action: { objective: "reattempt" } } },
    });
    expect(parsed.structured?.date).toBeUndefined();
  });
});
