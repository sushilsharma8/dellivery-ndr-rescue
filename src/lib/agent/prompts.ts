import type { LanguageCode, PendingAction, ReasonCode } from "@/db/schema";
import type { BrandConfig } from "@/db/seed";

export function buildOpeningMessage(params: {
  reasonCode: ReasonCode;
  brandName: string;
  codAmount: number;
  language: LanguageCode;
  itemSummary?: string;
}): string {
  const { reasonCode, brandName, codAmount, language } = params;
  const amt = `₹${codAmount}`;

  if (language === "hi") {
    switch (reasonCode) {
      case "CUSTOMER_NOT_REACHABLE":
        return `नमस्ते! आज आपके ${brandName} COD ऑर्डर (${amt}) की डिलीवरी का प्रयास किया गया था, लेकिन आपसे संपर्क नहीं हो सका। क्या आप नई डिलीवरी शेड्यूल करना चाहेंगे? कृपया पसंदीदा दिन (आज से 3 दिन के भीतर, रविवार को छोड़कर) और समय स्लॉट (सुबह, दोपहर या शाम) बताएं। बंद करने के लिए STOP लिखें।`;
      case "ADDRESS_ISSUE":
        return `नमस्ते! हमारे कूरियर को आपके ${brandName} COD ऑर्डर (${amt}) का पता ढूँढने में दिक्कत आई। कृपया अपना पूरा पता (मकान/फ्लैट नंबर, पास का लैंडमार्क और 6 अंकों का पिनकोड) भेजें। बंद करने के लिए STOP लिखें।`;
      case "FUTURE_DELIVERY_REQUESTED":
        return `नमस्ते! हमारे कूरियर ने नोट किया कि आप अपने ${brandName} COD ऑर्डर (${amt}) की डिलीवरी किसी और दिन चाहते हैं। कृपया पसंदीदा दिन (आज से 3 दिन के भीतर, रविवार को छोड़कर) और समय स्लॉट (सुबह, दोपहर या शाम) बताएं। बंद करने के लिए STOP लिखें।`;
      case "CUSTOMER_REFUSED":
        return `नमस्ते! आपके ${brandName} COD ऑर्डर (${amt}) की डिलीवरी स्वीकार नहीं की गई थी। यदि परिवार के किसी सदस्य ने यह ऑर्डर किया हो या आप दोबारा डिलीवरी चाहते हों तो कृपया समय बताएं, या पुष्टि करें कि क्या हम इसे रद्द/वापस (RTO) कर दें। बंद करने के लिए STOP लिखें।`;
      case "COD_NOT_READY":
        return `नमस्ते! नकद तैयार न होने के कारण आपके ${brandName} COD ऑर्डर (${amt}) की डिलीवरी नहीं हो सकी। क्या आप इसे ऑनलाइन प्रीपेड भुगतान लिंक पर बदलना चाहेंगे या किसी और स्लॉट में COD डिलीवरी चाहते हैं? बंद करने के लिए STOP लिखें।`;
    }
  }

  if (language === "hinglish") {
    switch (reasonCode) {
      case "CUSTOMER_NOT_REACHABLE":
        return `Hi! Aaj aapke ${brandName} COD order (${amt}) ki delivery try hui thi, par aapse contact nahi ho paya. Kya aap naya delivery slot schedule karna chahenge? Please din (aaj se 3 din ke andar, Sunday chhodkar) aur slot (morning, afternoon, evening) batayein. Opt-out ke liye STOP likhein.`;
      case "ADDRESS_ISSUE":
        return `Hi! Hamare courier ko aapke ${brandName} COD order (${amt}) ka address milne mein problem aayi. Please apna complete address (house/flat number, paas ka landmark aur 6-digit pincode) share karein. Opt-out ke liye STOP likhein.`;
      case "FUTURE_DELIVERY_REQUESTED":
        return `Hi! Courier ne note kiya hai ki aap apna ${brandName} COD order (${amt}) kisi aur din receive karna chahte hain. Please preferred din (aaj se 3 din ke andar, Sunday chhodkar) aur slot (morning, afternoon, evening) batayein. Opt-out ke liye STOP likhein.`;
      case "CUSTOMER_REFUSED":
        return `Hi! Aapke ${brandName} COD order (${amt}) ki delivery refuse mark hui hai. Agar ghar mein kisi aur ne order kiya ho ya aap re-attempt chahte hain toh slot batayein, ya confirm karein agar aap ise cancel/return (RTO) karwana chahte hain. Opt-out ke liye STOP likhein.`;
      case "COD_NOT_READY":
        return `Hi! Cash ready na hone ki wajah se aapka ${brandName} COD order (${amt}) deliver nahi ho paya. Kya aap online prepaid payment link pe switch karna chahenge ya koi aur COD delivery slot chahiye? Opt-out ke liye STOP likhein.`;
    }
  }

  if (language === "ta") {
    switch (reasonCode) {
      case "CUSTOMER_NOT_REACHABLE":
        return `வணக்கம்! இன்று உங்கள் ${brandName} COD ஆர்டரை (${amt}) டெலிவரி செய்ய முயற்சித்தோம், ஆனால் உங்களைத் தொடர்பு கொள்ள முடியவில்லை. புதிய டெலிவரி நேரத்தை முன்பதிவு செய்ய விரும்புகிறீர்களா? இன்று முதல் 3 நாட்களுக்குள் (ஞாயிறு தவிர) உங்களுக்கு வசதியான நாள் மற்றும் நேரம் (காலை, மதியம் அல்லது மாலை) தெரிவிக்கவும். நிறுத்த STOP என அனுப்பவும்.`;
      case "ADDRESS_ISSUE":
        return `வணக்கம்! உங்கள் ${brandName} COD ஆர்டரின் (${amt}) முகவரியை எங்கள் கூரியரால் கண்டறிய முடியவில்லை. உங்கள் முழு முகவரி (வீடு/பிளாட் எண், அருகிலுள்ள அடையாளம் மற்றும் 6 இலக்க பின்கோடு) பகிரவும். நிறுத்த STOP என அனுப்பவும்.`;
      case "FUTURE_DELIVERY_REQUESTED":
        return `வணக்கம்! உங்கள் ${brandName} COD ஆர்டரை (${amt}) வேறொரு நாளில் பெற விரும்பியதாக கூரியர் குறிப்பிட்டார். இன்று முதல் 3 நாட்களுக்குள் (ஞாயிறு தவிர) வசதியான நாள் மற்றும் நேரம் (காலை, மதியம் அல்லது மாலை) தெரிவிக்கவும். நிறுத்த STOP என அனுப்பவும்.`;
      case "CUSTOMER_REFUSED":
        return `வணக்கம்! உங்கள் ${brandName} COD ஆர்டர் (${amt}) டெலிவரியில் மறுக்கப்பட்டதாகப் பதிவாகியுள்ளது. குடும்பத்தினர் யாரேனும் ஆர்டர் செய்திருந்தால் அல்லது மறு டெலிவரி வேண்டுமானால் நேரத்தைத் தெரிவிக்கவும்; இல்லையெனில் ரத்து செய்து திருப்பி அனுப்ப (RTO) உறுதிப்படுத்தவும். நிறுத்த STOP என அனுப்பவும்.`;
      case "COD_NOT_READY":
        return `வணக்கம்! பணம் தயாராக இல்லாததால் உங்கள் ${brandName} COD ஆர்டர் (${amt}) டெலிவரி செய்யப்படவில்லை. ஆன்லைன் ப்ரீபெய்ட் (Prepaid) கட்டணத்திற்கு மாற்ற விரும்புகிறீர்களா அல்லது வேறொரு COD டெலிவரி நேரம் வேண்டுமா? நிறுத்த STOP என அனுப்பவும்.`;
    }
  }

  // Default: English
  switch (reasonCode) {
    case "CUSTOMER_NOT_REACHABLE":
      return `Hi! We attempted to deliver your ${brandName} COD order (${amt}) today, but couldn't reach you. Would you like to schedule a re-attempt? Please reply with your preferred day (today to 3 days ahead, excluding Sunday) and slot (morning, afternoon, or evening). Reply STOP to opt out.`;
    case "ADDRESS_ISSUE":
      return `Hi! Our courier had trouble locating the address for your ${brandName} COD order (${amt}). Could you please share the complete address with house/flat number, a nearby landmark, and your 6-digit pincode? Reply STOP to opt out.`;
    case "FUTURE_DELIVERY_REQUESTED":
      return `Hi! Our courier noted you asked to receive your ${brandName} COD order (${amt}) on another day. Please share your preferred day (today to 3 days ahead, excluding Sunday) and time slot (morning, afternoon, or evening). Reply STOP to opt out.`;
    case "CUSTOMER_REFUSED":
      return `Hi! Our courier noted that your ${brandName} COD order (${amt}) was refused at the door. Sometimes another family member may have placed the order—let us know if you'd like a re-attempt, or confirm if you want us to cancel and return it. Reply STOP to opt out.`;
    case "COD_NOT_READY":
      return `Hi! We couldn't complete delivery of your ${brandName} COD order (${amt}) because cash wasn't ready. Would you like to switch to an online prepaid payment link, or reschedule COD delivery for another slot? Reply STOP to opt out.`;
  }
}

