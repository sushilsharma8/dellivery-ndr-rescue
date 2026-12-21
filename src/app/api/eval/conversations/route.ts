import { NextRequest, NextResponse } from 'next/server';
import { startConversationForAwb } from '@/lib/orchestrator';
import { hydrate, flush } from '@/lib/store';

export async function POST(req: NextRequest) {
  // Enable with EVAL_MODE=true (recommended). Also allowed in non-production for local testing.
  if (process.env.EVAL_MODE !== 'true' && process.env.NODE_ENV === 'production') {
    return NextResponse.json({ error: 'eval disabled' }, { status: 403 });
  }
  try {
    await hydrate();
    const body = await req.json();
    const awb = body.awb || body.AWB || body.shipment_awb;
    const tms_api_key = body.tms_api_key || body.tmsApiKey || body.api_key || process.env.TMS_API_KEY || '';
    if (!awb) return NextResponse.json({ error: 'awb is required' }, { status: 400 });
    if (!tms_api_key) return NextResponse.json({ error: 'tms_api_key is required' }, { status: 400 });
    const { conversation, replies } = await startConversationForAwb(String(awb), String(tms_api_key));
    await flush();
    return NextResponse.json({
      conversation_id: conversation.id,
      messages: replies.map(text => ({ text })),
    });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || 'error' }, { status: 500 });
  }
}
