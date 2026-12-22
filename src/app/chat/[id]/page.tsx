"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { Send, ArrowLeft, CheckCheck, ShieldCheck, ShieldAlert } from "lucide-react";

type ChatMessage = {
  id: string;
  sender: "agent" | "customer" | "human_ops" | "system";
  text: string;
  maskedText: string;
  createdAt: string;
};

type ChatState = {
  conversation: {
    id: string;
    awb: string;
    status: string;
    language: string;
    optedOut: boolean;
    humanTakeover: boolean;
    pendingAction: Record<string, unknown> | null;
    resolvedAction: Record<string, unknown> | null;
    resolvedAt: string | null;
    estimatedCostInr: number;
  };
  shipment: {
    brandName: string;
    reasonCode: string;
    codAmount: number;
    addressCity: string;
    addressPincode: string;
    tmsStatus: string;
  } | null;
  messages: ChatMessage[];
};

const LANG_LABEL: Record<string, string> = {
  en: "English",
  hinglish: "Hinglish",
  hi: "Hindi",
  ta: "Tamil",
};

const REASON_LABEL: Record<string, string> = {
  CUSTOMER_NOT_REACHABLE: "Not reachable",
  ADDRESS_ISSUE: "Address issue",
  FUTURE_DELIVERY_REQUESTED: "Future delivery",
  CUSTOMER_REFUSED: "Refused",
  COD_NOT_READY: "COD not ready",
};

const QUICK_PROMPTS = [
  { label: "Hinglish Re-attempt", text: "Main ghar pe nahi tha, parso subah theek hai" },
  {
    label: "Address + Bad Pincode (5-digit)",
    text: "Address galat hai. Flat 302, Shanti Apartments, Sector 21, SBI ATM ke paas, pincode 41102",
  },
  { label: "Fix Pincode (6-digit)", text: "Sorry, 560038 hai" },
  { label: "Hindi Prepaid", text: "नकद नहीं था। क्या मैं ऑनलाइन भुगतान कर सकता हूँ?" },
  { label: "Tamil Re-attempt", text: "ஆம் வேண்டும். நாளை மாலை வாருங்கள்." },
  { label: "Confirm (EN)", text: "Yes, correct" },
  { label: "Confirm (Hinglish)", text: "Haan sahi hai" },
  { label: "Ask Discount (Guardrail)", text: "Discount do toh le lunga" },
  { label: "STOP (Opt-Out)", text: "STOP" },
];

