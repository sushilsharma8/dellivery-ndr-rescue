import { NextResponse } from "next/server";
import { handleVoiceWebhook, voiceWebhookAuthorized } from "@/lib/voice/webhook";

export async function POST(req: Request) {
  try {
    if (!voiceWebhookAuthorized(req)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const payload = await req.json();
    const result = await handleVoiceWebhook(payload);
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    console.error("[webhooks/voice] Error:", String(err));
    return NextResponse.json({ error: "Webhook error" }, { status: 500 });
  }
}
