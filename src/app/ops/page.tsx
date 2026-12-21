"use client";
import { useEffect, useState } from "react";
import Link from "next/link";

type Conv = any;

export default function OpsPage() {
  const [convs, setConvs] = useState<Conv[]>([]);
  const [selected, setSelected] = useState<string>("");
  const [detail, setDetail] = useState<any>(null);
  const [metrics, setMetrics] = useState<any>(null);
  const [filter, setFilter] = useState("all");
  const [q, setQ] = useState("");
  const [humanMsg, setHumanMsg] = useState("");

  async function load() {
    const r = await fetch("/api/conversations", { cache: "no-store" });
    const d = await r.json();
    setConvs(d.conversations || []);
    const m = await fetch("/api/metrics", { cache: "no-store" }).then(r=>r.json());
    setMetrics(m);
    if (!selected && d.conversations?.[0]) setSelected(d.conversations[0].id);
  }
  async function loadDetail(id: string) {
    if (!id) return;
    const d = await fetch(`/api/conversations/${id}`, { cache: "no-store" }).then(r=>r.json());
    const tl = await fetch(`/api/timeline?awb=${encodeURIComponent(d.conversation?.awb||"")}`, { cache: "no-store" }).then(r=>r.json());
    setDetail({ ...d, timeline: tl.timeline || [] });
  }
  useEffect(() => { load(); }, []);
  useEffect(() => { loadDetail(selected); }, [selected]);
  useEffect(() => { const t = setInterval(() => { load(); if (selected) loadDetail(selected); }, 4000); return () => clearInterval(t); }, [selected]);

  const filtered = convs.filter(c => {
    if (filter !== "all" && c.status !== filter) return false;
    if (q && !`${c.awb} ${c.customer_name} ${c.brand} ${c.reason_code} ${c.outcome||""}`.toLowerCase().includes(q.toLowerCase())) return false;
    return true;
  });

  async function takeover() {
    if (!selected) return;
    await fetch(`/api/conversations/${selected}/takeover`, { method: "POST" });
    await load(); await loadDetail(selected);
  }
  async function sendHuman() {
    if (!selected || !humanMsg.trim()) return;
    await fetch(`/api/conversations/${selected}/messages`, { method:"POST", headers:{"Content-Type":"application/json"}, body: JSON.stringify({ text: humanMsg, as: "agent" }) });
    setHumanMsg(""); await loadDetail(selected);
  }
  async function remind() {
    if (!selected) return;
    await fetch(`/api/conversations/${selected}/remind`, { method:"POST" });
    await load(); await loadDetail(selected);
  }

  return (
    <main className="min-h-screen bg-[#f6f7f9]">
      <div className="border-b border-slate-200 bg-white px-6 py-4">
        <div className="mx-auto flex max-w-7xl items-center justify-between">
          <div>
            <Link href="/" className="text-sm text-slate-500 hover:text-slate-800">← Home</Link>
            <h1 className="mt-1 text-2xl font-semibold text-slate-900">Dellivery Ops Console</h1>
            <p className="text-sm text-slate-600">NDR rescue conversations, timelines, and takeover.</p>
          </div>
          <button onClick={load} className="rounded-lg border border-slate-300 px-3 py-2 text-sm hover:bg-slate-50">Refresh</button>
        </div>
      </div>

      <div className="mx-auto max-w-7xl px-6 py-6">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <Metric label="Contacted" value={metrics?.contacted ?? 0} />
          <Metric label="Resolved" value={metrics?.resolved ?? 0} />
          <Metric label="Rescued" value={`${metrics?.rescued ?? 0} (${metrics?.rescuedPct ?? 0}%)`} />
          <Metric label="Escalated/Handoff" value={metrics?.escalated ?? 0} />
          <Metric label="Opted out" value={metrics?.optedOut ?? 0} />
          <Metric label="Avg time to resolve" value={`${metrics?.avgResolveMin ?? 0} min`} />
        </div>

        <div className="mt-6 grid gap-4 lg:grid-cols-[420px_1fr]">
          <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="border-b border-slate-200 p-4">
              <div className="flex gap-2">
                <input className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" placeholder="Search AWB, name, brand..." value={q} onChange={e=>setQ(e.target.value)} />
                <select className="rounded-lg border border-slate-300 px-2 py-2 text-sm" value={filter} onChange={e=>setFilter(e.target.value)}>
                  <option value="all">All</option>
                  <option value="open">open</option>
                  <option value="awaiting_customer">awaiting</option>
                  <option value="resolved">resolved</option>
                  <option value="escalated">escalated</option>
                  <option value="handoff">handoff</option>
                  <option value="opted_out">opted_out</option>
                </select>
              </div>
            </div>
            <div className="max-h-[70vh] overflow-y-auto">
              {filtered.map(c => (
                <button key={c.id} onClick={()=>setSelected(c.id)} className={`w-full border-b border-slate-100 p-4 text-left hover:bg-slate-50 ${selected===c.id?"bg-emerald-50":""}`}>
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-medium text-slate-900">{c.awb}</div>
                    <span className={`rounded-full px-2 py-0.5 text-[11px] ${badge(c.status)}`}>{c.status}</span>
                  </div>
                  <div className="mt-1 text-sm text-slate-700">{c.customer_name} · {c.brand} · {c.language}</div>
                  <div className="mt-1 text-xs text-slate-500">{c.reason_code} {c.outcome ? `→ ${c.outcome}` : ""}</div>
                  <div className="mt-2 truncate text-xs text-slate-500">{c.last_message || ""}</div>
                </button>
              ))}
              {filtered.length===0 && <div className="p-6 text-sm text-slate-500">No conversations yet. Start one from <Link href="/demo" className="text-emerald-700 underline">Demo</Link> or via the eval API.</div>}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
            {!detail?.conversation ? <div className="p-8 text-sm text-slate-500">Select a conversation.</div> : (
              <div className="grid h-full lg:grid-cols-[1fr_320px]">
                <div className="flex min-h-[70vh] flex-col border-r border-slate-200">
                  <div className="flex items-center justify-between border-b border-slate-200 p-4">
                    <div>
                      <div className="font-semibold text-slate-900">{detail.conversation.customer_name} <span className="font-normal text-slate-500">({detail.conversation.awb})</span></div>
                      <div className="text-xs text-slate-500">{detail.conversation.brand} · {detail.conversation.reason_code} · {detail.conversation.language} · outcome: {detail.conversation.outcome || "—"}</div>
                    </div>
                    <div className="flex gap-2">
                      <button onClick={remind} className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs hover:bg-slate-50">Send reminder/escalate</button>
                      <button onClick={takeover} className={`rounded-lg px-3 py-1.5 text-xs font-medium ${detail.conversation.human_takeover ? "bg-amber-100 text-amber-800" : "bg-emerald-700 text-white"}`}>{detail.conversation.human_takeover ? "Resume agent" : "Take over"}</button>
                    </div>
                  </div>
                  <div className="flex-1 space-y-3 overflow-y-auto bg-slate-50 p-4">
                    {(detail.messages||[]).map((m:any) => (
                      <div key={m.id} className={`flex ${m.role==="customer"?"justify-end":"justify-start"}`}>
                        <div className={`max-w-[80%] rounded-2xl px-4 py-2 text-sm ${m.role==="customer"?"bg-[#dcf8c6] text-slate-900":"bg-white border border-slate-200 text-slate-900"}`}>
                          <div className="whitespace-pre-wrap">{m.text}</div>
                          <div className="mt-1 text-[10px] text-slate-400">{new Date(m.at).toLocaleString()}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="border-t border-slate-200 p-3">
                    <div className="flex gap-2">
                      <input className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm" placeholder={detail.conversation.human_takeover ? "Send message as ops..." : "Take over to send manual message"} value={humanMsg} onChange={e=>setHumanMsg(e.target.value)} onKeyDown={e=>{if(e.key==="Enter") sendHuman();}} />
                      <button onClick={sendHuman} className="rounded-lg bg-slate-900 px-3 py-2 text-sm text-white">Send as ops</button>
                    </div>
                  </div>
                </div>
                <div className="max-h-[70vh] overflow-y-auto p-4">
                  <div className="text-sm font-semibold text-slate-900">Shipment timeline</div>
                  <div className="mt-3 space-y-3">
                    {(detail.timeline||[]).map((t:any) => (
                      <div key={t.id} className="border-l-2 border-emerald-200 pl-3">
                        <div className="text-xs font-medium text-slate-800">{t.type}</div>
                        <div className="text-xs text-slate-600">{t.detail}</div>
                        <div className="text-[10px] text-slate-400">{new Date(t.at).toLocaleString()}</div>
                      </div>
                    ))}
                    {(!detail.timeline || detail.timeline.length===0) && <div className="text-xs text-slate-500">No timeline events.</div>}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}

function Metric({label, value}:{label:string; value:any}) {
  return <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><div className="text-xs text-slate-500">{label}</div><div className="mt-1 text-2xl font-semibold text-slate-900">{value}</div></div>;
}
function badge(status: string) {
  switch(status){
    case "resolved": return "bg-emerald-100 text-emerald-800";
    case "awaiting_customer": return "bg-amber-100 text-amber-800";
    case "opted_out": return "bg-slate-200 text-slate-700";
    case "escalated": case "handoff": return "bg-rose-100 text-rose-800";
    default: return "bg-slate-100 text-slate-700";
  }
}
