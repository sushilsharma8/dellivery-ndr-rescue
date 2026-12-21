import { NextRequest, NextResponse } from 'next/server';
import { getConversation, upsertConversation, addTimeline, nowIso, hydrate, flush } from '@/lib/store';

export async function POST(_req: NextRequest, { params }: { params: { id: string } }) {
  await hydrate();
  const conv = getConversation(params.id);
  if (!conv) return NextResponse.json({ error: 'not found' }, { status: 404 });
  conv.human_takeover = !conv.human_takeover;
  conv.status = conv.human_takeover ? 'handoff' : 'awaiting_customer';
  conv.updated_at = nowIso();
  upsertConversation(conv);
  addTimeline({ awb: conv.awb, conversation_id: conv.id, type: conv.human_takeover ? 'human_takeover' : 'agent_resumed', detail: conv.human_takeover ? 'Human takeover enabled' : 'Agent resumed' });
  await flush();
  return NextResponse.json({ conversation: conv });
}
