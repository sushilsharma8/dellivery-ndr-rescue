import crypto from "crypto";
import { and, eq } from "drizzle-orm";
import { db, shipments, tmsWriteJobs, type ActionType } from "@/db";
import { recordShipmentEvent } from "@/lib/events";
import { defaultTmsClient } from "./client";
import type {
  TmsAddressPayload,
  TmsClientLike,
  TmsReattemptPayload,
  TmsShipment,
} from "./types";

export type WriteBackRequest =
  | { actionType: "reattempt"; payload: TmsReattemptPayload }
  | { actionType: "address_update"; payload: TmsAddressPayload }
  | { actionType: "prepaid"; payload: { mode: "prepaid" } }
  | { actionType: "rto"; payload: { reason: string } }
  | { actionType: "opt_out"; payload: Record<string, never> };

export interface WriteBackResult {
  ok: boolean;
  alreadyExecuted?: boolean;
  reconciled?: boolean;
  idempotencyKey: string;
  response?: Record<string, unknown> | null;
  error?: string;
}

function canonicalJson(obj: Record<string, unknown>): string {
  const keys = Object.keys(obj).sort();
  const sorted: Record<string, unknown> = {};
  for (const k of keys) {
    sorted[k] = obj[k];
  }
  return JSON.stringify(sorted);
}

export function buildIdempotencyKey(
  conversationId: string,
  actionType: ActionType,
  payload: Record<string, unknown>
): string {
  const hash = crypto
    .createHash("sha256")
    .update(`${conversationId}:${actionType}:${canonicalJson(payload)}`)
    .digest("hex")
    .slice(0, 24);
  return `ndr_${actionType}_${hash}`;
}

/**
 * Checks live TMS shipment state/timeline to detect writes whose HTTP response was lost
 * after the TMS successfully committed the change.
 */
export function isWriteReflectedInShipment(
  shipment: TmsShipment,
  req: WriteBackRequest
): boolean {
  const timelineEvents = (shipment.timeline ?? []).map((t) =>
    `${t.event} ${t.detail ?? ""}`.toUpperCase()
  );

  switch (req.actionType) {
    case "reattempt": {
      if (
        shipment.next_attempt &&
        shipment.next_attempt.date === req.payload.date &&
        shipment.next_attempt.slot === req.payload.slot
      ) {
        return true;
      }
      return timelineEvents.some(
        (e) =>
          (e.includes("REATTEMPT") || e.includes("RESCHEDUL")) &&
          e.includes(req.payload.date)
      );
    }
    case "address_update": {
      if (
        shipment.address &&
        shipment.address.pincode === req.payload.pincode &&
        shipment.address.line1?.toLowerCase().includes(req.payload.line1.toLowerCase().slice(0, 12))
      ) {
        return true;
      }
      return timelineEvents.some(
        (e) => e.includes("ADDRESS") && e.includes(req.payload.pincode)
      );
    }
    case "prepaid": {
      if (shipment.payment_mode?.toUpperCase() === "PREPAID") {
        return true;
      }
      return timelineEvents.some((e) => e.includes("PREPAID") || e.includes("PAYMENT"));
    }
    case "rto": {
      if (shipment.status?.toUpperCase().includes("RTO")) {
        return true;
      }
      return timelineEvents.some((e) => e.includes("RTO"));
    }
    case "opt_out": {
      if (shipment.opted_out === true) {
        return true;
      }
      return timelineEvents.some((e) => e.includes("OPT_OUT") || e.includes("OPTOUT"));
    }
  }
}

async function dispatchToTms(
  client: TmsClientLike,
  awb: string,
  req: WriteBackRequest,
  idempotencyKey: string,
  apiKey?: string
): Promise<Record<string, unknown>> {
  switch (req.actionType) {
    case "reattempt":
      return client.scheduleReattempt(awb, req.payload, idempotencyKey, apiKey);
    case "address_update":
      return client.updateAddress(awb, req.payload, idempotencyKey, apiKey);
    case "prepaid":
      return client.switchToPrepaid(awb, idempotencyKey, apiKey);
    case "rto":
      return client.confirmRto(awb, req.payload.reason, idempotencyKey, apiKey);
    case "opt_out":
      return client.recordOptOut(awb, idempotencyKey, apiKey);
  }
}

function targetTmsStatus(actionType: ActionType): string {
  switch (actionType) {
    case "reattempt":
      return "REATTEMPT_SCHEDULED";
    case "address_update":
      return "ADDRESS_UPDATED";
    case "prepaid":
      return "PREPAID_SWITCHED";
    case "rto":
      return "RTO_CONFIRMED";
    case "opt_out":
      return "OPTED_OUT";
  }
}

/**
 * Executes an idempotent write-back to the TMS backed by a write-ahead DB ledger.
 * Guarantees:
 * 1. Unique (conversationId, actionType) prevents double-booking a reattempt or duplicate write.
 * 2. Exact same Idempotency-Key is persisted BEFORE network IO and reused across retries.
 * 3. On ambiguous failures (dropped responses/timeouts), reconciles via GET /v1/shipments/{awb}.
 */
