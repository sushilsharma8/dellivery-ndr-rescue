import { Conversation, ConversationMessage, NdrEvent, TimelineEvent } from './types';
import { get as blobGet, put as blobPut } from '@vercel/blob';
import fs from 'fs';
import path from 'path';

type DB = {
  conversations: Record<string, Conversation>;
  messages: Record<string, ConversationMessage[]>; // by conversation_id
  events: Record<string, NdrEvent>; // by awb
  timeline: TimelineEvent[];
  optedOutPhones: Record<string, boolean>;
  processedIdempotencyKeys: Record<string, string>; // key -> result json
};

const DB_PATH = process.env.DATA_PATH || (process.env.VERCEL ? path.join('/tmp', 'ndr-db.json') : path.join(process.cwd(), 'data', 'db.json'));

function empty(): DB {
  return { conversations: {}, messages: {}, events: {}, timeline: [], optedOutPhones: {}, processedIdempotencyKeys: {} };
}

function normalize(db: any): DB {
  const e = empty();
  if (!db || typeof db !== 'object') return e;
  return { ...e, ...db,
    conversations: db.conversations || {},
    messages: db.messages || {},
    events: db.events || {},
    timeline: Array.isArray(db.timeline) ? db.timeline : [],
    optedOutPhones: db.optedOutPhones || {},
    processedIdempotencyKeys: db.processedIdempotencyKeys || {},
  };
}

function load(): DB {
  try {
    if (fs.existsSync(DB_PATH)) return normalize(JSON.parse(fs.readFileSync(DB_PATH, 'utf-8')));
  } catch {}
  // seed from bundled read-only data on serverless
  try {
    const seed = path.join(process.cwd(), 'data', 'db.json');
    if (seed !== DB_PATH && fs.existsSync(seed)) return normalize(JSON.parse(fs.readFileSync(seed, 'utf-8')));
  } catch {}
  return empty();
}

function save(db: DB) {
  try {
    fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
    fs.writeFileSync(DB_PATH, JSON.stringify(db));
  } catch {}
}

// Global singleton for warm serverless instances
const g = globalThis as unknown as { __ndrdb?: DB };
export function db(): DB {
  if (!g.__ndrdb) g.__ndrdb = load();
  return g.__ndrdb;
}

// On serverless, each invocation may be a different instance. Vercel Blob is the
// shared source of truth: hydrate before handling a request, flush after writes.
const BLOB_KEY = 'ndr/rescue-state.json';
const BLOB_TOKEN = process.env.BLOB_READ_WRITE_TOKEN;
let dirty = false;
export let lastBlobError: string | null = null;

export function persist() {
  if (g.__ndrdb) { save(g.__ndrdb); dirty = true; }
}

export async function hydrate() {
  if (!BLOB_TOKEN) return;
  try {
    const res = await blobGet(BLOB_KEY, { token: BLOB_TOKEN, access: 'private', useCache: false });
    if (res && res.statusCode === 200 && res.stream) {
      const text = await new Response(res.stream).text();
      g.__ndrdb = normalize(JSON.parse(text));
      dirty = false;
      return;
    }
  } catch (e: any) { lastBlobError = `hydrate: ${e?.message || e}`; }
  // No blob yet: publish the seeded/local state so future instances can read it.
  if (g.__ndrdb) await flush();
}

export async function flush() {
  if (!BLOB_TOKEN || !g.__ndrdb || !dirty) return;
  try {
    await blobPut(BLOB_KEY, JSON.stringify(g.__ndrdb), {
      access: 'private', token: BLOB_TOKEN, allowOverwrite: true, contentType: 'application/json', cacheControlMaxAge: 0,
    });
    dirty = false;
  } catch (e: any) { lastBlobError = `flush: ${e?.message || e}`; }
}

export function uid(prefix = 'id'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
}

export function nowIso() { return new Date().toISOString(); }

export function maskPhone(phone?: string | null): string {
  if (!phone) return '';
  const p = String(phone).replace(/\D/g, '');
  if (p.length <= 4) return '****';
  return p.slice(0, 2) + '******' + p.slice(-2);
}

export function maskPii(text: string): string {
  if (!text) return text;
  return text
    .replace(/\b([6-9]\d{9})\b/g, (m) => maskPhone(m))
    .replace(/\b([6-9]\d{2})[\s-]?(\d{3})[\s-]?(\d{4})\b/g, (_m, a, _b, c) => `${a}******${c}`)
    .replace(/\b(\d{1,4}[,\/\s][A-Za-z0-9\s,.-]{5,}?\b\d{6})\b/g, '[ADDRESS_MASKED]');
}

export function addTimeline(ev: Omit<TimelineEvent, 'id' | 'at'> & { at?: string }) {
  const d = db();
  const t: TimelineEvent = { id: uid('tl'), at: ev.at || nowIso(), ...ev };
  d.timeline.push(t);
  persist();
  return t;
}

export function getConversation(id: string): Conversation | undefined { return db().conversations[id]; }
export function safeConversation(c: Conversation) { const { tms_api_key, ...rest } = c as any; return rest; }
export function getConversationByAwb(awb: string): Conversation | undefined {
  return Object.values(db().conversations).find(c => c.awb === awb);
}
export function upsertConversation(c: Conversation) { db().conversations[c.id] = c; persist(); return c; }
export function listConversations(): Conversation[] {
  return Object.values(db().conversations).sort((a,b)=> (b.updated_at||'').localeCompare(a.updated_at||''));
}
export function getMessages(conversationId: string): ConversationMessage[] { return db().messages[conversationId] || []; }
export function addMessage(m: Omit<ConversationMessage, 'id' | 'at'> & { at?: string }): ConversationMessage {
  const d = db();
  const msg: ConversationMessage = { id: uid('msg'), at: m.at || nowIso(), ...m };
  if (!d.messages[m.conversation_id]) d.messages[m.conversation_id] = [];
  d.messages[m.conversation_id].push(msg);
  persist();
  return msg;
}
export function setEvent(awb: string, ev: NdrEvent) { db().events[awb] = ev; persist(); }
export function getEvent(awb: string): NdrEvent | undefined { return db().events[awb]; }
export function isOptedOut(phone: string): boolean { return !!db().optedOutPhones[phone]; }
export function setOptedOut(phone: string) { db().optedOutPhones[phone] = true; persist(); }
export function getIdempotency(key: string): string | undefined { return db().processedIdempotencyKeys[key]; }
export function setIdempotency(key: string, value: string) { db().processedIdempotencyKeys[key] = value; persist(); }
