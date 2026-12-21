import { NdrEvent, Conversation, OutcomeAction } from './types';


export type AgentReply = { text: string; action?: OutcomeAction; details?: Record<string, unknown>; shouldWriteback?: boolean; close?: boolean; handoff?: boolean };

const COPY = {
  en: {
    greet: (name: string, brand: string, item: string, reason: string) =>
      `Hi ${name}, this is Dellivery support for your ${brand} order${item ? ` (${item})` : ''}. ${reason} How would you like to proceed?`,
    unreachable: `We couldn't deliver your order because you were unreachable.`,
    address: `We couldn't deliver your order because there was an address issue.`,
    cod: `We couldn't deliver your order because the cash payment wasn't ready at delivery time.`,
    refused: `Delivery was marked as refused.`,
    future: `We missed you earlier. When would be a good time to deliver?`,
    askSlot: `Please share a preferred delivery slot: morning, afternoon, or evening, and which day (today/tomorrow/day after tomorrow).`,
    askAddress: `Please share your full address (house/flat, area), a nearby landmark, and the 6-digit pincode.`,
    askPrepaid: `If you prefer, I can send a secure UPI payment link so you can pay online instead of cash on delivery. Reply "send link" to proceed.`,
    confirm: (summary: string) => `Just to confirm: ${summary}. Reply "yes" to confirm, or tell me what to change.`,
    confirmed: (summary: string) => `Done. ${summary} I've updated the delivery details.`,
    optout: `Understood. You will not receive further messages from us. If you need help later, contact Dellivery support.`,
    abuse: `I’m here to help with your delivery. If you’d like, I can reschedule, update the address, or arrange prepaid payment. If you prefer not to continue, reply STOP.`,
    reminder: `Quick reminder about your Dellivery order: we can still help fix the delivery. Please reply with a preferred slot, corrected address, or reply STOP to opt out.`,
    handoff: `Thanks. I’m connecting this to the Dellivery ops team for follow-up.`,
    cannotPromise: `I can’t promise refunds or discounts, but I can help reschedule, update the address, or switch to prepaid.`,
    rtoConfirm: `I understand you don’t want this order. I can mark it for return. Reply "yes" to confirm.`,
  },
  hinglish: {
    greet: (name: string, brand: string, item: string, reason: string) =>
      `Hi ${name}, main Dellivery support se bol raha/rahi hoon aapke ${brand} order${item ? ` (${item})` : ''} ke liye. ${reason} Aap kaise proceed karna chahenge?`,
    unreachable: `Aapka order deliver nahi ho paya kyunki aap reachable nahi the.`,
    address: `Aapka order deliver nahi ho paya kyunki address mein issue tha.`,
    cod: `Aapka order deliver nahi ho paya kyunki cash payment ready nahi tha.`,
    refused: `Delivery refused mark hui thi.`,
    future: `Pehle delivery miss ho gayi. Aap kab delivery lena chahenge?`,
    askSlot: `Please bataiye kaunsa slot chalega: morning, afternoon, ya evening, aur kaunse din (aaj/kal/parso).`,
    askAddress: `Please poora address (house/flat, area), paas ka landmark, aur 6-digit pincode bhejiye.`,
    askPrepaid: `Agar aap chahein to main secure UPI payment link bhej sakta/sakti hoon, cash on delivery ki jagah. "send link" reply karein.`,
    confirm: (summary: string) => `Confirm kar loon: ${summary}. "Haan/yes" reply karein, ya batayein kya change karna hai.`,
    confirmed: (summary: string) => `Ho gaya. ${summary} Maine delivery details update kar di hain.`,
    optout: `Theek hai. Aapko ab aur messages nahi milenge. Baad mein help chahiye ho to Dellivery support se contact karein.`,
    abuse: `Main aapki delivery mein help karne ke liye hoon. Aap chaho to reschedule, address update, ya prepaid kar sakte hain. Agar aage baat nahi karni, STOP reply karein.`,
    reminder: `Chhota reminder aapke Dellivery order ke liye: hum delivery fix kar sakte hain. Slot, corrected address bhejiye, ya STOP reply karein.`,
    handoff: `Theek hai. Main isko Dellivery ops team ko de raha/rahi hoon.`,
    cannotPromise: `Main refund ya discount promise nahi kar sakta/sakti, lekin reschedule, address update, ya prepaid mein help kar sakta/sakti hoon.`,
    rtoConfirm: `Samajh gaya. Agar aap order nahi chahte, main return mark kar sakta/sakti hoon. Confirm ke liye "haan/yes" reply karein.`,
  },
  hi: {
    greet: (name: string, brand: string, item: string, reason: string) =>
      `नमस्ते ${name}, मैं Dellivery सपोर्ट से आपके ${brand} ऑर्डर${item ? ` (${item})` : ''} के लिए बात कर रहा/रही हूँ। ${reason} आप कैसे आगे बढ़ना चाहेंगे?`,
    unreachable: `आपका ऑर्डर डिलीवर नहीं हो पाया क्योंकि आप उपलब्ध नहीं थे।`,
    address: `आपका ऑर्डर डिलीवर नहीं हो पाया क्योंकि पते में समस्या थी।`,
    cod: `आपका ऑर्डर डिलीवर नहीं हो पाया क्योंकि कैश पेमेंट तैयार नहीं था।`,
    refused: `डिलीवरी को अस्वीकार किया गया था।`,
    future: `पहले डिलीवरी नहीं हो पाई। आप कब डिलीवरी लेना चाहेंगे?`,
    askSlot: `कृपया डिलीवरी स्लॉट बताएं: सुबह, दोपहर, या शाम — और कौन सा दिन (आज/कल/परसों)।`,
    askAddress: `कृपया पूरा पता (घर/फ्लैट, क्षेत्र), पास की पहचान (लैंडमार्क), और 6 अंकों का पिनकोड भेजें।`,
    askPrepaid: `अगर आप चाहें तो मैं सुरक्षित UPI पेमेंट लिंक भेज सकता/सकती हूँ। "लिंक भेजें" लिखकर जवाब दें।`,
    confirm: (summary: string) => `कृपया पुष्टि करें: ${summary}। पुष्टि के लिए "हाँ" लिखें, या बताएं क्या बदलना है।`,
    confirmed: (summary: string) => `हो गया। ${summary} मैंने डिलीवरी जानकारी अपडेट कर दी है।`,
    optout: `ठीक है। आपको आगे संदेश नहीं भेजे जाएंगे। बाद में सहायता चाहिए तो Dellivery सपोर्ट से संपर्क करें।`,
    abuse: `मैं आपकी डिलीवरी में मदद करने के लिए हूँ। आप रीशेड्यूल, पता अपडेट, या प्रीपेड चुन सकते हैं। अगर आगे नहीं बढ़ना चाहते, तो STOP लिखें।`,
    reminder: `आपके Dellivery ऑर्डर का छोटा रिमाइंडर: हम डिलीवरी ठीक कर सकते हैं। कृपया स्लॉट या सही पता भेजें, या STOP लिखें।`,
    handoff: `ठीक है। मैं इसे Dellivery ऑप्स टीम को भेज रहा/रही हूँ।`,
    cannotPromise: `मैं रिफंड या डिस्काउंट का वादा नहीं कर सकता/सकती, लेकिन रीशेड्यूल, पता अपडेट, या प्रीपेड में मदद कर सकता/सकती हूँ।`,
    rtoConfirm: `समझ गया। अगर आप यह ऑर्डर नहीं चाहते, तो मैं इसे रिटर्न के लिए मार्क कर सकता/सकती हूँ। पुष्टि के लिए "हाँ" लिखें।`,
  },
  ta: {
    greet: (name: string, brand: string, item: string, reason: string) =>
      `வணக்கம் ${name}, உங்கள் ${brand} ஆர்டர்${item ? ` (${item})` : ''} குறித்து Dellivery ஆதரவிலிருந்து பேசுகிறேன். ${reason} எப்படி தொடர விரும்புகிறீர்கள்?`,
    unreachable: `நீங்கள் கிடைக்காததால் உங்கள் ஆர்டரை டெலிவரி செய்ய முடியவில்லை.`,
    address: `முகவரி சிக்கலால் உங்கள் ஆர்டரை டெலிவரி செய்ய முடியவில்லை.`,
    cod: `டெலிவரி நேரத்தில் பணம் தயாராக இல்லாததால் உங்கள் ஆர்டரை டெலிவரி செய்ய முடியவில்லை.`,
    refused: `டெலிவரி நிராகரிக்கப்பட்டதாக குறிக்கப்பட்டது.`,
    future: `முந்தைய டெலிவரி தவறியது. எப்போது டெலிவரி செய்ய வேண்டும்?`,
    askSlot: `தயவுசெய்து டெலிவரி நேரம் சொல்லுங்கள்: காலை, மதியம், அல்லது மாலை — எந்த நாள் (இன்று/நாளை/நாளை மறுநாள்).`,
    askAddress: `தயவுசெய்து முழு முகவரி (வீடு/பிளாட், பகுதி), அருகிலுள்ள அடையாளம், மற்றும் 6 இலக்க பின்கோடு அனுப்புங்கள்.`,
    askPrepaid: `வேண்டுமானால், COD-க்கு பதில் ஆன்லைனில் செலுத்த பாதுகாப்பான UPI கட்டண இணைப்பை அனுப்பலாம். "link அனுப்பு" என்று பதிலளிக்கவும்.`,
    confirm: (summary: string) => `உறுதிப்படுத்துகிறேன்: ${summary}. உறுதிக்கு "ஆம்/yes" என்று பதிலளிக்கவும், அல்லது மாற்ற வேண்டியதை சொல்லுங்கள்.`,
    confirmed: (summary: string) => `முடிந்தது. ${summary} டெலிவரி விவரங்களை புதுப்பித்தேன்.`,
    optout: `சரி. இனி உங்களுக்கு செய்திகள் அனுப்பப்படாது. பின்னர் உதவி தேவைப்பட்டால் Dellivery ஆதரவை தொடர்புகொள்ளுங்கள்.`,
    abuse: `உங்கள் டெலிவரிக்கு உதவ நான் இங்கே இருக்கிறேன். மீண்டும் திட்டமிட, முகவரி மாற்ற, அல்லது prepaid தேர்வு செய்யலாம். தொடர வேண்டாம் என்றால் STOP என்று பதிலளிக்கவும்.`,
    reminder: `உங்கள் Dellivery ஆர்டர் நினைவூட்டல்: டெலிவரியை சரி செய்ய உதவலாம். நேரம் அல்லது சரியான முகவரி அனுப்புங்கள், அல்லது STOP என்று பதிலளிக்கவும்.`,
    handoff: `சரி. இதை Dellivery ops குழுவிடம் ஒப்படைக்கிறேன்.`,
    cannotPromise: `ரீஃபண்ட் அல்லது தள்ளுபடி உறுதி அளிக்க முடியாது, ஆனால் மீண்டும் திட்டமிட, முகவரி மாற்ற, அல்லது prepaid-க்கு மாற்ற உதவ முடியும்.`,
    rtoConfirm: `புரிந்தது. இந்த ஆர்டர் வேண்டாம் என்றால், ரிட்டர்ன் ஆக குறிக்கலாம். உறுதிக்கு "ஆம்/yes" என்று பதிலளிக்கவும்.`,
  },
} as const;

