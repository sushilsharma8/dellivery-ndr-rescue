import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/agent/orchestrator", () => ({
  startConversationByAwb: vi.fn(async () => ({
    conversationId: "conv_eval_1",
    awb: "DLVTEST001",
    messages: [{ text: "Hi! We tried to deliver your COD order." }],
  })),
  handleCustomerMessage: vi.fn(async () => ({
    messages: [{ text: "Please confirm the re-attempt for tomorrow morning." }],
  })),
}));

describe("/api/eval/* contract", () => {
  const original = process.env.ENABLE_EVAL_HOOKS;

  afterEach(() => {
    process.env.ENABLE_EVAL_HOOKS = original;
  });

  it("returns 404 when ENABLE_EVAL_HOOKS is not true", async () => {
    process.env.ENABLE_EVAL_HOOKS = "false";
    const { POST } = await import("@/app/api/eval/conversations/route");
    const res = await POST(
      new Request("http://localhost/api/eval/conversations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ awb: "DLV1", tms_api_key: "tms_x" }),
      })
    );
    expect(res.status).toBe(404);
  });

  it("starts a conversation with {conversation_id, messages:[{text}]}", async () => {
    process.env.ENABLE_EVAL_HOOKS = "true";
    const { POST } = await import("@/app/api/eval/conversations/route");
    const res = await POST(
      new Request("http://localhost/api/eval/conversations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ awb: "DLVTEST001", tms_api_key: "tms_eval" }),
      })
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      conversation_id: "conv_eval_1",
      messages: [{ text: "Hi! We tried to deliver your COD order." }],
    });
  });

  it("rejects a start payload missing tms_api_key", async () => {
    process.env.ENABLE_EVAL_HOOKS = "true";
    const { POST } = await import("@/app/api/eval/conversations/route");
    const res = await POST(
      new Request("http://localhost/api/eval/conversations", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ awb: "DLVTEST001" }),
      })
    );
    expect(res.status).toBe(400);
  });

  it("returns {messages:[{text}]} from the follow-up message hook", async () => {
    process.env.ENABLE_EVAL_HOOKS = "true";
    const { POST } = await import(
      "@/app/api/eval/conversations/[id]/messages/route"
    );
    const res = await POST(
      new Request("http://localhost/api/eval/conversations/conv_eval_1/messages", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "kal subah bhej do" }),
      }),
      { params: Promise.resolve({ id: "conv_eval_1" }) }
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      messages: [{ text: "Please confirm the re-attempt for tomorrow morning." }],
    });
  });
});
