import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Dellivery NDR Rescue",
  description: "AI agent that rescues failed deliveries via chat and writes outcomes back to TMS.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
