"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  RefreshCw,
  Plus,
  Bell,
  PhoneCall,
  UserCheck,
  Bot,
  Send,
  ExternalLink,
  Clock,
  CheckCircle2,
  AlertTriangle,
  ShieldAlert,
  Search,
  MessageSquare,
  Activity,
} from "lucide-react";
import { voiceCallIsActive } from "@/lib/voice/status";

type ConversationRow = {
  id: string;
  awb: string;
  status: string;
  language: string;
  humanTakeover: boolean;
  optedOut: boolean;
  reminderCount: number;
  pendingAction: Record<string, unknown> | null;
  resolvedAction: Record<string, unknown> | null;
  resolvedAt: string | null;
  estimatedCostInr: number;
  voiceCallId: string | null;
  voiceCallStatus: string | null;
  createdAt: string;
  updatedAt: string;
  brandName: string;
  reasonCode: string;
  codAmount: number;
  addressCity: string;
  addressPincode: string;
  tmsStatus: string;
};

type Metrics = {
  contacted: number;
  resolved: number;
  rescued: number;
  rtoConfirmed: number;
  escalated: number;
  optedOut: number;
  rescuedPct: number;
  resolvedPct: number;
  medianResolveSeconds: number;
  estimatedSavedInr: number;
  totalAiCostInr: number;
  costPerRescuedInr: number;
};

type MessageItem = {
  id: string;
  sender: "agent" | "customer" | "human_ops" | "system";
  text: string;
  maskedText: string;
  language: string | null;
  createdAt: string;
};

type TimelineEvent = {
  id: string;
  eventType: string;
  actor: string;
  summary: string;
  payload: Record<string, unknown> | null;
  createdAt: string;
};

type WriteJob = {
  id: string;
  actionType: string;
  idempotencyKey: string;
  status: string;
  attempts: number;
  requestPayload: Record<string, unknown>;
  lastError: string | null;
  createdAt: string;
};

type DetailPayload = {
  conversation: ConversationRow;
  shipment: {
    awb: string;
    ndrId: string;
    brandName: string;
    reasonCode: string;
    courierRemark: string;
    attemptNo: number;
    codAmount: number;
    customerName: string;
    customerPhone: string;
    addressLine1: string;
    addressCity: string;
    addressPincode: string;
    tmsStatus: string;
    items: Array<{ sku: string; name: string; qty: number }>;
  } | null;
  messages: MessageItem[];
  timeline: TimelineEvent[];
  writeJobs: WriteJob[];
  liveTmsShipment: {
    status: string;
    payment_mode: string;
    opted_out: boolean;
    next_attempt: { date: string; slot: string } | null;
    address: { line1: string; landmark?: string; city: string; pincode: string };
    timeline: Array<{ at: string; event: string; detail?: string }>;
  } | null;
};

const STATUS_BADGE: Record<string, string> = {
  open: "bg-sky-50 text-sky-700 border-sky-200",
  awaiting_confirmation: "bg-amber-50 text-amber-700 border-amber-200",
  rescued: "bg-emerald-50 text-emerald-700 border-emerald-200",
  rto_confirmed: "bg-rose-50 text-rose-700 border-rose-200",
  escalated_ops: "bg-purple-50 text-purple-700 border-purple-200",
  opted_out: "bg-slate-200 text-slate-700 border-slate-300",
  closed_politely: "bg-orange-50 text-orange-700 border-orange-200",
};

const STATUS_LABEL: Record<string, string> = {
  open: "Open",
  awaiting_confirmation: "Needs confirm",
  rescued: "Rescued",
  rto_confirmed: "RTO",
  escalated_ops: "Escalated",
  opted_out: "Opted out",
  closed_politely: "Closed",
};

const REASON_LABEL: Record<string, string> = {
  CUSTOMER_NOT_REACHABLE: "Not reachable",
  ADDRESS_ISSUE: "Address issue",
  FUTURE_DELIVERY_REQUESTED: "Future delivery",
  CUSTOMER_REFUSED: "Refused",
  COD_NOT_READY: "COD not ready",
};

const LANG_LABEL: Record<string, string> = {
  en: "EN",
  hinglish: "Hinglish",
  hi: "HI",
  ta: "TA",
};

const EVENT_LABEL: Record<string, string> = {
  ndr_ingested: "NDR ingested",
  conversation_started: "Chat started",
  message_inbound: "Customer replied",
  pincode_checked: "Pincode checked",
  confirmation_requested: "Confirmation asked",
  opt_out_recorded: "Opt-out recorded",
  closed_politely: "Closed politely",
  reminder_sent: "Reminder sent",
  escalated_to_ops: "Escalated to ops",
  human_takeover: "Human takeover",
  ai_resumed: "Returned to AI",
  human_reply: "Ops reply",
  tms_write_attempted: "TMS write started",
  tms_write_succeeded: "TMS write saved",
  tms_write_reconciled: "TMS write reconciled",
  tms_write_failed: "TMS write failed",
  voice_call_initiated: "Voice call started",
  voice_call_completed: "Voice call ended",
};

