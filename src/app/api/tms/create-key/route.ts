import { NextRequest, NextResponse } from 'next/server';

export async function POST(_req: NextRequest) {
  const base = process.env.TMS_BASE_URL || 'https://d2fx6o52qv8n2b.cloudfront.net';
  try {
    const res = await fetch(`${base}/v1/sandbox/tenants`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({}) });
    const text = await res.text();
    let body: any; try { body = JSON.parse(text); } catch { body = text; }
    return NextResponse.json({ status: res.status, body });
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || String(e) }, { status: 502 });
  }
}
