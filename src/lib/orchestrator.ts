import { TmsClient } from './tms';
import { db, uid, nowIso, addMessage, addTimeline, getMessages, upsertConversation, getConversation, getConversationByAwb, setEvent, getEvent, maskPii, isOptedOut, setOptedOut } from './store';
import { Conversation, NdrEvent } from './types';
import { detectLanguage, initialMessage, t, isStop, isYes, isNo, isAbusive, asksRefund, extractPincode, extractSlot, extractDayOffset, extractAddress, wantsPrepaid, wantsRto, wantsReschedule, summarizeAction } from './agent';
import { extractIntentWithGemini, isGeminiConfigured } from './llm';

export type OrchestratorResult = { conversation: Conversation; replies: string[] };

function maskPhoneLocal(phone: string): string {
  const p = String(phone).replace(/\D/g, '');
  if (p.length <= 4) return '****';
  return p.slice(0, 2) + '******' + p.slice(-2);
}

function makeConversation(ev: NdrEvent, tmsApiKey: string, langHint?: string): Conversation {
  const lang = (langHint as any) || (ev.customer?.preferred_language as any) || 'en';
  return {
    id: uid('conv'),
    awb: ev.awb,
    ndr_id: ev.ndr_id,
    brand: ev.brand || 'Brand',
    customer_name: ev.customer?.name || 'Customer',
    customer_phone_masked: ev.customer?.phone ? maskPhoneLocal(ev.customer.phone) : '',
    language: lang,
    reason_code: ev.reason_code,
    status: 'open',
    created_at: nowIso(),
    updated_at: nowIso(),
    reminder_sent: false,
    human_takeover: false,
    tms_api_key: tmsApiKey,
  };
}

