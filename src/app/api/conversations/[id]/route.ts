import { NextRequest, NextResponse } from 'next/server';
import { getConversation, getMessages, safeConversation, hydrate } from '@/lib/store';

export const dynamic = 'force-dynamic';

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  await hydrate();
  const c = getConversation(params.id);
  if (!c) return NextResponse.json({ error: 'not found' }, { status: 404 });
  const messages = getMessages(params.id);
  return NextResponse.json({ conversation: safeConversation(c), messages });
}