export async function executeIdempotentWriteBack(params: {
  conversationId: string;
  awb: string;
  request: WriteBackRequest;
  apiKey?: string;
  tmsClient?: TmsClientLike;
  persistToDb?: boolean;
}): Promise<WriteBackResult> {
  const client = params.tmsClient ?? defaultTmsClient;
  const persist = params.persistToDb ?? true;
  const computedKey = buildIdempotencyKey(
    params.conversationId,
    params.request.actionType,
    params.request.payload as Record<string, unknown>
  );

  let idempotencyKey = computedKey;
  let jobId: string | null = null;
  let existingAttempts = 0;

  if (persist) {
    const existing = await db
      .select()
      .from(tmsWriteJobs)
      .where(
        and(
          eq(tmsWriteJobs.conversationId, params.conversationId),
          eq(tmsWriteJobs.actionType, params.request.actionType)
        )
      )
      .limit(1);

    if (existing[0]) {
      const row = existing[0];
      if (row.status === "succeeded" || row.status === "reconciled") {
        return {
          ok: true,
          alreadyExecuted: true,
          reconciled: row.status === "reconciled",
          idempotencyKey: row.idempotencyKey,
          response: row.responsePayload,
        };
      }
      idempotencyKey = row.idempotencyKey;
      jobId = row.id;
      existingAttempts = row.attempts;
    } else {
      const inserted = await db
        .insert(tmsWriteJobs)
        .values({
          conversationId: params.conversationId,
          awb: params.awb,
          actionType: params.request.actionType,
          idempotencyKey,
          requestPayload: params.request.payload as Record<string, unknown>,
          status: "pending",
          attempts: 0,
        })
        .returning({ id: tmsWriteJobs.id });
      jobId = inserted[0]?.id ?? null;
    }

    await recordShipmentEvent({
      awb: params.awb,
      conversationId: params.conversationId,
      eventType: "tms_write_attempted",
      actor: "system",
      summary: `Writing ${params.request.actionType} to TMS (key: ${idempotencyKey})`,
      payload: {
        actionType: params.request.actionType,
        idempotencyKey,
        request: params.request.payload as Record<string, unknown>,
      },
    });
  }

  try {
    const response = await dispatchToTms(
      client,
      params.awb,
      params.request,
      idempotencyKey,
      params.apiKey
    );

    if (persist && jobId) {
      await db
        .update(tmsWriteJobs)
        .set({
          status: "succeeded",
          attempts: existingAttempts + 1,
          responsePayload: response,
          lastError: null,
          updatedAt: new Date(),
        })
        .where(eq(tmsWriteJobs.id, jobId));

      await db
        .update(shipments)
        .set({
          tmsStatus: targetTmsStatus(params.request.actionType),
          updatedAt: new Date(),
        })
        .where(eq(shipments.awb, params.awb));

      await recordShipmentEvent({
        awb: params.awb,
        conversationId: params.conversationId,
        eventType: "tms_write_succeeded",
        actor: "tms",
        summary: `TMS confirmed ${params.request.actionType}`,
        payload: {
          actionType: params.request.actionType,
          idempotencyKey,
        },
      });
    }

    return {
      ok: true,
      idempotencyKey,
      response,
    };
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err);

    // Read-after-write reconciliation for lost responses / ambiguous network failures
    try {
      const liveShipment = await client.getShipment(params.awb, params.apiKey);
      if (isWriteReflectedInShipment(liveShipment, params.request)) {
        if (persist && jobId) {
          await db
            .update(tmsWriteJobs)
            .set({
              status: "reconciled",
              attempts: existingAttempts + 1,
              responsePayload: { reconciled_from_shipment: liveShipment.status },
              lastError: `Recovered after lost response: ${errorMessage}`,
              updatedAt: new Date(),
            })
            .where(eq(tmsWriteJobs.id, jobId));

          await db
            .update(shipments)
            .set({
              tmsStatus: targetTmsStatus(params.request.actionType),
              updatedAt: new Date(),
            })
            .where(eq(shipments.awb, params.awb));

          await recordShipmentEvent({
            awb: params.awb,
            conversationId: params.conversationId,
            eventType: "tms_write_reconciled",
            actor: "tms",
            summary: `Reconciled ${params.request.actionType} via live TMS shipment check after lost response`,
            payload: { actionType: params.request.actionType, idempotencyKey },
          });
        }
        return {
          ok: true,
          reconciled: true,
          idempotencyKey,
          response: { reconciled: true },
        };
      }
    } catch {
      // Reconciliation check itself failed; fall through to record failure
    }

    if (persist && jobId) {
      await db
        .update(tmsWriteJobs)
        .set({
          status: "failed",
          attempts: existingAttempts + 1,
          lastError: errorMessage,
          updatedAt: new Date(),
        })
        .where(eq(tmsWriteJobs.id, jobId));

      await recordShipmentEvent({
        awb: params.awb,
        conversationId: params.conversationId,
        eventType: "tms_write_failed",
        actor: "tms",
        summary: `TMS write failed for ${params.request.actionType}`,
        payload: {
          actionType: params.request.actionType,
          idempotencyKey,
          error: errorMessage,
        },
      });
    }

    return {
      ok: false,
      idempotencyKey,
      error: errorMessage,
    };
  }
}
