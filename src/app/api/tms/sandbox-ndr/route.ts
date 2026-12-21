import { NextResponse } from "next/server";
import { z } from "zod";
import { defaultTmsClient } from "@/lib/tms/client";
import { startConversationForNdr } from "@/lib/agent/orchestrator";
import { safePublicError } from "@/lib/safety/pii";

const BodySchema = z.object({
  reason_code: z.enum([
    "CUSTOMER_NOT_REACHABLE",
    "ADDRESS_ISSUE",
    "FUTURE_DELIVERY_REQUESTED",
    "CUSTOMER_REFUSED",
    "COD_NOT_READY",
  ]),
  language: z.enum(["en", "hinglish", "hi", "ta"]).optional(),
  customer_name: z.string().min(1).max(80).optional(),
});

/**
 * Creates a fresh live NDR in the Dellivery TMS sandbox and immediately starts a WhatsApp rescue conversation.
 */
export async function POST(req: Request) {
  try {
    const parsed = BodySchema.parse(await req.json());
    const ndr = await defaultTmsClient.createSandboxNdr({
      reason_code: parsed.reason_code,
      language: parsed.language,
      customer_name: parsed.customer_name || "Pilot Customer",
    });

    const started = await startConversationForNdr({ ndr, isEval: false });
    return NextResponse.json({
      ok: true,
      ndr,
      conversationId: started.conversationId,
      awb: started.awb,
      messages: started.messages,
    });
  } catch (err) {
    return NextResponse.json(
      { error: safePublicError(err, "Failed to create sandbox NDR") },
      { status: 500 }
    );
  }
}