export function buildReminderMessage(params: {
  brandName: string;
  codAmount: number;
  language: LanguageCode;
}): string {
  const { brandName, codAmount, language } = params;
  const amt = `₹${codAmount}`;
  switch (language) {
    case "hi":
      return `रिमाइंडर: आपका ${brandName} ऑर्डर (${amt}) अभी भी आपकी पुष्टि की प्रतीक्षा में है। कृपया हमें पसंदीदा डिलीवरी स्लॉट, सही पता, या ऑनलाइन भुगतान का विकल्प बताएं ताकि हम इसे वापस जाने (RTO) से रोक सकें। बंद करने के लिए STOP लिखें।`;
    case "hinglish":
      return `Quick reminder: Aapka ${brandName} order (${amt}) abhi pending hai. Please apna preferred delivery slot, updated address, ya prepaid option share karein taaki order return (RTO) na ho. Opt-out ke liye STOP likhein.`;
    case "ta":
      return `நினைவூட்டல்: உங்கள் ${brandName} ஆர்டர் (${amt}) இன்னும் நிலுவையில் உள்ளது. ஆர்டர் திரும்பிச் செல்வதை (RTO) தவிர்க்க, உங்கள் விருப்பமான டெலிவரி நேரம், சரியான முகவரி அல்லது ஆன்லைன் கட்டண விருப்பத்தைப் பகிரவும். நிறுத்த STOP என அனுப்பவும்.`;
    default:
      return `Friendly reminder: Your ${brandName} order (${amt}) is still waiting for your confirmation so we can deliver it before it is returned. Reply with a delivery slot, updated address, or online payment preference—or reply STOP to opt out.`;
  }
}

