import { NextResponse } from "next/server";
import { neon } from "@neondatabase/serverless";
import { safePublicError } from "@/lib/safety/pii";

export async function GET() {
  let dbOk = false;
  let dbError: string | null = null;
  const databaseUrl = process.env.DATABASE_URL?.trim().replace(/^["']|["']$/g, "") ?? "";
  try {
    if (!databaseUrl) {
      throw new Error("DATABASE_URL is not configured");
    }
    const sql = neon(databaseUrl);
    await sql`select 1 as ok`;
    dbOk = true;
  } catch (err) {
    dbError = safePublicError(err, "Database ping failed");
  }

  return NextResponse.json({
    ok: dbOk,
    service: "dellivery-ndr-rescue",
    evalHooksEnabled: process.env.ENABLE_EVAL_HOOKS === "true",
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    dbConfigured: Boolean(databaseUrl),
    dbOk,
    dbError,
    bolnaConfigured: Boolean(
      process.env.BOLNA_API_KEY?.trim() && process.env.BOLNA_AGENT_ID?.trim()
    ),
    omniConfigured: Boolean(
      process.env.OMNI_API_KEY?.trim() && process.env.OMNI_AGENT_ID?.trim()
    ),
    timestamp: new Date().toISOString(),
  });
}
