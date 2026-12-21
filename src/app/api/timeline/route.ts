import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/store';

export async function GET(req: NextRequest) {
  const awb = req.nextUrl.searchParams.get('awb');
  const all = db().timeline;
  const items = (awb ? all.filter(t => t.awb === awb) : all).slice(-500).reverse();
  return NextResponse.json({ timeline: items });
}
