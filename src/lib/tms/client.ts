import type {
  TmsAddressPayload,
  TmsClientLike,
  TmsNdrEvent,
  TmsNdrPage,
  TmsPincodeResult,
  TmsReattemptPayload,
  TmsShipment,
} from "./types";
import type { LanguageCode, ReasonCode } from "@/db/schema";

export class TmsError extends Error {
  status: number;
  retryable: boolean;
  body?: string;

  constructor(message: string, status: number, retryable: boolean, body?: string) {
    super(message);
    this.name = "TmsError";
    this.status = status;
    this.retryable = retryable;
    this.body = body;
  }
}

export interface TmsClientOptions {
  baseUrl?: string;
  defaultApiKey?: string;
  maxRequestsPerMinute?: number;
  maxRetries?: number;
  baseBackoffMs?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Per-API-key sliding window rate limiter.
 * Keeps requests strictly below the TMS 30 rpm cap (default 28 rpm safety buffer).
 * ponytail: In-memory bucket suffices for pilot single-tenant traffic; upgrade to Redis/Upstash for multi-region scale.
 */
class PerKeyRateLimiter {
  private windows = new Map<string, number[]>();
  private queues = new Map<string, Promise<void>>();

  constructor(
    private readonly maxPerMinute: number,
    private readonly sleep: (ms: number) => Promise<void>
  ) {}

  async acquire(key: string): Promise<void> {
    const prev = this.queues.get(key) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((r) => {
      release = r;
    });
    this.queues.set(key, prev.then(() => next));

    await prev;
    try {
      const now = Date.now();
      const windowMs = 60_000;
      const timestamps = (this.windows.get(key) ?? []).filter(
        (t) => now - t < windowMs
      );
      if (timestamps.length >= this.maxPerMinute) {
        const oldest = timestamps[0];
        const waitMs = Math.max(50, windowMs - (now - oldest) + 60);
        await this.sleep(waitMs);
        const after = Date.now();
        const pruned = timestamps.filter((t) => after - t < windowMs);
        pruned.push(after);
        this.windows.set(key, pruned);
      } else {
        timestamps.push(now);
        this.windows.set(key, timestamps);
      }
    } finally {
      release();
    }
  }
}

export class TmsClient implements TmsClientLike {
  private readonly baseUrl: string;
  private readonly defaultApiKey: string;
  private readonly maxRetries: number;
  private readonly baseBackoffMs: number;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly limiter: PerKeyRateLimiter;

  constructor(options: TmsClientOptions = {}) {
    this.baseUrl = (
      options.baseUrl ??
      process.env.TMS_BASE_URL ??
      "https://d2fx6o52qv8n2b.cloudfront.net"
    ).replace(/\/+$/, "");
    this.defaultApiKey = options.defaultApiKey ?? process.env.TMS_API_KEY ?? "";
    this.maxRetries = options.maxRetries ?? 5;
    this.baseBackoffMs = options.baseBackoffMs ?? 250;
    this.timeoutMs = options.timeoutMs ?? 12_000;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.sleep = options.sleepImpl ?? defaultSleep;
    this.limiter = new PerKeyRateLimiter(
      options.maxRequestsPerMinute ?? 28,
      this.sleep
    );
  }

  private resolveKey(apiKey?: string): string {
    const key = apiKey || this.defaultApiKey || process.env.TMS_API_KEY || "";
    if (!key) {
      throw new TmsError("TMS API key is not configured", 401, false);
    }
    return key;
  }

  private async request<T>(
    method: "GET" | "POST",
    path: string,
    options: {
      apiKey?: string;
      body?: Record<string, unknown>;
      idempotencyKey?: string;
    } = {}
  ): Promise<T> {
    const key = this.resolveKey(options.apiKey);
    const url = `${this.baseUrl}${path}`;
    let lastError: Error | null = null;

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      await this.limiter.acquire(key);

      const headers: Record<string, string> = {
        Authorization: `Bearer ${key}`,
        Accept: "application/json",
      };
      if (options.body !== undefined) {
        headers["Content-Type"] = "application/json";
      }
      if (options.idempotencyKey) {
        headers["Idempotency-Key"] = options.idempotencyKey;
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);

      try {
        const res = await this.fetchImpl(url, {
          method,
          headers,
          body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
          signal: controller.signal,
        });
        clearTimeout(timer);

        const rawText = await res.text();
        let parsed: unknown = null;
        if (rawText) {
          try {
            parsed = JSON.parse(rawText);
          } catch {
            parsed = { raw: rawText };
          }
        }

        if (res.ok) {
          return (parsed ?? {}) as T;
        }

        if (res.status === 429) {
          const retryAfter = res.headers.get("retry-after");
          const retryMs = retryAfter
            ? Math.min(60_000, Math.max(500, Number(retryAfter) * 1000))
            : this.computeBackoff(attempt);
          lastError = new TmsError(
            `TMS rate limited (429) on ${method} ${path}`,
            429,
            true,
            rawText
          );
          if (attempt < this.maxRetries) {
            await this.sleep(retryMs);
            continue;
          }
          throw lastError;
        }

        if (res.status >= 500 || res.status === 408) {
          lastError = new TmsError(
            `TMS server error (${res.status}) on ${method} ${path}: ${rawText.slice(0, 200)}`,
            res.status,
            true,
            rawText
          );
          if (attempt < this.maxRetries) {
            await this.sleep(this.computeBackoff(attempt));
            continue;
          }
          throw lastError;
        }

        // 4xx (except 408/429) are non-retryable
        throw new TmsError(
          `TMS client error (${res.status}) on ${method} ${path}: ${rawText.slice(0, 300)}`,
          res.status,
          false,
          rawText
        );
      } catch (err) {
        clearTimeout(timer);
        if (err instanceof TmsError && !err.retryable) {
          throw err;
        }
        lastError =
          err instanceof Error
            ? err
            : new TmsError(`Unknown TMS transport error: ${String(err)}`, 0, true);
        if (attempt < this.maxRetries) {
          await this.sleep(this.computeBackoff(attempt));
          continue;
        }
        throw lastError;
      }
    }

