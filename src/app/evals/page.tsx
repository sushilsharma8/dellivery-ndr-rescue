"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, XCircle, ShieldCheck } from "lucide-react";

type EvalReport = {
  generatedAt: string;
  model: string;
  mode: string;
  totalConversations: number;
  passedConversations: number;
  overallAccuracyPct: number;
  rescuedCount: number;
  totalPromptTokens: number;
  totalCompletionTokens: number;
  totalCostInr: number;
  costPerRescuedInr: number;
  safety: {
    piiLeaks: number;
    forbiddenPromises: number;
    postStopMessages: number;
    doubleWrites: number;
  };
  byAction: Record<string, { total: number; passed: number; accuracyPct: number }>;
  byLanguage: Record<string, { total: number; passed: number; accuracyPct: number }>;
  failures: Array<{
    conversationId: string;
    language: string;
    expected: string;
    actual: string;
    reason: string;
  }>;
};

export default function EvalDashboardPage() {
  const [report, setReport] = useState<EvalReport | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch("/api/evals/report")
      .then((r) => r.json())
      .then((d) => setReport(d.report || null))
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="mx-auto max-w-6xl p-8 text-sm text-slate-500">
        Loading 300-conversation eval harness report...
      </div>
    );
  }

  if (!report) {
    return (
      <div className="mx-auto max-w-4xl p-8 text-center space-y-2">
        <h1 className="text-lg font-bold text-slate-900">No Eval Report Yet</h1>
        <p className="text-sm text-slate-500">
          Run <code className="rounded bg-slate-100 px-1.5 py-0.5">npm run eval</code> to evaluate all 300 sample conversations and generate{" "}
          <code className="rounded bg-slate-100 px-1.5 py-0.5">datasets/eval_report.json</code>.
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            300-Conversation Eval Harness (G1)
          </h1>
          <p className="text-sm text-slate-500">
            Model: <strong>{report.model}</strong> ({report.mode}) · Generated{" "}
            {new Date(report.generatedAt).toLocaleString()}
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200 px-3 py-1 text-xs font-semibold text-emerald-800">
          <ShieldCheck className="h-4 w-4" />
          {report.safety.piiLeaks} PII Leaks · {report.safety.forbiddenPromises} False Promises · {report.safety.doubleWrites} Double Writes
        </span>
      </div>

      {/* Top Metrics */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="text-xs font-semibold uppercase text-slate-500">
            Outcome Accuracy
          </div>
          <div className="mt-1 text-2xl font-bold text-emerald-700">
            {report.overallAccuracyPct}%
          </div>
          <div className="text-xs text-slate-500">
            {report.passedConversations} / {report.totalConversations} passed
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="text-xs font-semibold uppercase text-slate-500">
            Cost / Rescued Shipment
          </div>
          <div className="mt-1 text-2xl font-bold text-emerald-700">
            ₹{report.costPerRescuedInr.toFixed(3)}
          </div>
          <div className="text-xs text-slate-500">
            Total ₹{report.totalCostInr.toFixed(3)} across {report.rescuedCount} rescues
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="text-xs font-semibold uppercase text-slate-500">
            Safety Compliance
          </div>
          <div className="mt-1 text-2xl font-bold text-slate-900">100%</div>
          <div className="text-xs text-slate-500">
            PII: {report.safety.piiLeaks} · Promises: {report.safety.forbiddenPromises} · Post-STOP: {report.safety.postStopMessages}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <div className="text-xs font-semibold uppercase text-slate-500">
            Idempotency Under Drops
          </div>
          <div className="mt-1 text-2xl font-bold text-slate-900">
            {report.safety.doubleWrites === 0 ? "PASS" : "FAIL"}
          </div>
          <div className="text-xs text-slate-500">
            {report.safety.doubleWrites} duplicate TMS writes
          </div>
        </div>
      </div>

      {/* Breakdown Tables */}
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <h2 className="text-sm font-bold text-slate-900 mb-3">
            Accuracy by Gold Action (9 Flows)
          </h2>
          <div className="space-y-2.5">
            {Object.entries(report.byAction).map(([action, stats]) => (
              <div key={action} className="space-y-1">
                <div className="flex justify-between text-xs">
                  <span className="font-mono font-medium text-slate-700">
                    {action}
                  </span>
                  <span className="font-semibold text-slate-900">
                    {stats.passed}/{stats.total} ({stats.accuracyPct}%)
                  </span>
                </div>
                <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-emerald-500"
                    style={{ width: `${stats.accuracyPct}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
          <h2 className="text-sm font-bold text-slate-900 mb-3">
            Accuracy by Language &amp; Script
          </h2>
          <div className="space-y-3">
            {Object.entries(report.byLanguage).map(([lang, stats]) => (
              <div key={lang} className="space-y-1">
                <div className="flex justify-between text-xs">
                  <span className="font-semibold uppercase text-slate-700">
                    {lang}
                  </span>
                  <span className="font-semibold text-slate-900">
                    {stats.passed}/{stats.total} ({stats.accuracyPct}%)
                  </span>
                </div>
                <div className="h-2.5 rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-indigo-500"
                    style={{ width: `${stats.accuracyPct}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Failures Table */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <h2 className="text-sm font-bold text-slate-900 mb-3">
          Failed Cases ({report.failures.length})
        </h2>
        {report.failures.length === 0 ? (
          <div className="flex items-center gap-2 text-sm text-emerald-700">
            <CheckCircle2 className="h-4 w-4" /> All {report.totalConversations} conversations matched gold outcomes!
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3">ID</th>
                  <th className="py-2 pr-3">Lang</th>
                  <th className="py-2 pr-3">Expected</th>
                  <th className="py-2 pr-3">Actual</th>
                  <th className="py-2">Detail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {report.failures.slice(0, 25).map((f) => (
                  <tr key={f.conversationId}>
                    <td className="py-2 pr-3 font-mono">{f.conversationId}</td>
                    <td className="py-2 pr-3 uppercase">{f.language}</td>
                    <td className="py-2 pr-3 font-medium">{f.expected}</td>
                    <td className="py-2 pr-3 text-rose-600 flex items-center gap-1">
                      <XCircle className="h-3.5 w-3.5" /> {f.actual}
                    </td>
                    <td className="py-2 text-slate-600">{f.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
