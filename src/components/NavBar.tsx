"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { PackageCheck, Sliders, BarChart3, ShieldCheck } from "lucide-react";

const NAV_ITEMS = [
  { href: "/", label: "Ops Console", icon: PackageCheck },
  { href: "/brands", label: "Brand Config", icon: Sliders },
  { href: "/evals", label: "Eval Harness", icon: BarChart3 },
];

export function NavBar() {
  const pathname = usePathname();
  if (pathname.startsWith("/chat/")) return null;

  return (
    <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
      <div className="mx-auto flex max-w-[1440px] items-center gap-3 px-3 py-2.5 sm:px-6">
        <Link href="/" className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-600 text-sm font-bold text-white shadow-sm">
            DN
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold leading-tight text-slate-900">
              Dellivery NDR Rescue
            </div>
            <div className="hidden truncate text-[11px] leading-tight text-slate-500 sm:block">
              WhatsApp AI + TMS Sync + Voice Fallback
            </div>
          </div>
        </Link>

        <nav className="ml-auto flex items-center gap-1 overflow-x-auto">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active =
              item.href === "/"
                ? pathname === "/"
                : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-sm font-medium transition sm:px-3 ${
                  active
                    ? "bg-emerald-50 text-emerald-700"
                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                }`}
              >
                <Icon className="h-4 w-4" />
                <span className="hidden sm:inline">{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="hidden xl:flex items-center gap-2 text-xs text-slate-500">
          <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 font-medium text-emerald-700">
            <ShieldCheck className="h-3.5 w-3.5" />
            PII Masking &amp; Idempotent TMS Active
          </span>
        </div>
      </div>
    </header>
  );
}
