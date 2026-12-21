import { NextResponse } from "next/server";
import { z } from "zod";
import { startConversationByAwb } from "@/lib/agent/orchestrator";
import { safePublicError } from "@/lib/safety/pii";

export const maxDuration = 60;

const BodySchema = z.object({
  awb: z.string().min(1),
  tms_api_key: z.string().min(1),
});

export async function POST(req: Request) {
  if (process.env.ENABLE_EVAL_HOOKS !== "true") {
    return NextResponse.json({ error: "Eval hooks disabled" }, { status: 404 });
  }

  try {
    const json = await req.json();
    const parsed = BodySchema.safeParse(json);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid request body; expected { awb, tms_api_key }" },
        { status: 400 }
      );
    }

    const started = await startConversationByAwb({
      awb: parsed.data.awb,
      tmsApiKey: parsed.data.tms_api_key,
      isEval: true,
    });

    return NextResponse.json({
      conversation_id: started.conversationId,
      messages: started.messages,
    });
  } catch (err) {
    const message = safePublicError(err, "Failed to start eval conversation");
    console.error("[eval/conversations] Error:", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
