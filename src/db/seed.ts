import { db, brands, type LanguageCode } from "./index";
import { eq } from "drizzle-orm";

export type BrandConfig = {
  name: string;
  tone: "friendly" | "formal" | "concise";
  allowedActions: Array<"reattempt" | "address_update" | "prepaid" | "rto">;
  languages: LanguageCode[];
  opsContact: string;
};

export const DEFAULT_BRAND_CONFIGS: BrandConfig[] = [
  {
    name: "Wakefit",
    tone: "friendly",
    allowedActions: ["reattempt", "address_update", "prepaid", "rto"],
    languages: ["en", "hinglish", "hi", "ta"],
    opsContact: "1800-120-4567 (Wakefit Delivery Desk)",
  },
  {
    name: "boAt",
    tone: "concise",
    allowedActions: ["reattempt", "address_update", "prepaid", "rto"],
    languages: ["en", "hinglish", "hi", "ta"],
    opsContact: "1800-120-4567 (boAt Delivery Support)",
  },
  {
    name: "Plum",
    tone: "friendly",
    allowedActions: ["reattempt", "address_update", "prepaid", "rto"],
    languages: ["en", "hinglish", "hi", "ta"],
    opsContact: "1800-120-4567 (Plum Support Desk)",
  },
  {
    name: "Bewakoof",
    tone: "friendly",
    allowedActions: ["reattempt", "address_update", "prepaid", "rto"],
    languages: ["en", "hinglish", "hi", "ta"],
    opsContact: "1800-120-4567 (Bewakoof Care)",
  },
  {
    name: "Mamaearth",
    tone: "friendly",
    allowedActions: ["reattempt", "address_update", "prepaid", "rto"],
    languages: ["en", "hinglish", "hi", "ta"],
    opsContact: "1800-120-4567 (Mamaearth Care)",
  },
  {
    name: "Snitch",
    tone: "concise",
    allowedActions: ["reattempt", "address_update", "prepaid", "rto"],
    languages: ["en", "hinglish", "hi", "ta"],
    opsContact: "1800-120-4567 (Snitch Support)",
  },
  {
    name: "Sugar Cosmetics",
    tone: "friendly",
    allowedActions: ["reattempt", "address_update", "prepaid", "rto"],
    languages: ["en", "hinglish", "hi", "ta"],
    opsContact: "1800-120-4567 (Sugar Delivery Desk)",
  },
  {
    name: "The Souled Store",
    tone: "friendly",
    allowedActions: ["reattempt", "address_update", "prepaid", "rto"],
    languages: ["en", "hinglish", "hi", "ta"],
    opsContact: "1800-120-4567 (The Souled Store Support)",
  },
  {
    name: "Bombay Shaving Co",
    tone: "formal",
    allowedActions: ["reattempt", "address_update", "prepaid", "rto"],
    languages: ["en", "hinglish", "hi", "ta"],
    opsContact: "1800-120-4567 (Bombay Shaving Co Support)",
  },
  {
    name: "Lenskart Lite",
    tone: "formal",
    allowedActions: ["reattempt", "address_update", "prepaid", "rto"],
    languages: ["en", "hinglish", "hi", "ta"],
    opsContact: "1800-120-4567 (Lenskart Lite Support)",
  },
];

let seeded = false;

export async function ensureBrandsSeeded(): Promise<void> {
  if (seeded) return;
  for (const cfg of DEFAULT_BRAND_CONFIGS) {
    await db
      .insert(brands)
      .values({
        name: cfg.name,
        tone: cfg.tone,
        allowedActions: cfg.allowedActions,
        languages: cfg.languages,
        opsContact: cfg.opsContact,
      })
      .onConflictDoNothing({ target: brands.name });
  }
  seeded = true;
}

export async function getBrandConfig(brandName: string): Promise<BrandConfig> {
  try {
    await ensureBrandsSeeded();
    const rows = await db
      .select()
      .from(brands)
      .where(eq(brands.name, brandName))
      .limit(1);
    if (rows[0]) {
      return {
        name: rows[0].name,
        tone: rows[0].tone as BrandConfig["tone"],
        allowedActions: rows[0].allowedActions,
        languages: rows[0].languages,
        opsContact: rows[0].opsContact,
      };
    }
  } catch {
    // Fallback to static defaults when running unit/eval scripts without DB
  }
  const found = DEFAULT_BRAND_CONFIGS.find(
    (b) => b.name.toLowerCase() === brandName.toLowerCase()
  );
  return (
    found ?? {
      name: brandName,
      tone: "friendly",
      allowedActions: ["reattempt", "address_update", "prepaid", "rto"],
      languages: ["en", "hinglish", "hi", "ta"],
      opsContact: "1800-120-4567 (Dellivery Support)",
    }
  );
}
