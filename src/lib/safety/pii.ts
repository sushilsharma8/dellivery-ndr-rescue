const PHONE_REGEX = /(?:\+91[\s-]?)?\b[6-9]\d{9}\b/g;
const EMAIL_REGEX = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const AADHAAR_REGEX = /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g;

// Reversible unit/house/flat tokenizer so street unit numbers never leave our backend to an LLM
const UNIT_REGEX =
  /\b(?:Flat|House|Plot|Room|Door|Apt|Apartment|H\.?\s*No\.?|House\s*No\.?|Door\s*No\.?|Villa|Shop|Office|Block|Tower|Bungalow|Flt)\s*(?:No\.?\s*)?(?=[A-Za-z0-9/-]*\d)[A-Za-z0-9/-]+|\b[A-Z]-\d{1,4}[A-Z]?\b/gi;

const SENSITIVE_KEYS = new Set([
  "phone",
  "customerphone",
  "customer_phone",
  "mobile",
  "line1",
  "addressline1",
  "address_line1",
  "address",
  "customername",
  "customer_name",
  "tms_api_key",
  "tmsapikeyoverride",
  "apikey",
  "api_key",
  "authorization",
]);

export interface TokenizedInput {
  maskedText: string;
  tokenMap: Record<string, string>;
  hadPii: boolean;
}

/**
 * Redacts phone numbers, emails, and Aadhaar-like identifiers from free-form text for logs & LLM prompts.
 */
export function maskTextForLog(input: string): string {
  if (!input) return input;
  return input
    .replace(PHONE_REGEX, "[PHONE_REDACTED]")
    .replace(EMAIL_REGEX, "[EMAIL_REDACTED]")
    .replace(AADHAAR_REGEX, "[ID_REDACTED]")
    .replace(/postgres(?:ql)?:\/\/\S+/gi, "[DATABASE_URL_REDACTED]");
}

/** Public API errors must never include SQL params, phones, or raw secrets. */
export function safePublicError(err: unknown, fallback: string): string {
  const cause =
    err instanceof Error && err.cause instanceof Error ? err.cause.message : "";
  const raw =
    cause ||
    (err instanceof Error ? err.message.split("\nparams:")[0] : "") ||
    fallback;
  return maskTextForLog(raw).slice(0, 280);
}

/**
 * Deeply masks sensitive PII & secret fields in structured objects before logging or writing timeline events.
 */
export function maskObjectForLog(
  obj: Record<string, unknown>
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(obj)) {
    const normKey = key.toLowerCase();
    if (SENSITIVE_KEYS.has(normKey)) {
      if (normKey.includes("key") || normKey === "authorization") {
        out[key] = "[SECRET_REDACTED]";
      } else if (normKey.includes("phone") || normKey === "mobile") {
        out[key] = "[PHONE_REDACTED]";
      } else if (normKey.includes("line1") || normKey === "address") {
        out[key] = "[ADDRESS_REDACTED]";
      } else {
        out[key] = "[PII_REDACTED]";
      }
      continue;
    }

    if (typeof val === "string") {
      out[key] = maskTextForLog(val);
    } else if (Array.isArray(val)) {
      out[key] = val.map((item) =>
        typeof item === "string"
          ? maskTextForLog(item)
          : item && typeof item === "object"
            ? maskObjectForLog(item as Record<string, unknown>)
            : item
      );
    } else if (val && typeof val === "object") {
      out[key] = maskObjectForLog(val as Record<string, unknown>);
    } else {
      out[key] = val;
    }
  }
  return out;
}

/**
 * Sanitizes an inbound customer message before sending to Gemini:
 * 1. Permanently redacts phone numbers, emails, and 12-digit IDs.
 * 2. Replaces house/flat/plot unit numbers with reversible tokens ([UNIT_0], [UNIT_1]...)
 *    so Gemini can parse address structure without ever seeing raw street unit PII.
 */
export function tokenizeInboundForLlm(
  text: string,
  knownPii?: { customerName?: string; customerPhone?: string; originalAddress?: string }
): TokenizedInput {
  let hadPii = false;
  let masked = text;

  if (knownPii?.customerPhone && knownPii.customerPhone.length >= 6) {
    const escaped = knownPii.customerPhone.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(escaped, "g");
    if (re.test(masked)) {
      hadPii = true;
      masked = masked.replace(re, "[PHONE_REDACTED]");
    }
  }

  if (knownPii?.customerName && knownPii.customerName.trim().length >= 3) {
    const escaped = knownPii.customerName.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`\\b${escaped}\\b`, "gi");
    if (re.test(masked)) {
      hadPii = true;
      masked = masked.replace(re, "[CUSTOMER_NAME]");
    }
  }

  if (knownPii?.originalAddress && knownPii.originalAddress.trim().length >= 6) {
    const escaped = knownPii.originalAddress.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(escaped, "gi");
    if (re.test(masked)) {
      hadPii = true;
      masked = masked.replace(re, "[ORIG_ADDRESS]");
    }
  }

  const afterStatic = maskTextForLog(masked);
  if (afterStatic !== masked) {
    hadPii = true;
    masked = afterStatic;
  }

  const tokenMap: Record<string, string> = {};
  let idx = 0;
  masked = masked.replace(UNIT_REGEX, (match) => {
    const token = `[UNIT_${idx++}]`;
    tokenMap[token] = match;
    hadPii = true;
    return token;
  });

  return { maskedText: masked, tokenMap, hadPii };
}

/**
 * Restores reversible unit tokens ([UNIT_0]...) locally inside our backend
 * before customer confirmation and TMS /address write-back.
 */
export function rehydrateFromLlm(
  text: string,
  tokenMap: Record<string, string>
): string {
  if (!text) return text;
  let result = text;
  for (const [token, original] of Object.entries(tokenMap)) {
    result = result.split(token).join(original);
  }
  return result;
}
