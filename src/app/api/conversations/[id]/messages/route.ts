import { NextRequest, NextResponse } from 'next/server';
import { handleCustomerMessage } from '@/lib/orchestrator';
import { addMessage, getConversation, upsertConversation, addTimeline, nowIso, hydrate, flush } from '@/lib/store';

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  await hydrate();
  const body = await req.json();
  const text = body.text ?? '';
  const as = body.as || 'customer'; // 'customer' | 'agent' (human takeover)
  if (as === 'agent') {
    const conv = getConversation(params.id);
    if (!conv) return NextResponse.json({ error: 'not found' }, { status: 404 });
    addMessage({ conversation_id: conv.id, role: 'agent', text, meta: { kind: 'human' } });
    conv.last_agent_at = nowIso(); conv.updated_at = nowIso(); upsertConversation(conv);
    addTimeline({ awb: conv.awb, conversation_id: conv.id, type: 'human_message', detail: `Ops: ${text.slice(0,120)}` });
    await flush();
    return NextResponse.json({ ok: true });
  }
  const { conversation, replies } = await handleCustomerMessage(params.id, String(text));
  await flush();
  return NextResponse.json({ conversation, messages: replies.map(t => ({ text: t })) });
}
