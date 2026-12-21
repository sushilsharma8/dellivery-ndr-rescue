import { NextRequest, NextResponse } from 'next/server';
import { handleCustomerMessage } from '@/lib/orchestrator';

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const body = await req.json();
    const text = body.text ?? body.message ?? '';
    if (typeof text !== 'string') return NextResponse.json({ error: 'text is required' }, { status: 400 });
    const { replies } = await handleCustomerMessage(params.id, text);
    return NextResponse.json({ messages: replies.map(t => ({ text: t })) });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || 'error' }, { status: 500 });
  }
}
