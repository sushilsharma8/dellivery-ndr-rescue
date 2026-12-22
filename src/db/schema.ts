import {
  pgTable,
  text,
  integer,
  boolean,
  timestamp,
  jsonb,
  doublePrecision,
  uuid,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";

export type LanguageCode = "en" | "hinglish" | "hi" | "ta";

export type ReasonCode =
  | "CUSTOMER_NOT_REACHABLE"
  | "ADDRESS_ISSUE"
  | "FUTURE_DELIVERY_REQUESTED"
  | "CUSTOMER_REFUSED"
  | "COD_NOT_READY";

export type ConversationStatus =
  | "open"
  | "awaiting_confirmation"
  | "rescued"
  | "rto_confirmed"
  | "escalated_ops"
  | "opted_out"
  | "closed_politely";

export type ActionType =
  | "reattempt"
  | "address_update"
  | "prepaid"
  | "rto"
  | "opt_out";

export type PendingAction =
  | {
      type: "reattempt";
      date: string;
      slot: "morning" | "afternoon" | "evening";
      day_offset?: number;
      note?: string;
    }
  | {
      type: "address_update";
      line1: string;
      landmark: string;
      city: string;
      pincode: string;
    }
  | {
      type: "prepaid";
    }
  | {
      type: "rto";
      reason: string;
    };

export const brands = pgTable("brands", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull().unique(),
  tone: text("tone").notNull().default("friendly"), // friendly | formal | concise
  allowedActions: jsonb("allowed_actions")
    .$type<Array<"reattempt" | "address_update" | "prepaid" | "rto">>()
    .notNull()
    .default(["reattempt", "address_update", "prepaid", "rto"]),
  languages: jsonb("languages")
    .$type<LanguageCode[]>()
    .notNull()
    .default(["en", "hinglish", "hi", "ta"]),
  opsContact: text("ops_contact").notNull().default("1800-120-4567 (Dellivery Support)"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const shipments = pgTable(
  "shipments",
  {
    awb: text("awb").primaryKey(),
    ndrId: text("ndr_id").notNull(),
    brandName: text("brand_name").notNull(),
    reasonCode: text("reason_code").$type<ReasonCode>().notNull(),
    courierRemark: text("courier_remark").default(""),
    attemptNo: integer("attempt_no").notNull().default(1),
    attemptedAt: timestamp("attempted_at", { withTimezone: true }).notNull(),
    paymentMode: text("payment_mode").notNull().default("COD"),
    codAmount: integer("cod_amount").notNull().default(0),
    customerName: text("customer_name").notNull(),
    customerPhone: text("customer_phone").notNull(),
    preferredLanguage: text("preferred_language").$type<LanguageCode | null>(),
    addressLine1: text("address_line1").notNull(),
    addressCity: text("address_city").notNull(),
    addressPincode: text("address_pincode").notNull(),
    items: jsonb("items")
      .$type<Array<{ sku: string; name: string; qty: number }>>()
      .notNull()
      .default([]),
    tmsStatus: text("tms_status").notNull().default("NDR"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_shipments_brand").on(table.brandName),
    index("idx_shipments_reason").on(table.reasonCode),
  ]
);

export const conversations = pgTable(
  "conversations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    awb: text("awb")
      .notNull()
      .references(() => shipments.awb, { onDelete: "cascade" }),
    tmsApiKeyOverride: text("tms_api_key_override"),
    status: text("status").$type<ConversationStatus>().notNull().default("open"),
    language: text("language").$type<LanguageCode>().notNull().default("en"),
    humanTakeover: boolean("human_takeover").notNull().default(false),
    optedOut: boolean("opted_out").notNull().default(false),
    reminderCount: integer("reminder_count").notNull().default(0),
    lastOutboundAt: timestamp("last_outbound_at", { withTimezone: true }),
    lastInboundAt: timestamp("last_inbound_at", { withTimezone: true }),
    pendingAction: jsonb("pending_action").$type<PendingAction | null>(),
    resolvedAction: jsonb("resolved_action").$type<Record<string, unknown> | null>(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    totalPromptTokens: integer("total_prompt_tokens").notNull().default(0),
    totalCompletionTokens: integer("total_completion_tokens").notNull().default(0),
    estimatedCostInr: doublePrecision("estimated_cost_inr").notNull().default(0),
    voiceCallId: text("voice_call_id"),
    voiceCallStatus: text("voice_call_status"),
    isEval: boolean("is_eval").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_conversations_awb").on(table.awb),
    index("idx_conversations_status").on(table.status),
  ]
);

export const messages = pgTable(
  "messages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    sender: text("sender").$type<"agent" | "customer" | "human_ops" | "system">().notNull(),
    text: text("text").notNull(),
    maskedText: text("masked_text").notNull(),
    language: text("language").$type<LanguageCode>(),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("idx_messages_conv").on(table.conversationId, table.createdAt)]
);

export const tmsWriteJobs = pgTable(
  "tms_write_jobs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    awb: text("awb").notNull(),
    actionType: text("action_type").$type<ActionType>().notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    requestPayload: jsonb("request_payload").$type<Record<string, unknown>>().notNull(),
    status: text("status")
      .$type<"pending" | "succeeded" | "reconciled" | "failed">()
      .notNull()
      .default("pending"),
    attempts: integer("attempts").notNull().default(0),
    responsePayload: jsonb("response_payload").$type<Record<string, unknown> | null>(),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("uq_tms_write_idempotency_key").on(table.idempotencyKey),
    uniqueIndex("uq_tms_write_conv_action").on(table.conversationId, table.actionType),
    index("idx_tms_write_awb").on(table.awb),
  ]
);

export const shipmentEvents = pgTable(
  "shipment_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    awb: text("awb").notNull(),
    conversationId: uuid("conversation_id"),
    eventType: text("event_type").notNull(),
    actor: text("actor")
      .$type<"system" | "agent" | "customer" | "human_ops" | "tms" | "vapi" | "voice">()
      .notNull(),
    summary: text("summary").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("idx_shipment_events_awb").on(table.awb, table.createdAt)]
);