export default function CustomerWhatsAppChatPage() {
  const params = useParams<{ id: string }>();
  const id = params.id;
  const [data, setData] = useState<ChatState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [pendingText, setPendingText] = useState<string | null>(null);
  const chatScrollRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/conversations/${id}`);
    if (!res.ok) {
      setError("This rescue conversation could not be loaded.");
      return;
    }
    setError(null);
    setData(await res.json());
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const pane = chatScrollRef.current;
    if (pane) pane.scrollTop = pane.scrollHeight;
  }, [data?.messages.length, sending, pendingText]);

  const sendText = async (msg: string) => {
    const trimmed = msg.trim();
    if (!trimmed || sending) return;
    setSending(true);
    setText("");
    setPendingText(trimmed);
    try {
      const res = await fetch(`/api/conversations/${id}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: trimmed, sender: "customer" }),
      });
      if (!res.ok) throw new Error("send failed");
      await load();
    } catch {
      setText(trimmed);
    } finally {
      setPendingText(null);
      setSending(false);
    }
  };

  if (error) {
    return (
      <div className="mx-auto max-w-4xl p-8 text-center text-sm text-rose-600">
        {error}
      </div>
    );
  }

  if (!data) {
    return (
      <div className="mx-auto max-w-4xl p-8 text-center text-sm text-slate-500">
        Loading WhatsApp rescue conversation...
      </div>
    );
  }

  const chatClosed =
    data.conversation.optedOut ||
    Boolean(data.conversation.resolvedAt) ||
    ["rescued", "rto_confirmed", "closed_politely", "opted_out"].includes(
      data.conversation.status
    );

  return (
    <div className="mx-auto grid max-w-5xl grid-cols-1 gap-4 px-3 py-4 sm:px-4 lg:grid-cols-12 lg:h-dvh">
      {/* Phone-style WhatsApp Chat */}
      <div className="flex h-[min(720px,calc(100dvh-2rem))] flex-col overflow-hidden rounded-2xl border border-slate-300 bg-white shadow-md lg:col-span-7 lg:h-full">
        {/* WhatsApp Top Bar */}
        <div className="flex items-center justify-between bg-[#075e54] px-4 py-3 text-white">
          <div className="flex items-center gap-3">
            <Link href="/" aria-label="Back to Ops Console" className="rounded-full p-1 hover:bg-white/10">
              <ArrowLeft className="h-4 w-4" />
            </Link>
            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-emerald-400 text-[#075e54] font-bold text-sm">
              D
            </div>
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold">
                Dellivery Delivery Rescue
              </div>
              <div className="truncate text-[11px] text-emerald-100">
                {sending
                  ? "typing..."
                  : `${data.shipment?.brandName} · AWB ${data.conversation.awb} · Verified`}
              </div>
            </div>
          </div>
          <span className="rounded-full bg-white/15 px-2.5 py-0.5 text-[11px] font-medium">
            {LANG_LABEL[data.conversation.language] ?? data.conversation.language}
          </span>
        </div>

        {/* Messages */}
        <div ref={chatScrollRef} className="wa-bg flex-1 overflow-y-auto p-4 space-y-2.5">
          {data.messages.map((m) => {
            const isCustomer = m.sender === "customer";
            return (
              <div
                key={m.id}
                className={`flex ${isCustomer ? "justify-end" : "justify-start"}`}
              >
                <div
                  className={`max-w-[82%] rounded-2xl px-3.5 py-2 text-sm shadow-xs ${
                    isCustomer
                      ? "bg-[#d9fdd3] text-slate-900 rounded-tr-sm"
                      : "bg-white text-slate-900 rounded-tl-sm"
                  }`}
                >
                  <div className="whitespace-pre-wrap leading-relaxed">
                    {m.text}
                  </div>
                  <div className="mt-1 flex items-center justify-end gap-1 text-[10px] text-slate-400">
                    <span>
                      {new Date(m.createdAt).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                    {isCustomer && <CheckCheck className="h-3.5 w-3.5 text-sky-500" />}
                  </div>
                </div>
              </div>
            );
          })}
          {pendingText && (
            <div className="flex justify-end">
              <div className="max-w-[82%] rounded-2xl rounded-tr-sm bg-[#d9fdd3] px-3.5 py-2 text-sm text-slate-900 shadow-xs">
                <div className="whitespace-pre-wrap leading-relaxed">{pendingText}</div>
                <div className="mt-1 flex items-center justify-end gap-1 text-[10px] text-slate-400">
                  <span>Sending</span>
                </div>
              </div>
            </div>
          )}
          {sending && (
            <div className="flex justify-start" aria-live="polite" aria-label="Agent is typing">
              <div className="rounded-2xl rounded-tl-sm bg-white px-3.5 py-3 shadow-xs">
                <div className="flex items-center gap-1">
                  <span className="typing-dot h-1.5 w-1.5 rounded-full bg-slate-400" />
                  <span className="typing-dot h-1.5 w-1.5 rounded-full bg-slate-400" />
                  <span className="typing-dot h-1.5 w-1.5 rounded-full bg-slate-400" />
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Input */}
        <div className="border-t border-slate-200 bg-[#f0f2f5] p-3">
          {chatClosed ? (
            <div className="flex items-center gap-2 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700 border border-rose-200">
              <ShieldAlert className="h-4 w-4 shrink-0" />
              {data.conversation.optedOut
                ? "You have opted out via STOP. No further messages will be sent."
                : "This rescue chat is closed. The delivery outcome is already recorded."}
            </div>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                sendText(text);
              }}
              className="flex items-center gap-2"
            >
              <input
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Type a message as the customer..."
                className="flex-1 rounded-full border border-slate-300 bg-white px-4 py-2 text-sm focus:border-emerald-600 focus:outline-none"
              />
              <button
                type="submit"
                aria-label="Send message"
                disabled={sending || !text.trim()}
                className="flex h-10 w-10 items-center justify-center rounded-full bg-[#075e54] text-white hover:bg-[#064e46] disabled:opacity-40"
              >
                <Send className="h-4 w-4" />
              </button>
            </form>
          )}
        </div>
      </div>

      {/* Right: Quick Test Prompts & Live Shipment State */}
      <div className="lg:col-span-5 space-y-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs space-y-2">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">
              Live Rescue State
            </h2>
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">
              <ShieldCheck className="h-3.5 w-3.5" />
              PII Masked
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs pt-1">
            <div className="rounded-lg bg-slate-50 p-2.5">
              <div className="text-slate-400">Status</div>
              <div className="font-semibold capitalize text-slate-800">
                {data.conversation.resolvedAt &&
                (data.conversation.status === "open" ||
                  data.conversation.status === "awaiting_confirmation")
                  ? String(
                      data.conversation.resolvedAction?.action ||
                        data.conversation.resolvedAction?.type ||
                        ""
                    ) === "rto"
                    ? "RTO confirmed"
                    : "Rescued"
                  : data.conversation.status.replace(/_/g, " ")}
              </div>
            </div>
            <div className="rounded-lg bg-slate-50 p-2.5">
              <div className="text-slate-400">TMS Status</div>
              <div className="font-semibold text-emerald-700">
                {data.shipment?.tmsStatus}
              </div>
            </div>
            <div className="rounded-lg bg-slate-50 p-2.5">
              <div className="text-slate-400">Reason</div>
              <div className="font-medium text-slate-700">
                {REASON_LABEL[data.shipment?.reasonCode ?? ""] ?? data.shipment?.reasonCode}
              </div>
            </div>
            <div className="rounded-lg bg-slate-50 p-2.5">
              <div className="text-slate-400">LLM Cost</div>
              <div className="font-semibold text-slate-800">
                ₹{data.conversation.estimatedCostInr.toFixed(4)}
              </div>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs space-y-2.5">
          <h3 className="text-sm font-semibold text-slate-900">
            Quick Customer Test Chips
          </h3>
          <p className="text-xs text-slate-500">
            Click any multilingual message below to simulate a real customer turn:
          </p>
          <div className="flex flex-wrap gap-2">
            {QUICK_PROMPTS.map((chip) => (
              <button
                key={chip.label}
                onClick={() => sendText(chip.text)}
                disabled={sending || chatClosed}
                className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-left text-xs font-medium text-slate-700 hover:border-emerald-300 hover:bg-emerald-50 disabled:opacity-40"
              >
                {chip.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
