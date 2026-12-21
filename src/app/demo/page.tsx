"use client";
import { useState } from "react";
import Link from "next/link";

const SAMPLES = [
  { awb: "DLVSAMPLE100000", label: "Unreachable (COD) - Kavya, Mumbai" },
  { awb: "DLVSAMPLE100001", label: "Unreachable (COD) - Sneha, Delhi" },
  { awb: "DLVTEST200001", label: "Address issue (test)" },
  { awb: "DLVTEST200002", label: "COD not ready (test)" },
];

export default function DemoPage() {
  const [awb, setAwb] = useState(SAMPLES[0].awb);
  const [key, setKey] = useState("");
  return (
    <main className="min-h-screen bg-[#f6f7f9] px-6 py-10">
      <div className="mx-auto max-w-2xl">
        <Link href="/" className="text-sm text-slate-500 hover:text-slate-800">← Back</Link>
        <h1 className="mt-3 text-3xl font-semibold text-slate-900">WhatsApp-style demo</h1>
        <p className="mt-2 text-slate-600">Start a conversation for a failed-delivery AWB. The agent will reply in the customer’s language and write the outcome to the TMS.</p>

        <div className="mt-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <label className="block text-sm font-medium text-slate-700">Sample AWB</label>
          <select className="mt-2 w-full rounded-lg border border-slate-300 px-3 py-2" value={awb} onChange={e=>setAwb(e.target.value)}>
            {SAMPLES.map(s => <option key={s.awb} value={s.awb}>{s.awb} — {s.label}</option>)}
          </select>
          <label className="mt-4 block text-sm font-medium text-slate-700">Or enter AWB</label>
          <input className="mt-2 w-full rounded-lg border border-slate-300 px-3 py-2" value={awb} onChange={e=>setAwb(e.target.value)} />
          <label className="mt-4 block text-sm font-medium text-slate-700">TMS API key (sandbox)</label>
          <input className="mt-2 w-full rounded-lg border border-slate-300 px-3 py-2" value={key} onChange={e=>setKey(e.target.value)} placeholder="Paste your sandbox key" />
          <p className="mt-2 text-xs text-slate-500">Create a key with POST /v1/sandbox/tenants on the TMS sandbox. For eval, tests pass the key.</p>
          <div className="mt-5 flex gap-3">
            <Link href={`/chat/${encodeURIComponent(awb)}?key=${encodeURIComponent(key)}`} className="rounded-lg bg-emerald-700 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-800">Open chat</Link>
            <Link href="/ops" className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">Open ops console</Link>
          </div>
        </div>
      </div>
    </main>
  );
}
