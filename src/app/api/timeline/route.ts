import { NextRequest, NextResponse } from 'next/server';
import { db, hydrate } from '@/lib/store';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  await hydrate();
  const awb = req.nextUrl.searchParams.get('awb');
  const all = db().timeline;
  const items = (awb ? all.filter(t => t.awb === awb) : all).slice(-500).reverse();
  return NextResponse.json({ timeline: items });
}
