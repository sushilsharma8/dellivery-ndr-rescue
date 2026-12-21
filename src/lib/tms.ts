import { getIdempotency, setIdempotency } from './store';

const BASE = process.env.TMS_BASE_URL || 'https://d1koyi9gmfyw6w.cloudfront.net';

export class TmsError extends Error {
  status: number;
  body: string;
  constructor(status: number, body: string) { super(`TMS ${status}: ${body.slice(0,200)}`); this.status = status; this.body = body; }
}

async function sleep(ms: number) { return new Promise(r => setTimeout(r, ms)); }

export interface TmsClientOpts { apiKey: string; minIntervalMs?: number; maxRetries?: number; }
export class TmsClient {
  apiKey: string;
  minIntervalMs: number;
  maxRetries: number;
  lastAt = 0;
  constructor(opts: TmsClientOpts) {
    this.apiKey = opts.apiKey;
    this.minIntervalMs = opts.minIntervalMs ?? 2100; // < 30/min
    this.maxRetries = opts.maxRetries ?? 4;
  }
  private async rateLimit() {
    const wait = this.lastAt + this.minIntervalMs - Date.now();
    if (wait > 0) await sleep(wait);
    this.lastAt = Date.now();
  }
  async request(path: string, init: RequestInit & { idempotencyKey?: string } = {}): Promise<any> {
    const url = `${BASE}${path}`;
    const headers: Record<string,string> = {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${this.apiKey}`,
      ...(init.headers as Record<string,string> || {}),
    };
    if (init.idempotencyKey) headers['Idempotency-Key'] = init.idempotencyKey;

    // idempotency: if we've seen this key, return cached result (protects against "lost response to a write that succeeded")
    if (init.idempotencyKey) {
      const cached = getIdempotency(init.idempotencyKey);
      if (cached) {
        try { return JSON.parse(cached); } catch { /* fallthrough */ }
      }
    }

    let lastErr: any;
    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      await this.rateLimit();
      try {
        const res = await fetch(url, { ...init, headers });
        const text = await res.text();
        let body: any;
        try { body = text ? JSON.parse(text) : null; } catch { body = text; }
        if (res.status >= 500) throw new TmsError(res.status, text);
        if (res.status === 429) { await sleep(2000 * (attempt + 1)); throw new TmsError(res.status, text); }
        if (!res.ok) throw new TmsError(res.status, text);
        if (init.idempotencyKey) setIdempotency(init.idempotencyKey, JSON.stringify(body ?? null));
        return body;
      } catch (e: any) {
        lastErr = e;
        const retryable = e instanceof TmsError ? (e.status >= 500 || e.status === 429) : true;
        if (!retryable || attempt === this.maxRetries) break;
        await sleep(Math.min(800 * Math.pow(2, attempt) + Math.random() * 200, 6000));
      }
    }
    throw lastErr;
  }

  async *paginate(path: string, params: Record<string,string> = {}): AsyncGenerator<any> {
    let page = 1;
    while (true) {
      const q = new URLSearchParams({ ...params, page: String(page), limit: '50' });
      const data = await this.request(`${path}?${q.toString()}`, { method: 'GET' });
      const items = Array.isArray(data) ? data : (data.items || data.events || data.data || []);
      for (const it of items) yield it;
      const hasMore = Array.isArray(data) ? items.length === 50 : (data.has_more ?? data.next_page ?? (items.length === 50));
      if (!hasMore || items.length === 0) break;
      page += 1;
    }
  }

  async getShipment(awb: string) {
    return this.request(`/v1/shipments/${encodeURIComponent(awb)}`, { method: 'GET' });
  }
  async listNdrs(page = 1) {
    return this.request(`/v1/ndr?page=${page}&limit=50`, { method: 'GET' });
  }
  async checkPincode(pincode: string) {
    return this.request(`/v1/pincodes/${encodeURIComponent(pincode)}`, { method: 'GET' });
  }
  async scheduleReattempt(awb: string, payload: { slot: string; date: string }, idem: string) {
    return this.request(`/v1/shipments/${encodeURIComponent(awb)}/reattempt`, { method: 'POST', body: JSON.stringify(payload), idempotencyKey: idem });
  }
  async updateAddress(awb: string, payload: { line1: string; landmark: string; pincode: string }, idem: string) {
    return this.request(`/v1/shipments/${encodeURIComponent(awb)}/address`, { method: 'POST', body: JSON.stringify(payload), idempotencyKey: idem });
  }
  async switchPrepaid(awb: string, payload: Record<string,unknown> = {}, idem: string) {
    return this.request(`/v1/shipments/${encodeURIComponent(awb)}/convert-prepaid`, { method: 'POST', body: JSON.stringify(payload), idempotencyKey: idem });
  }
  async confirmRto(awb: string, payload: { reason?: string } = {}, idem: string) {
    return this.request(`/v1/shipments/${encodeURIComponent(awb)}/rto`, { method: 'POST', body: JSON.stringify(payload), idempotencyKey: idem });
  }
  async optOut(phone: string, idem: string) {
    return this.request(`/v1/opt-out`, { method: 'POST', body: JSON.stringify({ phone }), idempotencyKey: idem });
  }
}
