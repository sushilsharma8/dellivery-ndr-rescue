import { NextRequest, NextResponse } from 'next/server';
import { getConversation, getMessages } from '@/lib/store';

export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  const c = getConversation(params.id);
  if (!c) return NextResponse.json({ error: 'not found' }, { status: 404 });
  const messages = getMessages(params.id);
  return NextResponse.json({ conversation: c, messages });
}
