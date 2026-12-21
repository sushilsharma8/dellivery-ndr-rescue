import { NextResponse } from "next/server";
import { safePublicError } from "@/lib/safety/pii";
import fs from "fs";
import path from "path";

export async function GET() {
  try {
    const reportPath = path.join(process.cwd(), "datasets", "eval_report.json");
    if (!fs.existsSync(reportPath)) {
      return NextResponse.json({ report: null });
    }
    const raw = fs.readFileSync(reportPath, "utf8");
    return NextResponse.json({ report: JSON.parse(raw) });
  } catch (err) {
    return NextResponse.json(
      { error: safePublicError(err, "Failed to load eval report") },
      { status: 500 }
    );
  }
}
