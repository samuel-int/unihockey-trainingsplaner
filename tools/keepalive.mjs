// Keep-alive für das Supabase-Projekt (Free-Plan pausiert nach einer Woche ohne Aktivität).
// Ruft die öffentliche, rein lesende Funktion club_get() mit dem öffentlichen Schlüssel aus app/sync-config.js auf.
// Aufruf: node tools/keepalive.mjs   (Exitcode 0 = Projekt hat geantwortet)
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../app/sync-config.js', import.meta.url), 'utf8');
const url = /url:\s*'([^']+)'/.exec(src)?.[1];
const key = /key:\s*'([^']+)'/.exec(src)?.[1];
if (!url || !key) { console.error('url/key in app/sync-config.js nicht gefunden'); process.exit(2); }

const res = await fetch(`${url}/rest/v1/rpc/club_get`, {
  method: 'POST',
  headers: { apikey: key, 'Content-Type': 'application/json' },
  body: '{}',
  signal: AbortSignal.timeout(20000),
}).catch(e => { console.error('Keine Antwort:', e.message); process.exit(1); });

console.log(`${new Date().toISOString()} club_get -> HTTP ${res.status}`);
process.exit(res.ok ? 0 : 1);