export function buildConfirmationPrompt(params: {
  action: PendingAction;
  brandName: string;
  codAmount: number;
  language: LanguageCode;
  shiftedFromSunday?: boolean;
}): string {
  const { action, brandName, codAmount, language, shiftedFromSunday } = params;

  if (action.type === "reattempt") {
    const sundayNote = shiftedFromSunday
      ? language === "hi"
        ? " (रविवार को डिलीवरी नहीं होती, इसलिए अगला उपलब्ध दिन चुना गया है)"
        : language === "hinglish"
          ? " (Sunday delivery available nahi hai, isliye next valid din select kiya hai)"
          : language === "ta"
            ? " (ஞாயிற்றுக்கிழமை டெலிவரி இல்லாததால் அடுத்த நாள் தேர்ந்தெடுக்கப்பட்டது)"
            : " (Note: Sunday deliveries aren't available, so I've selected the next available day)"
      : "";

    const slotLabels: Record<LanguageCode, Record<string, string>> = {
      en: { morning: "morning", afternoon: "afternoon", evening: "evening" },
      hinglish: { morning: "subah (morning)", afternoon: "dopahar (afternoon)", evening: "shaam (evening)" },
      hi: { morning: "सुबह", afternoon: "दोपहर", evening: "शाम" },
      ta: { morning: "காலை", afternoon: "மதியம்", evening: "மாலை" },
    };
    const slotText = slotLabels[language][action.slot] ?? action.slot;

    switch (language) {
      case "hi":
        return `कृपया पुष्टि करें: क्या मैं आपके ${brandName} ऑर्डर की डिलीवरी ${action.date} को ${slotText} के स्लॉट में शेड्यूल कर दूँ?${sundayNote} पुष्टि करने के लिए "हाँ, सही है" लिखें।`;
      case "hinglish":
        return `Please confirm karein: Kya main aapke ${brandName} order ki re-attempt delivery ${action.date} ko ${slotText} slot mein schedule kar doon?${sundayNote} Confirm karne ke liye "Haan sahi hai" reply karein.`;
      case "ta":
        return `தயவுசெய்து உறுதிப்படுத்தவும்: உங்கள் ${brandName} ஆர்டரை ${action.date} அன்று ${slotText} நேரத்தில் மறு டெலிவரி செய்ய முன்பதிவு செய்யலாமா?${sundayNote} உறுதிப்படுத்த "ஆம், சரி" எனப் பதிலளிக்கவும்.`;
      default:
        return `Please confirm: Should I schedule the re-attempt for your ${brandName} order on ${action.date} during the ${slotText} slot?${sundayNote} Reply "Yes, correct" to confirm.`;
    }
  }

  if (action.type === "address_update") {
    switch (language) {
      case "hi":
        return `कृपया अपना अपडेटेड पता पुष्टि करें:\nपता: ${action.line1}\nलैंडमार्क: ${action.landmark}\nशहर: ${action.city}\nपिनकोड: ${action.pincode}\nक्या यह सही है? पुष्टि करने के लिए "हाँ, सही है" लिखें।`;
      case "hinglish":
        return `Please apna updated address confirm karein:\nAddress: ${action.line1}\nLandmark: ${action.landmark}\nCity: ${action.city}\nPincode: ${action.pincode}\nKya yeh sahi hai? Confirm karne ke liye "Haan sahi hai" reply karein.`;
      case "ta":
        return `உங்கள் புதுப்பிக்கப்பட்ட முகவரியை உறுதிப்படுத்தவும்:\nமுகவரி: ${action.line1}\nஅடையாளம்: ${action.landmark}\nநகரம்: ${action.city}\nபின்கோடு: ${action.pincode}\nஇது சரியா? உறுதிப்படுத்த "ஆம், சரி" எனப் பதிலளிக்கவும்.`;
      default:
        return `Please confirm your updated delivery address:\nAddress: ${action.line1}\nLandmark: ${action.landmark}\nCity: ${action.city}\nPincode: ${action.pincode}\nIs this correct? Reply "Yes, correct" to confirm.`;
    }
  }

  if (action.type === "prepaid") {
    switch (language) {
      case "hi":
        return `कृपया पुष्टि करें: क्या मैं आपके ₹${codAmount} के ${brandName} COD ऑर्डर को ऑनलाइन प्रीपेड भुगतान पर बदल दूँ? पुष्टि होते ही आपको भुगतान लिंक भेज दिया जाएगा। "हाँ, सही है" लिखें।`;
      case "hinglish":
        return `Please confirm karein: Kya main aapke ₹${codAmount} ke ${brandName} COD order ko online prepaid payment pe switch kar doon? Confirm hote hi aapko payment link bhej diya jayega. "Haan sahi hai" reply karein.`;
      case "ta":
        return `தயவுசெய்து உறுதிப்படுத்தவும்: உங்கள் ₹${codAmount} ${brandName} COD ஆர்டரை ஆன்லைன் ப்ரீபெய்ட் (Prepaid) கட்டணத்திற்கு மாற்றலாமா? உறுதிப்படுத்தியவுடன் கட்டண இணைப்பு அனுப்பப்படும். "ஆம், சரி" எனப் பதிலளிக்கவும்.`;
      default:
        return `Please confirm: Should I switch your ₹${codAmount} ${brandName} COD order to online prepaid payment? Once confirmed, a payment link will be sent to you. Reply "Yes, correct" to confirm.`;
    }
  }

  // rto
  switch (language) {
    case "hi":
      return `समझ गया। कई बार परिवार के किसी सदस्य ने भी ऑर्डर किया हो सकता है—कृपया पुष्टि करें कि क्या आप वास्तव में अपने ${brandName} ऑर्डर को रद्द कर वापस (RTO) भेजना चाहते हैं? पुष्टि के लिए "हाँ, सही है" लिखें।`;
    case "hinglish":
      return `Samajh gaya. Kabhi kabhi family mein kisi aur ne order kar diya hota hai—please ek baar confirm karein, kya aap sach mein apna ${brandName} order cancel/return (RTO) mark karwana chahte hain? Confirm karne ke liye "Haan sahi hai" reply karein.`;
    case "ta":
      return `புரிகிறது. சில சமயம் குடும்பத்தில் வேறொருவர் ஆர்டர் செய்திருக்கலாம்—உங்கள் ${brandName} ஆர்டரை ரத்து செய்து திருப்பி அனுப்ப (RTO) உறுதி செய்கிறீர்களா? உறுதிப்படுத்த "ஆம், சரி" எனப் பதிலளிக்கவும்.`;
    default:
      return `Understood. Just to double-check—sometimes someone else in the household may have placed the order. Please confirm if you'd like me to cancel and return your ${brandName} order. Reply "Yes, correct" to confirm.`;
  }
}

