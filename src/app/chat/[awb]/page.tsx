"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";

type Msg = { id?: string; role: "agent"|"customer"|"system"; text: string; at?: string };

export default function ChatPage({ params }: { params: { awb: string } }) {
  const awb = decodeURIComponent(params.awb);
  const sp = useSearchParams();
  const key = sp.get("key") || "";
  const [conversationId, setConversationId] = useState<string>("");
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState("starting...");
  const [meta, setMeta] = useState<any>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: "smooth" }); }, [messages]);

  useEffect(() => {
    (async () => {
      setStatus("Starting conversation...");
      const res = await fetch("/api/eval/conversations", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ awb, tms_api_key: key || process.env.NEXT_PUBLIC_TMS_API_KEY || "demo" }) });
      const data = await res.json();
      if (!res.ok) { setStatus("Error: " + (data.error || "could not start")); return; }
      setConversationId(data.conversation_id);
      setMessages((data.messages || []).map((m: any) => ({ role: "agent", text: m.text, at: new Date().toISOString() })));
      setStatus("Connected");
      // fetch full
      const r2 = await fetch(`/api/conversations/${data.conversation_id}`);
      const d2 = await r2.json();
      if (d2.conversation) setMeta(d2.conversation);
    })();
  }, [awb, key]);

  async function send() {
    const text = input.trim();
    if (!text || !conversationId || loading) return;
    setInput("");
    setMessages(m => [...m, { role: "customer", text, at: new Date().toISOString() }]);
    setLoading(true);
    const res = await fetch(`/api/eval/conversations/${conversationId}/messages`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) });
    const data = await res.json();
    setLoading(false);
    if (res.ok) {
      const replies = (data.messages || []).map((m: any) => ({ role: "agent" as const, text: m.text, at: new Date().toISOString() }));
      setMessages(m => [...m, ...replies]);
      const r2 = await fetch(`/api/conversations/${conversationId}`);
      const d2 = await r2.json();
      if (d2.conversation) setMeta(d2.conversation);
    } else {
      setMessages(m => [...m, { role: "system", text: "Error: " + (data.error || "failed") }]);
    }
  }

  return (
    <main className="min-h-screen bg-[#efeae2]">
      <div className="mx-auto flex h-screen max-w-5xl gap-4 p-4">
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="flex items-center gap-3 border-b border-slate-200 bg-[#075e54] px-4 py-3 text-white">
            <Link href="/demo" className="text-white/80 hover:text-white">←</Link>
            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-white/20 text-sm font-semibold">D</div>
            <div className="min-w-0">
              <div className="truncate font-medium">Dellivery Support</div>
              <div className="truncate text-xs text-white/80">AWB {awb} · {status}</div>
            </div>
            <div className="ml-auto text-xs text-white/80">{meta?.status || ""}</div>
          </div>

          <div className="flex-1 space-y-3 overflow-y-auto bg-[#efeae2] px-4 py-4" style={{backgroundImage:"url('data:image/svg+xml,%3Csvg width=%2260%22 height=%2260%22 xmlns=%22http://www.w3.org/2000/svg%22%3E%3Cpath d=%22M0 30h60M30 0v60%22 stroke=%22%23d9d0c3%22 stroke-width=%220.3%22 fill=%22none%22/%3E%3C/svg%3E')"}}>
            {messages.map((m, i) => (
              <div key={i} className={`flex ${m.role === "customer" ? "justify-end" : "justify-start"}`}>
                <div className={`max-w-[80%] rounded-2xl px-4 py-2 text-sm shadow-sm ${m.role === "customer" ? "bg-[#dcf8c6] text-slate-900 rounded-tr-md" : m.role === "system" ? "bg-red-50 text-red-700" : "bg-white text-slate-900 rounded-tl-md"}`}>
                  <div className="whitespace-pre-wrap">{m.text}</div>
                  <div className={`mt-1 text-[10px] ${m.role === "customer" ? "text-slate-500" : "text-slate-400"}`}>{m.at ? new Date(m.at).toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'}) : ""}</div>
                </div>
              </div>
            ))}
            {loading && <div className="flex justify-start"><div className="rounded-2xl rounded-tl-md bg-white px-4 py-2 text-sm text-slate-500 shadow-sm">typing…</div></div>}
            <div ref={bottomRef} />
          </div>

          <div className="border-t border-slate-200 bg-[#f0f2f5] p-3">
            <div className="flex gap-2">
              <input
                className="flex-1 rounded-full border border-slate-300 bg-white px-4 py-2 text-sm outline-none focus:border-emerald-500"
                placeholder="Type a message…"
                value={input}
                onChange={e=>setInput(e.target.value)}
                onKeyDown={e=>{ if(e.key==="Enter") send(); }}
              />
              <button onClick={send} disabled={loading} className="rounded-full bg-[#075e54] px-4 py-2 text-sm font-medium text-white hover:bg-[#064e46] disabled:opacity-50">Send</button>
            </div>
            <div className="mt-2 text-[11px] text-slate-500">Try: “parso subah theek hai”, “Address galat hai… pincode…”, “Send UPI link”, “STOP”</div>
          </div>
        </div>

        <div className="hidden w-80 flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm lg:flex">
          <div className="border-b border-slate-200 px-4 py-3">
            <div className="text-sm font-semibold text-slate-900">Delivery context</div>
            <div className="text-xs text-slate-500">What the agent knows / wrote back</div>
          </div>
          <div className="flex-1 overflow-y-auto p-4 text-sm">
            <Row k="AWB" v={awb} />
            <Row k="Conversation" v={conversationId || "—"} />
            <Row k="Status" v={meta?.status || "—"} />
            <Row k="Outcome" v={meta?.outcome || "—"} />
            <Row k="Language" v={meta?.language || "—"} />
            <Row k="Reason" v={meta?.reason_code || "—"} />
            <div className="mt-4 text-xs font-medium text-slate-500">Outcome details</div>
            <pre className="mt-2 overflow-auto rounded-lg bg-slate-50 p-3 text-[11px] text-slate-700">{JSON.stringify(meta?.outcome_details || {}, null, 2)}</pre>
            <div className="mt-4">
              <Link href="/ops" className="text-emerald-700 hover:underline text-xs">Open ops console →</Link>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}

function Row({k,v}:{k:string;v:string}) {
  return <div className="flex justify-between gap-3 border-b border-slate-100 py-2"><span className="text-slate-500">{k}</span><span className="text-right font-medium text-slate-800 break-all">{v}</span></div>;
}
