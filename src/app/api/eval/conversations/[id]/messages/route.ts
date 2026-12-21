import { NextRequest, NextResponse } from 'next/server';
import { handleCustomerMessage } from '@/lib/orchestrator';
import { hydrate, flush } from '@/lib/store';

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    await hydrate();
    const body = await req.json();
    const text = body.text ?? body.message ?? '';
    if (typeof text !== 'string') return NextResponse.json({ error: 'text is required' }, { status: 400 });
    const { replies } = await handleCustomerMessage(params.id, text);
    await flush();
    return NextResponse.json({ messages: replies.map(t => ({ text: t })) });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || 'error' }, { status: 500 });
  }
}
