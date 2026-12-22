import { db, shipmentEvents } from "@/db";
import { maskObjectForLog, maskTextForLog } from "@/lib/safety/pii";

export type EventActor =
  | "system"
  | "agent"
  | "customer"
  | "human_ops"
  | "tms"
  | "vapi"
  | "voice";

export async function recordShipmentEvent(params: {
  awb: string;
  conversationId?: string | null;
  eventType: string;
  actor: EventActor;
  summary: string;
  payload?: Record<string, unknown>;
}): Promise<void> {
  try {
    await db.insert(shipmentEvents).values({
      awb: params.awb,
      conversationId: params.conversationId ?? null,
      eventType: params.eventType,
      actor: params.actor,
      summary: maskTextForLog(params.summary),
      payload: params.payload ? maskObjectForLog(params.payload) : null,
    });
  } catch (err) {
    console.error("[events] Failed to record shipment event:", maskTextForLog(String(err)));
  }
}
