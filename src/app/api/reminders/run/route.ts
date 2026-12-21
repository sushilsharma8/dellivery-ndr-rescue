import { NextResponse } from "next/server";
import { and, eq, inArray, lt } from "drizzle-orm";
import { conversations, db } from "@/db";
import { processReminderForConversation } from "@/lib/agent/orchestrator";
import { safePublicError } from "@/lib/safety/pii";

/**
 * Reminder sweep worker (callable by Vercel Cron or Ops Console).
 * Enforces strictly max 1 reminder per silent conversation, then escalates to Ops desk.
 */
export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      conversationId?: string;
      idleMinutes?: number;
    };

    if (body.conversationId) {
      const result = await processReminderForConversation(body.conversationId);
      return NextResponse.json({ processed: 1, results: [{ id: body.conversationId, ...result }] });
    }

    const idleMinutes = typeof body.idleMinutes === "number" ? body.idleMinutes : 30;
    const cutoff = new Date(Date.now() - idleMinutes * 60 * 1000);

    const stale = await db
      .select({ id: conversations.id })
      .from(conversations)
      .where(
        and(
          inArray(conversations.status, ["open", "awaiting_confirmation"]),
          eq(conversations.optedOut, false),
          eq(conversations.humanTakeover, false),
          eq(conversations.isEval, false),
          lt(conversations.lastOutboundAt, cutoff)
        )
      )
      .limit(50);

    const results = [];
    for (const row of stale) {
      const r = await processReminderForConversation(row.id);
      results.push({ id: row.id, ...r });
    }

    return NextResponse.json({
      processed: results.length,
      reminded: results.filter((r) => r.action === "reminded").length,
      escalated: results.filter((r) => r.action === "escalated_ops").length,
      results,
    });
  } catch (err) {
    return NextResponse.json(
      { error: safePublicError(err, "Reminder sweep failed") },
      { status: 500 }
    );
  }
}
