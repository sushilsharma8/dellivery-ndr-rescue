import { NextResponse } from "next/server";
import { inArray } from "drizzle-orm";
import { conversations, db } from "@/db";
import { defaultTmsClient } from "@/lib/tms/client";
import { startConversationForNdr } from "@/lib/agent/orchestrator";
import { safePublicError } from "@/lib/safety/pii";

export const maxDuration = 60;

/**
 * Paginated TMS NDR polling endpoint.
 * Deduplicates by AWB so already-ingested NDRs never trigger duplicate conversations.
 */
export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      maxPages?: number;
      perPage?: number;
      limit?: number;
    };
    const maxPages = Math.min(10, Math.max(1, body.maxPages ?? 1));
    const perPage = Math.min(50, Math.max(1, body.perPage ?? 20));
    const limit = Math.min(50, Math.max(1, body.limit ?? 15));

    const ndrs = await defaultTmsClient.getAllOpenNdrs({ maxPages, perPage });
    const awbs = ndrs.map((n) => n.awb);

    const existing =
      awbs.length > 0
        ? await db
            .select({ awb: conversations.awb })
            .from(conversations)
            .where(inArray(conversations.awb, awbs))
        : [];
    const existingSet = new Set(existing.map((e) => e.awb));

    let created = 0;
    const newConversations: Array<{ conversationId: string; awb: string }> = [];

    for (const ndr of ndrs) {
      if (created >= limit) break;
      if (existingSet.has(ndr.awb)) continue;
      const started = await startConversationForNdr({ ndr, isEval: false });
      existingSet.add(ndr.awb);
      created += 1;
      newConversations.push({
        conversationId: started.conversationId,
        awb: started.awb,
      });
    }

    return NextResponse.json({
      ok: true,
      fetchedFromTms: ndrs.length,
      created,
      skippedExisting: ndrs.length - created,
      newConversations,
    });
  } catch (err) {
    return NextResponse.json(
      { error: safePublicError(err, "TMS sync failed") },
      { status: 500 }
    );
  }
}
