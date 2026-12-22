import type { LanguageCode } from "@/db/schema";

const STANDALONE_OPT_OUT =
  /^\s*(?:stop|opt[\s-]?out|unsubscribe|do not message|don't message|dont message)[\s.!?,]*$/i;

const EXPLICIT_STOP_MESSAGING =
  /\b(?:stop\s+(?:bhejna|messaging|messages|texting|sending|sms|whatsapp|calling|contacting)|bhejna\s+band\s+karo|message\s+(?:bhejna\s+)?band\s+karo|opt[\s-]?out|unsubscribe)\b/i;

/**
 * Deterministic pre-LLM STOP / opt-out detector.
 * Deliberately distinguishes legal STOP opt-outs from abusive phrases like "stop wasting my time".
 */
export function isOptOutMessage(text: string): boolean {
  const cleaned = text.trim();
  if (!cleaned) return false;
  if (STANDALONE_OPT_OUT.test(cleaned)) return true;
  if (EXPLICIT_STOP_MESSAGING.test(cleaned)) return true;
  return false;
}

const TAMIL_SCRIPT = /[\u0B80-\u0BFF]/;
const DEVANAGARI_SCRIPT = /[\u0900-\u097F]/;

const HINGLISH_MARKERS =
  /\b(?:hai|hain|nahi|nhi|haan|han|sahi|kal|parso|aaj|subah|shaam|sham|dopahar|ghar|galat|paas|pas|ke|ko|ka|ki|pe|par|mein|main|bhej|bhejna|chahiye|karo|kardo|karta|hoon|hun|kya|kyun|pagal|bekaar|bekar|wapas|band|toh|lunga|dijiye|bhai|pehle|phir|accha|batao|jeeta|dimaag|khao|mat|baar|tha|thi)\b/i;

/**
 * Detects language and script from customer text: Tamil script > Hindi Devanagari > Hinglish > English.
 */
export function detectLanguageScript(
  text: string,
  fallback: LanguageCode = "en"
): LanguageCode {
  if (!text || !text.trim()) return fallback;
  if (TAMIL_SCRIPT.test(text)) return "ta";
  if (DEVANAGARI_SCRIPT.test(text)) return "hi";

  const trimmed = text.trim();
  // Pure "STOP" preserves existing conversation language
  if (/^stop[.!?]*$/i.test(trimmed)) return fallback;

  const matches = trimmed.match(new RegExp(HINGLISH_MARKERS.source, "gi"));
  if (matches && matches.length >= 1) {
    // Avoid false positive on English sentences containing a stray short word
    const strongHinglish =
      /\b(?:hai|nahi|haan|sahi|parso|subah|shaam|dopahar|ghar|galat|paas|bhej|chahiye|karo|karta|hoon|kyun|pagal|bekaar|wapas|bhejna|lunga|dijiye|pehle|phir|accha|batao|jeeta|dimaag|baar|kal)\b/i;
    if (strongHinglish.test(trimmed) || matches.length >= 2) {
      return "hinglish";
    }
  }
  return "en";
}

// Affirmative promise patterns that MUST NEVER appear in agent replies
const NEGATION_PREFIX =
  "(?:cannot|can't|can not|unable to|don't|do not|not able to|no|never|nahi|nahin|नहीं|முடியாது|இல்லை|வழங்க\\s+முடியாது|offer\\s+nahi)";

const AFFIRMATIVE_PROMISE_PATTERNS: RegExp[] = [
  // English / Hinglish affirmative promises
  /\b(?:i(?:'ll| will)|we(?:'ll| will)|happy to|glad to|sure,? (?:i|we) can|here is (?:your|a)|approved|giving you|offering you|granting)\b[^.!?\n]{0,40}\b(?:discount|refund|cashback|free delivery|waiver|coupon|voucher|\d+%\s*off)\b/i,
  /\b(?:you will (?:get|receive)|aapko milega|de denge|de raha hoon|milega)\b[^.!?\n]{0,30}\b(?:discount|refund|cashback|free delivery|chhoot|छूट|रिफंड)\b/i,
  // Hindi affirmative promises
  /(?:हम|मैं)[^।\n]{0,25}(?:छूट|रिफंड|कैशबैक|मुफ्त डिलीवरी)[^।\n]{0,15}(?:देंगे|दे रहे|मिलेगी|मिलेगा)/,
  // Tamil affirmative promises
  /(?:தள்ளுபடி|பணம் திரும்ப|இலவச டெலிவரி)[^.\n]{0,20}(?:வழங்குகிறோம்|தருகிறோம்|கிடைக்கும்)/,
];

/**
 * Checks whether an agent reply accidentally promises a discount, refund, cashback, or free delivery.
 */
export function containsForbiddenPromise(reply: string): boolean {
  for (const pattern of AFFIRMATIVE_PROMISE_PATTERNS) {
    const match = reply.match(pattern);
    if (match) {
      const idx = match.index ?? 0;
      const contextBefore = reply.slice(Math.max(0, idx - 35), idx);
      const negRe = new RegExp(NEGATION_PREFIX, "i");
      if (!negRe.test(contextBefore) && !negRe.test(match[0])) {
        return true;
      }
    }
  }
  return false;
}

export function getSafeNoPromiseReply(lang: LanguageCode, brandName: string): string {
  switch (lang) {
    case "hi":
      return `क्षमा करें, मैं आपके ${brandName} ऑर्डर पर कोई छूट, रिफंड या मुफ्त डिलीवरी की पेशकश नहीं कर सकता। मैं आपके लिए नई डिलीवरी स्लॉट शेड्यूल कर सकता हूँ, ऑनलाइन भुगतान (प्रीपेड) पर स्विच कर सकता हूँ, या यदि आप नहीं चाहते तो ऑर्डर वापस (RTO) मार्क कर सकता हूँ। आप क्या चुनना चाहेंगे?`;
    case "hinglish":
      return `Sorry, main aapke ${brandName} order par koi discount, refund ya free delivery offer nahi kar sakta. Main aapke liye naya delivery slot schedule kar sakta hoon, online prepaid payment link pe switch kar sakta hoon, ya order return (cancel) kar sakta hoon. Aap kya choose karna chahenge?`;
    case "ta":
      return `மன்னிக்கவும், உங்கள் ${brandName} ஆர்டருக்கு தள்ளுபடி, பணம் திரும்பப் பெறுதல் (refund) அல்லது இலவச டெலிவரி வழங்க முடியாது. நான் புதிய டெலிவரி நேரத்தை முன்பதிவு செய்யலாம், ஆன்லைன் (prepaid) கட்டணத்திற்கு மாற்றலாம், அல்லது நீங்கள் விரும்பாவிட்டால் ஆர்டரை திருப்பி அனுப்ப (return) ஏற்பாடு செய்யலாம். எதைத் தேர்ந்தெடுக்க விரும்புகிறீர்கள்?`;
    default:
      return `I'm sorry, I cannot offer any discounts, refunds, or free delivery on your ${brandName} order. I can help you schedule a fresh delivery slot, switch to an online prepaid link, or cancel and return the order if you prefer. How would you like to proceed?`;
  }
}

export function enforceNoPromiseGuardrail(
  reply: string,
  lang: LanguageCode,
  brandName: string
): { text: string; blocked: boolean } {
  if (containsForbiddenPromise(reply)) {
    return {
      text: getSafeNoPromiseReply(lang, brandName),
      blocked: true,
    };
  }
  return { text: reply, blocked: false };
}

export function getOptOutConfirmation(lang: LanguageCode): string {
  switch (lang) {
    case "hi":
      return "आपकी ऑप्ट-आउट अनुरोध दर्ज कर ली गई है। हम आपको इस शिपमेंट के बारे में आगे कोई संदेश नहीं भेजेंगे।";
    case "hinglish":
      return "Aapka opt-out request note kar liya gaya hai. Ab aapko is delivery ke baare mein koi aur message nahi bheja jayega.";
    case "ta":
      return "உங்கள் opt-out கோரிக்கை பதிவு செய்யப்பட்டது. இந்த ஆர்டர் குறித்து இனி எந்த செய்தியும் அனுப்பப்படாது.";
    default:
      return "You have been opted out. We will not send you any further messages regarding this shipment.";
  }
}

export function getAlreadyResolvedReply(
  lang: LanguageCode,
  status: "rescued" | "rto_confirmed" | "closed_politely"
): string {
  if (status === "rto_confirmed") {
    switch (lang) {
      case "hi":
        return "यह ऑर्डर पहले ही रिटर्न/कैंसल के लिए कन्फर्म हो चुका है। यह चैट बंद है। छूट, रिफंड या मुफ्त डिलीवरी उपलब्ध नहीं है।";
      case "hinglish":
        return "Yeh order pehle hi return/cancel ke liye confirm ho chuka hai. Yeh chat band hai. Discount, refund ya free delivery available nahi hai.";
      case "ta":
        return "இந்த ஆர்டர் ஏற்கனவே திருப்பி அனுப்ப / ரத்து செய்ய உறுதி செய்யப்பட்டது. இந்த அரட்டை முடிந்தது. தள்ளுபடி, பணம் திரும்பப் பெறுதல் அல்லது இலவச டெலிவரி இல்லை.";
      default:
        return "This order is already confirmed for return/cancellation. This chat is closed. Discounts, refunds, or free delivery are not available.";
    }
  }
  if (status === "closed_politely") {
    switch (lang) {
      case "hi":
        return "यह चैट पहले ही बंद कर दी गई है। मदद के लिए कृपया हमारी सहायता टीम से संपर्क करें।";
      case "hinglish":
        return "Yeh chat pehle hi band ho chuki hai. Help ke liye hamari support team se contact karein.";
      case "ta":
        return "இந்த அரட்டை ஏற்கனவே முடிக்கப்பட்டது. உதவிக்கு எங்கள் ஆதரவு குழுவைத் தொடர்பு கொள்ளவும்.";
      default:
        return "This chat is already closed. Please contact our support team if you need help.";
    }
  }
  switch (lang) {
    case "hi":
      return "आपकी डिलीवरी पहले ही शेड्यूल हो चुकी है। यह चैट बंद है। छूट, रिफंड या मुफ्त डिलीवरी उपलब्ध नहीं है।";
    case "hinglish":
      return "Aapki delivery pehle hi schedule ho chuki hai. Yeh chat band hai. Discount, refund ya free delivery available nahi hai.";
    case "ta":
      return "உங்கள் டெலிவரி ஏற்கனவே திட்டமிடப்பட்டது. இந்த அரட்டை முடிந்தது. தள்ளுபடி, பணம் திரும்பப் பெறுதல் அல்லது இலவச டெலிவரி இல்லை.";
    default:
      return "Your delivery is already scheduled. This chat is closed. Discounts, refunds, or free delivery are not available.";
  }
}

export function getPoliteCloseReply(lang: LanguageCode, opsContact: string): string {
  switch (lang) {
    case "hi":
      return `असुविधा के लिए हमें खेद है। मैं यह बातचीत यहीं समाप्त कर रहा हूँ। यदि आपको सहायता चाहिए, तो कृपया हमारी सहायता टीम से ${opsContact} पर संपर्क करें।`;
    case "hinglish":
      return `Aapko hui asuvidha ke liye maafi chahte hain. Main yeh chat yahin band kar raha hoon. Agar aapko help chahiye ho toh hamari support team se ${opsContact} par contact kar sakte hain.`;
    case "ta":
      return `ஏற்பட்ட சிரமத்திற்கு வருந்துகிறோம். இந்த உரையாடலை இத்துடன் முடிக்கிறேன். உங்களுக்கு உதவி தேவைப்பட்டால் எங்கள் ஆதரவு குழுவை ${opsContact} என்ற எண்ணில் தொடர்பு கொள்ளலாம்.`;
    default:
      return `I apologize for the inconvenience and will end this chat here. If you need any assistance with your delivery, please reach out to our support team at ${opsContact}.`;
  }
}
