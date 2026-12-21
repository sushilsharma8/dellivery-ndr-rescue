import { NextRequest, NextResponse } from 'next/server';
import { getConversation, getMessages, hydrate } from '@/lib/store';

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  await hydrate();
  const c = getConversation(params.id);
  if (!c) return NextResponse.json({ error: 'not found' }, { status: 404 });
  const messages = getMessages(params.id);
  return NextResponse.json({ conversation: c, messages });
}
