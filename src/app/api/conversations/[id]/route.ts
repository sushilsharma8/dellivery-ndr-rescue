import { NextResponse } from "next/server";
import { asc, eq } from "drizzle-orm";
import {
  conversations,
  db,
  messages,
  shipmentEvents,
  shipments,
  tmsWriteJobs,
} from "@/db";
import { recordShipmentEvent } from "@/lib/events";
import { defaultTmsClient } from "@/lib/tms/client";
import { safePublicError } from "@/lib/safety/pii";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const { searchParams } = new URL(req.url);
    const includeLiveTms = searchParams.get("liveTms") === "true";

    const [conv] = await db
      .select()
      .from(conversations)
      .where(eq(conversations.id, id))
      .limit(1);

    if (!conv) {
      return NextResponse.json({ error: "Conversation not found" }, { status: 404 });
    }

    const [ship] = await db
      .select()
      .from(shipments)
      .where(eq(shipments.awb, conv.awb))
      .limit(1);

    const [msgList, events, writeJobs] = await Promise.all([
      db
        .select()
        .from(messages)
        .where(eq(messages.conversationId, conv.id))
        .orderBy(asc(messages.createdAt)),
      db
        .select()
        .from(shipmentEvents)
        .where(eq(shipmentEvents.awb, conv.awb))
        .orderBy(asc(shipmentEvents.createdAt)),
      db
        .select()
        .from(tmsWriteJobs)
        .where(eq(tmsWriteJobs.conversationId, conv.id))
        .orderBy(asc(tmsWriteJobs.createdAt)),
    ]);

    let liveTmsShipment = null;
    if (includeLiveTms) {
      try {
        liveTmsShipment = await defaultTmsClient.getShipment(
          conv.awb,
          conv.tmsApiKeyOverride ?? undefined
        );
      } catch {
        liveTmsShipment = null;
      }
    }

    // Never expose raw customer phone or eval tmsApiKeyOverride to UI
    const safeConv = {
      ...conv,
      tmsApiKeyOverride: undefined,
    };
    const safeShip = ship
      ? {
          ...ship,
          customerPhone: ship.customerPhone
            ? `******${ship.customerPhone.slice(-4)}`
            : "",
        }
      : null;

    return NextResponse.json({
      conversation: safeConv,
      shipment: safeShip,
      messages: msgList,
      timeline: events,
      writeJobs,
      liveTmsShipment,
    });
  } catch (err) {
    return NextResponse.json(
      { error: safePublicError(err, "Failed to load conversation") },
      { status: 500 }
    );
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const body = (await req.json()) as { humanTakeover?: boolean };

    const [conv] = await db
      .select()
      .from(conversations)
      .where(eq(conversations.id, id))
      .limit(1);

    if (!conv) {
      return NextResponse.json({ error: "Conversation not found" }, { status: 404 });
    }

    if (typeof body.humanTakeover === "boolean") {
      await db
        .update(conversations)
        .set({
          humanTakeover: body.humanTakeover,
          updatedAt: new Date(),
        })
        .where(eq(conversations.id, id));

      await recordShipmentEvent({
        awb: conv.awb,
        conversationId: conv.id,
        eventType: body.humanTakeover ? "human_takeover" : "ai_resumed",
        actor: "human_ops",
        summary: body.humanTakeover
          ? "Gurugram NDR desk agent took over conversation"
          : "Conversation returned to AI rescue agent",
      });
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: safePublicError(err, "Failed to update conversation") },
      { status: 500 }
    );
  }
}
