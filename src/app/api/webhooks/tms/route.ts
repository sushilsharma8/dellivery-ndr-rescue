import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { conversations, db } from "@/db";
import { startConversationForNdr } from "@/lib/agent/orchestrator";
import type { TmsNdrEvent } from "@/lib/tms/types";
import { safePublicError } from "@/lib/safety/pii";

/**
 * Receives `ndr.created` webhook events pushed by the TMS.
 * Deduplicates by AWB so retries or overlapping polls never open duplicate conversations.
 */
export async function POST(req: Request) {
  try {
    const body = (await req.json()) as {
      event?: string;
      data?: TmsNdrEvent;
    } & Partial<TmsNdrEvent>;

    const ndr: TmsNdrEvent | null = body.data?.awb
      ? body.data
      : body.awb
        ? (body as TmsNdrEvent)
        : null;

    if (!ndr || !ndr.awb) {
      return NextResponse.json({ error: "Invalid NDR webhook payload" }, { status: 400 });
    }

    const existing = await db
      .select({ id: conversations.id })
      .from(conversations)
      .where(eq(conversations.awb, ndr.awb))
      .limit(1);

    if (existing[0]) {
      return NextResponse.json({
        ok: true,
        deduplicated: true,
        conversationId: existing[0].id,
      });
    }

    const started = await startConversationForNdr({ ndr, isEval: false });
    return NextResponse.json({
      ok: true,
      conversationId: started.conversationId,
      awb: started.awb,
    });
  } catch (err) {
    return NextResponse.json(
      { error: safePublicError(err, "Webhook processing failed") },
      { status: 500 }
    );
  }
}