    throw lastError ?? new TmsError(`TMS request failed on ${method} ${path}`, 500, true);
  }

  private computeBackoff(attempt: number): number {
    const jitter = Math.floor(Math.random() * 120);
    return Math.min(8_000, this.baseBackoffMs * Math.pow(2, attempt) + jitter);
  }

  async getNdrPage(params: {
    status?: "open" | "closed";
    page?: number;
    perPage?: number;
    awb?: string;
    apiKey?: string;
  } = {}): Promise<TmsNdrPage> {
    const qs = new URLSearchParams();
    if (params.awb) {
      qs.set("awb", params.awb);
    } else {
      qs.set("status", params.status ?? "open");
      qs.set("page", String(params.page ?? 1));
      qs.set("per_page", String(params.perPage ?? 50));
    }
    return this.request<TmsNdrPage>("GET", `/v1/ndr?${qs.toString()}`, {
      apiKey: params.apiKey,
    });
  }

  async getAllOpenNdrs(params: {
    maxPages?: number;
    perPage?: number;
    apiKey?: string;
  } = {}): Promise<TmsNdrEvent[]> {
    const all: TmsNdrEvent[] = [];
    const maxPages = params.maxPages ?? 100;
    const perPage = params.perPage ?? 50;
    let page: number | null = 1;
    let fetchedPages = 0;

    while (page !== null && fetchedPages < maxPages) {
      const res = await this.getNdrPage({
        status: "open",
        page,
        perPage,
        apiKey: params.apiKey,
      });
      if (Array.isArray(res.data)) {
        all.push(...res.data);
      }
      page = res.next_page ?? null;
      fetchedPages += 1;
    }

    return all;
  }

  async getNdrByAwb(awb: string, apiKey?: string): Promise<TmsNdrEvent | null> {
    const res = await this.getNdrPage({ awb, apiKey });
    if (res.data && res.data.length > 0) {
      return res.data[0];
    }
    return null;
  }

  async getShipment(awb: string, apiKey?: string): Promise<TmsShipment> {
    return this.request<TmsShipment>(
      "GET",
      `/v1/shipments/${encodeURIComponent(awb)}`,
      { apiKey }
    );
  }

  async checkPincode(pincode: string, apiKey?: string): Promise<TmsPincodeResult> {
    return this.request<TmsPincodeResult>(
      "GET",
      `/v1/pincodes/${encodeURIComponent(pincode)}`,
      { apiKey }
    );
  }

  async scheduleReattempt(
    awb: string,
    payload: TmsReattemptPayload,
    idempotencyKey: string,
    apiKey?: string
  ): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>(
      "POST",
      `/v1/shipments/${encodeURIComponent(awb)}/reattempt`,
      {
        apiKey,
        idempotencyKey,
        body: {
          date: payload.date,
          slot: payload.slot,
          note: payload.note ?? "Customer confirmed via WhatsApp NDR Rescue",
        },
      }
    );
  }

  async updateAddress(
    awb: string,
    payload: TmsAddressPayload,
    idempotencyKey: string,
    apiKey?: string
  ): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>(
      "POST",
      `/v1/shipments/${encodeURIComponent(awb)}/address`,
      {
        apiKey,
        idempotencyKey,
        body: {
          line1: payload.line1,
          landmark: payload.landmark,
          city: payload.city,
          pincode: payload.pincode,
        },
      }
    );
  }

  async switchToPrepaid(
    awb: string,
    idempotencyKey: string,
    apiKey?: string
  ): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>(
      "POST",
      `/v1/shipments/${encodeURIComponent(awb)}/payment-mode`,
      {
        apiKey,
        idempotencyKey,
        body: { mode: "prepaid" },
      }
    );
  }

  async confirmRto(
    awb: string,
    reason: string,
    idempotencyKey: string,
    apiKey?: string
  ): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>(
      "POST",
      `/v1/shipments/${encodeURIComponent(awb)}/rto`,
      {
        apiKey,
        idempotencyKey,
        body: { reason },
      }
    );
  }

  async recordOptOut(
    awb: string,
    idempotencyKey: string,
    apiKey?: string
  ): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>(
      "POST",
      `/v1/shipments/${encodeURIComponent(awb)}/opt-out`,
      {
        apiKey,
        idempotencyKey,
        body: {},
      }
    );
  }

  async registerWebhook(
    url: string,
    apiKey?: string
  ): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>("POST", "/v1/webhooks", {
      apiKey,
      body: { url },
    });
  }

  async createSandboxNdr(
    payload: {
      reason_code: ReasonCode;
      language?: LanguageCode;
      customer_name?: string;
    },
    apiKey?: string
  ): Promise<TmsNdrEvent> {
    return this.request<TmsNdrEvent>("POST", "/v1/sandbox/ndr", {
      apiKey,
      body: payload as unknown as Record<string, unknown>,
    });
  }
}

export const defaultTmsClient = new TmsClient();