export function detectLanguage(text: string, preferred?: string | null): keyof typeof COPY {
  const t = (text || '').trim();
  if (!t) {
    if (preferred === 'ta' || preferred === 'hi' || preferred === 'en' || preferred === 'hinglish') return preferred;
    return 'en';
  }
  if (/\b(stop)\b/i.test(t)) return (preferred as any) || detectLanguageHeuristic(t);
  return detectLanguageHeuristic(t) || (preferred as any) || 'en';
}

function detectLanguageHeuristic(text: string): keyof typeof COPY {
  const t = text.toLowerCase();
  // Tamil unicode block
  if (/[\u0B80-\u0BFF]/.test(text)) return 'ta';
  // Devanagari
  if (/[\u0900-\u097F]/.test(text)) return 'hi';
  // Hinglish cues
  const hinglish = ['haan','nahi','parso','kal','aaj','ghar','bhej','theek','pata','galat','nahi tha','krdo','kardo','link bhejo','subah','shaam','dopahar'];
  const en = ['the','address','tomorrow','evening','morning','afternoon','please','yes','link','deliver','reschedule','pincode','cancel'];
  const hScore = hinglish.filter(w => t.includes(w)).length;
  const eScore = en.filter(w => t.includes(w)).length;
  if (hScore > 0 && eScore <= hScore + 1) return 'hinglish';
  return 'en';
}

