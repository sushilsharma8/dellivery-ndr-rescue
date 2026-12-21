import { describe, expect, it } from "vitest";
import { TmsClient } from "@/lib/tms/client";
import {
  buildIdempotencyKey,
  executeIdempotentWriteBack,
  isWriteReflectedInShipment,
} from "@/lib/tms/writeback";
import type { TmsClientLike, TmsShipment } from "@/lib/tms/types";

describe("TmsClient resilience, pagination & rate limiting", () => {
  it("retries 500s and 429s with Retry-After and succeeds with identical Idempotency-Key", async () => {
    const seenKeys: string[] = [];
    let callCount = 0;

    const fakeFetch: typeof fetch = async (_url, init) => {
      callCount += 1;
      const headers = (init?.headers ?? {}) as Record<string, string>;
      if (headers["Idempotency-Key"]) {
        seenKeys.push(headers["Idempotency-Key"]);
      }
      if (callCount === 1) {
        return new Response(JSON.stringify({ error: "Upstream timeout" }), {
          status: 500,
        });
      }
      if (callCount === 2) {
        return new Response(JSON.stringify({ error: "Rate limited" }), {
          status: 429,
          headers: { "retry-after": "1" },
        });
      }
      return new Response(JSON.stringify({ ok: true, scheduled: true }), {
        status: 200,
      });
    };

    const sleepCalls: number[] = [];
    const client = new TmsClient({
      baseUrl: "https://mock-tms.local",
      defaultApiKey: "tms_test_key",
      maxRetries: 4,
      baseBackoffMs: 10,
      fetchImpl: fakeFetch,
      sleepImpl: async (ms) => {
        sleepCalls.push(ms);
      },
    });

    const res = await client.scheduleReattempt(
      "DLV100001",
      { date: "2026-12-22", slot: "morning", note: "test" },
      "idem_fixed_123"
    );

    expect(res).toEqual({ ok: true, scheduled: true });
    expect(callCount).toBe(3);
    expect(seenKeys).toEqual(["idem_fixed_123", "idem_fixed_123", "idem_fixed_123"]);
    expect(sleepCalls.length).toBe(2);
    expect(sleepCalls[1]).toBe(1000); // Honored Retry-After: 1
  });

  it("paginates through GET /v1/ndr until next_page is null", async () => {
    const pagesFetched: string[] = [];
    const fakeFetch: typeof fetch = async (url) => {
      const u = String(url);
      pagesFetched.push(u);
      if (new URL(u).searchParams.get("page") === "1") {
        return new Response(
          JSON.stringify({
            data: [{ ndr_id: "N1", awb: "A1" }],
            page: 1,
            per_page: 1,
            total: 2,
            next_page: 2,
          }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({
          data: [{ ndr_id: "N2", awb: "A2" }],
          page: 2,
          per_page: 1,
          total: 2,
          next_page: null,
        }),
        { status: 200 }
      );
    };

    const client = new TmsClient({
      baseUrl: "https://mock-tms.local",
      defaultApiKey: "tms_test_key",
      fetchImpl: fakeFetch,
      sleepImpl: async () => {},
    });

    const items = await client.getAllOpenNdrs({ perPage: 1, maxPages: 5 });
    expect(items.map((i) => i.awb)).toEqual(["A1", "A2"]);
    expect(pagesFetched.length).toBe(2);
  });

  it("reconciles lost-response writes via GET /v1/shipments/{awb} without double-booking", async () => {
    const committed = new Map<string, TmsShipment>();
    let writeExecutions = 0;

    const flakyLostResponseClient: TmsClientLike = {
      getNdrPage: async () => ({ data: [], page: 1, per_page: 50, total: 0, next_page: null }),
      getAllOpenNdrs: async () => [],
      getNdrByAwb: async () => null,
      checkPincode: async (p) => ({ pincode: p, valid: true, serviceable: true }),
      registerWebhook: async () => ({ ok: true }),
      createSandboxNdr: async () => {
        throw new Error("not used");
      },
      updateAddress: async () => ({ ok: true }),
      switchToPrepaid: async () => ({ ok: true }),
      confirmRto: async () => ({ ok: true }),
      recordOptOut: async () => ({ ok: true }),
      scheduleReattempt: async (awb, payload) => {
        // Simulates TMS committing the write then losing the HTTP response!
        writeExecutions += 1;
        committed.set(awb, {
          awb,
          brand: "boAt",
          status: "REATTEMPT_SCHEDULED",
          payment_mode: "COD",
          cod_amount: 599,
          address: { line1: "12 MG Road", city: "Mumbai", pincode: "400013" },
          next_attempt: { date: payload.date, slot: payload.slot },
          opted_out: false,
          timeline: [
            {
              at: new Date().toISOString(),
              event: "REATTEMPT_SCHEDULED",
              detail: `${payload.date} ${payload.slot}`,
            },
          ],
        });
        throw new Error("socket hang up: response lost after commit");
      },
      getShipment: async (awb) => {
        const s = committed.get(awb);
        if (!s) throw new Error("Not found");
        return s;
      },
    };

    const result = await executeIdempotentWriteBack({
      conversationId: "conv-lost-response-1",
      awb: "DLV_LOST_1",
      request: {
        actionType: "reattempt",
        payload: { date: "2026-12-22", slot: "evening" },
      },
      tmsClient: flakyLostResponseClient,
      persistToDb: false,
    });

    expect(result.ok).toBe(true);
    expect(result.reconciled).toBe(true);
    expect(writeExecutions).toBe(1);
    expect(result.idempotencyKey).toBe(
      buildIdempotencyKey("conv-lost-response-1", "reattempt", {
        date: "2026-12-22",
        slot: "evening",
      })
    );
  });

  it("detects reflected writes accurately across all action types", () => {
    const base: TmsShipment = {
      awb: "DLV1",
      brand: "Wakefit",
      status: "NDR",
      payment_mode: "PREPAID",
      cod_amount: 499,
      address: { line1: "Flat 302, Shanti Apartments", city: "Bengaluru", pincode: "560038" },
      next_attempt: { date: "2026-12-23", slot: "morning" },
      opted_out: true,
      timeline: [],
    };
    expect(
      isWriteReflectedInShipment(base, {
        actionType: "reattempt",
        payload: { date: "2026-12-23", slot: "morning" },
      })
    ).toBe(true);
    expect(
      isWriteReflectedInShipment(base, {
        actionType: "prepaid",
        payload: { mode: "prepaid" },
      })
    ).toBe(true);
    expect(
      isWriteReflectedInShipment(base, { actionType: "opt_out", payload: {} })
    ).toBe(true);
  });
});
