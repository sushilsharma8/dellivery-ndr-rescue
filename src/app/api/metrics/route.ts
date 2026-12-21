import { NextResponse } from 'next/server';
import { listConversations, db, hydrate } from '@/lib/store';

export const dynamic = 'force-dynamic';

export async function GET() {
  await hydrate();
  const convs = listConversations();
  const total = convs.length;
  const contacted = convs.filter(c => c.last_agent_at).length;
  const resolved = convs.filter(c => c.status === 'resolved').length;
  const optedOut = convs.filter(c => c.status === 'opted_out').length;
  const escalated = convs.filter(c => c.status === 'escalated' || c.status === 'handoff').length;
  const rescued = convs.filter(c => c.status === 'resolved' && c.outcome && c.outcome !== 'rto').length;
  const rescuedPct = total ? Math.round((rescued / total) * 100) : 0;
  // time to resolve
  const times = convs.filter(c => c.status === 'resolved').map(c => (new Date(c.updated_at).getTime() - new Date(c.created_at).getTime()) / 60000);
  const avgResolveMin = times.length ? Math.round(times.reduce((a,b)=>a+b,0)/times.length) : 0;
  return NextResponse.json({ total, contacted, resolved, rescued, rescuedPct, optedOut, escalated, avgResolveMin, timelineEvents: db().timeline.length });
}
