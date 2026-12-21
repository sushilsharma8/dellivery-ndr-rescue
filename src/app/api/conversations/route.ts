import { NextResponse } from 'next/server';
import { listConversations, getMessages, db, safeConversation, hydrate } from '@/lib/store';

export const dynamic = 'force-dynamic';

export async function GET() {
  await hydrate();
  const conversations = listConversations().map(c => {
    const msgs = getMessages(c.id);
    return { ...safeConversation(c), message_count: msgs.length, last_message: msgs[msgs.length - 1]?.text?.slice(0, 120) };
  });
  const timelineCount = db().timeline.length;
  return NextResponse.json({ conversations, timelineCount });
}