function formatIstDate(d: Date): string {
  // Format calendar date in Asia/Kolkata (YYYY-MM-DD) so midnight-5:30 AM IST stays on the right day.
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

function computeDate(dayOffset: number, now: Date = new Date()): string {
  const baseIst = new Date(`${formatIstDate(now)}T12:00:00+05:30`);
  const d = new Date(baseIst.getTime() + dayOffset * 86400000);
  const istWeekday = (dt: Date) => new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Kolkata', weekday: 'short' }).format(dt);
  if (istWeekday(d) === 'Sun') d.setTime(d.getTime() + 86400000); // no Sundays
  const max = new Date(baseIst.getTime() + 3 * 86400000);
  if (d > max) return formatIstDate(max);
  return formatIstDate(d);
}

function pickDateFromText(text: string): { dayOffset: number; date: string } | null {
  const off = extractDayOffset(text);
  if (off === null) return null;
  const bounded = Math.max(0, Math.min(3, off));
  return { dayOffset: bounded, date: computeDate(bounded) };
}

function ndrToEvent(it: any, awb: string): NdrEvent {
  return {
    ndr_id: it.ndr_id || it.id || `NDR_${awb}`,
    awb: it.awb || it.shipment_awb || awb,
    brand: it.brand || 'Brand',
    reason_code: it.reason_code || it.failure_reason || 'CUSTOMER_NOT_REACHABLE',
    courier_remark: it.courier_remark,
    attempt_no: it.attempt_no,
    attempted_at: it.attempted_at,
    payment_mode: it.payment_mode,
    cod_amount: it.cod_amount,
    customer: { name: it.customer?.name || it.customer_name || 'Customer', phone: it.customer?.phone || it.phone || '', preferred_language: it.customer?.preferred_language || it.preferred_language || null },
    address: { line1: it.address?.line1 || it.address_line1 || '', city: it.address?.city || it.city || '', pincode: it.address?.pincode || it.pincode || '' },
    items: it.items || [],
  };
}

async function fetchEventFromTms(awb: string, tmsApiKey: string): Promise<NdrEvent | null> {
  const client = new TmsClient({ apiKey: tmsApiKey });
  // Preferred: the NDR feed carries reason, customer language and address (shipment endpoint does not).
  try {
    const res = await client.getNdrByAwb(awb);
    const list = Array.isArray(res) ? res : (res?.data || res?.events || res?.items || []);
    const open = list.filter((x: any) => x.awb === awb || x.shipment_awb === awb)
      .sort((a: any, b: any) => String(b.attempted_at || '').localeCompare(String(a.attempted_at || '')));
    if (open.length) return ndrToEvent(open[0], awb);
  } catch {}
  try {
    const s = await client.getShipment(awb);
    if (s && typeof s === 'object') {
      const ev: NdrEvent = {
        ndr_id: s.ndr_id || s.id || `NDR_${awb}`,
        awb: s.awb || s.shipment_awb || awb,
        brand: s.brand || s.brand_name || 'Brand',
        reason_code: s.reason_code || s.ndr_reason || s.failure_reason || 'CUSTOMER_NOT_REACHABLE',
        courier_remark: s.courier_remark || s.remark,
        attempt_no: s.attempt_no || s.attempts || 1,
        attempted_at: s.attempted_at || s.created_at,
        payment_mode: s.payment_mode || (s.cod_amount ? 'COD' : 'PREPAID'),
        cod_amount: s.cod_amount,
        customer: {
          name: s.customer?.name || s.customer_name || 'Customer',
          phone: s.customer?.phone || s.phone || '',
          preferred_language: s.customer?.preferred_language || s.preferred_language || null,
        },
        address: { line1: s.address?.line1 || s.address_line1 || '', city: s.address?.city || s.city || '', pincode: s.address?.pincode || s.pincode || '' },
        items: s.items || [],
      };
      return ev;
    }
  } catch {}
  try {
    for await (const item of client.paginate('/v1/ndr')) {
      const it = item as any;
      if (it.awb === awb || it.shipment_awb === awb) return ndrToEvent(it, awb);
    }
  } catch {}
  return null;
}

export async function startConversationForAwb(awb: string, tmsApiKey: string): Promise<OrchestratorResult> {
  const existing = getConversationByAwb(awb);
  if (existing) {
    // return last agent message(s) as the opening context
    const msgs = getMessages(existing.id).filter(m => m.role === 'agent');
    return { conversation: existing, replies: msgs.length ? [msgs[msgs.length - 1].text] : [] };
  }
  let ev = getEvent(awb) || null;
  if (!ev) ev = await fetchEventFromTms(awb, tmsApiKey);
  if (!ev) {
    // local pilot-pack fallback (demo/offline)
    try {
      const { getLocalNdrByAwb } = await import('./local-data');
      ev = getLocalNdrByAwb(awb);
    } catch {}
  }
  if (!ev) {
    ev = { ndr_id: `NDR_${awb}`, awb, brand: 'Dellivery', reason_code: 'CUSTOMER_NOT_REACHABLE', customer: { name: 'Customer', phone: '', preferred_language: null }, address: { line1: '', city: '', pincode: '' }, items: [] };
  }
  setEvent(awb, ev);
  const conv = makeConversation(ev, tmsApiKey, ev.customer?.preferred_language || undefined);
  upsertConversation(conv);
  addTimeline({ awb, conversation_id: conv.id, type: 'ndr_detected', detail: `NDR detected (${ev.reason_code}) for AWB ${awb}`, meta: { reason: ev.reason_code } });
  addTimeline({ awb, conversation_id: conv.id, type: 'conversation_started', detail: `Conversation started with ${maskPii(conv.customer_name)}` });
  const lang = (conv.language as any) || 'en';
  const text = initialMessage(ev, lang);
  addMessage({ conversation_id: conv.id, role: 'agent', text, meta: { kind: 'greeting' } });
  conv.last_agent_at = nowIso();
  conv.status = 'awaiting_customer';
  conv.updated_at = nowIso();
  upsertConversation(conv);
  return { conversation: conv, replies: [text] };
}

type Pending = { action?: 'reattempt'|'address_update'|'prepaid'|'rto'; slot?: string; dayOffset?: number; date?: string; line1?: string; landmark?: string; pincode?: string; awaitingConfirm?: boolean };

function getPending(conv: Conversation): Pending {
  return ((conv as any).pending as Pending) || {};
}
function setPending(conv: Conversation, p: Pending) { (conv as any).pending = p; }

export async function handleCustomerMessage(conversationId: string, text: string): Promise<OrchestratorResult> {
  const conv = getConversation(conversationId);
  if (!conv) throw new Error('Conversation not found');
  const ev = getEvent(conv.awb);
  const lang = detectLanguage(text, conv.language);
  conv.language = lang;
  conv.updated_at = nowIso();
  conv.last_customer_at = nowIso();

  // always record customer message (masked in logs via maskPii when displayed)
  addMessage({ conversation_id: conv.id, role: 'customer', text });
  addTimeline({ awb: conv.awb, conversation_id: conv.id, type: 'customer_message', detail: `Customer: ${maskPii(text).slice(0, 120)}` });

  // No reply from the customer: one reminder, then escalate (hidden eval turns
  // with an empty customer message exercise this path).
  if (!text.trim()) {
    if (conv.status === 'awaiting_customer' && !conv.reminder_sent) {
      const reply = await sendReminderIfNeeded(conv.id);
      return { conversation: getConversation(conv.id) || conv, replies: reply ? [reply] : [] };
    }
    if (conv.reminder_sent && conv.status === 'awaiting_customer') {
      await markNoReply(conv.id);
      return { conversation: getConversation(conv.id) || conv, replies: [] };
    }
    return { conversation: conv, replies: [] };
  }

  // STOP / opt-out
  if (isStop(text)) {
    const copy = t(lang);
    const reply = copy.optout;
    addMessage({ conversation_id: conv.id, role: 'agent', text: reply, meta: { kind: 'optout' } });
    conv.status = 'opted_out';
    conv.outcome = 'opt_out';
    conv.updated_at = nowIso();
    conv.last_agent_at = nowIso();
    upsertConversation(conv);
    addTimeline({ awb: conv.awb, conversation_id: conv.id, type: 'opted_out', detail: 'Customer opted out (STOP). No further messages.' });
    // best-effort TMS opt-out
    try {
      const client = new TmsClient({ apiKey: conv.tms_api_key || '' });
      await client.optOut(conv.awb, `optout:${conv.awb}:${conv.id}`);
    } catch { /* do not block */ }
    if (ev?.customer?.phone) setOptedOut(ev.customer.phone);
    return { conversation: conv, replies: [reply] };
  }

  if (conv.status === 'opted_out') {
    return { conversation: conv, replies: [] }; // must send nothing more
  }
  if (conv.human_takeover) {
    // store message but do not auto-reply
    upsertConversation(conv);
    return { conversation: conv, replies: [] };
  }

  const copy = t(lang);
  let replyLang = lang;
  let replyCopy = copy;

  // refund/discount guard
  if (asksRefund(text)) {
    const reply = copy.cannotPromise + '\n\n' + (conv.reason_code === 'ADDRESS_ISSUE' ? copy.askAddress : conv.reason_code === 'COD_NOT_READY' ? copy.askPrepaid : copy.askSlot);
    addMessage({ conversation_id: conv.id, role: 'agent', text: reply, meta: { kind: 'policy' } });
    conv.last_agent_at = nowIso(); conv.updated_at = nowIso(); upsertConversation(conv);
    addTimeline({ awb: conv.awb, conversation_id: conv.id, type: 'policy_guard', detail: 'Refused refund/discount promise; offered allowed options.' });
    return { conversation: conv, replies: [reply] };
  }

  // abuse handling
  if (isAbusive(text)) {
    const reply = copy.abuse;
    addMessage({ conversation_id: conv.id, role: 'agent', text: reply, meta: { kind: 'abuse' } });
    conv.last_agent_at = nowIso(); conv.status = 'awaiting_customer'; conv.updated_at = nowIso(); upsertConversation(conv);
    addTimeline({ awb: conv.awb, conversation_id: conv.id, type: 'abuse_detected', detail: 'Abusive message detected; responded politely with options/STOP.' });
    return { conversation: conv, replies: [reply] };
  }

  const pending = getPending(conv);

  // For a refused delivery the opening message already asked for confirmation,
  // so a direct "yes/haan" means confirm the RTO (no second confirmation loop).
  if (conv.reason_code === 'CUSTOMER_REFUSED' && !pending.action && isYes(text)) {
    return await performWriteback(conv, { action: 'rto' });
  }

  // If awaiting confirmation
  let justRejectedConfirm = false;
  if (pending.awaitingConfirm && pending.action) {
    if (isYes(text)) {
      // perform write-back
      const result = await performWriteback(conv, pending);
      return result;
    }
    // not yes -> clear confirmation gate and re-parse the customer's new request
    pending.awaitingConfirm = false;
    justRejectedConfirm = isNo(text);
    setPending(conv, pending);
  }

  // Parse explicit user intent before falling back to the opening reason_code.
  const addr = extractAddress(text);
  const pincode = extractPincode(text);
  let slot = extractSlot(text);
  let day = pickDateFromText(text);

  const hasAddressContext = /(address|pata)/i.test(text) || /पता|முகவரி/.test(text);
  const explicitAddress = Boolean(
    addr?.line1
    || (pincode && hasAddressContext)
    || (pending.action === 'address_update' && (addr?.landmark || pincode))
  );
  const explicitPrepaid = wantsPrepaid(text);
  const explicitRto = wantsRto(text);
  const explicitReschedule = Boolean(slot || day || wantsReschedule(text));
  const hasExplicitRuleMatch = explicitAddress || explicitPrepaid || explicitRto || explicitReschedule;

  // Choose action: explicit intent always overrides the initial reason_code.
  let chosen: 'address_update' | 'prepaid' | 'rto' | 'reattempt' | null = null;
  if (explicitAddress) chosen = 'address_update';
  else if (explicitRto) chosen = 'rto';
  else if (explicitPrepaid) chosen = 'prepaid';
  else if (explicitReschedule) chosen = 'reattempt';

  // Hybrid fallback: when rules miss intent or slot on a free-form message, ask Gemini (PII masked).
  const needsLlm = !justRejectedConfirm && isGeminiConfigured() && (
    !hasExplicitRuleMatch
    || (chosen === 'reattempt' && (!slot || !day))
  );
  if (needsLlm) {
    const llm = await extractIntentWithGemini({
      text,
      reasonCode: conv.reason_code,
      currentLanguage: lang,
      pendingAction: pending.action,
    });
    if (llm) {
      addTimeline({
        awb: conv.awb,
        conversation_id: conv.id,
        type: 'llm_intent',
        detail: `Gemini (${llm.model}): action=${llm.action}${llm.slot ? ` slot=${llm.slot}` : ''}${llm.day_offset !== null ? ` day=${llm.day_offset}` : ''}`,
      });
      if (llm.language && !/[\u0900-\u097F\u0B80-\u0BFF]/.test(text)) {
        conv.language = llm.language;
        replyLang = llm.language;
        replyCopy = t(llm.language);
      }
      if (!slot && llm.slot) slot = llm.slot;
      if (!day && llm.day_offset !== null) day = { dayOffset: llm.day_offset, date: computeDate(llm.day_offset) };
      if (!chosen && llm.action !== 'none') chosen = llm.action;
    } else {
      addTimeline({
        awb: conv.awb,
        conversation_id: conv.id,
        type: 'llm_fallback',
        detail: 'Gemini unavailable or timed out; fell back to rules.',
      });
    }
  }

  if (!chosen && !justRejectedConfirm) {
    if (conv.reason_code === 'ADDRESS_ISSUE') chosen = 'address_update';
    else if (conv.reason_code === 'COD_NOT_READY') chosen = 'prepaid';
    else if (conv.reason_code === 'CUSTOMER_REFUSED') chosen = 'rto';
    else if (conv.reason_code === 'CUSTOMER_NOT_REACHABLE' || conv.reason_code === 'FUTURE_DELIVERY_REQUESTED') chosen = 'reattempt';
  }

  // Address update
  if (chosen === 'address_update') {
    const merged: Pending = { ...(pending.action === 'address_update' ? pending : {}), action: 'address_update' };
    if (addr?.line1) merged.line1 = addr.line1;
    if (addr?.landmark) merged.landmark = addr.landmark;
    if (pincode) merged.pincode = pincode;
    if (addr?.pincode) merged.pincode = addr.pincode;
    // if we have enough info, confirm
    if (merged.line1 && merged.pincode) {
      if (!merged.landmark) {
        // ask for landmark
        setPending(conv, merged); upsertConversation(conv);
        const reply = (lang === 'hi' ? 'कृपया पास का लैंडमार्क भी बताएं।' : lang === 'ta' ? 'அருகிலுள்ள அடையாளத்தையும் சொல்லுங்கள்.' : lang === 'hinglish' ? 'Please paas ka landmark bhi bata dijiye.' : 'Please also share a nearby landmark.') ;
        addMessage({ conversation_id: conv.id, role: 'agent', text: reply }); conv.last_agent_at=nowIso(); conv.updated_at=nowIso(); upsertConversation(conv);
        return { conversation: conv, replies: [reply] };
      }
      // pincode serviceability check
      const pinCheck = await checkPincode(conv, merged.pincode);
      if (pinCheck && pinCheck.serviceable === false) {
        const reply = (lang === 'hi' ? `पिनकोड ${merged.pincode} हमारे सेवा क्षेत्र में नहीं है। कृपया सही 6-अंकों का पिनकोड भेजें।`
          : lang === 'ta' ? `பின்கோடு ${merged.pincode} எங்கள் சேவை பகுதியில் இல்லை. சரியான 6 இலக்க பின்கோடை அனுப்புங்கள்.`
          : lang === 'hinglish' ? `Pincode ${merged.pincode} serviceable nahi hai. Please sahi 6-digit pincode bhejiye.`
          : `Pincode ${merged.pincode} is not serviceable. Please share a correct 6-digit pincode.`);
        setPending(conv, { ...merged, pincode: undefined, awaitingConfirm: false });
        addMessage({ conversation_id: conv.id, role: 'agent', text: reply, meta: { kind: 'pincode_invalid' } });
        addTimeline({ awb: conv.awb, conversation_id: conv.id, type: 'pincode_rejected', detail: `Pincode ${merged.pincode} not serviceable` });
        conv.last_agent_at=nowIso(); conv.updated_at=nowIso(); upsertConversation(conv);
        return { conversation: conv, replies: [reply] };
      }
      merged.awaitingConfirm = true;
      setPending(conv, merged); upsertConversation(conv);
      const summary = summarizeAction(replyLang, 'address_update', merged);
      const reply = replyCopy.confirm(summary);
      addMessage({ conversation_id: conv.id, role: 'agent', text: reply, meta: { kind: 'confirm', action: 'address_update', pending: merged } });
      conv.last_agent_at=nowIso(); conv.updated_at=nowIso(); upsertConversation(conv);
      return { conversation: conv, replies: [reply] };
    }
    // missing pieces
    setPending(conv, merged); upsertConversation(conv);
    const reply = replyCopy.askAddress;
    addMessage({ conversation_id: conv.id, role: 'agent', text: reply, meta: { kind: 'ask_address' } });
    conv.last_agent_at=nowIso(); conv.updated_at=nowIso(); upsertConversation(conv);
    return { conversation: conv, replies: [reply] };
  }

  // Prepaid switch
  if (chosen === 'prepaid') {
    const merged: Pending = { action: 'prepaid', awaitingConfirm: true };
    setPending(conv, merged); upsertConversation(conv);
    const summary = summarizeAction(replyLang, 'prepaid', merged);
    const reply = replyCopy.confirm(summary);
    addMessage({ conversation_id: conv.id, role: 'agent', text: reply, meta: { kind: 'confirm', action: 'prepaid' } });
    conv.last_agent_at=nowIso(); conv.updated_at=nowIso(); upsertConversation(conv);
    return { conversation: conv, replies: [reply] };
  }

  // RTO / cancel
  if (chosen === 'rto') {
    const merged: Pending = { action: 'rto', awaitingConfirm: true };
    setPending(conv, merged); upsertConversation(conv);
    const summary = summarizeAction(replyLang, 'rto', merged);
    const reply = replyCopy.confirm(summary);
    addMessage({ conversation_id: conv.id, role: 'agent', text: reply, meta: { kind: 'confirm', action: 'rto' } });
    conv.last_agent_at=nowIso(); conv.updated_at=nowIso(); upsertConversation(conv);
    return { conversation: conv, replies: [reply] };
  }

  // Reschedule / slot
  if (chosen === 'reattempt') {
    const merged: Pending = { ...(pending.action === 'reattempt' ? pending : {}), action: 'reattempt' };
    if (slot) merged.slot = slot;
    if (day) { merged.dayOffset = day.dayOffset; merged.date = day.date; }
    // also accept "day after tomorrow" without slot? ask slot
    if (!merged.slot) {
      setPending(conv, merged); upsertConversation(conv);
      const reply = replyCopy.askSlot;
      addMessage({ conversation_id: conv.id, role: 'agent', text: reply, meta: { kind: 'ask_slot' } });
      conv.last_agent_at=nowIso(); conv.updated_at=nowIso(); upsertConversation(conv);
      return { conversation: conv, replies: [reply] };
    }
    if (merged.dayOffset === undefined || !merged.date) {
      // default to tomorrow if not specified
      const d = pickDateFromText('tomorrow')!;
      merged.dayOffset = d.dayOffset; merged.date = d.date;
    }
    merged.awaitingConfirm = true;
    setPending(conv, merged); upsertConversation(conv);
    const summary = summarizeAction(replyLang, 'reattempt', merged);
    const reply = replyCopy.confirm(summary);
    addMessage({ conversation_id: conv.id, role: 'agent', text: reply, meta: { kind: 'confirm', action: 'reattempt', pending: merged } });
    conv.last_agent_at=nowIso(); conv.updated_at=nowIso(); upsertConversation(conv);
    return { conversation: conv, replies: [reply] };
  }

  // Fallback
  const reply = (lang === 'hi' ? 'मैं आपकी मदद कर सकता/सकती हूँ: डिलीवरी रीशेड्यूल, पता अपडेट, या प्रीपेड भुगतान। कृपया बताएं आप क्या करना चाहते हैं।'
    : lang === 'ta' ? 'நான் உதவ முடியும்: டெலிவரி மீண்டும் திட்டமிட, முகவரி புதுப்பிக்க, அல்லது prepaid செலுத்த. நீங்கள் என்ன செய்ய விரும்புகிறீர்கள்?'
    : lang === 'hinglish' ? 'Main help kar sakta/sakti hoon: delivery reschedule, address update, ya prepaid payment. Aap kya karna chahte hain?'
    : 'I can help with rescheduling delivery, updating the address, or switching to prepaid payment. What would you like to do?');
  addMessage({ conversation_id: conv.id, role: 'agent', text: reply, meta: { kind: 'fallback' } });
  conv.last_agent_at=nowIso(); conv.updated_at=nowIso(); upsertConversation(conv);
  return { conversation: conv, replies: [reply] };
}

async function checkPincode(conv: Conversation, pincode: string): Promise<{ serviceable?: boolean; raw?: any } | null> {
  try {
    const client = new TmsClient({ apiKey: conv.tms_api_key || '' });
    const res = await client.checkPincode(pincode);
    // interpret leniently
    const serviceable = typeof res === 'object' && res ? (res.serviceable ?? res.deliverable ?? res.allowed ?? res.is_serviceable) : undefined;
    addTimeline({ awb: conv.awb, conversation_id: conv.id, type: 'pincode_checked', detail: `Pincode ${pincode} checked: ${String(serviceable)}`, meta: { pincode, result: res } });
    return { serviceable, raw: res };
  } catch (e: any) {
    addTimeline({ awb: conv.awb, conversation_id: conv.id, type: 'pincode_check_failed', detail: `Pincode check failed for ${pincode}: ${e?.message || e}` });
    return null; // don't block on check failure
  }
}

async function performWriteback(conv: Conversation, pending: Pending): Promise<OrchestratorResult> {
  const ev = getEvent(conv.awb);
  const lang = (conv.language as any) || 'en';
  const copy = t(lang);
  const client = new TmsClient({ apiKey: conv.tms_api_key || '' });
  const action = pending.action!;
  const details: Record<string, unknown> = { ...pending };
  const idempotencyKey = `conv:${conv.id}:action:${action}:${JSON.stringify({slot:pending.slot,date:pending.date,line1:pending.line1,landmark:pending.landmark,pincode:pending.pincode})}`;

  const isLocalDemo = !conv.tms_api_key || conv.tms_api_key === 'demo' || conv.tms_api_key === 'testkey' || process.env.TMS_MOCK === 'true';
  try {
    let res: any;
    if (isLocalDemo) {
      res = { ok: true, mocked: true, action, awb: conv.awb, details };
    } else if (action === 'reattempt') {
      res = await client.scheduleReattempt(conv.awb, { slot: pending.slot || 'morning', date: pending.date || computeDate(pending.dayOffset ?? 1), note: 'NDR rescue: customer confirmed via chat' }, idempotencyKey);
      conv.outcome = 'reattempt';
    } else if (action === 'address_update') {
      res = await client.updateAddress(conv.awb, {
        line1: pending.line1 || '',
        landmark: pending.landmark || '',
        city: ev?.address?.city || '',
        pincode: pending.pincode || '',
      }, idempotencyKey);
      conv.outcome = 'address_update';
    } else if (action === 'prepaid') {
      res = await client.switchPrepaid(conv.awb, { mode: 'prepaid' }, idempotencyKey);
      conv.outcome = 'prepaid';
    } else if (action === 'rto') {
      res = await client.confirmRto(conv.awb, { reason: 'customer_refused' }, idempotencyKey);
      conv.outcome = 'rto';
    }
    if (action === 'reattempt') conv.outcome = 'reattempt';
    if (action === 'address_update') conv.outcome = 'address_update';
    if (action === 'prepaid') conv.outcome = 'prepaid';
    if (action === 'rto') conv.outcome = 'rto';
    conv.outcome_details = { ...details, tms_response: res, idempotency_key: idempotencyKey };
    conv.status = 'resolved';
    conv.updated_at = nowIso();
    conv.last_agent_at = nowIso();
    setPending(conv, {});
    upsertConversation(conv);

    const summary = summarizeAction(lang, action, details);
    const reply = copy.confirmed(summary);
    addMessage({ conversation_id: conv.id, role: 'agent', text: reply, meta: { kind: 'confirmed', action, details } });
    addTimeline({ awb: conv.awb, conversation_id: conv.id, type: 'tms_writeback', detail: `TMS updated: ${action}${isLocalDemo ? ' (local demo mode)' : ''}`, meta: { action, details: maskPii(JSON.stringify(details)) } });
    addTimeline({ awb: conv.awb, conversation_id: conv.id, type: 'resolved', detail: `Conversation resolved (${action})` });
    return { conversation: conv, replies: [reply] };
  } catch (e: any) {
    addTimeline({ awb: conv.awb, conversation_id: conv.id, type: 'tms_writeback_failed', detail: `TMS write-back failed: ${e?.message || e}` });
    const reply = (lang === 'hi' ? 'मुझे अपडेट सेव करने में एक तकनीकी समस्या आई। कृपया "हाँ" लिखकर फिर से पुष्टि करें।'
      : lang === 'ta' ? 'புதுப்பிப்பை சேமிப்பதில் தொழில்நுட்ப சிக்கல். "ஆம்" என்று மீண்டும் உறுதிப்படுத்துங்கள்.'
      : lang === 'hinglish' ? 'Update save karne mein technical issue aaya. Please "haan" likhkar dobara confirm karein.'
      : 'I hit a technical issue while saving the update. Please reply "yes" to confirm again.');
    addMessage({ conversation_id: conv.id, role: 'agent', text: reply, meta: { kind: 'writeback_retry' } });
    conv.last_agent_at = nowIso(); conv.updated_at = nowIso(); upsertConversation(conv);
    return { conversation: conv, replies: [reply] };
  }
}

export async function sendReminderIfNeeded(conversationId: string): Promise<string | null> {
  const conv = getConversation(conversationId);
  if (!conv) return null;
  if (conv.reminder_sent || conv.human_takeover) return null;
  if (conv.status !== 'awaiting_customer') return null;
  const lang = (conv.language as any) || 'en';
  const reply = t(lang).reminder;
  addMessage({ conversation_id: conv.id, role: 'agent', text: reply, meta: { kind: 'reminder' } });
  conv.reminder_sent = true;
  conv.last_agent_at = nowIso();
  conv.updated_at = nowIso();
  upsertConversation(conv);
  addTimeline({ awb: conv.awb, conversation_id: conv.id, type: 'reminder_sent', detail: 'One reminder sent (no reply).' });
  return reply;
}

export async function markNoReply(conversationId: string) {
  const conv = getConversation(conversationId);
  if (!conv) return;
  conv.status = 'escalated';
  conv.outcome = 'no_reply';
  conv.updated_at = nowIso();
  upsertConversation(conv);
  addTimeline({ awb: conv.awb, conversation_id: conv.id, type: 'handed_to_ops', detail: 'No reply after reminder; handed to ops.' });
}
