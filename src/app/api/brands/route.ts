import { NextResponse } from "next/server";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { brands, db } from "@/db";
import { ensureBrandsSeeded } from "@/db/seed";
import { safePublicError } from "@/lib/safety/pii";

const UpdateBrandSchema = z.object({
  name: z.string().min(1),
  tone: z.enum(["friendly", "formal", "concise"]),
  allowedActions: z
    .array(z.enum(["reattempt", "address_update", "prepaid", "rto"]))
    .min(1),
  languages: z.array(z.enum(["en", "hinglish", "hi", "ta"])).min(1),
  opsContact: z.string().min(3),
});

export async function GET() {
  try {
    await ensureBrandsSeeded();
    const list = await db.select().from(brands).orderBy(asc(brands.name));
    return NextResponse.json({ brands: list });
  } catch (err) {
    return NextResponse.json(
      { error: safePublicError(err, "Failed to load brands") },
      { status: 500 }
    );
  }
}

export async function PUT(req: Request) {
  try {
    const parsed = UpdateBrandSchema.parse(await req.json());
    await ensureBrandsSeeded();

    await db
      .insert(brands)
      .values({
        name: parsed.name,
        tone: parsed.tone,
        allowedActions: parsed.allowedActions,
        languages: parsed.languages,
        opsContact: parsed.opsContact,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: brands.name,
        set: {
          tone: parsed.tone,
          allowedActions: parsed.allowedActions,
          languages: parsed.languages,
          opsContact: parsed.opsContact,
          updatedAt: new Date(),
        },
      });

    const [updated] = await db
      .select()
      .from(brands)
      .where(eq(brands.name, parsed.name))
      .limit(1);

    return NextResponse.json({ ok: true, brand: updated });
  } catch (err) {
    return NextResponse.json(
      { error: safePublicError(err, "Failed to update brand") },
      { status: 400 }
    );
  }
}
