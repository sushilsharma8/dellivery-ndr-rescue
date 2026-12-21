import { NextRequest, NextResponse } from 'next/server';
import { TmsClient } from '@/lib/tms';
import { startConversationForAwb } from '@/lib/orchestrator';
import { setEvent, addTimeline, hydrate, flush } from '@/lib/store';
import { NdrEvent } from '@/lib/types';

export async function POST(req: NextRequest) {
  await hydrate();
  const body = await req.json().catch(() => ({}));
  const tmsApiKey = body.tms_api_key || process.env.TMS_API_KEY;
  if (!tmsApiKey) return NextResponse.json({ error: 'tms_api_key required' }, { status: 400 });
  const client = new TmsClient({ apiKey: tmsApiKey });
  let started = 0; let seen = 0; const errors: string[] = [];
  try {
    for await (const item of client.paginate('/v1/ndr')) {
      seen++;
      const it: any = item;
      const ev: NdrEvent = {
        ndr_id: it.ndr_id || it.id,
        awb: it.awb || it.shipment_awb,
        brand: it.brand || 'Brand',
        reason_code: it.reason_code || it.failure_reason || 'CUSTOMER_NOT_REACHABLE',
        courier_remark: it.courier_remark,
        attempt_no: it.attempt_no,
        attempted_at: it.attempted_at,
        payment_mode: it.payment_mode,
        cod_amount: it.cod_amount,
        customer: { name: it.customer?.name || it.customer_name || 'Customer', phone: it.customer?.phone || it.phone || '', preferred_language: it.customer?.preferred_language || null },
        address: { line1: it.address?.line1 || it.address_line1 || '', city: it.address?.city || it.city || '', pincode: it.address?.pincode || it.pincode || '' },
        items: it.items || [],
      };
      if (!ev.awb) continue;
      setEvent(ev.awb, ev);
      try {
        await startConversationForAwb(ev.awb, tmsApiKey);
        started++;
      } catch (e: any) { errors.push(`${ev.awb}: ${e?.message || e}`); }
      if (seen >= 100) break; // safety cap per poll
    }
  } catch (e: any) {
    return NextResponse.json({ error: e?.message || String(e), seen, started }, { status: 502 });
  }
  await flush();
  return NextResponse.json({ ok: true, seen, started, errors: errors.slice(0, 10) });
}
