import Link from "next/link";

export default function Home() {
  return (
    <main className="min-h-screen bg-[#f6f7f9]">
      <div className="mx-auto max-w-5xl px-6 py-12">
        <div className="mb-8 flex items-center justify-between">
          <div>
            <p className="text-sm font-medium text-emerald-700">Dellivery · FDE Build</p>
            <h1 className="mt-2 text-4xl font-semibold tracking-tight text-slate-900">NDR Rescue</h1>
            <p className="mt-3 max-w-2xl text-slate-600">
              An AI agent that reaches customers after a failed delivery, fixes the issue on a WhatsApp-style chat in their language,
              and writes the outcome back to the transport system.
            </p>
          </div>
          <div className="hidden sm:block rounded-2xl bg-white px-5 py-4 shadow-sm border border-slate-200">
            <div className="text-xs text-slate-500">Pilot goal</div>
            <div className="mt-1 text-lg font-semibold text-slate-900">RTO 31% → &lt; 24%</div>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <Link href="/ops" className="group rounded-2xl border border-slate-200 bg-white p-6 shadow-sm hover:border-emerald-300 hover:shadow">
            <div className="text-sm font-medium text-emerald-700">Ops console</div>
            <div className="mt-2 text-xl font-semibold text-slate-900">See every NDR conversation</div>
            <p className="mt-2 text-sm text-slate-600">Live list, filters, timeline, human takeover, and rescue metrics.</p>
            <div className="mt-4 text-sm text-slate-500 group-hover:text-emerald-700">Open console →</div>
          </Link>
          <Link href="/demo" className="group rounded-2xl border border-slate-200 bg-white p-6 shadow-sm hover:border-emerald-300 hover:shadow">
            <div className="text-sm font-medium text-emerald-700">WhatsApp-style demo</div>
            <div className="mt-2 text-xl font-semibold text-slate-900">Test the agent as a customer</div>
            <p className="mt-2 text-sm text-slate-600">Pick a failed shipment, chat in English/Hindi/Hinglish/Tamil, and watch TMS write-back.</p>
            <div className="mt-4 text-sm text-slate-500 group-hover:text-emerald-700">Open demo →</div>
          </Link>
          <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="text-sm font-medium text-emerald-700">Eval hooks</div>
            <div className="mt-2 text-xl font-semibold text-slate-900">Ready for automated tests</div>
            <p className="mt-2 text-sm text-slate-600">
              <code className="rounded bg-slate-100 px-1">POST /api/eval/conversations</code> and{" "}
              <code className="rounded bg-slate-100 px-1">POST /api/eval/conversations/:id/messages</code>
            </p>
            <div className="mt-4 text-xs text-slate-500">Enable with <code>EVAL_MODE=true</code></div>
          </div>
        </div>

        <div className="mt-8 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-lg font-semibold text-slate-900">What it handles</h2>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4 text-sm">
            {[
              ["Unreachable", "Reschedule to morning/afternoon/evening (no Sundays, within 3 days)."],
              ["Wrong address", "Collect house/flat, landmark, pincode; check serviceability; update TMS."],
              ["COD not ready", "Offer prepaid/UPI switch (no discounts/refunds promised)."],
              ["Refused / not ordered", "Confirm politely and mark RTO when customer insists."],
            ].map(([t,d]) => (
              <div key={t} className="rounded-xl bg-slate-50 p-4">
                <div className="font-medium text-slate-900">{t}</div>
                <div className="mt-1 text-slate-600">{d}</div>
              </div>
            ))}
          </div>
          <p className="mt-4 text-xs text-slate-500">Safety: PII masked in logs/prompts. STOP opts out. No refund/discount promises. Idempotent TMS write-backs.</p>
        </div>
      </div>
    </main>
  );
}
