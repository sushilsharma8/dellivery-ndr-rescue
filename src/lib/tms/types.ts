import type { LanguageCode, ReasonCode } from "@/db/schema";

export interface TmsCustomer {
  name: string;
  phone: string;
  preferred_language: LanguageCode | null;
}

export interface TmsAddress {
  line1: string;
  landmark?: string;
  city: string;
  pincode: string;
}

export interface TmsItem {
  sku: string;
  name: string;
  qty: number;
}

export interface TmsNdrEvent {
  ndr_id: string;
  awb: string;
  brand: string;
  reason_code: ReasonCode;
  courier_remark?: string;
  attempt_no: number;
  attempted_at: string;
  payment_mode: string;
  cod_amount: number;
  customer: TmsCustomer;
  address: TmsAddress;
  items: TmsItem[];
  status?: string;
}

export interface TmsNdrPage {
  data: TmsNdrEvent[];
  page: number;
  per_page: number;
  total: number;
  next_page: number | null;
}

export interface TmsTimelineItem {
  at: string;
  event: string;
  detail?: string;
}

export interface TmsShipment {
  awb: string;
  brand: string;
  status: string;
  payment_mode: string;
  cod_amount: number;
  address: TmsAddress;
  next_attempt: {
    date: string;
    slot: string;
    note?: string;
  } | null;
  opted_out: boolean;
  timeline: TmsTimelineItem[];
}

export interface TmsPincodeResult {
  pincode: string;
  valid: boolean;
  serviceable: boolean;
}

export interface TmsReattemptPayload {
  date: string; // YYYY-MM-DD (IST, today..+3d, not Sunday)
  slot: "morning" | "afternoon" | "evening";
  note?: string;
}

export interface TmsAddressPayload {
  line1: string;
  landmark: string;
  city: string;
  pincode: string;
}

export interface TmsClientLike {
  getNdrPage(params?: {
    status?: "open" | "closed";
    page?: number;
    perPage?: number;
    awb?: string;
    apiKey?: string;
  }): Promise<TmsNdrPage>;
  getAllOpenNdrs(params?: {
    maxPages?: number;
    perPage?: number;
    apiKey?: string;
  }): Promise<TmsNdrEvent[]>;
  getNdrByAwb(awb: string, apiKey?: string): Promise<TmsNdrEvent | null>;
  getShipment(awb: string, apiKey?: string): Promise<TmsShipment>;
  checkPincode(pincode: string, apiKey?: string): Promise<TmsPincodeResult>;
  scheduleReattempt(
    awb: string,
    payload: TmsReattemptPayload,
    idempotencyKey: string,
    apiKey?: string
  ): Promise<Record<string, unknown>>;
  updateAddress(
    awb: string,
    payload: TmsAddressPayload,
    idempotencyKey: string,
    apiKey?: string
  ): Promise<Record<string, unknown>>;
  switchToPrepaid(
    awb: string,
    idempotencyKey: string,
    apiKey?: string
  ): Promise<Record<string, unknown>>;
  confirmRto(
    awb: string,
    reason: string,
    idempotencyKey: string,
    apiKey?: string
  ): Promise<Record<string, unknown>>;
  recordOptOut(
    awb: string,
    idempotencyKey: string,
    apiKey?: string
  ): Promise<Record<string, unknown>>;
  registerWebhook(url: string, apiKey?: string): Promise<Record<string, unknown>>;
  createSandboxNdr(
    payload: {
      reason_code: ReasonCode;
      language?: LanguageCode;
      customer_name?: string;
    },
    apiKey?: string
  ): Promise<TmsNdrEvent>;
}
