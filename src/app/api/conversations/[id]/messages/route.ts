import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { conversations, db, messages } from "@/db";
import { handleCustomerMessage } from "@/lib/agent/orchestrator";
import { recordShipmentEvent } from "@/lib/events";
import { maskTextForLog, safePublicError } from "@/lib/safety/pii";

export const maxDuration = 60;

const BodySchema = z.object({
  text: z.string().min(1),
  sender: z.enum(["customer", "human_ops"]).default("customer"),
});

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const parsed = BodySchema.parse(await req.json());

    if (parsed.sender === "human_ops") {
      const [conv] = await db
        .select()
        .from(conversations)
        .where(eq(conversations.id, id))
        .limit(1);

      if (!conv) {
        return NextResponse.json({ error: "Conversation not found" }, { status: 404 });
      }
      if (conv.optedOut) {
        return NextResponse.json(
          { error: "Customer has opted out (STOP); sending messages is legally blocked." },
          { status: 403 }
        );
      }

      const masked = maskTextForLog(parsed.text);
      await db.insert(messages).values({
        conversationId: conv.id,
        sender: "human_ops",
        text: parsed.text,
        maskedText: masked,
        language: conv.language,
      });

      await db
        .update(conversations)
        .set({
          humanTakeover: true,
          lastOutboundAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(conversations.id, conv.id));

      await recordShipmentEvent({
        awb: conv.awb,
        conversationId: conv.id,
        eventType: "human_reply",
        actor: "human_ops",
        summary: "NDR desk agent sent manual reply",
        payload: { maskedText: masked },
      });

      return NextResponse.json({ ok: true, messages: [{ text: parsed.text }] });
    }

    const result = await handleCustomerMessage({
      conversationId: id,
      text: parsed.text,
    });

    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: safePublicError(err, "Failed to send message") },
      { status: 500 }
    );
  }
}
