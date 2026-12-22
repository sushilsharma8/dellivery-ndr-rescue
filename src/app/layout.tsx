import type { Metadata } from "next";
import "./globals.css";
import { NavBar } from "@/components/NavBar";

export const metadata: Metadata = {
  title: "Dellivery NDR Rescue — Ops Console & WhatsApp AI Agent",
  description:
    "Multilingual WhatsApp NDR rescue orchestrator with idempotent TMS write-backs, PII masking, human takeover, and Bolna/OmniDimension voice fallback.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="min-h-screen flex flex-col antialiased">
        <NavBar />
        <main className="flex-1 min-h-0">{children}</main>
      </body>
    </html>
  );
}
