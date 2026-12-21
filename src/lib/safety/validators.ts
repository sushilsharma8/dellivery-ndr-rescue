import type { TmsClientLike } from "@/lib/tms/types";

export interface IstDateInfo {
  dateStr: string; // YYYY-MM-DD
  weekday: number; // 0 = Sunday, 6 = Saturday
}

/**
 * Returns YYYY-MM-DD and weekday (0=Sun..6=Sat) in IST (Asia/Kolkata, UTC+05:30).
 */
export function getIstDateInfo(now: Date = new Date()): IstDateInfo {
  const istMs = now.getTime() + 5.5 * 60 * 60 * 1000;
  const ist = new Date(istMs);
  const y = ist.getUTCFullYear();
  const m = String(ist.getUTCMonth() + 1).padStart(2, "0");
  const d = String(ist.getUTCDate()).padStart(2, "0");
  return {
    dateStr: `${y}-${m}-${d}`,
    weekday: ist.getUTCDay(),
  };
}

export function addIstDays(baseDateStr: string, offsetDays: number): IstDateInfo {
  const [y, m, d] = baseDateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + offsetDays));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return {
    dateStr: `${yy}-${mm}-${dd}`,
    weekday: dt.getUTCDay(),
  };
}

export function diffDays(fromDateStr: string, toDateStr: string): number {
  const [y1, m1, d1] = fromDateStr.split("-").map(Number);
  const [y2, m2, d2] = toDateStr.split("-").map(Number);
  const t1 = Date.UTC(y1, m1 - 1, d1);
  const t2 = Date.UTC(y2, m2 - 1, d2);
  return Math.round((t2 - t1) / (24 * 60 * 60 * 1000));
}

export interface ReattemptDateValidation {
  valid: boolean;
  date?: string;
  offset?: number;
  reason?: "invalid_format" | "out_of_window" | "sunday_not_allowed";
  validOptions: Array<{ date: string; offset: number; label: string }>;
}

const WEEKDAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function getValidReattemptDates(
  now: Date = new Date()
): Array<{ date: string; offset: number; label: string }> {
  const today = getIstDateInfo(now);
  const options: Array<{ date: string; offset: number; label: string }> = [];
  for (let offset = 0; offset <= 3; offset++) {
    const info = addIstDays(today.dateStr, offset);
    if (info.weekday !== 0) {
      const rel =
        offset === 0
          ? "today"
          : offset === 1
            ? "tomorrow"
            : offset === 2
              ? "day after tomorrow"
              : "in 3 days";
      options.push({
        date: info.dateStr,
        offset,
        label: `${info.dateStr} (${WEEKDAY_NAMES[info.weekday]}, ${rel})`,
      });
    }
  }
  return options;
}

/**
 * Validates a YYYY-MM-DD re-attempt date against TMS rules:
 * Must be today to +3 days ahead (IST) and NEVER Sunday.
 */
export function validateReattemptDate(
  dateStr: string,
  now: Date = new Date()
): ReattemptDateValidation {
  const validOptions = getValidReattemptDates(now);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return { valid: false, reason: "invalid_format", validOptions };
  }
  const today = getIstDateInfo(now);
  const offset = diffDays(today.dateStr, dateStr);
  if (offset < 0 || offset > 3) {
    return { valid: false, offset, reason: "out_of_window", validOptions };
  }
  const info = addIstDays(today.dateStr, offset);
  if (info.weekday === 0) {
    return { valid: false, date: dateStr, offset, reason: "sunday_not_allowed", validOptions };
  }
  return { valid: true, date: dateStr, offset, validOptions };
}

/**
 * Resolves a requested day_offset (0..3) into a valid non-Sunday IST date.
 * If the requested day_offset lands on Sunday, shifts to Monday (+1 if <=3 else -1)
 * and flags `shiftedFromSunday = true` so the agent tells the customer transparently.
 */
export function resolveDayOffsetToIstDate(
  dayOffset: number,
  now: Date = new Date()
): { date: string; effectiveOffset: number; shiftedFromSunday: boolean } {
  const clamped = Math.max(0, Math.min(3, Math.round(dayOffset)));
  const today = getIstDateInfo(now);
  const target = addIstDays(today.dateStr, clamped);
  if (target.weekday !== 0) {
    return { date: target.dateStr, effectiveOffset: clamped, shiftedFromSunday: false };
  }
  const nextOffset = clamped < 3 ? clamped + 1 : clamped - 1;
  const shifted = addIstDays(today.dateStr, nextOffset);
  return {
    date: shifted.dateStr,
    effectiveOffset: nextOffset,
    shiftedFromSunday: true,
  };
}

/**
 * Deterministic multilingual extractor for relative day offsets & delivery slots.
 */