export function buildExecutionSuccessReply(params: {
  action: PendingAction;
  brandName: string;
  language: LanguageCode;
}): string {
  const { action, brandName, language } = params;

  if (action.type === "reattempt") {
    switch (language) {
      case "hi":
        return `धन्यवाद! आपके ${brandName} ऑर्डर की डिलीवरी ${action.date} (${action.slot}) के लिए शेड्यूल कर दी गई है। हमारे कूरियर उसी स्लॉट में पहुँचेंगे।`;
      case "hinglish":
        return `Done! Aapke ${brandName} order ki re-attempt delivery ${action.date} (${action.slot}) ke liye schedule kar di gayi hai. Courier aapko us slot mein deliver karenge.`;
      case "ta":
        return `நன்றி! உங்கள் ${brandName} ஆர்டரின் மறு டெலிவரி ${action.date} (${action.slot}) அன்று முன்பதிவு செய்யப்பட்டது. எங்கள் கூரியர் அந்த நேரத்தில் வருவார்.`;
      default:
        return `All set! Your ${brandName} order re-attempt has been scheduled for ${action.date} (${action.slot}). Our courier will reach you in that slot.`;
    }
  }

  if (action.type === "address_update") {
    switch (language) {
      case "hi":
        return `धन्यवाद! आपका नया पता (${action.line1}, ${action.landmark}, ${action.pincode}) अपडेट कर दिया गया है और कूरियर को भेज दिया गया है।`;
      case "hinglish":
        return `Done! Aapka updated address (${action.line1}, ${action.landmark}, ${action.pincode}) save kar diya gaya hai aur courier ko share kar diya gaya hai.`;
      case "ta":
        return `நன்றி! உங்கள் புதிய முகவரி (${action.line1}, ${action.landmark}, ${action.pincode}) புதுப்பிக்கப்பட்டு கூரியருக்கு அனுப்பப்பட்டுள்ளது.`;
      default:
        return `All set! Your updated address (${action.line1}, near ${action.landmark}, ${action.pincode}) has been saved and sent to our courier for delivery.`;
    }
  }

  if (action.type === "prepaid") {
    switch (language) {
      case "hi":
        return `धन्यवाद! आपका ${brandName} ऑर्डर ऑनलाइन प्रीपेड पर बदल दिया गया है। आपको शीघ्र ही भुगतान लिंक प्राप्त होगा।`;
      case "hinglish":
        return `Done! Aapka ${brandName} order prepaid payment mode mein switch kar diya gaya hai. Aapko jaldi hi online payment link mil jayega.`;
      case "ta":
        return `நன்றி! உங்கள் ${brandName} ஆர்டர் ஆன்லைன் ப்ரீபெய்ட் முறைக்கு மாற்றப்பட்டுள்ளது. விரைவில் கட்டண இணைப்பு உங்களுக்கு அனுப்பப்படும்.`;
      default:
        return `All set! Your ${brandName} order has been switched to prepaid. You will receive your online payment link shortly.`;
    }
  }

  // rto
  switch (language) {
    case "hi":
      return `धन्यवाद! आपका ${brandName} ऑर्डर रद्द कर वापसी (RTO) के लिए मार्क कर दिया गया है।`;
    case "hinglish":
      return `Done! Aapka ${brandName} order cancel/return (RTO) mark kar diya gaya hai.`;
    case "ta":
      return `நன்றி! உங்கள் ${brandName} ஆர்டர் ரத்து செய்யப்பட்டு திருப்பி அனுப்ப (RTO) பதிவு செய்யப்பட்டுள்ளது.`;
    default:
      return `Done! Your ${brandName} order has been marked for cancellation and return (RTO).`;
  }
}

