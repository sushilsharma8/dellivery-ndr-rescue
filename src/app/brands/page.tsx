"use client";

import { useEffect, useState } from "react";
import { Save, Check } from "lucide-react";

type BrandRow = {
  id: string;
  name: string;
  tone: "friendly" | "formal" | "concise";
  allowedActions: Array<"reattempt" | "address_update" | "prepaid" | "rto">;
  languages: Array<"en" | "hinglish" | "hi" | "ta">;
  opsContact: string;
};

const ALL_ACTIONS: Array<"reattempt" | "address_update" | "prepaid" | "rto"> = [
  "reattempt",
  "address_update",
  "prepaid",
  "rto",
];

const ALL_LANGUAGES: Array<{ code: "en" | "hinglish" | "hi" | "ta"; label: string }> = [
  { code: "en", label: "English" },
  { code: "hinglish", label: "Hinglish" },
  { code: "hi", label: "Hindi (हिंदी)" },
  { code: "ta", label: "Tamil (தமிழ்)" },
];

export default function BrandConfigPage() {
  const [brands, setBrands] = useState<BrandRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingName, setSavingName] = useState<string | null>(null);
  const [savedName, setSavedName] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/brands")
      .then((r) => r.json())
      .then((d) => setBrands(d.brands || []))
      .finally(() => setLoading(false));
  }, []);

  const updateLocal = (name: string, patch: Partial<BrandRow>) => {
    setBrands((prev) =>
      prev.map((b) => (b.name === name ? { ...b, ...patch } : b))
    );
  };

  const toggleItem = <T extends string>(arr: T[], item: T): T[] => {
    if (arr.includes(item)) {
      return arr.length > 1 ? arr.filter((x) => x !== item) : arr;
    }
    return [...arr, item];
  };

  const saveBrand = async (brand: BrandRow) => {
    setSavingName(brand.name);
    try {
      const res = await fetch("/api/brands", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(brand),
      });
      if (res.ok) {
        setSavedName(brand.name);
        setTimeout(() => setSavedName(null), 2500);
      }
    } finally {
      setSavingName(null);
    }
  };

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 space-y-5">
      <div>
        <h1 className="text-xl font-bold text-slate-900">
          Brand rescue settings
        </h1>
        <p className="mt-1 text-sm text-slate-500">
          Tone, allowed actions, languages, and the escalation contact for each D2C brand. Changes apply on the next customer turn.
        </p>
      </div>

      {loading ? (
        <p className="text-sm text-slate-500">Loading brand configuration...</p>
      ) : null}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {brands.map((brand) => (
          <div
            key={brand.name}
            className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs space-y-3.5"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">{brand.name}</h2>
              <button
                onClick={() => saveBrand(brand)}
                disabled={savingName === brand.name}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {savedName === brand.name ? (
                  <>
                    <Check className="h-3.5 w-3.5" /> Saved
                  </>
                ) : (
                  <>
                    <Save className="h-3.5 w-3.5" />
                    {savingName === brand.name ? "Saving..." : "Save"}
                  </>
                )}
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">
                  Tone
                </label>
                <select
                  value={brand.tone}
                  onChange={(e) =>
                    updateLocal(brand.name, {
                      tone: e.target.value as BrandRow["tone"],
                    })
                  }
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm"
                >
                  <option value="friendly">Friendly</option>
                  <option value="formal">Formal</option>
                  <option value="concise">Concise</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">
                  Escalation Support Contact
                </label>
                <input
                  value={brand.opsContact}
                  onChange={(e) =>
                    updateLocal(brand.name, { opsContact: e.target.value })
                  }
                  className="w-full rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm"
                />
              </div>
            </div>

            <div>
              <div className="text-xs font-medium text-slate-500 mb-1.5">
                Allowed Actions
              </div>
              <div className="flex flex-wrap gap-1.5">
                {ALL_ACTIONS.map((act) => {
                  const active = brand.allowedActions.includes(act);
                  return (
                    <button
                      key={act}
                      onClick={() =>
                        updateLocal(brand.name, {
                          allowedActions: toggleItem(brand.allowedActions, act),
                        })
                      }
                      className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                        active
                          ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                          : "border-slate-200 bg-slate-50 text-slate-400"
                      }`}
                    >
                      {act === "reattempt"
                        ? "Re-attempt"
                        : act === "address_update"
                          ? "Address update"
                          : act === "prepaid"
                            ? "Prepaid"
                            : "Return"}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="text-xs font-medium text-slate-500 mb-1.5">
                Supported Languages
              </div>
              <div className="flex flex-wrap gap-1.5">
                {ALL_LANGUAGES.map((l) => {
                  const active = brand.languages.includes(l.code);
                  return (
                    <button
                      key={l.code}
                      onClick={() =>
                        updateLocal(brand.name, {
                          languages: toggleItem(brand.languages, l.code),
                        })
                      }
                      className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                        active
                          ? "border-indigo-300 bg-indigo-50 text-indigo-800"
                          : "border-slate-200 bg-slate-50 text-slate-400"
                      }`}
                    >
                      {l.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