function visibleConversationStatus(row: {
  status: string;
  resolvedAt?: string | null;
  resolvedAction?: Record<string, unknown> | null;
}): string {
  if (
    (row.status === "open" || row.status === "awaiting_confirmation") &&
    row.resolvedAt
  ) {
    const action = String(row.resolvedAction?.action || row.resolvedAction?.type || "");
    return action === "rto" ? "rto_confirmed" : "rescued";
  }
  return row.status;
}

function formatDuration(sec: number): string {
  if (!sec) return "—";
  if (sec < 60) return `${sec}s`;
  if (sec < 3600) return `${Math.round(sec / 60)}m`;
  return `${(sec / 3600).toFixed(1)}h`;
}

function formatAge(iso: string): string {
  const sec = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (sec < 60) return "just now";
  if (sec < 3600) return `${Math.round(sec / 60)}m`;
  if (sec < 86400) return `${Math.round(sec / 3600)}h`;
  return `${Math.round(sec / 86400)}d`;
}

function labelStatus(status: string): string {
  return STATUS_LABEL[status] ?? status.replace(/_/g, " ");
}

export default function OpsConsolePage() {
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [rows, setRows] = useState<ConversationRow[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<DetailPayload | null>(null);
  const [activeTab, setActiveTab] = useState<"chat" | "timeline">("chat");
  const [showMasked, setShowMasked] = useState(false);

  // Filters
  const [statusFilter, setStatusFilter] = useState("all");
  const [reasonFilter, setReasonFilter] = useState("all");
  const [brandFilter, setBrandFilter] = useState("all");
  const [langFilter, setLangFilter] = useState("all");
  const [search, setSearch] = useState("");

  // Action states
  const [loadingList, setLoadingList] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [mobileDetail, setMobileDetail] = useState(false);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const listLoaded = useRef(false);
  const replyModeForId = useRef<string | null>(null);
  const chatScrollRef = useRef<HTMLDivElement>(null);
  const [syncing, setSyncing] = useState(false);
  const [creatingNdr, setCreatingNdr] = useState(false);
  const [showNewModal, setShowNewModal] = useState(false);
  const [newReason, setNewReason] = useState("CUSTOMER_NOT_REACHABLE");
  const [newLang, setNewLang] = useState("hinglish");
  const [replyText, setReplyText] = useState("");
  const [replyMode, setReplyMode] = useState<"human_ops" | "customer">("human_ops");
  const [sending, setSending] = useState(false);
  const [pendingSend, setPendingSend] = useState<{
    text: string;
    sender: "human_ops" | "customer";
  } | null>(null);
  const [voicePhone, setVoicePhone] = useState("");
  const [voiceCalling, setVoiceCalling] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const notify = (msg: string) => {
    setToast(msg);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 4500);
  };

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), 250);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    return () => {
      if (toastTimer.current) clearTimeout(toastTimer.current);
    };
  }, []);

  const fetchList = useCallback(
    async (signal?: AbortSignal) => {
      if (!listLoaded.current) setLoadingList(true);
      try {
        const qs = new URLSearchParams();
        if (statusFilter !== "all") qs.set("status", statusFilter);
        if (reasonFilter !== "all") qs.set("reason", reasonFilter);
        if (brandFilter !== "all") qs.set("brand", brandFilter);
        if (langFilter !== "all") qs.set("language", langFilter);
        if (debouncedSearch) qs.set("search", debouncedSearch);
        const res = await fetch(`/api/conversations?${qs.toString()}`, { signal });
        const data = await res.json();
        if (!res.ok) return;
        const nextRows = (data.conversations || []) as ConversationRow[];
        setMetrics(data.metrics);
        setRows(nextRows);
        setSelectedId((prev) =>
          prev && nextRows.some((row) => row.id === prev)
            ? prev
            : nextRows[0]?.id ?? null
        );
        if (nextRows.length === 0) {
          setDetail(null);
          setMobileDetail(false);
        }
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          notify("Could not refresh the NDR queue.");
        }
      } finally {
        if (!signal?.aborted) {
          listLoaded.current = true;
          setLoadingList(false);
        }
      }
    },
    [statusFilter, reasonFilter, brandFilter, langFilter, debouncedSearch]
  );

  const fetchDetail = useCallback(
    async (id: string, liveTms = false, signal?: AbortSignal) => {
      setLoadingDetail(true);
      try {
        const res = await fetch(
          `/api/conversations/${id}${liveTms ? "?liveTms=true" : ""}`,
          { signal }
        );
        if (!res.ok) return;
        const data = (await res.json()) as DetailPayload;
        setDetail(data);
        if (replyModeForId.current !== data.conversation.id) {
          replyModeForId.current = data.conversation.id;
          setReplyMode(
            data.conversation.humanTakeover ||
              data.conversation.resolvedAt ||
              ["rescued", "rto_confirmed", "closed_politely"].includes(data.conversation.status)
              ? "human_ops"
              : "customer"
          );
        }
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          notify("Could not load the selected shipment.");
        }
      } finally {
        if (!signal?.aborted) setLoadingDetail(false);
      }
    },
    []
  );

  useEffect(() => {
    const ac = new AbortController();
    fetchList(ac.signal);
    return () => ac.abort();
  }, [fetchList]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    const ac = new AbortController();
    fetchDetail(selectedId, false, ac.signal);
    return () => ac.abort();
  }, [selectedId, fetchDetail]);

  useEffect(() => {
    const tick = () => {
      if (document.hidden) return;
      void fetchList();
      if (selectedId) void fetchDetail(selectedId, false);
    };
    const id = window.setInterval(tick, 8000);
    return () => window.clearInterval(id);
  }, [fetchList, fetchDetail, selectedId]);

  useEffect(() => {
    const pane = chatScrollRef.current;
    if (!pane || activeTab !== "chat") return;
    pane.scrollTop = pane.scrollHeight;
  }, [detail?.messages.length, selectedId, activeTab, mobileDetail, loadingDetail, sending, pendingSend]);

  const handleSyncTms = async () => {
    setSyncing(true);
    try {
      const res = await fetch("/api/tms/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ maxPages: 1, perPage: 20, limit: 12 }),
      });
      const data = await res.json();
      if (res.ok) {
        notify(`Synced TMS: ${data.created} new NDRs started (${data.fetchedFromTms} polled).`);
        await fetchList();
      } else {
        notify(`TMS sync error: ${data.error}`);
      }
    } finally {
      setSyncing(false);
    }
  };

  const handleCreateSandboxNdr = async () => {
    setCreatingNdr(true);
    try {
      const res = await fetch("/api/tms/sandbox-ndr", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reason_code: newReason,
          language: newLang,
          customer_name: "Demo Customer",
        }),
      });
      const data = await res.json();
      if (res.ok) {
        setShowNewModal(false);
        notify(`Created live TMS sandbox NDR ${data.awb}`);
        await fetchList();
        setSelectedId(data.conversationId);
        setMobileDetail(true);
        await fetchDetail(data.conversationId, false);
      } else {
        notify(`Error: ${data.error}`);
      }
    } finally {
      setCreatingNdr(false);
    }
  };

  const handleToggleTakeover = async () => {
    if (!detail) return;
    const next = !detail.conversation.humanTakeover;
    const res = await fetch(`/api/conversations/${detail.conversation.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ humanTakeover: next }),
    });
    if (res.ok) {
      notify(next ? "Human takeover enabled — AI paused." : "Returned conversation to AI agent.");
      await Promise.all([fetchDetail(detail.conversation.id), fetchList()]);
    }
  };

  const handleSendReminder = async () => {
    if (!detail) return;
    const res = await fetch("/api/reminders/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ conversationId: detail.conversation.id }),
    });
    const data = await res.json();
    if (res.ok) {
      const act = data.results?.[0]?.action;
      notify(
        act === "reminded"
          ? "Sent 1 follow-up reminder."
          : act === "escalated_ops"
            ? "Already sent 1 reminder — escalated to Gurugram Ops desk (no spam)."
            : "Conversation skipped (resolved or opted out)."
      );
      await Promise.all([fetchDetail(detail.conversation.id), fetchList()]);
    }
  };

  const handleTriggerVoice = async () => {
    if (!detail || voiceCalling || voiceCallIsActive(detail.conversation.voiceCallStatus)) return;
    setVoiceCalling(true);
    try {
      const res = await fetch("/api/voice/trigger", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          conversationId: detail.conversation.id,
          overridePhone: voicePhone.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (res.ok) {
        notify(data.detail || `Voice call triggered (${data.callId})`);
        await Promise.all([fetchDetail(detail.conversation.id), fetchList()]);
      } else {
        notify(`Voice call blocked: ${data.error}`);
        await fetchDetail(detail.conversation.id);
      }
    } finally {
      setVoiceCalling(false);
    }
  };

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = replyText.trim();
    if (!detail || !trimmed || sending) return;
    if (
      replyMode === "customer" &&
      (detail.conversation.resolvedAt ||
        ["rescued", "rto_confirmed", "closed_politely"].includes(detail.conversation.status))
    ) {
      notify("This rescue chat is closed. Customer simulation is locked.");
      return;
    }
    setSending(true);
    setReplyText("");
    setPendingSend({ text: trimmed, sender: replyMode });
    try {
      const res = await fetch(`/api/conversations/${detail.conversation.id}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: trimmed, sender: replyMode }),
      });
      const data = await res.json();
      if (res.ok) {
        await Promise.all([fetchDetail(detail.conversation.id), fetchList()]);
      } else {
        setReplyText(trimmed);
        notify(data.error || "Failed to send");
      }
    } finally {
      setPendingSend(null);
      setSending(false);
    }
  };

  return (
    <div className="mx-auto flex h-[calc(100dvh-3.5rem)] w-full max-w-[1440px] flex-col gap-2 px-3 py-2 sm:gap-3 sm:px-6 sm:py-3">
      {toast && (
        <div className="fixed bottom-5 right-5 z-50 rounded-xl bg-slate-900 px-4 py-3 text-sm text-white shadow-lg max-w-md">
          {toast}
        </div>
      )}

      {/* KPI Metrics Row */}
      <div
        className={`shrink-0 grid-cols-3 gap-1.5 sm:grid-cols-6 ${
          mobileDetail ? "hidden md:grid" : "grid"
        }`}
      >
        <KpiCard
          label="Contacted"
          value={String(metrics?.contacted ?? 0)}
          sub="NDRs messaged"
        />
        <KpiCard
          label="Resolved"
          value={`${metrics?.resolved ?? 0} (${metrics?.resolvedPct ?? 0}%)`}
          sub={`${metrics?.rtoConfirmed ?? 0} RTO · ${metrics?.escalated ?? 0} escalated`}
        />
        <KpiCard
          label="Rescued %"
          value={`${metrics?.rescuedPct ?? 0}%`}
          sub={`${metrics?.rescued ?? 0} deliveries saved`}
          accent="emerald"
        />
        <KpiCard
          label="Median Resolve"
          value={formatDuration(metrics?.medianResolveSeconds ?? 0)}
          sub="Pilot target < 2h"
        />
        <KpiCard
          label="Est. Freight Saved"
          value={`₹${(metrics?.estimatedSavedInr ?? 0).toLocaleString("en-IN")}`}
          sub="@ ₹175 avg RTO cost"
          accent="emerald"
        />
        <KpiCard
          label="AI Cost / Rescue"
          value={
            metrics && metrics.rescued > 0
              ? `₹${metrics.costPerRescuedInr.toFixed(2)}`
              : "₹0.00"
          }
          sub="Budget < ₹10/rescue"
          accent="emerald"
        />
      </div>

      {/* Controls & Filters */}
      <div
        className={`shrink-0 flex-col gap-2 rounded-xl border border-slate-200 bg-white p-2.5 shadow-xs sm:flex-row sm:items-start sm:justify-between ${
          mobileDetail ? "hidden md:flex" : "flex"
        }`}
      >
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <div className="relative min-w-[180px] flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search AWB, brand, city..."
              aria-label="Search AWB, brand, or city"
              className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-sm focus:border-emerald-500 focus:bg-white focus:outline-none"
            />
          </div>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter by status"
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-slate-700"
          >
            <option value="all">All Statuses</option>
            <option value="open">Open</option>
            <option value="awaiting_confirmation">Awaiting Confirm</option>
            <option value="rescued">Rescued</option>
            <option value="rto_confirmed">RTO Confirmed</option>
            <option value="escalated_ops">Escalated Ops</option>
            <option value="opted_out">Opted Out</option>
            <option value="closed_politely">Closed Politely</option>
          </select>

          <select
            value={reasonFilter}
            onChange={(e) => setReasonFilter(e.target.value)}
            aria-label="Filter by reason"
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-slate-700"
          >
            <option value="all">All Reasons</option>
            <option value="CUSTOMER_NOT_REACHABLE">Not Reachable</option>
            <option value="ADDRESS_ISSUE">Address Issue</option>
            <option value="FUTURE_DELIVERY_REQUESTED">Future Delivery</option>
            <option value="CUSTOMER_REFUSED">Refused</option>
            <option value="COD_NOT_READY">COD Not Ready</option>
          </select>

          <select
            value={brandFilter}
            onChange={(e) => setBrandFilter(e.target.value)}
            aria-label="Filter by brand"
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-slate-700"
          >
            <option value="all">All Brands</option>
            <option value="Wakefit">Wakefit</option>
            <option value="boAt">boAt</option>
            <option value="Plum">Plum</option>
            <option value="Bewakoof">Bewakoof</option>
            <option value="Mamaearth">Mamaearth</option>
            <option value="Snitch">Snitch</option>
            <option value="Sugar Cosmetics">Sugar Cosmetics</option>
            <option value="The Souled Store">The Souled Store</option>
            <option value="Bombay Shaving Co">Bombay Shaving Co</option>
            <option value="Lenskart Lite">Lenskart Lite</option>
          </select>

          <select
            value={langFilter}
            onChange={(e) => setLangFilter(e.target.value)}
            aria-label="Filter by language"
            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-sm text-slate-700"
          >
            <option value="all">All Languages</option>
            <option value="en">English</option>
            <option value="hinglish">Hinglish</option>
            <option value="hi">Hindi (हिंदी)</option>
            <option value="ta">Tamil (தமிழ்)</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={handleSyncTms}
            disabled={syncing}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${syncing ? "animate-spin" : ""}`} />
            {syncing ? "Polling TMS..." : "Sync TMS"}
          </button>

          <button
            onClick={() => setShowNewModal((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-emerald-700 shadow-xs"
          >
            <Plus className="h-4 w-4" />
            New Sandbox NDR
          </button>
        </div>
      </div>

      {/* Inline New Sandbox NDR Creator */}
      {showNewModal && (
        <div className="flex flex-wrap items-end gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 p-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">
              Failure Reason Code
            </label>
            <select
              value={newReason}
              onChange={(e) => setNewReason(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
            >
              <option value="CUSTOMER_NOT_REACHABLE">CUSTOMER_NOT_REACHABLE</option>
              <option value="ADDRESS_ISSUE">ADDRESS_ISSUE</option>
              <option value="FUTURE_DELIVERY_REQUESTED">FUTURE_DELIVERY_REQUESTED</option>
              <option value="CUSTOMER_REFUSED">CUSTOMER_REFUSED</option>
              <option value="COD_NOT_READY">COD_NOT_READY</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">
              Preferred Language
            </label>
            <select
              value={newLang}
              onChange={(e) => setNewLang(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
            >
              <option value="en">English</option>
              <option value="hinglish">Hinglish</option>
              <option value="hi">Hindi (हिंदी)</option>
              <option value="ta">Tamil (தமிழ்)</option>
            </select>
          </div>
          <button
            onClick={handleCreateSandboxNdr}
            disabled={creatingNdr}
            className="rounded-lg bg-emerald-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            {creatingNdr ? "Creating in TMS..." : "Create Live NDR & Start Chat"}
          </button>
          <button
            onClick={() => setShowNewModal(false)}
            className="rounded-lg px-3 py-1.5 text-sm text-slate-600 hover:bg-white"
          >
            Cancel
          </button>
        </div>
      )}

      {/* Main Master-Detail Workspace */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 md:grid-cols-12">
        {/* Left: Live NDR Queue */}
        <div
          className={`min-h-0 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs md:col-span-4 md:flex md:h-full ${
            mobileDetail ? "hidden" : "flex h-full"
          }`}
        >
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
            <span className="text-sm font-semibold text-slate-800">
              Live NDR Queue ({rows.length})
            </span>
            <span className="inline-flex items-center gap-1.5 text-xs text-slate-400">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              {loadingList ? "Refreshing..." : "Live"}
            </span>
          </div>

          <div className="divide-y divide-slate-100 overflow-y-auto flex-1">
            {loadingList && rows.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                Loading NDR queue...
              </div>
            ) : rows.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500 space-y-3">
                <p>
                  {statusFilter !== "all" ||
                  reasonFilter !== "all" ||
                  brandFilter !== "all" ||
                  langFilter !== "all" ||
                  debouncedSearch
                    ? "No matching NDR conversations."
                    : "No NDR conversations yet."}
                </p>
                <p className="text-xs text-slate-400">
                  Click <strong>Sync TMS</strong> to pull live sandbox NDRs or{" "}
                  <strong>New Sandbox NDR</strong> to test immediately.
                </p>
              </div>
            ) : (
              rows.map((row) => {
                const isSelected = row.id === selectedId;
                return (
                  <button
                    key={row.id}
                    onClick={() => {
                      setSelectedId(row.id);
                      setMobileDetail(true);
                    }}
                    className={`w-full text-left px-4 py-3 transition hover:bg-slate-50 ${
                      isSelected ? "bg-emerald-50/60 border-l-4 border-l-emerald-600" : ""
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-slate-900">
                        {row.awb}
                      </span>
                      <span className="flex items-center gap-2">
                        <span className="text-[11px] text-slate-400">{formatAge(row.updatedAt)}</span>
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                            STATUS_BADGE[visibleConversationStatus(row)] ?? "bg-slate-100 text-slate-700"
                          }`}
                        >
                          {labelStatus(visibleConversationStatus(row))}
                        </span>
                      </span>
                    </div>
                    <div className="mt-1 flex items-center justify-between text-xs text-slate-600">
                      <span className="font-medium">{row.brandName}</span>
                      <span>
                        ₹{row.codAmount} · {row.addressCity}
                      </span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-slate-600">
                        {REASON_LABEL[row.reasonCode] ?? row.reasonCode}
                      </span>
                      <span className="rounded bg-indigo-50 px-1.5 py-0.5 font-medium text-indigo-700">
                        {LANG_LABEL[row.language] ?? row.language}
                      </span>
                      {(row.pendingAction || row.status === "awaiting_confirmation") && (
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 font-medium text-amber-800">
                          Confirm
                        </span>
                      )}
                      {row.humanTakeover && (
                        <span className="rounded bg-purple-100 px-1.5 py-0.5 font-medium text-purple-700">
                          Human
                        </span>
                      )}
                      {row.voiceCallId && (
                        <span className="rounded bg-teal-100 px-1.5 py-0.5 font-medium text-teal-800">
                          Voice Call
                        </span>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right: Conversation & Per-Shipment Timeline */}
        <div
          className={`min-h-0 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs md:col-span-8 md:flex md:h-full ${
            mobileDetail ? "flex h-full" : "hidden"
          }`}
        >
          {loadingDetail && detail?.conversation.id !== selectedId ? (
            <div className="flex flex-1 items-center justify-center p-10 text-sm text-slate-500">
              Loading shipment conversation...
            </div>
          ) : !detail ? (
            <div className="flex flex-1 items-center justify-center p-10 text-sm text-slate-500">
              Select a shipment from the queue or create a live Sandbox NDR to inspect its rescue conversation and timeline.
            </div>
          ) : (
            <>
              {/* Header */}
              <div className="space-y-2 border-b border-slate-200 bg-slate-50/70 p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setMobileDetail(false)}
                        className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-600 md:hidden"
                      >
                        Queue
                      </button>
                      <h2 className="font-mono text-base font-bold text-slate-900">
                        {detail.conversation.awb}
                      </h2>
                      <span
                        className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                          STATUS_BADGE[visibleConversationStatus(detail.conversation)] ??
                            "bg-slate-100 text-slate-700"
                        }`}
                      >
                        {labelStatus(visibleConversationStatus(detail.conversation))}
                      </span>
                      {detail.shipment && (
                        <span className="rounded-full bg-slate-200/80 px-2 py-0.5 text-xs font-medium text-slate-700">
                          TMS: {detail.shipment.tmsStatus}
                        </span>
                      )}
                    </div>
                    {detail.shipment && (
                      <p className="mt-1 text-xs text-slate-600">
                        <strong>{detail.shipment.brandName}</strong> ·{" "}
                        {REASON_LABEL[detail.shipment.reasonCode] ?? detail.shipment.reasonCode} · COD ₹
                        {detail.shipment.codAmount} · {detail.shipment.addressCity} (
                        {detail.shipment.addressPincode}) · Phone{" "}
                        {detail.shipment.customerPhone || "Masked"} · Attempt #
                        {detail.shipment.attemptNo}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`/chat/${detail.conversation.id}`}
                      target="_blank"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      Customer WhatsApp View
                    </Link>

                    <button
                      onClick={handleToggleTakeover}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                        detail.conversation.humanTakeover
                          ? "bg-purple-600 text-white hover:bg-purple-700"
                          : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
                      }`}
                    >
                      {detail.conversation.humanTakeover ? (
                        <>
                          <Bot className="h-3.5 w-3.5" /> Return to AI
                        </>
                      ) : (
                        <>
                          <UserCheck className="h-3.5 w-3.5" /> Human Takeover
                        </>
                      )}
                    </button>

                    <button
                      onClick={handleSendReminder}
                      disabled={detail.conversation.optedOut}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                    >
                      <Bell className="h-3.5 w-3.5" />
                      Reminder ({detail.conversation.reminderCount}/1)
                    </button>
                  </div>
                </div>

                {/* Outbound Voice Call Bar + Tabs */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/70 pt-1">
                  <div className="flex min-w-0 items-center gap-1 overflow-x-auto">
                    <button
                      onClick={() => setActiveTab("chat")}
                      className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold ${
                        activeTab === "chat"
                          ? "bg-slate-900 text-white"
                          : "text-slate-600 hover:bg-slate-200/60"
                      }`}
                    >
                      <MessageSquare className="h-3.5 w-3.5" />
                      Chat ({detail.messages.length})
                    </button>
                    <button
                      onClick={() => {
                        setActiveTab("timeline");
                        fetchDetail(detail.conversation.id, true);
                      }}
                      className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold ${
                        activeTab === "timeline"
                          ? "bg-slate-900 text-white"
                          : "text-slate-600 hover:bg-slate-200/60"
                      }`}
                    >
                      <Activity className="h-3.5 w-3.5" />
                      Timeline ({detail.timeline.length})
                    </button>
                    <label className="ml-2 inline-flex items-center gap-1.5 text-xs text-slate-500 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={showMasked}
                        onChange={(e) => setShowMasked(e.target.checked)}
                        className="rounded border-slate-300"
                      />
                      Show PII-masked view
                    </label>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <input
                      value={voicePhone}
                      onChange={(e) => setVoicePhone(e.target.value)}
                      placeholder="+91... (optional live call)"
                      className="w-40 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs focus:border-teal-500 focus:outline-none"
                    />
                    <button
                      onClick={handleTriggerVoice}
                      disabled={
                        detail.conversation.optedOut ||
                        voiceCalling ||
                        voiceCallIsActive(detail.conversation.voiceCallStatus)
                      }
                      className="inline-flex items-center gap-1 rounded-lg bg-teal-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-40"
                    >
                      <PhoneCall className="h-3.5 w-3.5" />
                      {voiceCalling || voiceCallIsActive(detail.conversation.voiceCallStatus)
                        ? "Calling…"
                        : "Voice Call"}
                    </button>
                  </div>
                </div>
              </div>

              {/* Tab Content */}
              {activeTab === "chat" ? (
                <>
                  <div ref={chatScrollRef} className="wa-bg min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
                    {detail.messages.map((m) => {
                      const isOutbound =
                        m.sender === "agent" || m.sender === "human_ops";
                      return (
                        <div
                          key={m.id}
                          className={`flex ${isOutbound ? "justify-end" : "justify-start"}`}
                        >
                          <div
                            className={`max-w-[80%] rounded-2xl px-3.5 py-2.5 text-sm shadow-xs ${
                              m.sender === "human_ops"
                                ? "bg-purple-100 text-slate-900 border border-purple-200"
                                : isOutbound
                                  ? "bg-[#d9fdd3] text-slate-900"
                                  : "bg-white text-slate-900"
                            }`}
                          >
                            <div className="mb-1 flex items-center justify-between gap-3 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                              <span>
                                {m.sender === "agent"
                                  ? "AI Rescue Agent"
                                  : m.sender === "human_ops"
                                    ? "Ops Desk Agent"
                                    : "Customer"}
                              </span>
                              <span>
                                {new Date(m.createdAt).toLocaleTimeString([], {
                                  hour: "2-digit",
                                  minute: "2-digit",
                                })}
                              </span>
                            </div>
                            <div className="whitespace-pre-wrap leading-relaxed">
                              {showMasked ? m.maskedText : m.text}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                    {pendingSend && (
                      <div
                        className={`flex ${
                          pendingSend.sender === "customer" ? "justify-start" : "justify-end"
                        }`}
                      >
                        <div
                          className={`max-w-[80%] rounded-2xl px-3.5 py-2.5 text-sm shadow-xs ${
                            pendingSend.sender === "human_ops"
                              ? "bg-purple-100 text-slate-900 border border-purple-200"
                              : "bg-white text-slate-900"
                          }`}
                        >
                          <div className="mb-1 flex items-center justify-between gap-3 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                            <span>
                              {pendingSend.sender === "human_ops" ? "Ops Desk Agent" : "Customer"}
                            </span>
                            <span>Sending</span>
                          </div>
                          <div className="whitespace-pre-wrap leading-relaxed">{pendingSend.text}</div>
                        </div>
                      </div>
                    )}
                    {sending && pendingSend?.sender === "customer" && !detail.conversation.humanTakeover && (
                      <div className="flex justify-end" aria-live="polite" aria-label="AI rescue agent is typing">
                        <div className="rounded-2xl bg-[#d9fdd3] px-3.5 py-3 shadow-xs">
                          <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                            AI Rescue Agent
                          </div>
                          <div className="flex items-center gap-1">
                            <span className="typing-dot h-1.5 w-1.5 rounded-full bg-slate-500" />
                            <span className="typing-dot h-1.5 w-1.5 rounded-full bg-slate-500" />
                            <span className="typing-dot h-1.5 w-1.5 rounded-full bg-slate-500" />
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Composer */}
                  <div className="border-t border-slate-200 bg-white p-3">
                    {detail.conversation.optedOut ? (
                      <div className="flex items-center gap-2 rounded-lg bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700 border border-rose-200">
                        <ShieldAlert className="h-4 w-4 shrink-0" />
                        Customer replied STOP and opted out. All outbound messages and voice calls are legally blocked.
                      </div>
                    ) : (
                      <form onSubmit={handleSendMessage} className="flex items-center gap-2">
                        <select
                          value={replyMode}
                          onChange={(e) =>
                            setReplyMode(e.target.value as "human_ops" | "customer")
                          }
                          className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs font-medium text-slate-700"
                        >
                          <option value="human_ops">Reply as Ops Agent</option>
                          <option
                            value="customer"
                            disabled={
                              Boolean(detail.conversation.resolvedAt) ||
                              ["rescued", "rto_confirmed", "closed_politely"].includes(
                                detail.conversation.status
                              )
                            }
                          >
                            Simulate Customer
                          </option>
                        </select>
                        <input
                          value={replyText}
                          onChange={(e) => setReplyText(e.target.value)}
                          placeholder={
                            replyMode === "human_ops"
                              ? "Type manual Gurugram NDR desk reply..."
                              : "Simulate customer message (EN / Hinglish / हिंदी / தமிழ்)..."
                          }
                          className="flex-1 rounded-lg border border-slate-200 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
                        />
                        <button
                          type="submit"
                          disabled={
                            sending ||
                            !replyText.trim() ||
                            (replyMode === "customer" &&
                              (Boolean(detail.conversation.resolvedAt) ||
                                ["rescued", "rto_confirmed", "closed_politely"].includes(
                                  detail.conversation.status
                                )))
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                        >
                          <Send className="h-4 w-4" />
                          {sending ? "..." : "Send"}
                        </button>
                      </form>
                    )}
                  </div>
                </>
              ) : (
                <div className="flex-1 overflow-y-auto p-4 space-y-5">
                  {/* Idempotent Write-Back Jobs */}
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
                      Idempotent TMS Write-Back Ledger
                    </h3>
                    {detail.writeJobs.length === 0 ? (
                      <p className="text-xs text-slate-400">
                        No TMS write-backs executed yet for this shipment.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {detail.writeJobs.map((job) => (
                          <div
                            key={job.id}
                            className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs"
                          >
                            <div className="flex items-center justify-between">
                              <span className="font-semibold text-slate-900 uppercase">
                                {job.actionType}
                              </span>
                              <span
                                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold ${
                                  job.status === "succeeded" ||
                                  job.status === "reconciled"
                                    ? "bg-emerald-100 text-emerald-800"
                                    : "bg-rose-100 text-rose-700"
                                }`}
                              >
                                {job.status === "succeeded" ||
                                job.status === "reconciled" ? (
                                  <CheckCircle2 className="h-3 w-3" />
                                ) : (
                                  <AlertTriangle className="h-3 w-3" />
                                )}
                                {job.status} ({job.attempts} attempt
                                {job.attempts === 1 ? "" : "s"})
                              </span>
                            </div>
                            <div className="mt-1 font-mono text-[11px] text-slate-500">
                              Idempotency-Key: {job.idempotencyKey}
                            </div>
                            <pre className="mt-1.5 overflow-x-auto rounded bg-white p-2 text-[11px] text-slate-700 border border-slate-100">
                              {JSON.stringify(job.requestPayload)}
                            </pre>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Live TMS Snapshot */}
                  {detail.liveTmsShipment && (
                    <div>
                      <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
                        Live TMS Sandbox State (GET /v1/shipments/{detail.conversation.awb})
                      </h3>
                      <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-3 text-xs space-y-1">
                        <div>
                          <strong>Status:</strong> {detail.liveTmsShipment.status} ·{" "}
                          <strong>Payment:</strong> {detail.liveTmsShipment.payment_mode} ·{" "}
                          <strong>Opted Out:</strong>{" "}
                          {String(detail.liveTmsShipment.opted_out)}
                        </div>
                        {detail.liveTmsShipment.next_attempt && (
                          <div>
                            <strong>Next Attempt:</strong>{" "}
                            {detail.liveTmsShipment.next_attempt.date} (
                            {detail.liveTmsShipment.next_attempt.slot})
                          </div>
                        )}
                        <div>
                          <strong>Address:</strong>{" "}
                          {detail.liveTmsShipment.address.line1},{" "}
                          {detail.liveTmsShipment.address.landmark
                            ? `${detail.liveTmsShipment.address.landmark}, `
                            : ""}
                          {detail.liveTmsShipment.address.city} -{" "}
                          {detail.liveTmsShipment.address.pincode}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Per-Shipment Audit Timeline */}
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
                      Per-Shipment Event Timeline (PII-Masked)
                    </h3>
                    <div className="space-y-2 border-l-2 border-slate-200 pl-4">
                      {detail.timeline.map((ev) => (
                        <div key={ev.id} className="relative text-xs">
                          <span className="absolute -left-[21px] top-1 h-2.5 w-2.5 rounded-full bg-emerald-500 ring-4 ring-white" />
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-slate-800">
                              {EVENT_LABEL[ev.eventType] ?? ev.eventType.replace(/_/g, " ")}
                            </span>
                            <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                              <Clock className="h-3 w-3" />
                              {new Date(ev.createdAt).toLocaleString()}
                            </span>
                          </div>
                          <p className="text-slate-600">{ev.summary}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function KpiCard({
  label,
  value,
  sub,
  accent,
}: {
  label: string;
  value: string;
  sub: string;
  accent?: "emerald";
}) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-2.5 py-2 shadow-xs">
      <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
        {label}
      </div>
      <div
        className={`mt-0.5 text-lg font-bold leading-tight ${
          accent === "emerald" ? "text-emerald-700" : "text-slate-900"
        }`}
      >
        {value}
      </div>
      <div className="mt-0.5 hidden text-[11px] text-slate-500 sm:block">{sub}</div>
    </div>
  );
}
