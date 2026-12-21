import { NextResponse } from "next/server";
import { z } from "zod";
import { handleCustomerMessage } from "@/lib/agent/orchestrator";
import { safePublicError } from "@/lib/safety/pii";

export const maxDuration = 60;

const BodySchema = z.object({
  text: z.string(),
});

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (process.env.ENABLE_EVAL_HOOKS !== "true") {
    return NextResponse.json({ error: "Eval hooks disabled" }, { status: 404 });
  }

  try {
    const { id } = await context.params;
    const json = await req.json();
    const parsed = BodySchema.safeParse(json);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid request body; expected { text }" },
        { status: 400 }
      );
    }

    const result = await handleCustomerMessage({
      conversationId: id,
      text: parsed.data.text,
    });

    return NextResponse.json({
      messages: result.messages,
    });
  } catch (err) {
    const raw = err instanceof Error ? err.message : "";
    const message = safePublicError(err, "Failed to process message");
    const status = raw.includes("not found") ? 404 : 500;
    console.error("[eval/conversations/messages] Error:", message);
    return NextResponse.json({ error: message }, { status });
  }
}
