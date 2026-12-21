import fs from 'fs';
import path from 'path';
import { NdrEvent } from './types';

let cache: Map<string, NdrEvent> | null = null;

export function getLocalNdrByAwb(awb: string): NdrEvent | null {
  if (!cache) {
    cache = new Map();
    try {
      const p = path.join(process.cwd(), 'pilot-pack', 'ndr_events.jsonl');
      if (fs.existsSync(p)) {
        const lines = fs.readFileSync(p, 'utf-8').split('\n').filter(Boolean);
        for (const line of lines) {
          try {
            const ev = JSON.parse(line) as NdrEvent;
            if (ev.awb) cache.set(ev.awb, ev);
          } catch {}
        }
      }
    } catch {}
  }
  return cache.get(awb) || null;
}
