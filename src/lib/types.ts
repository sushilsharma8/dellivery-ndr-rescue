export type FailureReason =
  | 'CUSTOMER_NOT_REACHABLE'
  | 'ADDRESS_ISSUE'
  | 'COD_NOT_READY'
  | 'CUSTOMER_REFUSED'
  | 'FUTURE_DELIVERY_REQUESTED'
  | string;

export type OutcomeAction = 'reattempt' | 'address_update' | 'prepaid' | 'rto' | 'opt_out' | 'no_reply' | 'escalated';

export interface NdrEvent {
  ndr_id: string;
  awb: string;
  brand: string;
  reason_code: FailureReason;
  courier_remark?: string;
  attempt_no?: number;
  attempted_at?: string;
  payment_mode?: string;
  cod_amount?: number;
  customer: { name: string; phone: string; preferred_language?: string | null };
  address: { line1: string; city: string; pincode: string };
  items?: { sku: string; name: string; qty: number }[];
}

export interface ConversationMessage {
  id: string;
  conversation_id: string;
  role: 'agent' | 'customer' | 'system';
  text: string;
  at: string;
  meta?: Record<string, unknown>;
}

export interface Conversation {
  id: string;
  awb: string;
  ndr_id?: string;
  brand: string;
  customer_name: string;
  customer_phone_masked: string;
  language: 'en' | 'hi' | 'hinglish' | 'ta' | string;
  reason_code: FailureReason;
  status: 'open' | 'awaiting_customer' | 'resolved' | 'escalated' | 'opted_out' | 'handoff';
  outcome?: OutcomeAction;
  outcome_details?: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  last_customer_at?: string;
  last_agent_at?: string;
  reminder_sent?: boolean;
  human_takeover?: boolean;
  tms_api_key?: string;
}

export interface TimelineEvent {
  id: string;
  awb: string;
  conversation_id?: string;
  type: string;
  detail: string;
  at: string;
  meta?: Record<string, unknown>;
}