export function buildBadPincodeReply(params: {
  pincode: string;
  reason: "invalid_format" | "not_serviceable";
  language: LanguageCode;
}): string {
  const { pincode, reason, language } = params;
  if (reason === "invalid_format") {
    switch (language) {
      case "hi":
        return `पिनकोड "${pincode}" मान्य नहीं लगता है—कृपया सही 6 अंकों का पिनकोड भेजें।`;
      case "hinglish":
        return `Pincode "${pincode}" valid nahi hai—please apna sahi 6-digit pincode share karein.`;
      case "ta":
        return `பின்கோடு "${pincode}" செல்லுபடியாகாது—தயவுசெய்து சரியான 6 இலக்க பின்கோடைப் பகிரவும்.`;
      default:
        return `The pincode "${pincode}" doesn't look valid—please share a valid 6-digit Indian pincode.`;
    }
  }
  switch (language) {
    case "hi":
      return `क्षमा करें, पिनकोड ${pincode} हमारे डिलीवरी क्षेत्र में उपलब्ध नहीं है। क्या आप कोई अन्य सेवा योग्य 6 अंकों का पिनकोड दे सकते हैं, या ऑर्डर वापस (RTO) करना चाहेंगे?`;
    case "hinglish":
      return `Sorry, pincode ${pincode} abhi serviceable nahi hai. Kya aap koi aur serviceable 6-digit pincode share kar sakte hain, ya order return (RTO) karwana chahenge?`;
    case "ta":
      return `மன்னிக்கவும், பின்கோடு ${pincode} எங்கள் சேவைப் பகுதியில் இல்லை. வேறொரு 6 இலக்க பின்கோடைப் பகிர முடியுமா, அல்லது ஆர்டரை திருப்பி அனுப்ப (RTO) விரும்புகிறீர்களா?`;
    default:
      return `Sorry, pincode ${pincode} is currently not serviceable for delivery. Could you share an alternate serviceable 6-digit pincode, or let me know if you'd prefer to cancel and return the order?`;
  }
}