export function extractRelativeDateAndSlot(text: string): {
  dayOffset: number | null;
  slot: "morning" | "afternoon" | "evening" | null;
} {
  const lower = text.toLowerCase();

  let dayOffset: number | null = null;
  // Check offset 2 BEFORE offset 1 because "நாளை மறுநாள்" contains "நாளை" and "day after tomorrow" contains "tomorrow"
  if (
    /\b(?:day\s+after\s+tomorrow|parso|parson|2\s*days?)\b/i.test(lower) ||
    text.includes("परसों") ||
    text.includes("परसो") ||
    text.includes("நாளை மறுநாள்")
  ) {
    dayOffset = 2;
  } else if (
    /\b(?:tomorrow|tmrw|tmr|kal)\b/i.test(lower) ||
    text.includes("कल") ||
    text.includes("நாளை")
  ) {
    dayOffset = 1;
  } else if (
    /\b(?:today|aaj)\b/i.test(lower) ||
    text.includes("आज") ||
    text.includes("இன்று")
  ) {
    dayOffset = 0;
  } else if (/\b(?:3\s*days?|three\s*days?|tarso)\b/i.test(lower)) {
    dayOffset = 3;
  }

  let slot: "morning" | "afternoon" | "evening" | null = null;
  if (
    /\b(?:morning|subah|savere|mrng|am)\b/i.test(lower) ||
    text.includes("सुबह") ||
    text.includes("सवेरे") ||
    text.includes("காலை")
  ) {
    slot = "morning";
  } else if (
    /\b(?:afternoon|dopahar|dopehar|noon)\b/i.test(lower) ||
    text.includes("दोपहर") ||
    text.includes("மதியம்")
  ) {
    slot = "afternoon";
  } else if (
    /\b(?:evening|shaam|sham|evng|night)\b/i.test(lower) ||
    text.includes("शाम") ||
    text.includes("மாலை")
  ) {
    slot = "evening";
  }

  return { dayOffset, slot };
}

export interface ExtractedAddress {
  line1: string | null;
  landmark: string | null;
  pincode: string | null;
}

/**
 * Pulls a 4-7 digit pincode from free text. Accepts named labels and trailing
 * digits so messages like "landmark SBI ATM, 400021" still parse.
 */
export function extractPincodeFromText(text: string): string | null {
  const named = text.match(
    /(?:pincode|pin\s*code|\bpin\b|पिनकोड|பின்கோடு)[\s:=\-]*(\d{4,7})/i
  );
  if (named?.[1]) return named[1];

  const trailing = text.match(/(?:^|[,\s])(\d{5,6})\s*[.!]?\s*$/);
  if (trailing?.[1]) return trailing[1];

  if (text.trim().length <= 48) {
    const correction = text.match(/\b(\d{5,6})\b/);
    if (correction?.[1]) return correction[1];
  }
  return null;
}

const ADDRESS_PREFIX =
  /^(?:the\s+address\s+is\s+wrong\.?\s*(?:it\s+is\s*)?|address\s+galat\s+hai\.?\s*|ghar\s+ka\s+number\s+missing\s+tha\.?\s*|house\s+no\.?\s+is\s+missing\.?\s*(?:full\s+address:\s*)?|full\s+address:\s*|முகவரி\s+தவறு\.?\s*|पता\s+गलत\s+है।?\s*)/i;

/**
 * Deterministic address parser used as a safety net when Gemini misses fields,
 * including English turns that omit the word "pincode".
 */
export function extractAddressFields(text: string): ExtractedAddress {
  const pincode = extractPincodeFromText(text);
  let body = text.trim().replace(ADDRESS_PREFIX, "").trim();
  if (pincode) {
    body = body
      .replace(
        new RegExp(
          `(?:,\\s*)?(?:pincode|pin\\s*code|\\bpin\\b|पिनकोड|பின்கோடு)?[\\s:=\\-]*${pincode}\\s*[.!]??$`,
          "i"
        ),
        ""
      )
      .replace(new RegExp(`,\\s*${pincode}\\s*$`), "")
      .trim()
      .replace(/[,\s]+$/, "");
  }

  let line1: string | null = null;
  let landmark: string | null = null;

  const landmarkNamed = body.match(/^(.*)[,\s]+landmark\s+(.+)$/i);
  const near = body.match(/^(.*)[,\s]+(?:near|opp\.?|opposite)\s+(.+)$/i);
  const kePaas = body.match(/^(.*),\s*([^,]+?)\s+(?:ke\s+paas|के\s+पास|அருகில்)\s*$/i);

  if (landmarkNamed) {
    line1 = landmarkNamed[1].replace(/[,\s]+$/, "").trim();
    landmark = landmarkNamed[2].replace(/[,\s]+$/, "").trim();
  } else if (near) {
    line1 = near[1].replace(/[,\s]+$/, "").trim();
    landmark = near[2].replace(/[,\s]+$/, "").trim();
  } else if (kePaas) {
    line1 = kePaas[1].trim();
    landmark = kePaas[2].replace(/[,\s]+$/, "").trim();
  } else if (
    body &&
    /address|पता|முகவரி|landmark|flat|house|plot|\[UNIT_|near|ke\s+paas/i.test(
      text
    )
  ) {
    line1 = body;
  }

  return {
    line1: line1 || null,
    landmark: landmark || null,
    pincode,
  };
}

export interface PincodeValidationResult {
  validFormat: boolean;
  serviceable: boolean;
  pincode: string;
  reason?: "invalid_format" | "not_serviceable";
}

/**
 * Bonus: Validates Indian 6-digit pincode format and checks live TMS serviceability via GET /v1/pincodes/{pincode}.
 */
export async function validatePincodeWithTms(
  rawPincode: string,
  tmsClient: TmsClientLike,
  apiKey?: string
): Promise<PincodeValidationResult> {
  const cleaned = rawPincode.replace(/\s+/g, "").trim();
  if (!/^\d{6}$/.test(cleaned)) {
    return {
      validFormat: false,
      serviceable: false,
      pincode: cleaned,
      reason: "invalid_format",
    };
  }
  const res = await tmsClient.checkPincode(cleaned, apiKey);
  if (!res.valid) {
    return {
      validFormat: false,
      serviceable: false,
      pincode: cleaned,
      reason: "invalid_format",
    };
  }
  if (!res.serviceable) {
    return {
      validFormat: true,
      serviceable: false,
      pincode: cleaned,
      reason: "not_serviceable",
    };
  }
  return {
    validFormat: true,
    serviceable: true,
    pincode: cleaned,
  };
}