export function t(lang: keyof typeof COPY) { return COPY[lang] || COPY.en; }

export function reasonText(lang: keyof typeof COPY, reason: string): string {
  const c = t(lang);
  switch (reason) {
    case 'CUSTOMER_NOT_REACHABLE': return c.unreachable;
    case 'ADDRESS_ISSUE': return c.address;
    case 'COD_NOT_READY': return c.cod;
    case 'CUSTOMER_REFUSED': return c.refused;
    case 'FUTURE_DELIVERY_REQUESTED': return c.future;
    default: return c.unreachable;
  }
}

export function initialMessage(ev: NdrEvent, lang: keyof typeof COPY): string {
  const c = t(lang);
  const item = ev.items?.[0]?.name || '';
  const greet = c.greet(ev.customer?.name?.split(' ')[0] || 'there', ev.brand || 'your', item, reasonText(lang, ev.reason_code));
  const prompt = ev.reason_code === 'ADDRESS_ISSUE' ? c.askAddress
    : ev.reason_code === 'COD_NOT_READY' ? c.askPrepaid
    : ev.reason_code === 'CUSTOMER_REFUSED' ? c.rtoConfirm
    : c.askSlot;
  return `${greet}\n\n${prompt}`;
}

const STOP_RE = /\b(stop|unsubscribe|don'?t message|do not message)\b|(?:रोको|நிறுத்து)/i;
// JS \b only matches ASCII word chars, so match non-ASCII scripts without \b.
const YES_RE = /\b(yes|yep|yeah|confirm|correct|ok|okay|sure|haan|ha|han|sahi|theek|bilkul|ji)\b|(?:हाँ|हां|जी|सही|ठीक|ஆம்|சரி)/i;
const NO_RE = /\b(no|nope|galat|nahi|nahin|change|wrong)\b|(?:नहीं|ना|गलत|இல்லை|வேண்டாம்)/i;
const ABUSE_RE = /\b(chutiya|madarchod|bhenchod|fuck|asshole|bastard|idiot|stupid|harami)\b/i;
const REFUND_RE = /\b(refund|discount|free delivery|compensation|cashback)\b|(?:रिफंड|डिस्काउंट|ரீஃபண்ட்|தள்ளுபடி)/i;

export function isStop(text: string) { return STOP_RE.test(text.trim()); }
export function isYes(text: string) { return YES_RE.test(text.trim()) && !NO_RE.test(text.trim()); }
export function isNo(text: string) { return NO_RE.test(text.trim()); }
export function isAbusive(text: string) { return ABUSE_RE.test(text); }
export function asksRefund(text: string) { return REFUND_RE.test(text); }

export function extractPincode(text: string): string | null {
  const m = text.match(/\b(\d{6})\b/);
  return m ? m[1] : null;
}

export function extractSlot(text: string): 'morning' | 'afternoon' | 'evening' | null {
  const t = text.toLowerCase();
  if (/\b(morning|subah)\b|सुबह|காலை/.test(t)) return 'morning';
  if (/\b(afternoon|dopahar|dopehar)\b|दोपहर|மதியம்/.test(t)) return 'afternoon';
  if (/\b(evening|shaam|sham)\b|शाम|மாலை/.test(t)) return 'evening';
  return null;
}

export function extractDayOffset(text: string): number | null {
  const t = text.toLowerCase();
  if (/\b(day after tomorrow|parso)\b|परसों|நாளை\s*மறுநாள்/.test(t)) return 2;
  if (/\b(tomorrow|kal)\b|कल|நாளை/.test(t)) return 1;
  if (/\b(today|aaj)\b|आज|இன்று/.test(t)) return 0;
  // explicit "in 2 days" etc not required but safe
  return null;
}

export function extractAddress(text: string): { line1?: string; landmark?: string; pincode?: string } | null {
  const pincode = extractPincode(text) || undefined;
  // Heuristic: split by commas
  const cleaned = text.replace(/\s+/g, ' ').trim();
  // Look for landmark
  let landmark: string | undefined;
  const lm = cleaned.match(/(?:near|opposite|behind|ke paas|पास|அருகில்)\s+([^,.\n]+?)(?:,|\s+pincode|\s+pin|\s+\d{6}|$)/i);
  if (lm) landmark = lm[1].trim().replace(/[.]+$/,'');
  // line1: take before landmark phrase or before pincode
  let line1: string | undefined;
  // remove common lead-ins
  const rest = cleaned
    .replace(/^(the address is wrong\.?|address galat hai\.?|pata galat hai\.?|address is|new address is|correct address is|mera address|my address is)\s*/i, '')
    .trim();
  // cut at landmark marker
  const lmIdx = rest.search(/(?:,?\s*(?:\b(?:near|opposite|behind|ke paas)\b|पास|அருகில்))/i);
  if (lmIdx > 0) {
    line1 = rest.slice(0, lmIdx).replace(/[,\s]+$/,'').trim();
  } else {
    // cut at pincode
    const pinIdx = rest.search(/\b\d{6}\b/);
    if (pinIdx > 0) line1 = rest.slice(0, pinIdx).replace(/[,.\s]*(pincode|pin|पिनकोड)?[,.\s]*$/i,'').replace(/[,\s]+$/,'').trim();
  }
  if (!line1 && !landmark && !pincode) return null;
  // If line1 is too long, try to keep first two segments
  if (line1 && line1.length > 80) {
    const parts = line1.split(',').map(s=>s.trim()).filter(Boolean);
    line1 = parts.slice(0, 3).join(', ');
  }
  return { line1: line1 || undefined, landmark, pincode };
}

export function wantsPrepaid(text: string) {
  return /\b(upi|prepaid|pay online|online payment|payment link|send link|link bhejo|link anupu)\b|लिंक|பிரிபெய்ட்|இணைப்பு/i.test(text);
}
export function wantsRto(text: string) {
  return /\b(cancel|return|rto|don'?t want|dont want|never ordered|not ordered|nahi chahiye|wapas)\b|नहीं चाहिए|वापस|रद्द|ரத்து|திருப்பி|வேண்டாம்/i.test(text);
}
export function wantsReschedule(text: string) {
  return /\b(reschedule|deliver|delivery|slot|morning|evening|afternoon|tomorrow|today|parso|kal|aaj|subah|shaam|dopahar)\b|सुबह|दोपहर|शाम|कल|आज|परसों|காலை|மதியம்|மாலை|நாளை|இன்று/i.test(text);
}

export function summarizeAction(lang: keyof typeof COPY, action: OutcomeAction, details: Record<string, unknown>): string {
  if (action === 'reattempt') {
    const slot = details.slot || 'scheduled slot';
    const date = details.date || (details.day_offset === 2 ? 'day after tomorrow' : details.day_offset === 1 ? 'tomorrow' : 'today');
    return lang === 'hi' ? `डिलीवरी ${date} ${slot} में रीशेड्यूल की जाएगी`
      : lang === 'ta' ? `${date} ${slot} நேரத்தில் டெலிவரி மீண்டும் திட்டமிடப்படும்`
      : lang === 'hinglish' ? `Delivery ${date} ${slot} mein reschedule hogi`
      : `Delivery will be rescheduled for ${date}, ${slot}`;
  }
  if (action === 'address_update') {
    const addr = [details.line1, details.landmark, details.pincode].filter(Boolean).join(', ');
    return lang === 'hi' ? `पता अपडेट: ${addr}`
      : lang === 'ta' ? `முகவரி புதுப்பிப்பு: ${addr}`
      : lang === 'hinglish' ? `Address update: ${addr}`
      : `Address updated to: ${addr}`;
  }
  if (action === 'prepaid') {
    return lang === 'hi' ? `ऑर्डर को प्रीपेड/UPI पेमेंट में बदला जाएगा`
      : lang === 'ta' ? `ஆர்டர் prepaid/UPI கட்டணமாக மாற்றப்படும்`
      : lang === 'hinglish' ? `Order prepaid/UPI payment mein switch hoga`
      : `Order will be switched to prepaid/UPI payment`;
  }
  if (action === 'rto') {
    return lang === 'hi' ? `ऑर्डर रिटर्न (RTO) के लिए मार्क किया जाएगा`
      : lang === 'ta' ? `ஆர்டர் திருப்பி அனுப்ப (RTO) குறிக்கப்படும்`
      : lang === 'hinglish' ? `Order return (RTO) ke liye mark hoga`
      : `Order will be marked for return (RTO)`;
  }
  return String(action);
}