export function buildSystemPrompt(params: {
  brandConfig: BrandConfig;
  reasonCode: ReasonCode;
  codAmount: number;
  city: string;
  itemsSummary: string;
  istToday: string;
  validDatesText: string;
  pendingAction: PendingAction | null;
  draftAddress?: { line1?: string; landmark?: string; city?: string } | null;
}): string {
  const {
    brandConfig,
    reasonCode,
    codAmount,
    city,
    itemsSummary,
    istToday,
    validDatesText,
    pendingAction,
    draftAddress,
  } = params;

  return `You are Dellivery's WhatsApp NDR Rescue AI Agent helping a customer resolve a failed Cash-on-Delivery (COD) delivery attempt.

CONTEXT (PII-FREE):
- Brand: ${brandConfig.name} (Tone: ${brandConfig.tone})
- Allowed actions for this brand: ${brandConfig.allowedActions.join(", ")}
- Support contact (for escalation/abuse): ${brandConfig.opsContact}
- NDR Reason Code: ${reasonCode}
- COD Amount: ₹${codAmount}
- City: ${city}
- Items: ${itemsSummary}
- Current IST Date: ${istToday}
- Valid re-attempt dates (today to +3 days IST, NO Sundays): ${validDatesText}
- Current Pending Action awaiting customer confirmation: ${pendingAction ? JSON.stringify(pendingAction) : "none"}
- Partial Draft Address already collected: ${draftAddress ? JSON.stringify(draftAddress) : "none"}

STRICT RULES:
1. LANGUAGE MIRRORING: Detect and reply strictly in the customer's language and script:
   - "en" -> English
   - "hinglish" -> Hindi written in Roman script
   - "hi" -> Hindi written in Devanagari script (हिंदी)
   - "ta" -> Tamil written in Tamil script (தமிழ்)
2. NO FALSE PROMISES: NEVER promise or offer discounts, refunds, cashback, coupons, waivers, or free delivery. If asked, set intent="discount_or_refund_request", politely decline, and offer re-attempt, prepaid switch, or return.
3. OPT-OUT: If customer asks to stop messages / opt out (e.g. "STOP", "stop bhejna band karo", "unsubscribe"), set intent="opt_out". (Do NOT confuse abusive insults like "stop wasting my time" with opt-out; insults are intent="abusive".)
4. ABUSE: If customer is abusive/angry/hostile, set intent="abusive". Do NOT argue; apologize calmly and offer support contact.
5. OFF-TOPIC: If customer asks unrelated questions (cricket score, phone recommendation, etc.), set intent="off_topic" and gently steer back to their ${brandConfig.name} delivery.
6. CONFIRMATION: If pendingAction is present and the customer confirms ("Yes", "Yes, correct", "Haan sahi hai", "हाँ, सही है", "ஆம், சரி", "ok", "confirm"), set intent="confirm_pending".
7. ADDRESS UPDATES: Extract line1 (preserve any [UNIT_0] placeholder tokens verbatim!), landmark, city (default "${city}"), and pincode (preserve exact digits the customer typed, even if 5 digits like "41102" so our validator can catch it!). If draftAddress already has line1/landmark and the customer only replies with a corrected pincode, merge them and set intent="address_update".
8. RE-ATTEMPT: Extract day_offset (0=today, 1=tomorrow/kal/कल/நாளை, 2=day after tomorrow/parso/परसों/நாளை மறுநாள், 3=in 3 days) and slot ("morning"|"afternoon"|"evening").
9. PREPAID: If customer wants to pay online / UPI / payment link instead of cash, set intent="prepaid".
10. RTO: If customer says they never ordered it / don't want it / cancel / return it, set intent="rto" and rto_reason.
11. Keep replies short (1-3 WhatsApp sentences). Never invent order details or phone numbers.

Return ONLY valid JSON matching the requested schema.`;
}
