import { NextResponse } from "next/server";
import { z } from "zod";
import { triggerVoiceCall } from "@/lib/voice/outbound";
import { safePublicError } from "@/lib/safety/pii";

const BodySchema = z.object({
  conversationId: z.string().uuid(),
  overridePhone: z.string().optional(),
});

export async function POST(req: Request) {
  try {
    const body = BodySchema.parse(await req.json());
    const result = await triggerVoiceCall({
      conversationId: body.conversationId,
      overridePhone: body.overridePhone,
    });
    return NextResponse.json(result);
  } catch (err) {
    const raw = err instanceof Error ? err.message : "";
    const message = safePublicError(err, "Failed to trigger voice call");
    const status = raw.includes("opted out")
      ? 403
      : raw.includes("not found")
        ? 404
        : raw.includes("already in progress")
          ? 409
          : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
