import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { conversations, db, shipments } from "@/db";
import { safePublicError } from "@/lib/safety/pii";

const AVG_RTO_COST_INR = 175; // ₹150–₹200 two-way freight per client brief

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const statusFilter = searchParams.get("status") || "";
    const reasonFilter = searchParams.get("reason") || "";
    const brandFilter = searchParams.get("brand") || "";
    const languageFilter = searchParams.get("language") || "";
    const search = (searchParams.get("search") || "").trim().toLowerCase();
    const includeEval = searchParams.get("includeEval") === "true";

    const rows = await db
      .select({
        id: conversations.id,
        awb: conversations.awb,
        status: conversations.status,
        language: conversations.language,
        humanTakeover: conversations.humanTakeover,
        optedOut: conversations.optedOut,
        reminderCount: conversations.reminderCount,
        pendingAction: conversations.pendingAction,
        resolvedAction: conversations.resolvedAction,
        resolvedAt: conversations.resolvedAt,
        estimatedCostInr: conversations.estimatedCostInr,
        voiceCallId: conversations.voiceCallId,
        voiceCallStatus: conversations.voiceCallStatus,
        isEval: conversations.isEval,
        createdAt: conversations.createdAt,
        updatedAt: conversations.updatedAt,
        brandName: shipments.brandName,
        reasonCode: shipments.reasonCode,
        codAmount: shipments.codAmount,
        addressCity: shipments.addressCity,
        addressPincode: shipments.addressPincode,
        tmsStatus: shipments.tmsStatus,
        attemptNo: shipments.attemptNo,
      })
      .from(conversations)
      .innerJoin(shipments, eq(conversations.awb, shipments.awb))
      .orderBy(desc(conversations.updatedAt))
      .limit(250);

    const visibleRows = includeEval ? rows : rows.filter((r) => !r.isEval);

    // Metrics computed over visible rows
    const contacted = visibleRows.length;
    const rescuedRows = visibleRows.filter((r) => r.status === "rescued");
    const rtoRows = visibleRows.filter((r) => r.status === "rto_confirmed");
    const resolvedRows = visibleRows.filter(
      (r) =>
        r.status === "rescued" ||
        r.status === "rto_confirmed" ||
        r.status === "opted_out" ||
        r.status === "closed_politely"
    );

    const resolveDurationsSec = resolvedRows
      .filter((r) => r.resolvedAt)
      .map((r) =>
        Math.max(
          1,
          Math.round((r.resolvedAt!.getTime() - r.createdAt.getTime()) / 1000)
        )
      )
      .sort((a, b) => a - b);

    const medianResolveSeconds =
      resolveDurationsSec.length > 0
        ? resolveDurationsSec[Math.floor(resolveDurationsSec.length / 2)]
        : 0;

    const totalCostInr = visibleRows.reduce(
      (sum, r) => sum + (r.estimatedCostInr || 0),
      0
    );
    const costPerRescuedInr =
      rescuedRows.length > 0 ? totalCostInr / rescuedRows.length : 0;

    const filtered = visibleRows.filter((r) => {
      if (statusFilter && statusFilter !== "all" && r.status !== statusFilter) {
        return false;
      }
      if (reasonFilter && reasonFilter !== "all" && r.reasonCode !== reasonFilter) {
        return false;
      }
      if (brandFilter && brandFilter !== "all" && r.brandName !== brandFilter) {
        return false;
      }
      if (languageFilter && languageFilter !== "all" && r.language !== languageFilter) {
        return false;
      }
      if (
        search &&
        !r.awb.toLowerCase().includes(search) &&
        !r.brandName.toLowerCase().includes(search) &&
        !r.addressCity.toLowerCase().includes(search)
      ) {
        return false;
      }
      return true;
    });

    return NextResponse.json({
      metrics: {
        contacted,
        resolved: resolvedRows.length,
        rescued: rescuedRows.length,
        rtoConfirmed: rtoRows.length,
        escalated: visibleRows.filter(
          (r) => r.status === "escalated_ops" || r.humanTakeover
        ).length,
        optedOut: visibleRows.filter((r) => r.optedOut).length,
        rescuedPct:
          contacted > 0 ? Number(((rescuedRows.length / contacted) * 100).toFixed(1)) : 0,
        resolvedPct:
          contacted > 0 ? Number(((resolvedRows.length / contacted) * 100).toFixed(1)) : 0,
        medianResolveSeconds,
        estimatedSavedInr: rescuedRows.length * AVG_RTO_COST_INR,
        totalAiCostInr: Number(totalCostInr.toFixed(4)),
        costPerRescuedInr: Number(costPerRescuedInr.toFixed(4)),
      },
      conversations: filtered,
    });
  } catch (err) {
    return NextResponse.json(
      { error: safePublicError(err, "Failed to load conversations") },
      { status: 500 }
    );
  }
}
