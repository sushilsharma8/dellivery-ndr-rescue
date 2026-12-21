import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { conversations, db } from "@/db";
import { recordShipmentEvent } from "@/lib/events";
import { maskTextForLog } from "@/lib/safety/pii";
import { validateReattemptDate } from "@/lib/safety/validators";
import { executeIdempotentWriteBack } from "@/lib/tms/writeback";

/**
 * Vapi server webhook handler (status-update & end-of-call-report).
 * Records voice call outcome on the per-shipment timeline and performs idempotent TMS write-back
 * when Vapi structured data confirms a re-attempt, prepaid switch, RTO, or opt-out.
 */
export async function POST(req: Request) {
  try {
    const secret = process.env.VAPI_WEBHOOK_SECRET?.trim();
    if (secret) {
      const provided = req.headers.get("x-vapi-secret");
      if (provided !== secret) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      }
    }

    const payload = (await req.json()) as {
      message?: {
        type?: string;
        status?: string;
        summary?: string;
        transcript?: string;
        call?: {
          id?: string;
          status?: string;
          metadata?: { conversationId?: string; awb?: string };
          analysis?: {
            summary?: string;
            structuredData?: {
              action?: "reattempt" | "prepaid" | "rto" | "opt_out" | "no_answer";
              date?: string;
              slot?: "morning" | "afternoon" | "evening";
              reason?: string;
            };
          };
        };
        analysis?: {
          summary?: string;
          structuredData?: {
            action?: "reattempt" | "prepaid" | "rto" | "opt_out" | "no_answer";
            date?: string;
            slot?: "morning" | "afternoon" | "evening";
            reason?: string;
          };
        };
      };
    };

    const msg = payload.message;
    const call = msg?.call;
    const conversationId = call?.metadata?.conversationId;
    const awb = call?.metadata?.awb;

    if (!conversationId || !awb) {
      return NextResponse.json({ ok: true, ignored: true });
    }

    const [conv] = await db
      .select()
      .from(conversations)
      .where(eq(conversations.id, conversationId))
      .limit(1);

    if (!conv) {
      return NextResponse.json({ ok: true, ignored: true });
    }

    const status = msg?.status || call?.status || msg?.type || "updated";

    await db
      .update(conversations)
      .set({
        voiceCallId: call?.id ?? conv.voiceCallId,
        voiceCallStatus: status,
        updatedAt: new Date(),
      })
      .where(eq(conversations.id, conv.id));

    if (msg?.type === "end-of-call-report") {
      const analysis = msg.analysis || call?.analysis;
      const summary = maskTextForLog(
        analysis?.summary || msg.summary || "Vapi outbound voice call completed"
      );
      await recordShipmentEvent({
        awb,
        conversationId: conv.id,
        eventType: "voice_call_completed",
        actor: "vapi",
        summary,
        payload: {
          callId: call?.id,
          status,
          structuredData: analysis?.structuredData ?? null,
        },
      });

      const structured = analysis?.structuredData;
      const reattemptDateOk =
        structured?.action === "reattempt" &&
        structured.date &&
        structured.slot &&
        validateReattemptDate(structured.date).valid;
      if (reattemptDateOk && structured?.date && structured.slot) {
        const wb = await executeIdempotentWriteBack({
          conversationId: conv.id,
          awb,
          request: {
            actionType: "reattempt",
            payload: {
              date: structured.date,
              slot: structured.slot,
              note: "Confirmed via Vapi outbound voice call",
            },
          },
          apiKey: conv.tmsApiKeyOverride ?? undefined,
        });
        if (wb.ok) {
          await db
            .update(conversations)
            .set({
              status: "rescued",
              resolvedAction: { action: "reattempt", channel: "vapi_voice", ...structured },
              resolvedAt: new Date(),
              updatedAt: new Date(),
            })
            .where(eq(conversations.id, conv.id));
        }
      } else if (structured?.action === "prepaid") {
        const wb = await executeIdempotentWriteBack({
          conversationId: conv.id,
          awb,
          request: { actionType: "prepaid", payload: { mode: "prepaid" } },
          apiKey: conv.tmsApiKeyOverride ?? undefined,
        });
        if (wb.ok) {
          await db
            .update(conversations)
            .set({
              status: "rescued",
              resolvedAction: { action: "prepaid", channel: "vapi_voice" },
              resolvedAt: new Date(),
              updatedAt: new Date(),
            })
            .where(eq(conversations.id, conv.id));
        }
      } else if (structured?.action === "rto") {
        const wb = await executeIdempotentWriteBack({
          conversationId: conv.id,
          awb,
          request: {
            actionType: "rto",
            payload: { reason: structured.reason || "Confirmed via Vapi voice call" },
          },
          apiKey: conv.tmsApiKeyOverride ?? undefined,
        });
        if (wb.ok) {
          await db
            .update(conversations)
            .set({
              status: "rto_confirmed",
              resolvedAction: { action: "rto", channel: "vapi_voice" },
              resolvedAt: new Date(),
              updatedAt: new Date(),
            })
            .where(eq(conversations.id, conv.id));
        }
      } else if (structured?.action === "opt_out") {
        await executeIdempotentWriteBack({
          conversationId: conv.id,
          awb,
          request: { actionType: "opt_out", payload: {} },
          apiKey: conv.tmsApiKeyOverride ?? undefined,
        });
        await db
          .update(conversations)
          .set({
            status: "opted_out",
            optedOut: true,
            resolvedAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(conversations.id, conv.id));
      }
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("[webhooks/vapi] Error:", String(err));
    return NextResponse.json({ error: "Webhook error" }, { status: 500 });
  }
}
