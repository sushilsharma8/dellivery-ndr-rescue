import { NextRequest, NextResponse } from 'next/server';
import { getConversation, getMessages, hydrate, flush } from '@/lib/store';
import { sendReminderIfNeeded as sendReminder, markNoReply as markNoReplyFn } from '@/lib/orchestrator';

export async function POST(_req: NextRequest, { params }: { params: { id: string } }) {
  await hydrate();
  const conv = getConversation(params.id);
  if (!conv) return NextResponse.json({ error: 'not found' }, { status: 404 });
  const reminder = await sendReminder(params.id);
  if (reminder) {
    await flush();
    // schedule-like: after reminder, mark no-reply if still no response (for demo we mark on next call)
    return NextResponse.json({ ok: true, reminder });
  }
  // if reminder already sent and still awaiting, escalate
  const c2 = getConversation(params.id);
  if (c2 && c2.reminder_sent && c2.status === 'awaiting_customer') {
    await markNoReplyFn(params.id);
    await flush();
    return NextResponse.json({ ok: true, escalated: true });
  }
  return NextResponse.json({ ok: true, noop: true });
}
