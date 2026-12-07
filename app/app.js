'use strict';
/* Unihockey Trainingsplaner – offline-fähige Web-App ohne Login. Daten liegen lokal im Browser (localStorage). */
const R = window.RTP, G = window.GOALIE, UTPX = (window.UTP || {}).ex || {};
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const norm = s => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const stageById = id => R.stages.find(s => s.id === id);
const nl2br = s => esc(s).replace(/\n/g, '<br>');

// ---------- Speicher ----------
const KEY = 'unihockey-planer.v1';
const EMPTY = () => ({ v: 1, trainings: [], custom: [], notes: {}, season: {}, stage: 'D', teams: [], seasons: {} });
let DB = EMPTY();
// Sicherung beim Laden: Ist der gespeicherte Stand nicht lesbar, wird er zuerst unverändert unter KEY + '.defekt-<Zeit>' kopiert (LOADFAIL = dieser Schlüssel),
// erst danach darf die App neu speichern. Klappt die Kopie nicht (LOADFAIL = '!'), speichert die App gar nicht, damit nichts überschrieben wird (Zugänge!).
let LOADFAIL = '';
try {
  const raw = localStorage.getItem(KEY);
  if (raw) { const o = JSON.parse(raw); if (!o || typeof o !== 'object' || Array.isArray(o)) throw new Error('kein Objekt'); DB = Object.assign(EMPTY(), o); }
} catch (e) {
  DB = EMPTY();
  try { const raw = localStorage.getItem(KEY); if (raw) { const bk = KEY + '.defekt-' + Date.now(); localStorage.setItem(bk, raw); LOADFAIL = bk; } } catch (e2) { LOADFAIL = '!'; }
}
// Abgleich «Mannschaftsraum»: Konfiguration aus sync-config.js. Entwickler-Schalter: nur auf localhost/127.0.0.1 mit ?sync=dev (gilt für die Sitzung) wird der lokale Test-Server benutzt.
const SYNCCFG = (() => {
  let c = window.SYNC || {};
  try {
    if (['localhost', '127.0.0.1'].includes(location.hostname)) {
      if (/[?&]sync=dev(&|$)/.test(location.search)) sessionStorage.setItem('unihockey-sync-dev', '1');
      if (sessionStorage.getItem('unihockey-sync-dev') === '1') c = { url: 'http://localhost:5180', key: 'dev-key' };
    }
  } catch (e) { /* ohne sessionStorage: Konfiguration aus sync-config.js */ }
  return { url: String(c.url || '').trim().replace(/\/+$/, ''), key: String(c.key || '').trim() };
})();
const SYNC_ON = !!(SYNCCFG.url && SYNCCFG.key && window.crypto && crypto.subtle);
const SP = { chain: Promise.resolve(), pend: new Map(), st: {}, t: null };   // Abgleich: Reihenfolge der Vorgänge, wartende, Status je Mannschaft, Timer
let saveT;
let wiped = false;   // nach «Alle Daten löschen»: ein leerer Stand wird nicht mehr zurückgeschrieben (auch nicht beim Verlassen der Seite)
const dbEmpty = () => !DB.trainings.length && !DB.teams.length && !DB.custom.length && !Object.keys(DB.notes || {}).length && !Object.keys(DB.spaces || {}).length && !Object.keys(DB.seasons || {}).length;
const flush = () => { if (LOADFAIL === '!' || (wiped && dbEmpty())) return; wiped = false; try { localStorage.setItem(KEY, JSON.stringify(DB)); } catch (e) { toast('Speichern fehlgeschlagen'); } };
const save = () => { clearTimeout(saveT); saveT = setTimeout(flush, 200); spDirty(); };
addEventListener('pagehide', flush);

const S = { open: new Set(), pick: null, seed: { team: '', date: '' }, flow: null, done: null, lib: { q: '', kind: '', stage: '', sp: '', limit: 60 }, run: null, form: null, expl: new Set(), tsec: new Set() };

// ---------- Typen & Farben ----------
const TYPES = {
  warmup: ['Warm-up / Vielseitigkeit', '#2e9e6b', 10], athletik: ['Athletik', '#8e5bd0', 10], skills: ['Skills / Einschiessen', '#0a8fa8', 10],
  gp: ['Good Practice', '#0a5fb4', 15], spiel: ['Spiel', '#d1495b', 20], goalie: ['Goalie-Übung', '#d9730d', 10], cooldown: ['Cool-Down / Ausklang', '#3f8f8f', 5], sonst: ['Sonstiges', '#6b7785', 10],
};
const slotType = l => /Athletik/.test(l) ? 'athletik' : /Warm-up|Vielseitigkeit/.test(l) ? 'warmup' : /Skills|Einschiessen/.test(l) ? 'skills' : /Good Practice/.test(l) ? 'gp' : /Spiel/.test(l) ? 'spiel' : 'sonst';
const EFC = [[/offensive 1/, '#e0a100'], [/aufbau/, '#2e9e6b'], [/torchance/, '#d1495b'], [/defensive 1/, '#0a5fb4'], [/raume/, '#5b4bc4'], [/ballgewinn/, '#0a8fa8'], [/ballverlust/, '#c2571a']];
const efColor = ef => (EFC.find(([re]) => re.test(norm(ef))) || [0, '#6b7785'])[1];

// ---------- Datum ----------
const WD = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
const WDL = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const pd = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const monday = d => addDays(d, -((d.getDay() + 6) % 7));
const dm = d => `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.`;
const fmtDate = s => { if (!s) return ''; const d = pd(s); return `${WD[d.getDay()]}, ${dm(d)}${d.getFullYear()}`; };

// ---------- Mannschaften ----------
// DB.teams: [{ id, name, stage, color, ort, sessions:[{ id, wd:0-6, time:'HH:MM', min, ort }], days:[0-6], time:'HH:MM', min }]. Trainings behalten den Text t.team (Name) und bekommen zusätzlich t.teamId.
// sessions = die Trainingseinheiten der Woche (jede mit eigenem Wochentag, Start, Dauer, Ort; mehrere am selben Tag möglich); leeres time/min/ort = Vorgabe der Mannschaft/Stufe.
// days/time/min bleiben als Spiegel der Einheiten erhalten (ältere Geräte/Exporte kennen nur sie); fehlen sessions (altes Format), werden sie aus days/time/min/ort abgeleitet.
// DB.seasons[teamId]: Saison-Konfiguration pro Mannschaft (Trainingstage kommen aus den Einheiten der Mannschaft; s.days spiegelt sie); DB.season bleibt die Konfiguration ohne Mannschaft (und die frühere Konfiguration).
const TEAM_COLORS = ['#0a5fb4', '#d1495b', '#2e9e6b', '#e0a100', '#8e5bd0', '#0a8fa8', '#c2571a', '#6b7785'];
const teamById = id => id ? DB.teams.find(x => x.id === id) || null : null;
const teamByName = n => { n = String(n || '').trim().toLowerCase(); return n ? DB.teams.find(x => x.name.trim().toLowerCase() === n) || null : null; };
const teamOf = t => teamById(t.teamId) || teamByName(t.team);
const setTeam = (t, tm) => { t.teamId = tm ? tm.id : ''; t.team = tm ? tm.name : ''; };
const wdOrd = d => (d + 6) % 7;   // Montag zuerst
const legacySessions = (tm, days, time) => (Array.isArray(days) ? days : Array.isArray(tm.days) ? tm.days : [2, 4]).map(wd => ({ id: 'l' + wd, wd: +wd, time: time ?? tm.time ?? '', min: +tm.min || 0, ort: '' }));
// Einheiten der Mannschaft, sortiert (Wochentag ab Montag, dann Startzeit); mit Ort-Rückfall auf die Mannschaft (eff = true)
function teamSessions(tm, eff) {
  const l = (Array.isArray(tm.sessions) ? tm.sessions : legacySessions(tm)).map((s, i) => ({ id: s.id || 'x' + i, wd: +s.wd, time: s.time || '', min: +s.min || 0, ort: String(s.ort || '').trim() })).filter(s => s.wd >= 0 && s.wd <= 6);
  if (eff) l.forEach(s => s.ort = s.ort || tm.ort || '');
  return l.sort((a, b) => wdOrd(a.wd) - wdOrd(b.wd) || a.time.localeCompare(b.time));
}
const sessSummary = (tm, s) => `${WD[s.wd]}${s.time ? ' ' + s.time : ''}${s.min ? ' · ' + s.min + '′' : ''}${(s.ort || tm.ort) ? ' · ' + (s.ort || tm.ort) : ''}`;
function mirrorLegacy(tm) {   // alte Felder (days/time/min) passend zu den Einheiten halten
  const ss = teamSessions(tm); tm.days = [...new Set(ss.map(s => s.wd))]; tm.time = (ss.find(s => s.time) || {}).time || ''; tm.min = (ss.find(s => s.min) || {}).min || 0;
}
// Vorgaben ohne Datum: nur was für alle Einheiten gleich ist (so verhielt sich die einzelne Mannschafts-Startzeit früher)
function teamDefaults(tm) {
  const ss = teamSessions(tm, true), same = k => ss.length && ss.every(s => s[k] === ss[0][k]) ? ss[0][k] : '';
  return { time: ss.length ? same('time') : tm.time || '', ort: same('ort') || tm.ort || '' };
}
// Die Einheit der Mannschaft für ein Datum: passender Wochentag; bei mehreren am selben Tag die erste noch nicht belegte
function matchDay(ts, sess) {   // ts: Trainings der Mannschaft an einem Tag, sess: Einheiten dieses Tages -> { hit: [Training|null je Einheit], extra: übrige Trainings }
  const left = [...ts].sort((a, b) => (a.start || '').localeCompare(b.start || '')), hit = sess.map(() => null);
  sess.forEach((s, i) => { if (!s.time) return; const j = left.findIndex(t => t.start === s.time); if (j >= 0) hit[i] = left.splice(j, 1)[0]; });
  sess.forEach((s, i) => { if (!hit[i] && left.length) hit[i] = left.shift(); });
  return { hit, extra: left };
}
function pickSession(tm, date, self) {
  const wd = pd(date).getDay(), ss = teamSessions(tm, true).filter(s => s.wd === wd); if (!ss.length) return null; if (ss.length === 1) return ss[0];
  const byTime = self && self.start && ss.find(s => s.time === self.start); if (byTime) return byTime;
  const m = matchDay(teamTrainings(tm).filter(t => t.date === date && t !== self && !isMatch(t)), ss), i = m.hit.findIndex(h => !h);
  return ss[i >= 0 ? i : 0];
}
// Mannschaft auf ein Training anwenden: Ort/Start (nur wenn leer) von der Einheit des Datums (oder gegebenen Einheit), sonst von den gemeinsamen Vorgaben; neu = auch die Dauer (t.min) der Einheit
function applyTeam(t, tm, sess, fresh) {
  setTeam(t, tm);
  const s = sess || (t.date ? pickSession(tm, t.date, t) : null), d = teamDefaults(tm), ort = s ? s.ort || tm.ort : d.ort, time = s ? s.time : d.time;
  if (ort && !t.ort) t.ort = ort; if (time && !t.start) t.start = time;
  if (fresh && s && s.min) t.min = s.min;
}
const mkTeam = (name, stage) => { const tm = { id: uid(), name, stage: stage || DB.stage, color: TEAM_COLORS[DB.teams.length % TEAM_COLORS.length], ort: '', days: [2, 4], time: '', min: 0 }; tm.sessions = teamSessions(tm); DB.teams.push(tm); return tm; };
const teamTrainings = tm => DB.trainings.filter(t => { const x = teamOf(t); return x && x.id === tm.id; });

// Spielerliste (optional, Datensparsamkeit: nur diese Felder): tm.players = [{ id, name (ein freies Feld, z. B. «Daniel M.» oder «Anna Muster»; alte Daten mit first/last werden in name überführt), rn (Rückennummer), role: 'T' Teilnehmer/in | 'L' Leiter/in }]. Keine J+S-Personennummer (bewusst): der AWK-Export enthält den Namen genau wie erfasst, den man in Excel ersetzt; der Name muss pro Mannschaft eindeutig sein (nameKey).
// Anwesenheit am Training: t.att = { <playerId>: 1 }, t.jsType = 'Training' | 'Wettkampf' | 'Trainingstag' (fehlt = Training). Beides bleibt auf dem Gerät: slim() entfernt t.att beim Teilen, teamMeta() lässt players weg.
const playersOf = tm => Array.isArray(tm && tm.players) ? tm.players : [];
const plName = p => String(p.name != null ? p.name : [p.first, p.last].filter(Boolean).join(' ')).replace(/\s+/g, ' ').trim();   // ein Namensfeld; alte Spieler (first/last) werden hier und in cleanPlayer zusammengesetzt
const pName = p => plName(p) || 'Ohne Namen';
const nameKey = p => plName(p).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();   // Vergleich ohne Gross/Klein, Akzente, doppelte Leerzeichen
const dupKeys = tm => { const c = {}; playersOf(tm).forEach(p => { const k = nameKey(p); if (k) c[k] = (c[k] || 0) + 1; }); return c; };
const DUP_HINT = 'Gibt es schon – ergänze z. B. einen zweiten Buchstaben im Namen (Daniel M. / Daniel Mü.).';
const cleanPlayer = p => ({ id: String(p.id || uid()), name: plName(p).slice(0, 80), rn: String(p.rn ?? '').replace(/\s/g, '').slice(0, 3), role: p.role === 'L' ? 'L' : 'T', ...(+p.u > 0 ? { u: +p.u } : {}) });
const JS_TYPES = ['Training', 'Wettkampf', 'Trainingstag'];
const isMatch = t => !!t && t.kind === 'match';   // Wettkampf statt Training (Abschnitt «Wettkämpfe»)
const jsTypeOf = t => isMatch(t) ? 'Wettkampf' : JS_TYPES.includes(t.jsType) ? t.jsType : 'Training';
const attOf = t => t.att && typeof t.att === 'object' ? t.att : {};
const attCount = (t, tm) => playersOf(tm).filter(p => attOf(t)[p.id]).length;
const teamMeta = (tm, withPlayers) => { const c = JSON.parse(JSON.stringify(tm)); if (!withPlayers) delete c.players; else if (Array.isArray(c.players)) c.players.forEach(p => { if (p) delete p.jsnr; }); return c; };
function mergePlayers(tm, list) {   // Spielerliste per Spieler-id zusammenführen
  tm.players = playersOf(tm);
  for (const p0 of list) { if (!p0) continue; const p = cleanPlayer(p0); if (!p.name) continue; const i = tm.players.findIndex(x => x.id === p.id); if (i >= 0) tm.players[i] = p; else tm.players.push(p); }
}
// Mehrfacheingabe: eine Person pro Zeile = ein Name (frei, Komma wird nicht umgedreht), eine Zahl (5–12 Ziffern, frühere J+S-Nummer) am Zeilenende wird abgeschnitten und nicht gespeichert (cut)
function parsePlayers(text) {
  return String(text || '').split(/\r?\n/).map(l => l.replace(/\t/g, ' ').replace(/;/g, ',').trim()).filter(Boolean).map(l => {
    let cut = false; const m = l.match(/^(.*?)[\s,]+(\d{5,12})$/); if (m) { l = m[1]; cut = true; }
    l = l.replace(/[,\s]+$/, '').replace(/\s+/g, ' ').trim();
    return { name: l.slice(0, 80), cut };
  }).filter(p => p.name);
}
function migrate() {
  if (!Array.isArray(DB.teams)) DB.teams = []; if (!DB.seasons || typeof DB.seasons !== 'object') DB.seasons = {};
  let ch = false;
  if (!DB.teamsInit) {   // einmalig: aus vorhandenen Team-Namen (Trainings, Saison) Mannschaften anlegen
    DB.teamsInit = true; ch = true;
    const names = [...DB.trainings.map(t => t.team), DB.season && DB.season.team].map(x => String(x || '').trim()).filter(Boolean);
    for (const n of names) if (!teamByName(n)) {
      const ts = DB.trainings.filter(t => String(t.team || '').trim().toLowerCase() === n.toLowerCase()), cnt = {};
      ts.forEach(t => cnt[t.stage] = (cnt[t.stage] || 0) + 1);
      const tm = mkTeam(n, Object.keys(cnt).sort((a, b) => cnt[b] - cnt[a])[0] || (DB.season && DB.season.stage) || DB.stage), o = ts.find(t => t.ort), g = ts.find(t => t.start);
      if (o) tm.ort = o.ort; if (g) tm.time = g.start;
      if (DB.season && String(DB.season.team || '').trim().toLowerCase() === n.toLowerCase()) { tm.days = [...(DB.season.days || [2, 4])]; tm.time = DB.season.time || tm.time; DB.seasons[tm.id] = JSON.parse(JSON.stringify(DB.season)); delete DB.seasons[tm.id].team; }
      delete tm.sessions;   // wird unten aus days/time abgeleitet
    }
  }
  for (const t of DB.trainings) if (t.team && !t.teamId) { const tm = teamByName(t.team); if (tm) { t.teamId = tm.id; ch = true; } }
  for (const tm of DB.teams) if (!Array.isArray(tm.sessions)) {   // Trainingseinheiten pro Wochentag: aus days/time/min (und den Tagen der Saison-Konfiguration, die bisher die Planung bestimmte) ableiten; alte Felder bleiben
    const sc = DB.seasons[tm.id];
    tm.sessions = legacySessions(tm, sc && Array.isArray(sc.days) ? sc.days : tm.days, sc && sc.time ? sc.time : tm.time); ch = true;
  }
  for (const tm of DB.teams) if (Array.isArray(tm.players)) for (const p of tm.players) if (p && 'jsnr' in p) { delete p.jsnr; ch = true; }   // J+S-Nummern werden nicht mehr gespeichert
  for (const tm of DB.teams) if (Array.isArray(tm.players)) tm.players.forEach((p, i) => { if (p && ('first' in p || 'last' in p || typeof p.name !== 'string')) { tm.players[i] = cleanPlayer(p); ch = true; } });   // alte Spieler: name = Vorname + Name, first/last entfernt (gleiche id)
  if (ch) flush();
}
function applyFlow(t) {   // Mannschaft/Datum aus dem Neu-Ablauf auf ein frisch erstelltes Training übertragen
  const f = { ...S.seed, ...(S.flow || {}) }, tm = teamById(f.team);
  if (f.date && !t.date) t.date = f.date; if (tm) applyTeam(t, tm, null, true);
  S.seed = { team: '', date: '' }; save(); return tm;
}
function resolveTeam(t, meta) {   // Import: Mannschaft des Trainings auf dem Gerät finden oder neu anlegen
  const nm = String(t.team || (meta[t.teamId] || {}).name || '').trim();
  let tm = teamById(t.teamId) || teamByName(nm);
  if (!tm && nm) { const m = meta[t.teamId] || {}; tm = mkTeam(nm, m.stage || t.stage); if (m.color) tm.color = m.color; if (m.ort) tm.ort = m.ort; if (m.time) tm.time = m.time; if (Array.isArray(m.days)) tm.days = m.days; if (m.min) tm.min = +m.min || 0; tm.sessions = Array.isArray(m.sessions) ? m.sessions : legacySessions(tm); if (m.id && !teamById(m.id)) tm.id = m.id; }
  setTeam(t, tm); return tm;
}
// Schwerpunkte/Erscheinungsformen einheitlich: alte Schreibweisen (RTP.spAlias / RTP.efAlias, erzeugt von tools/build-rtp.js) in gespeicherten Trainings und eigenen Übungen auf die einheitlichen Namen umstellen.
// Läuft beim Start, nach Import und nach dem Abgleich im Mannschaftsraum; ändert t.updated nicht (reine Schreibweise, kein Inhalt).
const aliasMap = o => { const m = new Map(); for (const [k, v] of Object.entries(o || {})) m.set(norm(k), v); return m; };
const SPA = aliasMap(R.spAlias), EFA = aliasMap(R.efAlias);
const spName = x => typeof x === 'string' ? SPA.get(norm(x)) || x : x;
const efName = x => typeof x === 'string' ? EFA.get(norm(x)) || x : x;
function normSp() {
  let ch = false; const set = (o, k, v) => { if (o[k] !== v) { o[k] = v; ch = true; } };
  const list = (o, k, fn) => { if (Array.isArray(o[k])) { const n = [...new Set(o[k].map(fn))]; if (n.length !== o[k].length || n.some((x, i) => x !== o[k][i])) { o[k] = n; ch = true; } } };
  for (const t of DB.trainings) {
    if (t.sp) set(t, 'sp', spName(t.sp)); if (t.ef) set(t, 'ef', efName(t.ef));
    if (typeof t.sec === 'string' && t.sec) { const i = t.sec.indexOf(': '), head = i > 0 ? t.sec.slice(0, i) : t.sec, rest = i > 0 ? t.sec.slice(i) : ''; set(t, 'sec', (spName(head) !== head ? spName(head) : efName(head)) + rest); }
  }
  for (const c of DB.custom) { list(c, 'sps', spName); list(c, 'efs', efName); }
  return ch;
}
if (normSp()) flush();
migrate();

// ---------- Bibliothek (aus RTP + Goalie + eigene Übungen) ----------
let LIB = null;
function lib() {
  if (LIB) return LIB;
  const m = new Map();
  const add = (name, kind, st, b, sp, ef, w) => {
    const k = norm(name); if (!k) return null;
    let e = m.get(k);
    if (!e) m.set(k, e = { key: k, name, kind, src: 'rtp', stages: new Set(), sps: new Set(), efs: new Set(), uses: new Set() });
    e.stages.add(st.id); if (sp) e.sps.add(sp); if (ef) e.efs.add(ef);
    if (b) e.uses.add(`${st.id}|${b.nr}|${w || ''}`);
    return e;
  };
  for (const st of R.stages) for (const b of st.blocks) {
    for (const w of b.weeks) for (const t of w.trainings) for (const s of st.slots) {
      if (!t[s.key] || s.label === 'Athletik') continue;   // D-Jun.: Spalte "Athletik" enthält nur den Entwicklungsfaktor
      add(t[s.key], slotType(s.label), st, b, b.main.sp, b.main.ef, w.w);
    }
    for (const p of [b.main, b.sec]) if (p) for (const n of p.gp || []) add(n, 'gp', st, b, p.sp, p.ef);
    if (b.athletik) for (const se of b.athletik.sessions) for (const it of se.items) {
      if (!it.form) continue;
      const e = add(it.form, 'athletik', st, b); if (!e) continue;
      e.faktoren = e.faktoren || new Set(); e.faktoren.add(se.faktor);
      e.params = e.params || []; if (e.params.length < 6 && !e.params.some(p => p.st === st.id && p.whg === it.whg)) e.params.push({ st: st.id, ...it, faktor: se.faktor, ziel: athZiel(b, se.faktor) });
    }
  }
  G.exercises.forEach(x => m.set('g:' + norm(x.name), { ...x, key: 'g:' + norm(x.name), kind: 'goalie', src: 'goalie', stages: new Set(x.stages), sps: new Set([G.cats[x.cat]]), efs: new Set(), uses: new Set() }));
  DB.custom.forEach(x => m.set('c:' + x.id, { ...x, key: 'c:' + x.id, src: 'custom', stages: new Set(strArr(x.stages)), sps: new Set(strArr(x.sps)), efs: new Set(strArr(x.efs)), uses: new Set() }));
  return LIB = [...m.values()].sort((a, b) => a.name.localeCompare(b.name, 'de'));
}
// Erscheinungsformen (EF) und Schwerpunkte (SP) für eigene Übungen, ausgewählt aus dem RTP. Anders geschriebene EF der Blöcke (Tippfehler, «Klare Torchancen» …) werden über die Muster EFC der Standardliste R.efs.teta zugeordnet.
const strArr = v => Array.isArray(v) ? v.filter(x => typeof x === 'string' && x) : [];
const efCanon = ef => { if (!ef) return ''; const i = EFC.findIndex(([re]) => re.test(norm(ef))); return i >= 0 && R.efs.teta[i] ? R.efs.teta[i] : ef; };
const deSort = (a, b) => a.localeCompare(b, 'de');
function rtpSps(stages, efs) {   // Schwerpunkte der RTP-Blöcke (Haupt- und Nebenschwerpunkt) zu den gewählten Stufen und Erscheinungsformen
  const out = new Set(); if (stages.length && efs.length) for (const st of R.stages) if (stages.includes(st.id)) for (const b of st.blocks) for (const p of [b.main, b.sec]) if (p && p.sp && efs.includes(efCanon(p.ef))) out.add(p.sp);
  return [...out].sort(deSort);
}
const allSps = () => [...new Set(R.stages.flatMap(st => st.blocks.flatMap(b => [b.main, b.sec].filter(p => p && p.sp).map(p => p.sp))))].sort(deSort);
const libGet = key => lib().find(e => e.key === key);
const goalieEx = name => lib().find(e => e.kind === 'goalie' && e.name === name);
// Link zur Übung im UTP und deren Text (UTPX = app/data-utp.js, von tools/build-utp.js; Texte © swiss unihockey, Verwendung mit Einverständnis, nicht-kommerziell). Pro Stufe zuerst die Stufen-Adresse, sonst die allgemeine.
// Tolerant: Gross/klein, Bindestriche und Klammerzusätze («Squat (ohne oder leichtes Gewicht)») spielen keine Rolle; zuletzt wird nach dem Titel der UTP-Übung gesucht.
const normT = s => norm(String(s || '').replace(/\([^)]*\)/g, ' '));
let UIDX = null;
function utpIdx() {
  if (UIDX) return UIDX; UIDX = new Map(); const byId = new Map();
  for (const rel of Object.values(R.links || {})) byId.set(rel.split('?')[0], rel);
  for (const [id, ex] of Object.entries(UTPX)) { const rel = byId.get(id), k = normT(ex.t); if (rel && k && !UIDX.has(k)) UIDX.set(k, rel); }
  return UIDX;
}
function utpRel(name, stage) {
  const k = norm(name || ''); if (!k) return ''; const by = (R.linksBy || {})[stage] || {}, all = R.links || {};
  if (by[k] || all[k]) return by[k] || all[k];
  const t = normT(name); return by[t] || all[t] || utpIdx().get(t) || '';
}
function utpUrl(name, stage) { const rel = utpRel(name, stage); return rel ? (R.utpBase || 'https://utp.swissunihockey.ch/guest/exercises/') + rel : ''; }
const utpEx = (name, stage) => UTPX[utpRel(name, stage).split('?')[0]] || null;
const utpBtn = (url, cls = '') => `<a class="btn pri utp ${cls}" href="${esc(url)}" target="_blank" rel="noopener noreferrer">Erklärung im UTP ↗</a>`;
// Text einer UTP-Übung: Überschriften, Absätze, Listen (immer über esc, nie rohes HTML)
function utpText(t) {
  let out = '', ul = false;
  for (const ln of String(t).split('\n')) {
    const b = /^\s*(•|\d+\.)\s?(.*)$/.exec(ln), ind = /^\s{2,}/.test(ln);
    if (b) { if (!ul) { out += '<ul>'; ul = true; } out += `<li${ind ? ' class="sub"' : ''}>${esc(b[2])}</li>`; } else { if (ul) { out += '</ul>'; ul = false; } if (ln.trim()) out += `<p>${esc(ln.trim())}</p>`; }
  }
  return out + (ul ? '</ul>' : '');
}
function exBody(ex) {
  const meta = [ex.tg && ex.tg.tt && ex.tg.tt.join(' · '), ex.d && ex.d + ' Min.'].filter(Boolean).join(' · ');
  return (meta ? `<p class="small muted nomargin">${esc(meta)}</p>` : '') + ex.s.map(([h, l, t]) => (h ? `<div class="${l >= 2 ? 'exh2' : 'exh'}">${esc(h)}</div>` : '') + utpText(t)).join('');
}
const exLinks = (url, ex) => `<p class="small nomargin">${ex && ex.v && /^https:\/\//.test(ex.v) ? `<a class="utp" href="${esc(ex.v)}" target="_blank" rel="noopener noreferrer">Video ansehen ↗</a> · ` : ''}<a class="utp" href="${esc(url)}" target="_blank" rel="noopener noreferrer">Im UTP öffnen ↗</a> <span class="muted">(Skizze, Video)</span></p>`;
// Aufklappbare Erklärung; ohne Text im Datenbestand nur der Link
function explain(url, ex, key) {
  if (!url) return '';
  if (!ex) return `<p>${utpBtn(url)}</p>`;
  return `<details class="expl" data-k="${esc(key)}" ${S.expl.has(key) ? 'open' : ''}><summary>Erklärung <span class="small muted">(Beschreibung, Keypoints, Variationen)</span></summary><div class="exb">${exBody(ex)}</div>${exLinks(url, ex)}<p class="small muted nomargin">Quelle: swiss unihockey, Unihockey-Trainingsplaner</p></details>`;
}
const itemEx = (it, t) => { const e = it.lib && libGet(it.lib); return utpEx(e && e.src === 'rtp' ? e.name : it.name, t.stage); };
const itemUtp = (it, t) => { const e = it.lib && libGet(it.lib); return utpUrl(e && e.src === 'rtp' ? e.name : it.name, t.stage); };
const libStage = e => S.lib.stage && e.stages.has(S.lib.stage) ? S.lib.stage : e.stages.has(DB.stage) ? DB.stage : [...e.stages][0];
const note = key => DB.notes[key] || {};

function goalieFocus(type, sp, ef, stage) {
  if ((stage === 'F' || stage === 'E') && type === 'spiel') return 'Goalie-Rotation: nach jedem Tor oder alle 2 Minuten wechseln – alle dürfen ins Tor.';
  if (type === 'warmup' || type === 'athletik' || type === 'spiel') return G.slotFocus[type];
  const s = `${sp || ''} ${ef || ''}`.toLowerCase();
  return (G.focus.find(f => new RegExp(f.m).test(s)) || { t: G.slotFocus.gp }).t;
}
const athLine = it => `• ${it.form || 'Übung'}: ${[it.whg, it.serien && it.serien + ' Serien', it.gewicht, it.rhythmus].filter(Boolean).join(', ')}${it.keypoints ? ' — ' + it.keypoints : ''}`;
function athSession(b, n, faktor) {
  const ss = (b.athletik || {}).sessions || []; if (!ss.length) return null;
  return ss.find(s => s.nums.includes(n) && (!faktor || s.faktor === faktor)) || ss.find(s => s.nums.includes(n)) || ss.find(s => s.faktor === faktor) || ss[(n - 1) % ss.length];
}

// Athletik als einzelne Übungen: pro Übung der RTP-Session ein eigener Block mit den RTP-Angaben in it.ath = { whg, serien, gewicht, rhythmus, keypoints, faktor, ziel } (alles optional).
// Die Dauer des Athletik-Slots wird auf die Übungen verteilt (ganze Minuten, Summe = Dauer). Alte Trainings mit dem Sammelblock «Athletik: Kraft» (Text in it.desc) bleiben unverändert.
const athPlay = x => /spielerische/i.test((x && x.whg) || '');   // «5 min. spielerische Anwendung» statt Wiederholungen
function athData(x, faktor, ziel) {
  const a = athPlay(x) ? { whg: 'spielerische Anwendung' } : { whg: x.whg, serien: x.serien, gewicht: x.gewicht, rhythmus: x.rhythmus };
  a.keypoints = x.keypoints; a.faktor = faktor || x.faktor; a.ziel = ziel || x.ziel;
  for (const k of Object.keys(a)) if (!a[k]) delete a[k];
  return a;
}
const athZiel = (b, faktor) => { const z = (b.athletik || {}).ziele || []; return (z.find(x => x.faktor && x.faktor === faktor) || z.find(x => !x.faktor) || z[0] || {}).text || ''; };
function athMins(list, total) {   // spielerische Anwendungen behalten ihre eigene Minutenangabe, den Rest teilen sich die übrigen Übungen
  const fixed = list.map(x => athPlay(x) ? +((/(\d+)\s*min/i.exec(x.whg) || [])[1]) || 0 : 0), nFree = fixed.filter(f => !f).length, rest = Math.max(0, total - fixed.reduce((a, f) => a + f, 0));
  let extra = nFree ? rest % nFree : 0; const base = nFree ? Math.floor(rest / nFree) : 0;
  return list.map((_, i) => fixed[i] || base + (extra-- > 0 ? 1 : 0));
}
function athBlocks(b, n, faktor, total, skipPlay) {   // skipPlay: bei Stufen mit eigenem Slot «Athletik Spiel» ist die spielerische Anwendung schon ein eigener Block
  const se = athSession(b, n, faktor), list = se ? se.items.filter(x => x.form && !(skipPlay && athPlay(x))) : []; if (!list.length) return [];
  const mins = athMins(list, total), ziel = athZiel(b, se.faktor);
  return list.map((x, i) => mkItem('athletik', x.form, mins[i], { ath: athData(x, se.faktor, ziel) }));
}
function athHtml(a) {   // RTP-Angaben als kleine Tabelle
  if (!a || typeof a !== 'object') return '';
  const play = /spielerische/i.test(a.whg || ''), rows = [[play ? 'Form' : 'Wiederholungen', a.whg], ['Serien', a.serien], ['Gewicht', a.gewicht], ['Rhythmus', a.rhythmus], ['Keypoints', a.keypoints], ['Entwicklungsfaktor', a.faktor]].filter(r => r[1]);
  if (!rows.length && !a.ziel) return '';
  return `<div class="athbox"><table class="ath"><tbody>${rows.map(([k, v]) => `<tr><th>${k}</th><td>${esc(v)}</td></tr>`).join('')}</tbody></table>${a.ziel ? `<p class="small nomargin"><b>Athletik-Ziel:</b> ${esc(a.ziel)}</p>` : ''}</div>`;
}

// ---------- Swiss Way Warm-up (Poster swiss unihockey, Daten in data-swissway.js) ----------
// Die Beschreibung des Blocks «Swiss Way Warm-up» nennt, welche Übungen heute dran sind. Die Auswahl hängt nur von einer Zahl (Seed) und vom Tag ab (reine Funktion):
// aufeinanderfolgende Trainings bekommen verschiedene Auswahlen, dasselbe Training immer dieselbe. it.sw = { s: Seed } merkt, dass die Beschreibung erzeugt wurde (und mit welchem Seed).
// Vom Trainer geänderte Beschreibungen werden nie automatisch überschrieben: erzeugt wird nur bei leerer Beschreibung ohne it.sw (erstes Öffnen) oder auf Knopfdruck «Andere Auswahl».
const SWD = window.SWISSWAY || null;
const isSw = it => !!it && norm(it.name || '') === 'swiss way warm up';
const mod = (x, n) => ((x % n) + n) % n;
function swissWayPlan(seed, ctx = {}) {
  if (!SWD) return null;
  const [p1, p2, p3] = SWD.parts, s = Math.floor(+seed || 0), pick = (a, i) => a[mod(i, a.length)];
  const i1 = mod(s, p1.basis.length), i2 = mod(s + 1, p1.basis.length);   // Teil 1: zwei Basis rotierend (in Posterreihenfolge) + eine Ergänzung abwechselnd
  const part1 = [p1.basis[Math.min(i1, i2)], p1.basis[Math.max(i1, i2)], pick(p1.erg, s)];
  const skip = mod(s, p2.basis.length), part2 = [...p2.basis.filter((_, i) => i !== skip), pick(p2.erg, s)];   // Teil 2: die 8 Basis, eine weglassen (rotierend) + eine Ergänzung abwechselnd
  const f = norm(ctx.faktor || ''), sp = norm((ctx.sp || '') + ' ' + (ctx.ef || ''));   // Teil 3: zwei Themen passend zum Tag
  const names = /^kraft/.test(f) ? ['Drop Sets Varianten', 'Zweikämpfe'] : /^explosiv/.test(f) ? ['Explosive Sprünge', 'Drop Sets Varianten'] : /^schnell/.test(f) ? ['Beschleunigung', 'Richtungswechsel']
    : /zweikampf|ballgewinn|1 1/.test(sp) ? ['Zweikämpfe', 'Richtungswechsel'] : /umschalt|raum|konter|tempo/.test(sp) ? ['Beschleunigung', 'Richtungswechsel']
    : pick([['Laufschule', 'Richtungswechsel'], ['Beschleunigung', 'Zweikämpfe'], ['Explosive Sprünge', 'Laufschule'], ['Richtungswechsel', 'Drop Sets Varianten']], s);
  return { p1: part1, p2: part2, p3: names.map(n => p3.items.find(x => x.n === n)), hard: pick(SWD.erschweren, s), ath: !!ctx.ath, faktor: ctx.faktor || '' };
}
function swissWayText(pl) {
  if (!pl || !SWD) return '';
  const [p1, p2, p3] = SWD.parts, ln = x => `• ${x.n} – ${x.t} – ${x.d}`;
  return [`TEIL 1 · ${p1.titel} (${p1.min})`, ...pl.p1.map(ln), '', `TEIL 2 · ${p2.titel} (${p2.min})`, ...pl.p2.map(ln), 'Danach bei Bedarf Jogging.', '',
    `TEIL 3 · ${p3.titel} (${p3.min})`, ...pl.p3.map(ln), ...(pl.ath ? [`Optional – im Anschluss folgt der Athletikteil${pl.faktor ? ' (' + pl.faktor + ')' : ''}.`] : []), '', `Heute erschweren: ${pl.hard}.`].join('\n');
}
function rtpSeq(stageId, blockNr, weekNr, idx) {   // fortlaufende Nummer des RTP-Trainings in der Stufe (aufeinanderfolgende Trainings = aufeinanderfolgende Zahlen)
  const st = stageById(stageId), b = st && st.blocks.find(x => x.nr === +blockNr); if (!b) return +idx || 0;
  const bi = st.blocks.indexOf(b); if (!st.slots) return bi * 12 + (+idx || 0);
  return bi * b.weeks.length * st.perWeek + Math.max(0, b.weeks.findIndex(x => x.w === +weekNr)) * st.perWeek + (+idx || 0);
}
function trainingSeq(t) {   // Seed eines Trainings: RTP-Nummer, sonst die Reihenfolge der Trainings der Mannschaft nach Datum, sonst aus der Kennung
  const r = t.rtp; if (rtpBlockOf(t)) return rtpSeq(r.stage, r.block, r.week, r.idx);
  const tid = x => (teamOf(x) || {}).id || '';
  if (t.date) return DB.trainings.filter(x => x !== t && x.date && tid(x) === tid(t) && (x.date < t.date || (x.date === t.date && (x.start || '') < (t.start || '')))).length;
  return [...String(t.id)].reduce((a, c) => a + c.charCodeAt(0), 0);
}
function swCtx(t) {   // was am Tag sonst ansteht: Athletik-Faktor (Kraft/Explosivität/Schnelligkeit) und ob ein Athletikteil folgt
  const aths = t.items.filter(i => i.type === 'athletik');
  const faktor = aths.map(i => (i.ath && i.ath.faktor) || (/^Athletik:\s*(.+)$/.exec(i.name || '') || [])[1] || '').find(Boolean) || '';
  return { faktor, ath: aths.length > 0, sp: t.sp, ef: t.ef };
}
function swFill(it, t, seed) { it.sw = { s: seed ?? trainingSeq(t) }; it.desc = swissWayText(swissWayPlan(it.sw.s, swCtx(t))); }
function swEnsure(t) {   // bestehende Trainings: leere Beschreibung des Swiss-Way-Blocks beim ersten Öffnen erzeugen
  if (!SWD) return; let ch = false;
  for (const it of t.items) if (isSw(it) && !it.desc && !it.sw) { swFill(it, t); ch = true; }
  if (ch) touch(t);
}
// ---------- Trainings ----------
const mkItem = (type, name, min, extra) => ({ id: uid(), type, name: name || '', min: min ?? TYPES[type][2], desc: '', coach: '', g: { mode: 'team', name: '', text: '' }, ...extra });
const getT = id => DB.trainings.find(t => t.id === id);
const total = t => t.items.reduce((a, i) => a + (+i.min || 0), 0);
const touch = t => { t.updated = Date.now(); save(); };
function newTraining(p) {
  const st = stageById(p.stage || DB.stage) || R.stages[2];
  const t = { id: uid(), title: 'Neues Training', date: '', team: '', teamId: '', ort: '', start: '', stage: st.id, min: st.minutes, ef: '', sp: '', ziel: '', sec: '', notes: '', rtp: null, items: [], updated: Date.now(), ...p };
  DB.trainings.push(t); save(); return t;
}
function pickGoalieEx(stage, n) {
  const l = G.exercises.filter(x => x.stages.includes(stage) && x.cat !== 6); return l.length ? l[(n - 1) % l.length].name : '';
}
function trainingFromRtp(stageId, blockNr, weekNr, idx, date) {
  const st = stageById(stageId), b = st.blocks.find(x => x.nr === blockNr), items = [];
  const base = { stage: stageId, date: date || '', ef: b.main.ef, sp: b.main.sp, ziel: b.main.ziel, sec: b.sec ? [b.sec.sp || b.sec.ef, b.sec.ziel].filter(Boolean).join(': ') : '', rtp: { stage: stageId, block: blockNr, week: weekNr, idx } };
  const gDef = (type, sp, ef, n) => type === 'skills' ? { mode: 'own', name: pickGoalieEx(stageId, n), text: '' } : { mode: 'team', name: '', text: goalieFocus(type, sp, ef, stageId) };
  if (st.slots) {
    const w = b.weeks.find(x => x.w === weekNr), tr = w.trainings[idx], n = b.weeks.indexOf(w) * st.perWeek + idx + 1;
    const aSlot = st.slots.find(x => x.label === 'Athletik'), swc = { faktor: aSlot ? tr[aSlot.key] || '' : '', ath: !!(aSlot && tr[aSlot.key]), sp: b.main.sp, ef: b.main.ef }, seq = rtpSeq(stageId, blockNr, weekNr, idx);
    for (const s of st.slots) {
      const v = tr[s.key]; if (!v) continue;
      const type = slotType(s.label), it = mkItem(type, v, s.min);
      if (s.label === 'Athletik') {   // einzelne Übungen statt Sammelblock; ohne RTP-Session bleibt der Sammelblock
        const ab = athBlocks(b, n, v, s.min, st.slots.some(x => /Athletik Spiel/.test(x.label)));
        if (ab.length) { ab.forEach((x, i) => { x.g = i ? { mode: 'team', name: '', text: '' } : gDef(type, b.main.sp, b.main.ef, n); items.push(x); }); continue; }
        it.name = 'Athletik: ' + v;
      }
      else if (isSw(it)) { it.sw = { s: seq }; it.desc = swissWayText(swissWayPlan(seq, swc)); }
      else { const nt = note(norm(v)); it.desc = nt.desc || ''; it.coach = nt.coach || ''; if (nt.goalie) it.gNote = nt.goalie; if (nt.mat) it.mat = nt.mat; }
      it.g = gDef(type, b.main.sp, b.main.ef, n); if (it.gNote) { it.g.text = it.gNote; delete it.gNote; }
      items.push(it);
    }
    return newTraining({ ...base, items, title: `${st.id} · Block ${b.nr} · Woche ${weekNr}${st.perWeek > 1 ? ' · Training ' + (idx + 1) : ''}`, notes: b.regel.length ? 'Regel-Fokus: ' + b.regel.join(', ') : '' });
  }
  const n = idx + 1, se = athSession(b, n);
  const seq = rtpSeq(stageId, blockNr, weekNr, idx), swb = { ...mkItem('warmup', 'Swiss Way Warm-up', 10), g: gDef('warmup') };
  swb.sw = { s: seq }; swb.desc = swissWayText(swissWayPlan(seq, { faktor: se ? se.faktor : '', ath: true, sp: b.main.sp, ef: b.main.ef })); items.push(swb);
  const ab = athBlocks(b, n, '', 15, false);
  if (ab.length) ab.forEach((x, i) => { x.g = i ? { mode: 'team', name: '', text: '' } : gDef('athletik'); items.push(x); });
  else items.push({ ...mkItem('athletik', 'Athletik' + (se ? ': ' + se.faktor : ''), 15), desc: se ? se.items.map(athLine).join('\n') : '', g: gDef('athletik') });
  items.push({ ...mkItem('skills', 'Skills / Goalie-Einschiessen', 10), g: gDef('skills', '', '', n) });
  const gp = (p, min) => p && items.push({ ...mkItem('gp', (p.gp && p.gp.length ? p.gp[(n - 1) % p.gp.length] : 'Good Practice: ' + (p.sp || p.ef)), min), desc: p.gp && p.gp.length ? '' : 'Trainingsform im UTP wählen (Bibliothek → Stufe und Schwerpunkt filtern).', g: gDef('gp', p.sp, p.ef) });
  gp(b.main, 20); gp(b.sec, 15);
  items.push({ ...mkItem('spiel', 'Spielform', b.sec ? 20 : 35), desc: 'Bonuspunkte/Feedback in Bezug auf den Hauptschwerpunkt.', g: gDef('spiel') });
  return newTraining({ ...base, items, title: `${st.id} · Block ${b.nr} (${b.monat || b.phase}) · Training ${n}` });
}
// Eigene Übungen: der Übungstext gehört zur Übung. Im Training steht eine Kopie (damit geteilte Trainings ihn auch ohne die Übung zeigen);
// wird der Text geändert – im Training oder in der Bibliothek –, bekommen ihn alle Trainings mit dieser Übung, auch vergangene.
const customTxt = e => ({ desc: [e.desc, e.leichter && 'Erleichtern: ' + e.leichter, e.schwerer && 'Erschweren: ' + e.schwerer, e.vari && 'Variieren: ' + e.vari].filter(Boolean).join('\n'), coach: [e.coach, e.fragen && 'Fragen: ' + e.fragen].filter(Boolean).join('\n') });
const customOf = it => { const id = it.lib && String(it.lib).startsWith('c:') ? String(it.lib).slice(2) : ''; return (id && DB.custom.find(x => x.id === id)) || (!it.lib && it.name && DB.custom.find(x => x.name && norm(x.name) === norm(it.name))) || null; };
function syncCustom(c) { const x = customTxt(c); let k = 0; c.u = Date.now(); for (const t of DB.trainings) for (const it of t.items) if (customOf(it) === c) { it.lib = 'c:' + c.id; it.name = c.name; it.desc = x.desc; it.coach = x.coach; t.updated = Date.now(); k++; } LIB = null; save(); return k; }
// Vor dem Umbenennen: Blöcke, die nur über den Namen zur eigenen Übung gehören, fest verknüpfen (sonst gingen sie beim neuen Namen verloren).
const linkC = c => { for (const t of DB.trainings) for (const it of t.items) if (!it.lib && customOf(it) === c) it.lib = 'c:' + c.id; };
// Freier Block: weder eigene Übung noch Bibliothek (RTP, UTP, Goalie, Athletik, Swiss Way) – sein Name ist gesperrt, er lässt sich aber als eigene Übung speichern.
const isFree = it => !customOf(it) && it.type !== 'athletik' && !it.ath && !it.sw && !isSw(it) && !(it.lib && libGet(it.lib)) && !(it.name && libGet(norm(it.name)));
function exTog(field, k) { const f = S.form; f[field] = f[field].includes(k) ? f[field].filter(x => x !== k) : [...f[field], k]; delete S.fx.bad[field]; render(); }
function itemFromLib(e, t) {
  const type = TYPES[e.kind] ? e.kind : 'gp', it = mkItem(type, e.name, e.min);
  const nt = note(e.key); it.lib = e.key; if (nt.mat || e.mat) it.mat = nt.mat || e.mat;
  if (e.src === 'custom') Object.assign(it, customTxt(e));
  else if (e.kind === 'athletik' && e.params) { const p = e.params.find(x => x.st === t.stage) || e.params[0]; it.ath = athData(p); }
  else if (e.src === 'rtp') { it.desc = nt.desc || ''; it.coach = nt.coach || ''; }
  it.g = e.kind === 'goalie' ? { mode: 'own', name: e.src === 'goalie' ? e.name : '', text: e.src === 'custom' ? e.desc || '' : '' }
    : { mode: 'team', name: '', text: nt.goalie || e.goalie || goalieFocus(type, [...e.sps][0] || t.sp, [...e.efs][0] || t.ef, t.stage) };
  if (isSw(it) && SWD) swFill(it, t);   // Swiss Way Warm-up: Übungen des Tages in die Beschreibung
  return it;
}

// ---------- UI-Helfer ----------
function toast(msg, act, fn) { const el = $('#toast'); el.innerHTML = esc(msg) + (act ? ` <button data-a="toastAct">${esc(act)}</button>` : ''); toast.fn = fn; el.className = act ? 'on act' : 'on'; clearTimeout(toast.t); toast.t = setTimeout(() => el.className = '', act ? 7000 : 2400); }
const teamDot = tm => `<span class="dot" style="background:${esc(tm.color)}"></span>`;
const metaLine = (t, showTeam) => { const tm = teamOf(t); return `${showTeam && (tm || t.team) ? `${tm ? teamDot(tm) : ''}<b>${esc(tm ? tm.name : t.team)}</b> · ` : ''}${[t.date ? fmtDate(t.date) : 'ohne Datum', tTime(t), t.ort, tSub(t)].filter(Boolean).map(esc).join(' · ')}`; };
const seg = cur => `<div class="seg">${[['/', 'Liste', 'list'], ['/cal', 'Kalender', 'cal'], ['/season', 'Saison', 'season']].filter(([h]) => h !== '/' || !ctxTeam()).map(([h, l, k]) => `<a href="#${sib(h)}" class="${cur === k ? 'on' : ''}">${l}</a>`).join('')}</div>`;
// Trainings: drei Ansichten derselben Trainings (Liste | Kalender | Saison). Titel, «+ Neu» und der Mannschaftsfilter (S.team, gilt auch für die Saison-Konfiguration) sind überall gleich.
const tFilter = () => { if (S.team && !teamById(S.team)) S.team = ''; return S.team || ''; };
const teamChips = one => { const f = tFilter(); return DB.teams.length && !ctxTeam() ? `<div class="chips${one ? ' one' : ''}"><button class="chip ${f ? '' : 'sel'}" data-a="teamF" data-k="">Alle Mannschaften</button>${DB.teams.map(x => `<button class="chip ${f === x.id ? 'sel' : ''}" data-a="teamF" data-k="${esc(x.id)}">${teamDot(x)}${esc(x.name)}</button>`).join('')}</div>` : ''; };
function trTop(cur, extra = '') {   // Kopf der drei Ansichten; im Neu-Ablauf «Über die Saisonplanung» ohne Umschalter und «+ Neu», dafür mit Ablaufleiste
  const fl = cur === 'season' && S.flow && S.flow.k === 'season';
  if (fl) return head('Trainings', null, '', '', ctxBar()) + extra + teamChips();
  // Umschalter und Mannschaftsfilter hängen in der klebrigen Kopfzeile (Parameter bar): sie bleiben sichtbar, auch wenn die Saison zur aktuellen Woche scrollt.
  const ct = ctxTeam();   // aus der Mannschaftsseite geöffnet: Kalender/Saison nur dieser Mannschaft, ohne Mannschaftsfilter
  if (ct) return head(ct.name, null, `<button class="btn pri" data-a="newT" data-team="${esc(ct.id)}">+ Neu</button>`, cur === 'cal' ? 'Kalender' : 'Saison', seg(cur)) + extra;
  return head('Trainings', null, `<button class="btn pri" data-a="newT" data-team="${esc(tFilter())}">+ Neu</button>`, '', seg(cur) + teamChips(true)) + extra;
}
const grpKey = t => `${t.team || ''}|${isMatch(t) ? 'wk' : t.rtp ? t.rtp.stage + '|' + t.rtp.block : ''}`;
const endTime = t => { if (!t.start) return ''; const [h, m] = t.start.split(':').map(Number), e = h * 60 + m + total(t); return `${String(Math.floor(e / 60) % 24).padStart(2, '0')}:${String(e % 60).padStart(2, '0')}`; };
function removeTrainings(list) {
  if (!list.length) return; const ids = new Set(list.map(t => t.id));
  list.forEach(t => spDel('t', (teamOf(t) || {}).id, t.id));
  DB.trainings = DB.trainings.filter(t => !ids.has(t.id)); save();
  toast(`${list.length} Training${list.length > 1 ? 's' : ''} gelöscht`, 'Rückgängig', () => { DB.trainings.push(...list); list.forEach(t => { t.updated = Date.now(); spDel('t', (teamOf(t) || {}).id, t.id, true); }); save(); render(); });
}
function modal(html) { $('#modal').innerHTML = `<div class="backdrop" data-a="close"></div><div class="sheet">${html}</div>`; $('#modal').className = 'on'; }
function closeModal() { $('#modal').className = ''; $('#modal').innerHTML = ''; S.fer = null; S.tsh = null; S.join = null; S.nameCb = null; S.fjoin = null; S.restore = null; }
const go = h => { if (location.hash === '#' + h) render(); else location.hash = h; };
const goR = h => { if (location.hash === '#' + h) render(); else location.replace('#' + h); };   // ersetzt den Verlaufseintrag: nach dem Löschen führt Zurück nicht auf die gelöschte Seite
const chip = (txt, color) => `<span class="chip" ${color ? `style="--c:${color}"` : ''}>${esc(txt)}</span>`;
const opt = (v, label, sel) => `<option value="${esc(v)}" ${v === sel ? 'selected' : ''}>${esc(label)}</option>`;
const stageOpts = (sel, all) => (all ? opt('', 'Alle Stufen', sel) : '') + R.stages.map(s => opt(s.id, s.name, sel)).join('');
// ---------- Route und Herkunft (Brotkrumen, Zurück, unterer Reiter) ----------
// Hash: #/pfad?o=Herkunft&tm=Mannschaft&d=Datum&fl=Ablauf&st=Stufe&bl=Block&md=Modus&pk=1
// o = Herkunftskette: die Ansichten, über die man hierher kam (Komma-getrennt, je «Art.Parameter»):
//   k.<Mannschaft> Mannschaftsseite · c Kalender · s Saison · n Neues Training · t.<Training> · b.<Stufe>.<Block> RTP-Block · x.<Übung> Bibliothek-Übung
// Aus der Kette entstehen die Brotkrumen (die vorletzte ist der Weg zurück), der aktive untere Reiter (nach dem ersten Eintrag) und die Rückkehr nach Abbrechen/Löschen.
// Alles steht in der Adresse: nach Neuladen und mit der Zurück-Taste geht kein Zustand verloren (keine flüchtige Variable). Jede Navigation ist ein Verlaufseintrag (location.hash);
// nur reine Zustandswechsel innerhalb einer Ansicht (Filter, Monat blättern, Vorheriges/Nächstes Training) füllen den Verlauf nicht.
// fl/tm/d = Ablauf «Neues Training» (Art, Mannschaft, Datum); st/bl/md = Vorgaben der Blockplanung; pk = Übung für ein Training wählen (Kette endet dann mit t.<Training>).
const TR = ['Trainings', '/'];
const parseQ = qs => { const Q = {}; String(qs || '').split('&').filter(Boolean).forEach(kv => { const i = kv.indexOf('='); Q[i < 0 ? kv : kv.slice(0, i)] = i < 0 ? '' : decodeURIComponent(kv.slice(i + 1)); }); return Q; };
function route(h) {
  h = h == null ? location.hash.slice(1) : h; const i = h.indexOf('?'), path = i < 0 ? h : h.slice(0, i);
  const Q = parseQ(i < 0 ? '' : h.slice(i + 1));
  return { path, Q, p: path.split('/').filter(Boolean).map(decodeURIComponent), chain: (Q.o || '').split(',').filter(Boolean) };
}
const mk = (path, chain, q) => { const a = []; if (chain && chain.length) a.push('o=' + chain.join(',')); for (const [k, v] of Object.entries(q || {})) if (v) a.push(k + '=' + encodeURIComponent(v)); return path + (a.length ? '?' + a.join('&') : ''); };
const tokOk = s => /^[\w:-]+$/.test(s);
const keyTok = k => String(k).split(' ').join('_'), tokKey = s => String(s).split('_').join(' ');
function tokenOf(r) {   // Eintrag, mit dem die aktuelle Ansicht in die Kette ihrer Unteransichten kommt (leer: bleibt ohne Eintrag)
  const p = r.p, a = p[0];
  if (a === 'cal') return 'c'; if (a === 'season') return 's'; if (a === 'new') return 'n';
  if (a === 'team' && p[1] && p[1] !== 'new' && !p[2] && tokOk(p[1])) return 'k.' + p[1];
  if (a === 't' && p[1] && tokOk(p[1])) return 't.' + p[1];
  if (a === 'rtp' && p[2] && tokOk(p[1]) && tokOk(p[2])) return 'b.' + p[1] + '.' + p[2];
  if (a === 'lib' && p[1] === 'x' && p[2] && tokOk(keyTok(p.slice(2).join('/')))) return 'x.' + keyTok(p.slice(2).join('/'));
  return '';
}
function kid(path, q) {   // Adresse einer Ansicht, die von der aktuellen Ansicht aus geöffnet wird (Herkunft = bisherige Kette + aktuelle Ansicht)
  const r = route(), tk = tokenOf(r), inFlow = x => ['/rtp', '/season', '/new'].some(y => x === y || x.startsWith(y + '/'));
  if (r.Q.fl && inFlow(path)) return mk(path, r.chain, { fl: r.Q.fl, tm: r.Q.tm, d: r.Q.d, ...q });
  const same = (r.p[0] === 't' && path.startsWith('/t/' + r.p[1])) || (r.Q.fl && path.startsWith('/t/'));   // Unteransicht desselben Trainings / fertiges Training aus dem Ablauf
  const pk = r.Q.pk && r.p[0] === 'lib' && path.startsWith('/lib') ? { pk: 1 } : {};
  return mk(path, tk && !same ? [...r.chain, tk] : r.chain, { ...pk, ...q });
}
const sib = (path, q) => mk(path, route().chain, q);   // gleichrangige Ansicht (gleiche Herkunft), z. B. Vorheriges/Nächstes Training, Kalender ↔ Saison
function tokenHref(i, ch) {
  const [ty, a, b] = ch[i].split('.'), pre = ch.slice(0, i);
  return ty === 'k' ? '/team/' + a : ty === 'c' ? mk('/cal', pre) : ty === 's' ? mk('/season', pre) : ty === 'n' ? mk('/new', pre) : ty === 't' ? mk('/t/' + a, pre)
    : ty === 'b' ? mk('/rtp/' + a + '/' + b, pre) : ty === 'x' ? mk('/lib/x/' + encodeURIComponent(tokKey(a)), pre) : '/';
}
const parentOf = r => r.chain.length ? tokenHref(r.chain.length - 1, r.chain) : '/';   // Adresse der Ansicht, aus der man kam
const trainingLabel = t => t.date ? (isMatch(t) ? 'Wettkampf ' : 'Training ') + dm(pd(t.date)) : (t.title || (isMatch(t) ? 'Wettkampf' : 'Training'));
function chainCrumbs(ch) {
  const out = [];
  ch.forEach((tk, i) => {
    const [ty, a, b] = tk.split('.'), href = tokenHref(i, ch);
    if (ty === 'k') { const tm = teamById(a); out.push(['Teams', '/teams'], [tm ? tm.name : 'Mannschaft', href]); }
    else if (ty === 'c') out.push(['Kalender', href]); else if (ty === 's') out.push(['Saison', href]); else if (ty === 'n') out.push(['Neues Training', href]);
    else if (ty === 't') { const t = getT(a), tm = t && teamOf(t); if (!i && tm) out.push([tm.name, '/team/' + tm.id]); out.push([t ? trainingLabel(t) : 'Training', href]); }
    else if (ty === 'b') { const st = stageById(a); out.push(['Pläne', '/rtp'], [st ? st.name : a, '/rtp', a], ['Block ' + b, href]); }
    else if (ty === 'x') { const e = libGet(tokKey(a)); if (!i) out.push(['Bibliothek', '/lib']); out.push([e ? e.name : 'Übung', href]); }
  });
  return ch.length && 'kbx'.includes(ch[0][0]) ? out : [TR, ...out];
}
const pickOf = r => { const l = r.chain[r.chain.length - 1] || ''; return r.p[0] === 'lib' && r.Q.pk && l.startsWith('t.') ? l.slice(2) : ''; };
const ctxTeam = r => { const k = (r || route()).chain[0] || ''; return k.startsWith('k.') ? teamById(k.slice(2)) : null; };   // Mannschaftsbereich: Kalender, Saison … einer Mannschaftsseite
function trailOf() {
  const r = route(), p = r.p, ch = r.chain, fl = r.Q.fl, up = ch.length ? chainCrumbs(ch) : null, par = def => up || def;
  const seed = { tm: r.Q.tm, d: r.Q.d };
  if (p[0] === 'cal') return [...par([TR]), ['Kalender']];
  if (p[0] === 'season') return fl ? [...par([TR]), ['Neues Training', mk('/new', ch, seed)], ['Tag wählen']] : [...par([TR]), ['Saison']];
  if (p[0] === 'new') return [...par([TR]), ['Neues Training']];
  if (p[0] === 'plan') return [...par([TR]), ['Block planen']];
  if (p[0] === 'ferien') return [...par([TR]), ['Ferien']];
  if (p[0] === 'teams') return [['Teams']];
  if (p[0] === 'team') {
    if (p[1] === 'new') return [['Teams', '/teams'], ['Neue Mannschaft']];
    const tm = teamById(p[1]), b = [['Teams', '/teams'], [tm ? tm.name : 'Mannschaft', '/team/' + p[1]]];
    return p[2] === 'edit' ? [...(up || b), ['Bearbeiten']] : b;
  }
  if (p[0] === 't') {
    const t = getT(p[1]); if (!t) return [...par([TR]), ['Nicht gefunden']];
    const tm = teamOf(t), x = { run: 'Hallenmodus', view: 'Übersicht', att: 'Anwesenheit', end: 'Abschluss', newex: 'Neue eigene Übung' }[p[2]];
    const pre = up || [TR, ...(tm ? [[tm.name, '/team/' + tm.id]] : [])];
    return x ? [...pre, [trainingLabel(t), mk('/t/' + t.id, ch)], [x]] : [...pre, [trainingLabel(t)]];
  }
  if (p[0] === 'lib') {
    const pt = pickOf(r), e = p[1] === 'x' ? libGet(p.slice(2).join('/')) : null, lastX = ch.length && ch[ch.length - 1][0] === 'x', libTop = [['Bibliothek', '/lib']];
    if (p[1] === 'new') return [...(up ? [...up, ...(pt ? [['Übung hinzufügen', mk('/lib', ch, { pk: 1 })]] : [])] : libTop), ['Eigene Übung erstellen']];
    if (p[1] === 'edit') { const c = DB.custom.find(x => x.id === p[2]); return [...(up || libTop), ...(c && !lastX ? [[c.name || 'Eigene Übung', mk('/lib/x/' + encodeURIComponent('c:' + c.id), ch)]] : []), ['Bearbeiten']]; }
    if (p[1] === 'x') return [...(up || libTop), ...(pt ? [['Übung hinzufügen', mk('/lib', ch, { pk: 1 })]] : []), [e ? e.name : 'Übung']];
    return up ? [...up, [pt ? 'Übung hinzufügen' : 'Übung']] : [['Bibliothek']];
  }
  if (p[0] === 'rtp') {
    const st = stageById(p[1]), b = st && st.blocks.find(x => x.nr === +p[2]);
    if (fl) return [...par([TR]), ['Neues Training', mk('/new', ch, seed)], ['Schritt ' + (b ? 2 : 1) + ' von 2']];
    if (b) return [...(up || [['Pläne', '/rtp'], [st.name, '/rtp', st.id]]), ['Block ' + b.nr]];
    return [['Pläne']];
  }
  if (p[0] === 'admin') return [['Mehr', '/more'], ['Verein']];
  if (p[0] === 'clubsetup') return [['Mehr', '/more'], ['Verein einrichten']];
  if (p[0] === 'more') return [['Mehr']];
  if (p[0] === 'help') return [['Mehr', '/more'], ['Hilfe']];
  return [TR, ['Liste']];
}
function crumbBar(run) {   // run: Hallenmodus, nur zur Orientierung (ohne Links, damit nichts versehentlich abbricht)
  const tr = trailOf(), last = tr.length - 1;
  return `<nav class="crumbs${run ? ' run' : ''}" aria-label="Brotkrumen">${tr.map(([l, h, st], i) => (i ? '<i aria-hidden="true">›</i>' : '') + (i < last && h && !run ? `<a href="#${esc(h)}"${st ? ` data-a="crumbStage" data-k="${esc(st)}"` : ''}>${esc(l)}</a>` : `<span${i === last ? ' class="cur" aria-current="page"' : ''}>${esc(l)}</span>`)).join('')}</nav>`;
}
// Kopfzeile: Brotkrumen, Titel, optional Untertitel (HTML, selbst escapen), rechts Aktionen, optional Kontextleiste (Ablauf/Auswahl). Der 2. Parameter (früher Zurück-Ziel) wird nicht mehr gebraucht, die Brotkrumen führen zurück.
const head = (title, back, right = '', sub = '', bar = '') => `<header class="top"><div class="hrow">${crumbBar()}${roleBtn()}</div><div class="trow"><div class="ttl"><h1>${esc(title)}</h1>${sub ? `<div class="sub">${sub}</div>` : ''}</div>${right}</div>${bar}</header>`;
// Kontextleiste: laufender Ablauf (Neues Training) oder Auswahlmodus (Übung für ein Training) – immer sichtbar und abbrechbar
function ctxBar(step) {
  const f = S.flow, pt = S.pick && getT(S.pick);
  if (step === 'plan') return `<div class="ctx"><span class="grow"><b>Block planen</b><br>Schritt ${arguments[1]} von 3: ${['Mannschaft und Block wählen', 'Starttermin wählen', 'Vorschau prüfen und anlegen'][arguments[1] - 1]}</span><button class="btn sm" data-a="planCancel">Abbrechen</button><div class="steps">${[1, 2, 3].map(i => `<i class="${i <= arguments[1] ? 'on' : ''}"></i>`).join('')}</div></div>`;
  if (step === 'end') return `<div class="ctx"><span class="grow"><b>${isMatch(getT(route().p[1])) ? 'Wettkampf' : 'Training'} abschliessen</b><br>Schritt ${arguments[1]} von 2: ${['Anwesenheit', 'Reflexion'][arguments[1] - 1]}</span><button class="btn sm" data-a="endLater">Später</button><div class="steps">${[1, 2].map(i => `<i class="${i <= arguments[1] ? 'on' : ''}"></i>`).join('')}</div></div>`;
  if (pt) return `<div class="ctx"><span class="grow">Übung wählen für <b>${esc(pt.title)}</b></span><button class="btn sm" data-a="pickCancel">Abbrechen</button></div>`;
  if (!f) return '';
  const rtp = f.k === 'rtp', n = step === 'train' ? 2 : 1;
  return `<div class="ctx"><span class="grow"><b>Neues Training${rtp ? ' aus dem Plan' : ' über die Saison'}</b>${flowFor()}<br>${rtp ? `Schritt ${n} von 2: ${n === 1 ? 'Block wählen' : 'Training wählen'}` : 'Tippe bei einem Tag auf «+»'}</span><button class="btn sm" data-a="flowCancel">Abbrechen</button>${rtp ? `<div class="steps"><i class="on"></i><i class="${n === 2 ? 'on' : ''}"></i></div>` : ''}</div>`;
}
const flowFor = () => { const f = { ...S.seed, ...(S.flow || {}) }, tm = teamById(f.team); return (tm ? ` · ${esc(tm.name)}` : '') + (f.date ? ` · ${fmtDate(f.date)}` : ''); };
const doneBar = h => S.done && S.done.h.split('?')[0] === h ? `<div class="card okbar"><span class="grow">✓ ${esc(S.done.text)}</span>${S.done.undo ? '<button class="btn sm" data-a="doneUndo">Rückgängig</button>' : ''}<button class="btn sm" data-a="doneX" aria-label="Schliessen">✕</button></div>` : '';
function done(text, h, undo) { S.done = { text, h, undo }; go(h); }

// ---------- Ansicht: Trainings ----------
const isFresh = () => !DB.teams.length && !DB.trainings.length && !Object.keys(DB.spaces || {}).length && !DB.club;   // erster Start: nichts angelegt, kein Mannschaftsraum
function viewWelcome() {
  return `<div class="welcome"><h1>Willkommen 👋</h1><p class="muted">Dein Trainingsplaner für Unihockey. Such dir den passenden Weg aus.</p>
  ${SYNC_ON ? `<div class="card"><h2 class="nomargin">Dein Name</h2><label>Wie heisst du?<input data-b="me:name" value="${esc(meGet().name)}" maxlength="40" placeholder="z. B. Sämi L." autocomplete="off"></label><p class="small muted nomargin">Der Name erscheint bei den anderen Personen deiner Mannschaft. Du kannst ihn jederzeit oben rechts ändern.</p></div>` : ''}
  <div class="card"><h2 class="nomargin">1 · App installieren</h2><div id="instSlot">${installHtml()}</div></div>
  <div class="card"><h2 class="nomargin">2 · Ich bin Assistenz</h2><p class="small">Öffne den Link, den dir dein Trainer geschickt hat, auf diesem Handy. Die Mannschaft erscheint dann automatisch.</p>
    <details><summary>Link stattdessen hier einfügen</summary><input id="joinLink" type="url" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Einladungslink einfügen"><p><button class="btn pri" data-a="joinPaste">Mannschaft öffnen</button></p></details></div>
  <div class="card"><h2 class="nomargin">3 · Ich bin Trainer</h2><p class="small">Lege deine Mannschaft an: Name, Stufe und Trainingszeiten. Danach planst du Trainings und lädst deine Assistenz ein.</p><a class="btn pri" href="#/team/new">Mannschaft anlegen</a></div>
  ${SYNC_ON ? `<div class="card"><h2 class="nomargin">4 · Ich bin Funktionär</h2><p class="small">Öffne den Link, den dir der Admin des Vereins geschickt hat. Du siehst dann alle Mannschaften, kannst aber nichts ändern.</p>
    <details><summary>Link stattdessen hier einfügen</summary><input id="funcLink" type="url" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Funktionärs-Link einfügen"><p><button class="btn pri" data-a="funcPaste">Als Funktionär beitreten</button></p></details></div>` : ''}
  <p class="center"><a href="#${kid('/help')}">Hilfe</a></p></div>`;
}
function viewHome() {
  if (isFresh()) return viewWelcome();
  const today = iso(new Date()), f = tFilter();
  const ts = DB.trainings.filter(t => !f || (teamOf(t) || {}).id === f).sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999') || (a.start || '').localeCompare(b.start || '') || a.title.localeCompare(b.title, 'de', { numeric: true }));
  S.visible = ts.map(t => t.id);
  const inner = t => `<div class="row"><b>${S.sel ? (S.sel.has(t.id) ? '☑ ' : '☐ ') : ''}${tIco(t)}${esc(t.title || 'Ohne Titel')}</b><span class="muted">${tMin(t)}</span></div>
    <div class="muted small">${metaLine(t, true)}</div>${reflTag(t)}
    <div class="bar">${t.items.map(i => `<i style="flex:${+i.min || 1};background:${(TYPES[i.type] || TYPES.sonst)[1]}"></i>`).join('')}</div>`;
  const card = t => { const cls = `card tcard ${t.date && t.date < today ? 'past' : ''} ${reflDone(t) ? 'done' : ''} ${S.sel && S.sel.has(t.id) ? 'picked' : ''}`; return S.sel ? `<div class="${cls}" data-a="selT" data-id="${t.id}">${inner(t)}</div>` : `<a class="${cls}" href="#${kid('/t/' + t.id)}">${inner(t)}</a>`; };
  const groups = new Map(); ts.forEach(t => { const k = grpKey(t); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(t); });
  const gtitle = g => { const t = g[0]; return [t.team, isMatch(t) ? 'Wettkämpfe' : t.rtp ? `${t.rtp.stage} · Block ${t.rtp.block}${t.sp ? ' · ' + t.sp : ''}` : 'Einzelne Trainings'].filter(Boolean).join(' · '); };
  return trTop('list', doneBar('/')) + (DB.trainings.length ? `
    ${S.sel ? `<div class="card selbar row"><b>${S.sel.size} ausgewählt</b><button class="btn sm" data-a="selAll">Alle</button><button class="btn sm danger" data-a="delSel" ${S.sel.size ? '' : 'disabled'}>Löschen</button><button class="btn sm" data-a="selMode">Fertig</button></div>` : `<div class="row"><span class="small muted grow">${ts.length} Training${ts.length === 1 ? '' : 's'}</span><button class="btn sm" data-a="selMode">Auswählen</button></div>`}
    ${ts.length ? [...groups].map(([k, g]) => `<div class="row ghead"><h2>${esc(gtitle(g))} <span class="muted small">(${g.length})</span></h2><button class="btn sm" data-a="grp" data-k="${esc(k)}" aria-label="Block-Aktionen">⋯ Block</button></div>${g.map(card).join('')}`).join('') : '<p class="muted center">Für diese Mannschaft gibt es noch keine Trainings.</p>'}` : `
    <div class="card empty"><h2>Willkommen 👋</h2><p>Plane Trainings nach den Rahmentrainingsplänen (RTP) von swiss unihockey – mit eigener Goalie-Spur, Hallenmodus und Saisonplanung. Alles bleibt auf deinem Gerät, ohne Login.</p>
    <p><button class="btn pri" data-a="newT" data-team="">Erstes Training erstellen</button>${isHelperDevice() ? '' : ' <a class="btn" href="#/teams">Mannschaft anlegen</a>'}</p><p class="small muted">Du wählst, ob du mit dem Plan, der Saisonplanung oder einem leeren Training startest.</p></div>`);
}

// ---------- Blättern zwischen den Trainings ----------
// Vorheriges/Nächstes innerhalb der Mannschaft des Trainings (ohne Mannschaft: unter den Trainings ohne Mannschaft), Reihenfolge wie die Liste: Datum, Startzeit, Titel, ohne Datum am Ende.
// Ein gewählter Mannschaftsfilter (S.team) ist dabei immer die Mannschaft des geöffneten Trainings, sonst käme man aus der Mannschaft heraus.
const tSort = (a, b) => (a.date || '9999').localeCompare(b.date || '9999') || (a.start || '').localeCompare(b.start || '') || (a.title || '').localeCompare(b.title || '', 'de', { numeric: true });
function tNeighbors(t) {
  const own = (teamOf(t) || {}).id || '', list = DB.trainings.filter(x => ((teamOf(x) || {}).id || '') === own).sort(tSort), i = list.findIndex(x => x.id === t.id);
  return { prev: i > 0 ? list[i - 1] : null, next: i >= 0 && i < list.length - 1 ? list[i + 1] : null };
}
function tNav(t, view) {   // schmale Leiste in der Kopfzeile; bleibt in derselben Unteransicht (Editor oder Übersicht)
  const { prev, next } = tNeighbors(t), sd = x => x.date ? fmtDate(x.date) : (x.title || 'ohne Datum');
  const btn = (x, k, lab, none) => x ? `<a class="nv ${k}" href="#${sib('/t/' + x.id + (view ? '/view' : ''))}" data-a="tNav"><b>${lab}</b><small>${esc(sd(x))}</small></a>` : `<span class="nv ${k} dis" aria-disabled="true"><b>${lab}</b><small>${none}</small></span>`;
  return `<div class="tnav">${btn(prev, 'p', '‹ Vorheriges', 'Erstes Training')}${btn(next, 'n', 'Nächstes ›', 'Letztes Training')}</div>`;
}

// ---------- Ansicht: Editor ----------
function goalieSummary(g) {
  if (!g) return '';
  if (g.mode === 'none') return 'nicht im Einsatz';
  if (g.mode === 'own') return g.name || 'eigene Übung';
  return 'mit dem Team' + (g.text ? ' – ' + g.text : '');
}
function itemCard(t, it, i) {
  const ty = TYPES[it.type] || TYPES.sonst, open = S.open.has(it.id), g = it.g || (it.g = { mode: 'team', name: '', text: '' });
  const gopts = lib().filter(e => e.kind === 'goalie');
  const gx = g.mode === 'own' && g.name ? goalieEx(g.name) : null, u = itemUtp(it, t), ux = u && itemEx(it, t), cx = customOf(it), free = !cx && isFree(it);
  // Namen sind gesperrt, ausser bei eigenen Übungen (dort gilt die Änderung für die Übung in allen Trainings)
  const nameEl = cx ? `<input class="name" data-b="x:${it.id}:name" value="${esc(it.name)}" placeholder="${esc(ty[0])}">` : `<div class="name ro" data-a="tog" data-id="${it.id}" role="button">${esc(it.name || ty[0])}</div>`;
  const lockNote = cx ? '' : free ? `<div class="cxbox"><div class="small muted">🔒 Der Name ist gesperrt, weil dieser Block keine Bibliotheksübung ist. Speichere ihn als eigene Übung: dann kannst du den Namen ändern und die Übung in anderen Trainings verwenden.</div><button class="btn sm" data-a="freeToC" data-id="${it.id}">Als eigene Übung speichern</button></div>` : '<div class="small muted">🔒 Der Name ist gesperrt. Umbenennen kannst du nur eigene Übungen.</div>';
  return `<div class="card item ${open ? 'open' : ''}" style="--c:${ty[1]}" data-iid="${esc(it.id)}">
    <div class="row"><button class="grip" type="button" data-a="grip" aria-label="Übung verschieben: am Griff ziehen" title="Ziehen, um die Reihenfolge zu ändern">⠿</button><button class="tog" data-a="tog" data-id="${it.id}" aria-label="Details">${open ? '▾' : '▸'}</button>
      ${nameEl}
      <input class="min" type="number" inputmode="numeric" min="0" data-b="i:${it.id}:min" value="${esc(it.min)}" aria-label="Minuten"><span class="muted">′</span></div>${regelBox(t, it)}
    ${open ? `<div class="body">
      ${athHtml(it.ath)}${ux ? `<div class="expl open"><div class="exb">${exBody(ux)}</div>${exLinks(u, ux)}<p class="small muted nomargin">Quelle: swiss unihockey, Unihockey-Trainingsplaner</p></div>` : explain(u, null, 'e:' + it.id)}
      ${reflHint(reflKey(it))}
      ${lockNote}
      <label>Typ<select data-b="i:${it.id}:type" data-r="1">${Object.entries(TYPES).map(([k, v]) => opt(k, v[0], it.type)).join('')}</select></label>
      ${cx ? `<div class="cxbox"><div class="small muted">Eigene Übung – Änderungen an Name und Text gelten für diese Übung in allen Trainings, auch in vergangenen. <a href="#${kid('/lib/edit/' + cx.id)}">Stufen, Erscheinungsformen, Schwerpunkte …</a></div><label>Beschreibung<textarea data-b="x:${it.id}:desc" rows="4">${esc(cx.desc || '')}</textarea></label><label>Keypoints<textarea data-b="x:${it.id}:coach" rows="2">${esc(cx.coach || '')}</textarea></label><label>Coachingfragen<textarea data-b="x:${it.id}:fragen" rows="2">${esc(cx.fragen || '')}</textarea></label><details ${cx.leichter || cx.schwerer || cx.vari ? 'open' : ''}><summary>Rad der Variation</summary><label>Erleichtern<textarea data-b="x:${it.id}:leichter" rows="2">${esc(cx.leichter || '')}</textarea></label><label>Erschweren<textarea data-b="x:${it.id}:schwerer" rows="2">${esc(cx.schwerer || '')}</textarea></label><label>Variieren<textarea data-b="x:${it.id}:vari" rows="2">${esc(cx.vari || '')}</textarea></label></details></div>` : `<label>${ux ? 'Eigene Notizen zur Übung' : 'Beschreibung / Organisation'}<textarea data-b="i:${it.id}:desc" rows="${ux ? 2 : isSw(it) ? 14 : 3}" placeholder="${ux ? 'Optional: eigene Anpassungen, Feldgrösse, Gruppen …' : 'Ablauf, Feldgrösse, Material …'}">${esc(it.desc)}</textarea></label>${isSw(it) && SWD ? `<div class="row wrap"><button class="btn sm" data-a="swNew" data-id="${it.id}">Andere Auswahl</button><span class="small muted grow">Wählt die Übungen des Tages neu aus und ersetzt die Beschreibung.</span></div>` : ''}`}
      <label>🎒 Material<input data-b="i:${it.id}:mat" value="${esc(itemMatTxt(it, t))}" placeholder="z.B. Hütchen, Bälle, Leibchen (mit Komma trennen)"></label>
      ${cx ? '' : `<label>${ux ? 'Eigene Keypoints / Coachingfragen' : 'Keypoints / Coachingfragen'}<textarea data-b="i:${it.id}:coach" rows="2" placeholder="${ux ? 'Optional: zusätzlich zu den Keypoints oben' : ''}">${esc(it.coach)}</textarea></label>`}
      <div class="gbox"><b>🧤 Goalie</b>
        <label>Rolle in diesem Block<select data-b="g:${it.id}:mode" data-r="1">${opt('team', 'Mit dem Team (im Tor / macht mit)', g.mode)}${opt('own', 'Eigene Goalie-Übung (parallel)', g.mode)}${opt('none', 'Nicht im Einsatz / Pause', g.mode)}</select></label>
        ${g.mode === 'own' ? `<label>Goalie-Übung<select data-b="g:${it.id}:name" data-r="1">${opt('', '– frei beschreiben –', g.name)}${gopts.map(e => opt(e.name, e.name + (e.stages.has(t.stage) ? '' : ' (andere Stufe)'), g.name)).join('')}</select></label>
          ${gx ? `<p class="small">${esc(gx.desc || '')} <a href="#${kid('/lib/x/' + encodeURIComponent(gx.key))}">mehr</a></p>${gx.coach && gx.coach.length ? `<details class="small"><summary>Coaching-Punkte &amp; Variationen</summary><ul>${gx.coach.map(c => `<li>${esc(c)}</li>`).join('')}</ul>${gx.vari ? `<p><b>Variationen:</b> ${esc(gx.vari)}</p>` : ''}</details>` : ''}` : ''}` : ''}
        <label>${g.mode === 'own' ? 'Zusätzliche Hinweise' : 'Goalie-Fokus / Aufgabe'}<textarea data-b="g:${it.id}:text" rows="2">${esc(g.text)}</textarea></label></div>
      <div class="row acts"><button class="btn sm" data-a="mv" data-id="${it.id}" data-d="-1" ${i ? '' : 'disabled'}>↑</button><button class="btn sm" data-a="mv" data-id="${it.id}" data-d="1" ${i < t.items.length - 1 ? '' : 'disabled'}>↓</button>
        <button class="btn sm" data-a="dupI" data-id="${it.id}">Duplizieren</button><span class="grow"></span><button class="btn sm danger" data-a="delI" data-id="${it.id}">Entfernen</button></div>
    </div>` : `<div class="small gline" data-a="tog" data-id="${it.id}">${esc(ty[0])} · 🧤 ${esc(goalieSummary(g))}</div>`}</div>`;
}
const sumHtml = t => { const s = total(t), d = s - (+t.min || 0); return `<b>${s}′</b> von ${esc(t.min)}′ geplant${d ? ` <span class="${d > 0 ? 'warn' : 'muted'}">(${d > 0 ? '+' : ''}${d}′)</span>` : ' ✓'}`; };
function viewEdit(t) {
  S.pick = null;
  return head('Training', '/', `<a class="btn pri" href="#${kid('/t/' + t.id + '/run')}" data-a="runStart">▶ Start</a>`, esc(t.title || 'Ohne Titel'), tNav(t)) + doneBar('/t/' + t.id) + reflPrevCard(t) + rtpSummary(t, 'edit') + `<div id="mat">${matCard(t, 'edit')}</div>${attLink(t)}${reflLink(t)}` + `
  <div class="card"><input class="title" data-b="t:title" value="${esc(t.title)}" placeholder="Titel">
    <div class="grid2"><label>Datum<input type="date" data-b="t:date" value="${esc(t.date)}"></label><label>Startzeit${t.start ? ` (bis ${endTime(t)})` : ''}<input type="time" data-b="t:start" data-r="1" value="${esc(t.start)}"></label>
      <label>Mannschaft<select data-b="t:teamId" data-r="1">${opt('', 'Keine Mannschaft', teamOf(t) ? teamOf(t).id : t.team ? '__txt' : '')}${DB.teams.map(x => opt(x.id, x.name, teamOf(t) ? teamOf(t).id : '')).join('')}${!teamOf(t) && t.team ? opt('__txt', t.team + ' (keine Mannschaft)', '__txt') : ''}</select></label><label>Ort<input data-b="t:ort" value="${esc(t.ort)}" placeholder="Halle"></label>
      <label>Dauer (Min.)<input type="number" inputmode="numeric" data-b="t:min" value="${esc(t.min)}"></label></div>
    <details ${t.sp || t.ziel ? '' : 'open'}><summary>${t.sp ? `<span class="dot" style="background:${efColor(t.ef)}"></span>${esc(t.sp)}` : 'Schwerpunkt &amp; Ziel'}</summary>
      <label>Stufe<select data-b="t:stage">${stageOpts(t.stage)}</select></label>
      <label>Erscheinungsform<select data-b="t:ef" data-r="1">${opt('', '–', t.ef)}${[...new Set([...R.efs.teta, t.ef].filter(Boolean))].map(e => opt(e, e, t.ef)).join('')}</select></label>
      <label>Schwerpunkt<input data-b="t:sp" value="${esc(t.sp)}"></label>
      <label>Ausbildungsziel: Die Spieler*innen können …<textarea data-b="t:ziel" rows="3">${esc(t.ziel)}</textarea></label>
      <label>Nebenschwerpunkt<textarea data-b="t:sec" rows="2">${esc(t.sec)}</textarea></label>
      <label>Notizen (Material, Regel-Fokus, Absenzen …)<textarea data-b="t:notes" rows="2">${esc(t.notes)}</textarea></label>
      ${t.rtp ? `<p class="small"><a href="#${kid('/rtp/' + t.rtp.stage + '/' + t.rtp.block)}">→ Plan-Block ${t.rtp.block} ansehen</a></p>` : ''}</details></div>
  <div class="row sum"><span id="sum">${sumHtml(t)}</span><span class="grow"></span><button class="btn sm" data-a="togAll">${t.items.every(i => S.open.has(i.id)) && t.items.length ? 'Alle zuklappen' : 'Alle aufklappen'}</button></div>
  ${t.items.map((it, i) => itemCard(t, it, i)).join('') || '<p class="muted center">Noch keine Blöcke.</p>'}
  <div class="row wrap"><button class="btn pri" data-a="pick">+ Aus Bibliothek</button><button class="btn" data-a="newEx">+ Neue eigene Übung</button><button class="btn gbtn" data-a="addG">+ Goalie-Übung</button></div>
  <div class="row wrap foot">${canShare(t) ? '<button class="btn" data-a="share">Teilen</button>' : ''}<a class="btn" href="#${kid('/t/' + t.id + '/view')}">Übersicht / Drucken</a><button class="btn" data-a="dupT">Duplizieren</button><button class="btn danger" data-a="delT">Löschen</button></div>`;
}

// ---------- Material (Kopfzeile des Trainings) ----------
// Quellen (Vorrang in dieser Reihenfolge): Angabe des Trainers, Merkzettel der Übung, Daten (Goalie/eigene Übung), automatisch aus dem UTP-Text erkannt.
// Quellen: Feld it.mat je Übung (vom Trainer, wird pro Bibliotheks-Übung in DB.notes[key].mat gemerkt und bei neuen Trainings vorbelegt), Material der Goalie-Übungen und eigener Übungen.
const NOMAT = /^(keine?s?|kein material|[-–])$/i;
const matParts = s => String(s || '').split(/[,;\n]+/).map(x => x.trim()).filter(x => x && !NOMAT.test(x));
const matKey = x => norm(x.replace(/^\d+(?:\s*[–-]\s*\d+)?\s*(?:x\s*)?/i, '')).replace(/(en|e|n)$/, '');   // Mengen vorne und Mehrzahl-Endung ignorieren: «10 Bälle» = «Ball», «Tore» = «Tor»
const matNoteKey = it => it.lib || (it.type !== 'athletik' && it.name && libGet(norm(it.name)) ? norm(it.name) : '');
function itemMatTxt(it, t) {   // eigene Angabe hat Vorrang; sonst Merkzettel der Übung bzw. Daten der Übung
  if (it.mat !== undefined) return it.mat;
  const k = matNoteKey(it), e = it.lib && libGet(it.lib);
  return (k && note(k).mat) || (e && e.mat) || ((t && itemEx(it, t)) || {}).m || '';   // zuletzt: aus dem UTP-Text erkannt (build-utp.js)
}
function trainingMat(t) {
  const m = new Map(), add = x => { const k = matKey(x); if (!k) return; const old = m.get(k); if (!old || (/^\d/.test(x) && !/^\d/.test(old))) m.set(k, x); };
  t.items.forEach(it => { matParts(itemMatTxt(it, t)).forEach(add); const g = it.g, x = g && g.mode === 'own' && g.name ? goalieEx(g.name) : null; if (x) matParts(x.mat).forEach(add); });
  return [...m.values()];
}
function matCard(t, mode) {
  const l = trainingMat(t);
  if (!l.length) return mode === 'edit' ? '<p class="small muted matnone">🎒 Material: noch nichts eingetragen – im aufgeklappten Block unter «Material» ergänzen.</p>' : '';
  return `<div class="card matcard"><b>🎒 Material</b> <span class="small">${l.map(esc).join(' · ')}</span></div>`;
}

// ---------- RTP-Zusammenfassung (Erscheinungsform, Schwerpunkt, Ausbildungsziel, Regel-Fokus) ----------
// Liest den Block zur Laufzeit aus dem gespeicherten Bezug t.rtp; ohne Bezug oder bei unbekannter Stufe/unbekanntem Block: null (keine Karte).
function rtpBlockOf(t) {
  const r = t && t.rtp; if (!r || typeof r !== 'object') return null;
  const st = stageById(r.stage), b = st && (st.blocks || []).find(x => x.nr === +r.block);
  return b && b.main ? b : null;
}
// Regelfokus aus dem RTP-Block (wie in der RTP-Zusammenfassung): nur bei der letzten Übung des Trainings (im RTP das Spiel); ohne RTP-Bezug oder ohne Regelfokus nichts.
function regelBox(t, it) {
  if (!t || !it || !t.items.length || t.items[t.items.length - 1] !== it) return '';
  const b = rtpBlockOf(t), regel = b ? [].concat(b.regel || []).filter(Boolean) : [];
  return regel.length ? `<div class="regelbox"><b>Regelfokus:</b> ${regel.map(esc).join(', ')}</div>` : '';
}
function rtpSummary(t, mode) {
  const b = rtpBlockOf(t); if (!b) return '';
  const m = b.main, sec = b.sec, regel = [].concat(b.regel || []).filter(Boolean);
  const ziel = m.ziel ? `Die Spieler*innen können ${esc(String(m.ziel).replace(/^können /, ''))}` : '';
  const secTxt = sec && [sec.sp, sec.ef].filter(Boolean).length ? [sec.sp, sec.ef].filter(Boolean).join(' · ') : '';
  const inner = `${m.ef ? `<div class="small muted">Erscheinungsform</div><p class="rs-v">${esc(m.ef)}</p>` : ''}${m.sp ? `<div class="small muted">Schwerpunkt</div><p class="rs-v"><b>${esc(m.sp)}</b></p>` : ''}${ziel ? `<div class="small muted">Ausbildungsziel</div><p class="rs-v">${ziel}</p>` : ''}${regel.length ? `<div class="small muted">Regel-Fokus</div><p class="rs-v">${regel.map(esc).join(', ')}</p>` : ''}${secTxt ? `<p class="small muted rs-sec">Nebenschwerpunkt: ${esc(secTxt)}</p>` : ''}`;
  if (!inner) return '';
  const title = `<span class="dot" style="background:${efColor(m.ef)}"></span>Überblick: ${esc(m.sp || m.ef || 'Plan-Block')}`;
  if (mode === 'edit') return `<details class="card rtpsum" ${S.sumClosed ? '' : 'open'}><summary>${title}</summary>${inner}</details>`;
  return `<div class="card rtpsum"><b class="rs-h"><span class="dot" style="background:${efColor(m.ef)}"></span>Überblick Plan-Block ${esc(b.nr)}</b>${inner}</div>`;
}

// ---------- Ansicht: Übersicht (lesen/drucken) ----------
function goalieHtml(g, full) {
  if (!g) return '';
  const x = g.mode === 'own' && g.name ? goalieEx(g.name) : null;
  const headTxt = g.mode === 'none' ? 'Nicht im Einsatz' : g.mode === 'own' ? (g.name || 'Eigene Übung') : 'Mit dem Team';
  return `<div class="gbox"><b>🧤 ${esc(headTxt)}</b>${x && full ? `<p>${esc(x.desc)}</p><ul>${[].concat(x.coach || []).map(c => `<li>${esc(c)}</li>`).join('')}</ul>${x.vari ? `<p class="small"><b>Variationen:</b> ${esc(x.vari)}</p>` : ''}${x.mat ? `<p class="small muted">Material: ${esc(x.mat)}</p>` : ''}` : ''}${g.text ? `<p>${nl2br(g.text)}</p>` : ''}</div>`;
}
function viewRead(t) {
  let m = 0;
  return head('Übersicht', `/t/${t.id}`, `<button class="btn" data-a="print">Drucken</button>`, esc(t.title || 'Ohne Titel'), tNav(t, true)) + `
  <div class="card"><h2 class="nomargin">${esc(t.title)}</h2><p class="muted">${[fmtDate(t.date), tTime(t), t.team, t.ort, (stageById(t.stage) || {}).name, total(t) + ' Min.'].filter(Boolean).map(esc).join(' · ')}</p>
    ${t.sp ? `<p><b>${esc(t.sp)}</b>${t.ef ? ` <span class="muted">(${esc(t.ef)})</span>` : ''}</p>` : ''}${t.ziel ? `<p>Ziel: Die Spieler*innen können ${esc(t.ziel.replace(/^können /, ''))}</p>` : ''}
    ${t.sec ? `<p class="small">Nebenschwerpunkt: ${esc(t.sec)}</p>` : ''}${t.notes ? `<p class="small">${nl2br(t.notes)}</p>` : ''}</div>
  ${rtpSummary(t)}${matCard(t)}
  ${t.items.map(it => { const ty = TYPES[it.type] || TYPES.sonst, from = m; m += +it.min || 0; return `<div class="card item" style="--c:${ty[1]}"><div class="row"><b>${esc(it.name || ty[0])}</b><span class="muted nowrap">${from}′–${m}′</span></div>
    <div class="small muted">${esc(ty[0])} · ${esc(it.min)} Min.</div>${regelBox(t, it)}${athHtml(it.ath)}${explain(itemUtp(it, t), itemEx(it, t), 'v:' + it.id)}${it.desc ? `<p>${nl2br(it.desc)}</p>` : ''}${it.coach ? `<p class="small"><b>Coaching:</b> ${nl2br(it.coach)}</p>` : ''}${goalieHtml(it.g, true)}</div>`; }).join('')}${reflCompact(t)}${reflLink(t)}`;
}

// ---------- Ansicht: Hallenmodus ----------
let wake = null;
const mmss = s => `${s < 0 ? '+' : ''}${Math.floor(Math.abs(s) / 60)}:${String(Math.floor(Math.abs(s)) % 60).padStart(2, '0')}`;
function runSet(t, i) { const r = S.run; r.i = Math.max(0, Math.min(t.items.length - 1, i)); r.left = (+t.items[r.i].min || 0) * 60; r.last = Date.now(); r.buzz = false; }
// Stand des Hallenmodus merken: kommt man z. B. vom UTP-Link zurück und die App lädt neu, geht es bei derselben Übung weiter (Timer pausiert).
const RUNKEY = 'unihockey-planer.run';
function runKeep() { const r = S.run; try { if (r) localStorage.setItem(RUNKEY, JSON.stringify({ id: r.id, i: r.i, left: Math.round(r.left), ts: Date.now() })); else localStorage.removeItem(RUNKEY); } catch (e) { /* Speicher nicht verfügbar */ } }
function runLoad(t) { try { const m = JSON.parse(localStorage.getItem(RUNKEY) || 'null'); return m && m.id === t.id && Date.now() - m.ts < 4 * 3600e3 && m.i >= 0 && m.i < t.items.length ? m : null; } catch (e) { return null; } }
addEventListener('pagehide', runKeep); document.addEventListener('visibilitychange', () => { if (document.hidden && S.run) runKeep(); });
function viewRun(t) {
  if (!t.items.length) return head('Hallenmodus', `/t/${t.id}`) + '<p class="muted center">Dieses Training hat noch keine Blöcke.</p>';
  if (!S.run || S.run.id !== t.id) { S.run = { id: t.id, i: 0, on: false }; runSet(t, 0); const m = runLoad(t); if (m) { runSet(t, m.i); S.run.left = m.left; S.run.started = true; } }
  const r = S.run, it = t.items[r.i], ty = TYPES[it.type] || TYPES.sonst, nx = t.items[r.i + 1];
  return `<div class="run" style="--c:${ty[1]}">${crumbBar(true)}<div class="row runtop"><a class="btn sm" href="#${kid('/t/' + t.id)}" data-a="runExit">✕ Beenden</a><span class="grow center">${r.i + 1} / ${t.items.length}</span><span class="muted">${esc(ty[0])}</span></div>
    <div class="dots">${t.items.map((x, i) => `<i data-a="runGo" data-i="${i}" class="${i === r.i ? 'cur' : i < r.i ? 'done' : ''}" style="flex:${+x.min || 1}"></i>`).join('')}</div>
    <h1 class="runname">${esc(it.name || ty[0])}</h1>${regelBox(t, it)}
    <div class="clock ${r.left < 0 ? 'over' : ''}" id="clock">${mmss(r.left)}</div>
    <div class="row center"><button class="btn pri big" data-a="runTog">${r.on ? '❚❚ Pause' : '▶ Start'}</button><button class="btn" data-a="runReset">↺</button></div>
    ${r.i === 0 && !r.started ? reflPrevCard(t) + rtpSummary(t) + matCard(t) + attLink(t) : ''}
    ${it.ath ? `<div class="card">${athHtml(it.ath)}</div>` : ''}${itemUtp(it, t) ? `<div class="card">${explain(itemUtp(it, t), itemEx(it, t), 'run:' + it.id)}</div>` : ''}${it.desc ? `<div class="card"><p>${nl2br(it.desc)}</p></div>` : ''}${it.coach ? `<div class="card"><b>Coaching</b><p>${nl2br(it.coach)}</p></div>` : ''}
    ${goalieHtml(it.g, true)}
    ${nx ? `<p class="muted center small">Als Nächstes: <b>${esc(nx.name || (TYPES[nx.type] || TYPES.sonst)[0])}</b> (${esc(nx.min)}′)</p>` : '<p class="muted center small">Letzter Block</p>'}
    <div class="row runnav"><button class="btn big" data-a="runGo" data-i="${r.i - 1}" ${r.i ? '' : 'disabled'}>‹ Zurück</button>${nx ? `<button class="btn pri big" data-a="runGo" data-i="${r.i + 1}">Weiter ›</button>` : '<button class="btn pri big runend" data-a="runEnd">Training beenden ✓</button>'}</div></div>`;
}
setInterval(() => {
  const r = S.run; if (!r) return; const now = Date.now();
  if (r.on) { r.left -= (now - r.last) / 1000; if (r.left <= 0 && !r.buzz) { r.buzz = true; navigator.vibrate && navigator.vibrate([300, 150, 300]); } }
  r.last = now; const el = $('#clock'); if (el) { el.textContent = mmss(r.left); el.classList.toggle('over', r.left < 0); }
}, 500);
async function wakeLock(on) { try { if (on && navigator.wakeLock) wake = await navigator.wakeLock.request('screen'); else if (wake) { wake.release(); wake = null; } } catch (e) { /* nicht unterstützt */ } }

// ---------- Ansicht: Bibliothek ----------
const KINDS = [['', 'Alle'], ['gp', 'Good Practice'], ['skills', 'Skills'], ['spiel', 'Spiel'], ['warmup', 'Warm-up'], ['athletik', 'Athletik'], ['goalie', '🧤 Goalie'], ['custom', 'Eigene']];
const EXN = new Map();
function exNorm(e) {   // normalisierter UTP-Text einer Übung (einmal berechnet) für die Suche
  if (e.src !== 'rtp') return '';
  let v = EXN.get(e.key); if (v === undefined) { const x = utpEx(e.name, [...e.stages][0]); v = x ? norm(x.s.map(a => a[2]).join(' ')) : ''; EXN.set(e.key, v); }
  return v;
}
function libFiltered() {
  const f = S.lib, q = norm(f.q);
  return lib().filter(e => (!f.kind || (f.kind === 'custom' ? e.src === 'custom' : e.kind === f.kind)) && (!f.stage || e.stages.has(f.stage) || !e.stages.size) && (!f.sp || e.sps.has(f.sp)) && (!q || norm(e.name).includes(q) || [...e.sps].some(s => norm(s).includes(q)) || (q.length > 2 && exNorm(e).includes(q))));
}
function libList() {
  const l = libFiltered(), f = S.lib;
  return `<p class="muted small">${l.length} Übungen</p>` + l.slice(0, f.limit).map(e => { const ty = TYPES[e.kind] || TYPES.sonst; return `<a class="card lcard" style="--c:${ty[1]}" href="#${kid('/lib/x/' + encodeURIComponent(e.key))}"><b>${esc(e.name)}</b>
    <div class="small muted">${esc(ty[0])}${e.src === 'custom' ? ' · eigene' : ''} · ${[...e.stages].join(', ') || 'alle Stufen'}${e.sps.size ? ' · ' + esc([...e.sps].slice(0, 2).join(', ')) : ''}</div></a>`; }).join('') +
    (l.length > f.limit ? `<button class="btn block" data-a="libMore">Mehr anzeigen</button>` : '');
}
function viewLib() {
  const f = S.lib, pt = S.pick && getT(S.pick);
  const sps = [...new Set(lib().filter(e => (!f.stage || e.stages.has(f.stage)) && (!f.kind || e.kind === f.kind)).flatMap(e => [...e.sps]))].sort((a, b) => a.localeCompare(b, 'de'));
  return head(pt ? 'Übung hinzufügen' : 'Bibliothek', pt ? `/t/${pt.id}` : null, pt ? '' : `<a class="btn" href="#${kid('/lib/new')}">+ Eigene</a>`, pt ? `zu: <b>${esc(pt.title)}</b>` : '', ctxBar()) + `
  <input type="search" id="q" data-b="l:q" value="${esc(f.q)}" placeholder="Übung suchen …">
  <div class="chips">${KINDS.map(([k, l]) => `<button class="chip ${f.kind === k ? 'sel' : ''}" data-a="libKind" data-k="${k}">${l}</button>`).join('')}</div>
  <div class="grid2"><select data-b="l:stage" data-r="1">${stageOpts(f.stage, true)}</select><select data-b="l:sp" data-r="1">${opt('', 'Alle Schwerpunkte', f.sp)}${sps.map(s => opt(s, s, f.sp)).join('')}</select></div>
  <div id="liblist">${libList()}</div>`;
}
function usesHtml(e) {
  const by = {}; for (const u of e.uses) { const [st, b] = u.split('|'); (by[st] = by[st] || new Set()).add(+b); }
  return Object.entries(by).map(([st, bs]) => `<div class="small">${esc(st)}: ${[...bs].sort((a, b) => a - b).map(b => `<a href="#${kid('/rtp/' + st + '/' + b)}">Block ${b}</a>`).join(', ')}</div>`).join('');
}
function viewLibItem(e) {
  const ty = TYPES[e.kind] || TYPES.sonst, pt = S.pick && getT(S.pick), nt = note(e.key), lu = e.src === 'rtp' ? utpUrl(e.name, libStage(e)) : '', lx = e.src === 'rtp' ? utpEx(e.name, libStage(e)) : null;
  let body = '';
  if (e.src === 'goalie') body = `<div class="card"><p>${esc(e.desc)}</p><b>Coaching-Punkte</b><ul>${e.coach.map(c => `<li>${esc(c)}</li>`).join('')}</ul>${e.vari ? `<p><b>Variationen:</b> ${esc(e.vari)}</p>` : ''}<p class="small muted">Material: ${esc(e.mat)} · ca. ${e.min} Min. · ${esc(G.cats[e.cat])}</p></div>`;
  else if (e.src === 'custom') body = `<div class="card">${e.desc ? `<p>${nl2br(e.desc)}</p>` : '<p class="muted">Keine Beschreibung.</p>'}${[['mat', 'Material'], ['coach', 'Keypoints'], ['fragen', 'Coachingfragen'], ['leichter', 'Erleichtern'], ['schwerer', 'Erschweren'], ['vari', 'Variieren']].map(([k, l]) => e[k] ? `<p><b>${l}:</b><br>${nl2br(e[k])}</p>` : '').join('')}${e.goalie ? `<div class="gbox"><b>🧤 Goalie</b><p>${nl2br(e.goalie)}</p></div>` : ''}</div>
    <div class="row"><a class="btn" href="#${kid('/lib/edit/' + e.id)}">Bearbeiten</a><button class="btn danger" data-a="delC" data-id="${e.id}">Löschen</button></div>`;
  else body = `${lu ? (lx ? `<div class="card"><b>Erklärung</b><div class="exb">${exBody(lx)}</div>${exLinks(lu, lx)}<p class="small muted nomargin">Quelle: swiss unihockey, Unihockey-Trainingsplaner</p></div>` : `<div class="card">${utpBtn(lu, 'block')}<p class="small muted nomargin">Offizielle Beschreibung, Skizze und Video bei swiss unihockey. Öffnet in einem neuen Tab.</p></div>`) : ''}${e.params ? `<div class="card"><b>Vorgaben aus dem Plan</b>${e.params.map(p => `<div class="small muted" style="margin-top:10px">${esc(p.st)}${p.faktor ? ' · ' + esc(p.faktor) : ''}</div>${athHtml(athData(p))}`).join('')}</div>` : ''}${norm(e.name) === 'swiss way warm up' && SWD ? `<div class="card"><b>Auswahl pro Training</b><p class="small">Beim Hinzufügen steht in der Beschreibung, welche Übungen des Swiss Way Warm-ups an diesem Tag dran sind (Teil 1 Sensorik, Teil 2 Bewegungsvorbereitung, Teil 3 Bewegungskontrolle passend zum Athletik-Schwerpunkt). Jedes Training bekommt eine andere Auswahl; im Training gibt es «Andere Auswahl».</p></div>` : ''}
    <div class="card"><label>🎒 Material (wird beim Hinzufügen ins Training übernommen)<input data-b="n:${esc(e.key)}:mat" value="${esc(nt.mat)}" placeholder="z.B. Hütchen, Bälle, Leibchen"></label>
    <label>Eigene Beschreibung / Notizen<textarea data-b="n:${esc(e.key)}:desc" rows="4" placeholder="Ablauf, Skizze in Worten, Erfahrungen …">${esc(nt.desc)}</textarea></label>
    ${e.kind !== 'athletik' ? `<label>🧤 Goalie-Hinweis zu dieser Übung<textarea data-b="n:${esc(e.key)}:goalie" rows="2" placeholder="${esc(goalieFocus(e.kind, [...e.sps][0], [...e.efs][0]))}">${esc(nt.goalie)}</textarea></label>` : ''}
    ${lu ? '<p class="small muted">Deine Notizen werden beim Hinzufügen ins Training übernommen.</p></div>' : `<p class="small muted">Die offizielle Beschreibung mit Skizze/Video findest du im Unihockey-Trainingsplaner (UTP): Bibliothek → nach dem Namen suchen. Deine Notizen werden beim Hinzufügen ins Training übernommen.</p>
    <button class="btn" data-a="utp" data-n="${esc(e.name)}">Name kopieren &amp; UTP öffnen</button></div>`}
    ${e.uses.size ? `<div class="card"><b>Vorkommen im Plan</b>${usesHtml(e)}</div>` : ''}`;
  return head(pt ? 'Übung ansehen' : 'Übung', '/lib', '', pt ? `für: <b>${esc(pt.title)}</b>` : '', ctxBar()) + `<div class="card item" style="--c:${ty[1]}"><h2 class="nomargin">${esc(e.name)}</h2>
    <div class="chips">${chip(ty[0], ty[1])}${[...e.stages].map(s => chip(s)).join('')}${[...(e.faktoren || [])].map(s => chip(s)).join('')}</div>
    ${e.src === 'custom' && e.efs.size ? `<p class="small">Erscheinungsform: ${esc([...e.efs].join('; '))}</p>` : ''}${[...e.sps].length && (e.src === 'rtp' || e.src === 'custom') ? `<p class="small">Schwerpunkte: ${esc([...e.sps].join(', '))}</p>` : ''}${reflHint(e.key)}</div>${body}
    <button class="btn pri block" data-a="addLib" data-k="${esc(e.key)}">${pt ? `Zu «${esc(pt.title)}» hinzufügen` : 'Zu einem Training hinzufügen'}</button>`;
}
// ---------- Eigene Übung: Formular (Bibliothek und direkt im Training) ----------
// Pflicht: Name, Stufe(n), Erscheinungsform(en), Schwerpunkt(e), Keypoints, Coachingfragen. Gespeichert wird erst, wenn alles ausgefüllt ist.
// S.form (die Übung im Formular) und S.fx (Hilfszustand: bad = fehlende Felder, allSp = alle Schwerpunkte zeigen, tid = Training, adopt = Block, der zur eigenen Übung wird)
// bleiben über Neuzeichnen (Chips) erhalten, solange die Adresse gleich bleibt (S.formKey); render() verwirft sie beim Verlassen.
const EX_REQ = { name: 'Gib einen Namen ein', stages: 'Wähle mindestens eine Stufe', efs: 'Wähle mindestens eine Erscheinungsform', sps: 'Wähle mindestens einen Schwerpunkt', coach: 'Keypoints fehlen', fragen: 'Coachingfragen fehlen' };
const exBlank = t => ({ id: null, name: '', kind: 'gp', stages: [t ? t.stage : DB.stage], efs: t && t.ef ? [efCanon(t.ef)] : [], sps: t && t.sp ? [t.sp] : [], min: 15, mat: '', desc: '', coach: '', fragen: '', leichter: '', schwerer: '', vari: '', goalie: '' });
function formEnsure(init, tid) { const h = route().path; if (!S.form || S.formKey !== h) { S.form = init(); S.fx = { bad: {}, allSp: false, tid: tid || '', adopt: '' }; S.formKey = h; } return S.form; }
const exMissing = f => { const m = {}; if (!String(f.name).trim()) m.name = 1; if (!f.stages.length) m.stages = 1; if (!f.efs.length) m.efs = 1; if (!f.sps.length) m.sps = 1; if (!String(f.coach).trim()) m.coach = 1; if (!String(f.fragen).trim()) m.fragen = 1; return m; };
function exForm(f, tid) {
  const fx = S.fx, bad = k => fx.bad[k] ? ' bad' : '', msg = k => fx.bad[k] ? `<span class="reqmsg">${EX_REQ[k]}</span>` : '', star = '<i class="req" aria-hidden="true">*</i>';
  const efOpts = [...new Set([...R.efs.teta, ...f.efs])], spList = [...new Set([...(fx.allSp ? allSps() : rtpSps(f.stages, f.efs)), ...f.sps])].sort(deSort);
  const chipRow = (list, sel, act) => list.map(v => `<button class="chip ${sel.includes(v) ? 'sel' : ''}" data-a="${act}" data-k="${esc(v)}" aria-pressed="${sel.includes(v)}">${esc(v)}</button>`).join('');
  return `<p class="small muted nomargin">Mit ${star} markierte Felder sind Pflicht. Die Übung wird erst gespeichert, wenn alle ausgefüllt sind.</p>
    <label class="${bad('name').trim()}">Name ${star}<input data-b="c:name" value="${esc(f.name)}" autocomplete="off">${msg('name')}</label>
    <div class="fgrp${bad('stages')}"><div class="flab">Stufe(n) ${star}</div><div class="chips">${chipRow(R.stages.map(s => s.id), f.stages, 'cStage')}</div>${msg('stages')}</div>
    <div class="fgrp${bad('efs')}"><div class="flab">Erscheinungsform(en) ${star}</div><div class="chips wrapt">${chipRow(efOpts, f.efs, 'cEf')}</div>${msg('efs')}</div>
    <div class="fgrp${bad('sps')}"><div class="flab">Schwerpunkt(e) ${star}</div>
      ${spList.length ? `<div class="chips wrapt">${chipRow(spList, f.sps, 'cSp')}</div>` : '<p class="small muted nomargin">Wähle zuerst Stufe und Erscheinungsform: dann erscheinen die passenden Schwerpunkte aus dem Plan.</p>'}
      <button class="btn sm" data-a="cSpAll">${fx.allSp ? 'Nur passende anzeigen' : 'Weitere anzeigen'}</button>${msg('sps')}</div>
    <label class="${bad('coach').trim()}">Keypoints ${star}<textarea data-b="c:coach" rows="3">${esc(f.coach)}</textarea>${msg('coach')}</label>
    <label class="${bad('fragen').trim()}">Coachingfragen ${star}<textarea data-b="c:fragen" rows="3">${esc(f.fragen)}</textarea>${msg('fragen')}</label>
    <h3>Weitere Angaben (freiwillig)</h3>
    <div class="grid2"><label>Typ<select data-b="c:kind">${Object.entries(TYPES).map(([k, v]) => opt(k, v[0], f.kind)).join('')}</select></label><label>Dauer (Min.)<input type="number" inputmode="numeric" data-b="c:min" value="${esc(f.min)}"></label></div>
    <label>🎒 Material<input data-b="c:mat" value="${esc(f.mat || '')}" placeholder="z.B. Hütchen, Bälle, Leibchen"></label>
    <label>Beschreibung<textarea data-b="c:desc" rows="5">${esc(f.desc)}</textarea></label>
    <details><summary>Rad der Variation</summary><label>Erleichtern<textarea data-b="c:leichter" rows="2">${esc(f.leichter)}</textarea></label><label>Erschweren<textarea data-b="c:schwerer" rows="2">${esc(f.schwerer)}</textarea></label><label>Variieren<textarea data-b="c:vari" rows="2">${esc(f.vari)}</textarea></label></details>
    <label>🧤 Goalie-Hinweis<textarea data-b="c:goalie" rows="2">${esc(f.goalie)}</textarea></label>
    <button class="btn pri block" data-a="saveC">${tid ? (fx.adopt ? 'Als eigene Übung speichern' : 'Speichern und ins Training einfügen') : 'Speichern'}</button>${tid ? '<button class="btn block" data-a="newExCancel">Abbrechen</button>' : ''}`;
}
function viewLibForm(id) {
  const c = id ? DB.custom.find(x => x.id === id) : null;
  const f = formEnsure(() => c ? { ...exBlank(), ...JSON.parse(JSON.stringify(c)), stages: strArr(c.stages), efs: strArr(c.efs), sps: strArr(c.sps) } : exBlank());
  return head(c ? 'Übung bearbeiten' : 'Eigene Übung erstellen', '/lib', '', c ? esc(c.name) : 'Wird in der Bibliothek gespeichert', ctxBar()) + `<div class="card">${exForm(f, '')}</div>`;
}
function viewNewEx(t) {   // «Neue eigene Übung» im Training (oder ein freier Block, der zur eigenen Übung wird)
  S.pick = null; const f = formEnsure(() => exBlank(t), t.id), nm = esc(t.title || 'Training');
  return head(S.fx.adopt ? 'Als eigene Übung speichern' : 'Neue eigene Übung', '/t/' + t.id, '', (S.fx.adopt ? 'Block von: ' : 'für: ') + '<b>' + nm + '</b>') + `<div class="card">${exForm(f, t.id)}</div>`;
}

// ---------- Ansicht: RTP ----------
function viewRtp() {
  const st = stageById(DB.stage) || R.stages[0], gc = G.curriculum[st.id];
  const gbox = `<div class="gbox card"><b>🧤 Goalie-Ausbildung ${esc(st.id)}: ${esc(gc.title)}</b><ul class="small">${gc.points.map(p => `<li>${esc(p)}</li>`).join('')}</ul></div>`;
  return head('Rahmentrainingsplan', null, '', S.flow ? 'Neues Training · Stufe und Block wählen' : 'Stufe wählen, dann Block ansehen', ctxBar('block')) + `<div class="chips">${R.stages.map(s => `<button class="chip ${s.id === st.id ? 'sel' : ''}" data-a="stage" data-k="${s.id}">${s.id}</button>`).join('')}</div>
  <div class="card"><h2 class="nomargin">${esc(st.name)}${st.draft ? ' <span class="chip">Arbeitsstand</span>' : ''}</h2><p class="muted small">${esc(st.annahme)}</p>
    <details><summary>Hinweise zum Plan</summary><ul class="small">${R.hints.map(h => `<li>${esc(h)}</li>`).join('')}</ul>
      ${st.notes.map(n => `<b>${esc(n.title)}</b>${n.text.map(x => `<p class="small">${esc(x)}</p>`).join('')}`).join('')}
      ${Object.keys(R.glossary || {}).length ? `<b>Termine &amp; Abkürzungen</b><ul class="small">${Object.entries(R.glossary).map(([k, v]) => `<li><b>${esc(k)}:</b> ${esc(v)}</li>`).join('')}</ul>` : ''}</details>
    <details><summary>Farben der Erscheinungsformen (Spielsituationen)</summary>${R.efs.teta.map(e => `<div class="small"><span class="dot" style="background:${efColor(e)}"></span>${esc(e)}</div>`).join('')}<p class="small muted">Athletik: ${R.efs.athletik.map(esc).join(' · ')}</p></details></div>
  ${S.flow ? '' : gbox}
  <h2>Trainingsblöcke</h2>${st.blocks.map(b => `<a class="card item" style="--c:${efColor(b.main.ef)}" href="#${kid('/rtp/' + st.id + '/' + b.nr)}"><div class="row"><b>Block ${b.nr} · ${esc(b.main.sp || b.main.ef)}</b><span class="muted small nowrap">${esc(b.monat || b.phase)}</span></div>
    <div class="small muted">${esc(b.main.sp ? b.main.ef : b.main.ziel)}${b.weeks.length ? ` · Woche ${b.weeks[0].w}–${b.weeks[b.weeks.length - 1].w}` : ''}${b.sec && b.sec.sp ? ` · Neben: ${esc(b.sec.sp)}` : ''}</div></a>`).join('')}${S.flow ? gbox : ''}`;
}
function viewBlock(st, b) {
  const part = (p, title) => p ? `<div class="card item" style="--c:${efColor(p.ef)}"><div class="small muted">${title} · ${esc(p.ef)}</div>${p.sp ? `<h2 class="nomargin">${esc(p.sp)}</h2>` : ''}
    <p>${p.sp ? 'Die Spieler*innen können ' : ''}${esc(p.ziel.replace(/^können /, ''))}</p>
    ${p.sp ? `<div class="gbox"><b>🧤 Goalie-Fokus</b><p>${esc(goalieFocus('gp', p.sp, p.ef, st.id))}</p></div>` : ''}
    ${p.gp && p.gp.length ? `<b>Good Practice</b><div class="chips">${p.gp.map(n => `<a class="chip" href="#${kid('/lib/x/' + encodeURIComponent(norm(n)))}">${esc(n)}</a>`).join('')}</div>` : ''}</div>` : '';
  const ev = [...b.events, ...b.weeks.flatMap(w => w.events.map(e => `W${w.w}: ${e}`))];
  const weeks = st.slots ? b.weeks.map(w => `<h3>Woche ${w.w}${w.events.length ? ` <span class="muted small">· ${esc(w.events.join(', '))}</span>` : ''}</h3>${w.trainings.map((t, i) => `<div class="card"><div class="row"><b>Training ${i + 1}</b><button class="btn sm pri" data-a="fromRtp" data-s="${st.id}" data-b2="${b.nr}" data-w="${w.w}" data-i="${i}">Training erstellen</button></div>
      ${st.slots.map(s => t[s.key] ? `<div class="slot"><span class="dot" style="background:${TYPES[slotType(s.label)][1]}"></span><span class="muted small">${esc(s.label)} (${esc(s.dur)})</span><br>${s.label === 'Athletik' ? esc(t[s.key]) : `<a href="#${kid('/lib/x/' + encodeURIComponent(norm(t[s.key])))}">${esc(t[s.key])}</a>`}</div>` : '').join('')}</div>`).join('')}`).join('')
    : `<div class="card"><b>Training erstellen</b><p class="small muted">Für diese Stufe gibt der Plan Schwerpunkte und Athletik vor, aber keine einzelnen Trainings. Wähle die Trainingsnummer im Block – die App baut eine Vorlage mit passender Athletik-Einheit.</p>
      <div class="chips">${Array.from({ length: 12 }, (_, i) => `<button class="chip" data-a="fromRtp" data-s="${st.id}" data-b2="${b.nr}" data-w="0" data-i="${i}">${i + 1}</button>`).join('')}</div></div>`;
  const trains = `<h2>Trainings</h2><button class="btn pri block" data-a="planOpen" data-s="${st.id}" data-b2="${b.nr}" data-team="${esc((S.flow && S.flow.team) || '')}" data-auto="1">Ganzen Block mit Datum planen</button>${weeks}`;
  const ath = b.athletik ? `<h2>Athletik</h2><div class="card">${b.athletik.ziele.map(z => `<p class="small">${z.faktor ? `<b>${esc(z.faktor)}:</b> ` : '<b>Ziel:</b> '}${esc(z.text)}</p>`).join('')}</div>
    ${b.athletik.sessions.map(s => `<details class="card"><summary><b>${esc(s.faktor)}</b> <span class="muted small">Woche ${esc(s.woche)} · Training ${esc(s.training)}</span></summary>
      ${s.items.map(it => `<div class="slot"><b>${it.form ? `<a href="#${kid('/lib/x/' + encodeURIComponent(norm(it.form)))}">${esc(it.form)}</a>` : 'Übung'}</b><div class="small">${esc([it.whg, it.serien && it.serien + ' Serien', it.gewicht, it.rhythmus].filter(Boolean).join(' · '))}</div>${it.keypoints ? `<div class="small muted">${esc(it.keypoints)}</div>` : ''}</div>`).join('')}</details>`).join('')}` : '';
  return head(`${st.id} · Block ${b.nr}`, '/rtp', '', S.flow ? 'Neues Training · Training wählen' : st.name, ctxBar('train')) + `<p class="muted small center">${esc(b.monat || b.phase)}${b.weeks.length ? ` · Woche ${b.weeks[0].w}–${b.weeks[b.weeks.length - 1].w}` : ''}</p>
    ${S.flow ? trains : ''}${part(b.main, 'Hauptschwerpunkt')}${part(b.sec, 'Nebenschwerpunkt')}
    ${ev.length || b.regel.length ? `<div class="card">${ev.length ? `<b>Termine / Events</b><div class="chips">${ev.map(e => chip(e)).join('')}</div>` : ''}${b.regel.length ? `<p class="small"><b>Regel-Fokus:</b> ${esc(b.regel.join(', '))}</p>` : ''}</div>` : ''}
    ${S.flow ? '' : trains}${ath}`;
}

// ---------- Ansicht: Saison ----------
function seasonCfg() {   // Konfiguration der Mannschaft des gemeinsamen Filters S.team (leer: allgemeine Konfiguration)
  const tm = teamById(S.team); if (!tm) S.team = '';
  return seasonCfgFor(tm);
}
// Saison: beginnt am 1. Mai. Saisonjahr = Jahr dieses 1. Mai; Januar bis April gehören zur Saison des Vorjahres (2026/27 läuft vom 1.5.2026 bis 30.4.2027).
// Ohne Auswahl gilt automatisch die laufende Saison; S.sYear wählt für diese Sitzung eine andere (nicht gespeichert, damit es nie veraltet).
// Ein eigenes Startdatum steht pro Saison in s.starts[Jahr]. s.start wird bei jedem Aufruf neu berechnet; s.startOwn ist die Vorgängerform von s.starts.
const seasonYearOf = d => d.getMonth() >= 4 ? d.getFullYear() : d.getFullYear() - 1;
const seasonYearNow = () => seasonYearOf(new Date());
const seasonYear = () => +S.sYear || seasonYearNow();
const seasonDefault = (y = seasonYear()) => y + '-05-01';
const seasonLabel = y => y + '/' + String(y + 1).slice(2);
const ISO = /^\d{4}-\d{2}-\d{2}$/;
function seasonStart(s, y = seasonYear()) {
  if (ISO.test(s.startOwn || '')) { const oy = seasonYearOf(pd(s.startOwn)); s.starts = { [oy]: s.startOwn, ...(s.starts || {}) }; delete s.startOwn; save(); }
  const own = (s.starts || {})[y]; return ISO.test(own || '') ? own : seasonDefault(y);
}
function seasonCfgFor(tm) {
  if (tm && !DB.seasons[tm.id]) DB.seasons[tm.id] = { stage: tm.stage, days: [...(tm.days || [2, 4])], time: tm.time || '', hol: [...(DB.season.hol || [])], start: DB.season.start || '', ...(ferRaw(DB.season).length ? { ferien: JSON.parse(JSON.stringify(ferRaw(DB.season))) } : {}) };
  const s = tm ? DB.seasons[tm.id] : DB.season;
  if (tm) s.days = [...new Set(teamSessions(tm).map(x => x.wd))];   // Trainingstage kommen aus den Einheiten der Mannschaft (alte Felder bleiben als Spiegel)
  s.start = seasonStart(s);
  s.stage = s.stage || DB.stage; s.days = s.days || [2, 4]; s.hol = s.hol || [];
  return s;
}
// ---------- Ferien ----------
// s.ferien = [{ id, name, von, bis }] (ISO-Daten, beliebig weit in der Zukunft, unabhängig vom Saisonjahr) in der Saison-Konfiguration der Mannschaft (DB.seasons[teamId]) bzw. in DB.season (ohne Mannschaft). Das Feld ist optional.
// Dieselbe Periode mehrerer Mannschaften hat dieselbe id (Übersicht fasst sie zusammen). Der Mannschaftsraum-Abgleich überträgt die ganze Saison-Konfiguration (SP_SEASON klont alles ausser start/days), also auch ferien.
// Zusammenführung wie bei hol: das neuere tm.u gewinnt die Konfiguration als Ganzes. Ein Löschen taucht darum nicht wieder auf (die Liste des Löschenden ist die neuere); wer gleichzeitig ändert, überschreibt die andere Seite.
// Wirkung: eine Woche ist Ferienwoche, wenn sie in s.hol steht ODER alle Trainingstage der Mannschaft in dieser Woche in Ferien liegen (ferWeek). Sonst entfallen nur die Termine an Ferientagen (ferAt).
const ferRaw = s => Array.isArray(s && s.ferien) ? s.ferien : [];
const ferOk = f => !!f && typeof f.id === 'string' && !!f.id && ISO.test(f.von || '') && ISO.test(f.bis || '') && f.von <= f.bis;
const ferienOf = s => ferRaw(s).filter(ferOk);
const ferAt = (s, date) => ferienOf(s).find(f => f.von <= date && date <= f.bis) || null;
function ferWeek(s, mon, wds) {   // Periode, die alle Trainingstage (ohne Trainingstage: alle 7 Tage) dieser Woche abdeckt, sonst null
  if (!ferRaw(s).length) return null;
  const ps = (wds.length ? wds.map(wd => wdOrd(wd)) : [0, 1, 2, 3, 4, 5, 6]).map(o => ferAt(s, iso(addDays(mon, o))));
  return ps.every(Boolean) ? ps[0] : null;
}
const ferPut = (s, f) => { const l = ferRaw(s).filter(x => x && x.id !== f.id); l.push({ id: f.id, name: f.name, von: f.von, bis: f.bis }); l.sort((a, b) => String(a.von).localeCompare(String(b.von))); s.ferien = l; };
const ferDrop = (s, id) => { const l = ferRaw(s).filter(x => x && x.id !== id); if (l.length) s.ferien = l; else delete s.ferien; };
const canEditTeam = tm => !!tm && !spRo(spOf(tm.id)) && curRole() !== 'F';   // Funktionär und «Nur lesen»-Mannschaften: nur ansehen
const ferTeams = () => DB.teams.filter(canEditTeam);
function ferGroups(tf) {   // Perioden aller Mannschaften (oder einer), gleiche id zusammengefasst, nach Beginn sortiert
  const m = new Map(), add = (f, tm) => { let g = m.get(f.id); if (!g) m.set(f.id, g = { id: f.id, name: String(f.name || ''), von: f.von, bis: f.bis, tms: [], none: false }); if (tm) g.tms.push(tm); else g.none = true; };
  DB.teams.forEach(tm => { if (!tf || tm.id === tf) ferienOf(DB.seasons[tm.id]).forEach(f => add(f, tm)); });
  if (!tf) ferienOf(DB.season).forEach(f => add(f, null));
  return [...m.values()].sort((a, b) => a.von.localeCompare(b.von) || a.bis.localeCompare(b.bis) || a.name.localeCompare(b.name));
}
const ferFind = id => ferGroups('').find(g => g.id === id) || null;
const ferEditable = g => g.tms.some(canEditTeam) || (g.none && curRole() !== 'F');
const ferDays = g => Math.round((pd(g.bis) - pd(g.von)) / 864e5) + 1;
const ferRange = g => g.von === g.bis ? fmtDate(g.von) : fmtDate(g.von) + ' bis ' + fmtDate(g.bis);
const ferChips = g => g.tms.map(tm => `<span class="chip">${teamDot(tm)}${esc(tm.name)}</span>`).join('') + (g.none ? '<span class="chip">ohne Mannschaft</span>' : '');
const ferTrainings = g => DB.trainings.filter(t => { if (!t.date || t.date < g.von || t.date > g.bis || isMatch(t)) return false; const tm = teamOf(t); return tm ? g.tms.some(x => x.id === tm.id) : g.none; }).sort(wkSort);   // schon geplante Trainings (keine Wettkämpfe) in den Ferien
const ferLine = r => {   // Woche nur teilweise in den Ferien: welche Termine entfallen
  if (!r.fer.length) return '';
  const ds = [...new Set(r.fer.map(x => WD[x.sess.wd] + ' ' + dm(pd(x.date))))], nm = [...new Set(r.fer.map(x => x.f.name || 'Ferien'))].join(', ');
  return `<div class="small ferline">🏖 ${esc(nm)}: ${esc(ds.join(', '))} ${ds.length === 1 ? 'entfällt' : 'entfallen'}</div>`;
};
const ferCard = (g, ts) => {
  const n = ts ? ts.length : 0, id = esc(g.id);
  return `<div class="card item" style="--c:#e0a100"><div class="row"><b>🏖 ${esc(g.name || 'Ferien')}</b><span class="small muted">${ferDays(g)} Tag${ferDays(g) === 1 ? '' : 'e'}</span></div><div class="small">${esc(ferRange(g))}</div><div class="chips">${ferChips(g)}</div>
    ${n ? `<p class="small ferwarn nomargin">${n === 1 ? '1 geplantes Training liegt' : n + ' geplante Trainings liegen'} in diesen Ferien. <button class="btn sm" data-a="ferSee" data-id="${id}">Ansehen</button></p>` : ''}
    ${ferEditable(g) ? `<div class="row wrap" style="margin-top:8px"><button class="btn sm" data-a="ferEdit" data-id="${id}">Bearbeiten</button><button class="btn sm danger" data-a="ferDel" data-id="${id}">Löschen</button></div>` : ''}</div>`;
};
function viewFerien() {
  const today = iso(new Date()), gs = ferGroups(''), up = gs.filter(g => g.bis >= today), past = gs.filter(g => g.bis < today).reverse(), can = curRole() !== 'F' && (!DB.teams.length || ferTeams().length > 0);
  return head('Ferien', null, `<button class="btn pri" data-a="ferNew" ${can ? '' : 'disabled'}>+ Ferien</button>`, 'Ferien der Mannschaften') + `
  <div class="card"><p class="small nomargin">Fallen alle Trainingstage einer Woche in die Ferien, rücken die RTP-Wochen nach. Sonst entfallen nur die Trainings an Ferientagen.</p></div>
  ${can ? '' : `<div class="card rotop">🔒 ${curRole() === 'F' ? 'Funktionär – nur ansehen' : 'Nur lesen – Änderungen macht der Haupttrainer'}</div>`}
  ${up.map(g => ferCard(g, ferTrainings(g))).join('') || '<p class="muted center">Noch keine kommenden Ferien eingetragen.</p>'}
  ${past.length ? `<details><summary>Vergangene Ferien (${past.length})</summary>${past.map(g => ferCard(g, null)).join('')}</details>` : ''}`;
}
function ferCanNew() {
  if (curRole() === 'F') { toast('Funktionär – nur ansehen'); return false; }
  if (DB.teams.length && !ferTeams().length) { toast('Nur lesen – Ferien ändert der Haupttrainer'); return false; }
  return true;
}
function ferModal() {
  const F = S.fer, can = ferTeams(), gen = curRole() !== 'F';
  modal(`<h2>${F.id ? 'Ferien bearbeiten' : 'Ferien eintragen'}</h2>
    <label>Name (optional)<input data-b="fe:name" maxlength="40" value="${esc(F.name)}" placeholder="z.B. Herbstferien"></label>
    <div class="grid2"><label>Von<input type="date" data-b="fe:von" value="${esc(F.von)}"></label><label>Bis<input type="date" data-b="fe:bis" value="${esc(F.bis)}"></label></div>
    <div class="small muted" style="margin-top:12px">Für welche Mannschaften?</div>
    ${can.map(tm => `<label class="chk"><input type="checkbox" data-b="fe:t" data-id="${esc(tm.id)}" ${F.tms.includes(tm.id) ? 'checked' : ''}>${teamDot(tm)}${esc(tm.name)}</label>`).join('')}
    ${gen ? `<label class="chk"><input type="checkbox" data-b="fe:none" ${F.none ? 'checked' : ''}>Ohne Mannschaft (allgemeine Planung)</label>` : ''}
    ${F.ro.length ? `<p class="small muted">Nur lesen, bleibt unverändert: ${esc(F.ro.join(', '))}</p>` : ''}
    <p class="small warn" id="ferErr" role="alert"></p>
    <div class="col"><button class="btn pri" data-a="ferSave">Speichern</button><button class="btn" data-a="close">Abbrechen</button></div>`);
}
function ferOpen(o) {   // Vorgabe der Mannschaften: die gewählte Mannschaft (Filter oder Mannschaftsbereich), sonst alle bearbeitbaren
  const f = teamById(tFilter());
  S.fer = { id: o.id || '', name: o.name || '', von: o.von || '', bis: o.bis || '', tms: o.tms || (f && canEditTeam(f) ? [f.id] : ferTeams().map(x => x.id)), none: o.none != null ? o.none : !DB.teams.length, ro: o.ro || [] };
  ferModal();
}
function ferSeeModal(g, list) {
  modal(`<h2>Geplante Trainings in den Ferien</h2><p class="small muted">${esc(g.name || 'Ferien')} · ${esc(ferRange(g))}</p><div class="card">${list.map(t => wkLine(t, true)).join('')}</div><p class="small muted">Die App löscht nichts automatisch. Öffne ein Training, um es zu verschieben oder zu löschen.</p><button class="btn block" data-a="close">Schliessen</button>`);
}

// Einheiten, an denen die Saison plant: die der Mannschaft, sonst die Tage/Startzeit der allgemeinen Konfiguration
const planSessions = (s, tm) => tm ? teamSessions(tm, true) : [...s.days].sort((a, b) => wdOrd(a) - wdOrd(b)).map(wd => ({ id: 'd' + wd, wd, time: s.time || '', min: 0, ort: '' }));
function seasonWeeks(s = seasonCfg(), tm = teamById(S.team)) {
  const st = stageById(s.stage), out = [], days = planSessions(s, tm), wds = [...new Set(days.map(x => x.wd))];
  const flat = st.slots ? st.blocks.flatMap(b => b.weeks.map(w => ({ b, w }))) : null;
  let mon = monday(pd(s.start)), k = 0, cnt = {}, lastB = null;
  for (let i = 0; i < 60; i++, mon = addDays(mon, 7)) {
    const key = iso(mon), holW = s.hol.includes(key), holF = ferWeek(s, mon, wds), hol = holW || !!holF, row = { key, mon, hol, holW, holF, days: [], fer: [] };   // holW: Ferienwoche per Knopf, holF: Periode der Ferienliste (alle Trainingstage in Ferien), fer: einzelne Termine an Ferientagen (Woche nur teilweise betroffen)
    if (flat) { if (k >= flat.length) break; if (!hol) { row.b = flat[k].b; row.w = flat[k].w; k++; } }
    else { const mid = addDays(mon, 3); if (i > 8 && mid.getMonth() === 3) break; row.b = st.blocks.find(b => b.monat === MONTHS[mid.getMonth()]); if (!row.b && !hol) row.pause = true; }
    if (!hol && row.b) days.forEach((se, di) => {
      const d = addDays(mon, wdOrd(se.wd)), fp = ferAt(s, iso(d)); let idx = di;
      if (fp) { row.fer.push({ date: iso(d), sess: se, f: fp }); return; }
      if (!flat) { cnt[row.b.nr] = (cnt[row.b.nr] || 0) + 1; idx = (cnt[row.b.nr] - 1) % 12; }
      row.days.push({ date: iso(d), wd: se.wd, idx, sess: se });
    });
    row.first = !!(row.b && row.b !== lastB && !hol); row.ev = row.w ? row.w.events : (row.first ? row.b.events : []); if (row.b && !hol) lastB = row.b;
    out.push(row);
  }
  return out;
}
// Saison-Ansicht: dieselben Trainings wie Liste und Kalender, nach Wochen geordnet. Freie Einheiten erscheinen als «+»-Chips (mehrere Einheiten am selben Tag werden getrennt geführt).
function missChips(r, byDate, st) {
  const dates = [...new Set(r.days.map(d => d.date))];
  return dates.map(date => {
    const ds = r.days.filter(d => d.date === date), m = matchDay(byDate[date] || [], ds.map(d => d.sess));
    return ds.map((d, i) => m.hit[i] ? '' : `<button class="chip" data-a="sNew" data-s="${st.id}" data-b2="${r.b.nr}" data-w="${r.w ? r.w.w : 0}" data-i="${d.idx}" data-d="${date}" data-x="${esc(d.sess.id)}">+ ${WD[d.wd]} ${dm(pd(date))}${d.sess.time ? ' · ' + d.sess.time : ''}</button>`).join('');
  }).join('');
}
const wkSort = (a, b) => (a.date || '9999').localeCompare(b.date || '9999') || (a.start || '').localeCompare(b.start || '');
function wkLine(t, showTeam) {   // ein Training in der Wochenkarte
  const tm = showTeam && teamOf(t);
  return `<a class="wkt ${t.date && t.date < iso(new Date()) ? 'past' : ''}" href="#${kid('/t/' + t.id)}"><span class="wd">${t.date ? WD[pd(t.date).getDay()] + ' ' + dm(pd(t.date)) : 'ohne Datum'}</span><span class="wt"><b>${tm ? teamDot(tm) : ''}${tIco(t)}${esc(t.title || 'Ohne Titel')}</b><span class="small muted">${esc([tm && tm.name, tTime(t), t.ort].filter(Boolean).join(' · ') || 'ohne Uhrzeit')}</span></span><span class="muted">${tMin(t)}</span></a>`;
}
function viewSeason() {
  const tf = tFilter(), tm = teamById(tf), flow = !!(S.flow && S.flow.k === 'season'), plan = !!tm || !DB.teams.length;   // geplant wird für eine Mannschaft (oder ohne Mannschaften mit der allgemeinen Konfiguration)
  const y = seasonYear(), winFrom = seasonDefault(y), winTo = (y + 1) + '-04-30', today = iso(monday(new Date())), nowChip = chip('diese Woche');
  const all = DB.trainings.filter(t => !tm || (teamOf(t) || {}).id === tm.id), inWin = t => t.date && t.date >= winFrom && t.date <= winTo;
  const byDate = {}, byWeek = {};
  all.forEach(t => { if (!t.date) return; if (!isMatch(t)) (byDate[t.date] = byDate[t.date] || []).push(t); const k = iso(monday(pd(t.date))); (byWeek[k] = byWeek[k] || []).push(t); });   // Wettkämpfe belegen keine Trainingseinheit (nicht in byDate)
  const lines = (k, showTeam) => (byWeek[k] || []).sort(wkSort).map(t => wkLine(t, showTeam)).join('');
  const yearSel = `<label>Saison<select data-b="s:year" data-r="1">${[...new Set([seasonYearNow() - 1, seasonYearNow(), seasonYearNow() + 1, seasonYear()])].sort().map(v => opt(String(v), seasonLabel(v) + (v === seasonYearNow() ? ' (aktuell)' : ''), String(seasonYear()))).join('')}</select></label>`;
  const restCard = rest => rest.length ? `<h2>Weitere Trainings (${rest.length})</h2><div class="card">${rest.sort(wkSort).map(t => wkLine(t, !tm)).join('')}</div><p class="small muted">Diese Trainings liegen ausserhalb der Wochen oben oder haben kein Datum.</p>` : '';
  if (!plan) {   // mehrere Mannschaften, keine gewählt: alle Trainings der Saison nach Kalenderwochen, ohne RTP-Beschriftung (die hängt an der Stufe der Mannschaft)
    const keys = [...new Set(all.filter(inWin).map(t => iso(monday(pd(t.date)))))].sort();
    return trTop('season') + `<div class="card"><b>Saison ${seasonLabel(y)}</b> <span class="muted small">· ${all.filter(inWin).length} Trainings</span>${yearSel}<p class="small muted nomargin">Wähle oben eine Mannschaft, um den RTP-Wochenplan mit Ferienwochen zu sehen und zu planen.</p><p class="small nomargin"><a href="#${kid('/ferien')}">🏖 Ferien eintragen und verwalten</a></p></div>
    ${keys.map(k => `<div class="card week ${k === today ? 'now' : ''}" id="w${k}"><div class="row"><span><b>${dm(pd(k))}–${dm(addDays(pd(k), 6))}</b> ${k === today ? nowChip : ''}</span></div>${lines(k, true)}</div>`).join('') || '<p class="muted center">In dieser Saison gibt es noch keine Trainings.</p>'}
    ${restCard(all.filter(t => !t.date))}`;
  }
  const s = seasonCfg(), st = stageById(s.stage), rows = seasonWeeks(s, tm), rowKeys = new Set(rows.map(r => r.key));
  const rest = all.filter(t => !t.date || (inWin(t) && !rowKeys.has(iso(monday(pd(t.date))))));
  if (!S.spSeen) S.spSeen = {}; if (!s.set && !S.spSeen[tf || '-']) { S.spSeen[tf || '-'] = 1; S.tsec.add('sp'); }   // noch nie eingestellt: Planungsbereich einmal offen zeigen
  const times = tm ? teamSessions(tm).map(x => WD[x.wd] + (x.time ? ' ' + x.time : '')).join(', ') || 'keine Trainingszeit' : s.days.map(d => WD[d]).join(', ');
  const ferLink = flow ? '' : `<p class="small"><a href="#${kid('/ferien')}">🏖 Ferien eintragen und verwalten</a></p>`;
  const panel = `<details class="card tsec" data-k="sp" ${S.tsec.has('sp') ? 'open' : ''}><summary><b>Saison planen</b> <span class="muted small">${esc(st.name)} · ab ${fmtDate(s.start)} · ${esc(times)}</span></summary>
    <div class="grid2"><label>Stufe<select data-b="s:stage" data-r="1">${stageOpts(s.stage)}</select></label>${yearSel}</div>
    <div class="grid2"><label>Saisonstart${(s.starts || {})[seasonYear()] ? ' (eigenes Datum)' : ' (Vorgabe 1. Mai)'}<input type="date" data-b="s:startOwn" data-r="1" value="${esc(s.start)}"></label>${tm ? '<span></span>' : `<label>Startzeit<input type="time" data-b="s:time" value="${esc(s.time || '')}"></label>`}</div>
    ${tm ? `<div class="small muted">Trainingszeiten von ${esc(tm.name)}</div><p class="nomargin">${teamSessions(tm).map(x => esc(sessSummary(tm, x))).join('<br>') || 'Noch keine Trainingszeit.'}</p><p class="small"><a href="#${kid('/team/' + tm.id + '/edit')}">Trainingszeiten bearbeiten</a></p>` : `<div class="small muted">Trainingstage</div><div class="chips">${[1, 2, 3, 4, 5, 6, 0].map(d => `<button class="chip ${s.days.includes(d) ? 'sel' : ''}" data-a="sDay" data-k="${d}">${WD[d]}</button>`).join('')}</div>`}
    <p class="small muted">Der RTP geht von ${st.perWeek} Training(s) pro Woche à ${st.minutes} Min. aus. Einzelne Ferienwochen markierst du unten mit «Ferien», längere Ferien trägst du in der Ferienliste ein – ${st.slots ? 'die RTP-Wochen verschieben sich dann automatisch.' : 'in diesen Wochen werden keine Trainings geplant.'} Freie Einheiten legst du mit «+» an.</p>${ferLink}
    ${flow ? '' : `<button class="btn block" data-a="planOpen" data-team="${esc(tf)}" data-s="${esc(s.stage)}" data-mode="season">Block planen</button>`}</details>`;
  return trTop('season') + `<p class="small muted nomargin">Saison ${seasonLabel(y)} · ${all.filter(inWin).length} Trainings${tm ? ' · ' + esc(tm.name) : ''}</p>${panel}
  ${rows.map(r => `<div class="card week ${r.key === today ? 'now' : ''} ${r.hol ? 'hol' : ''}" ${r.b ? `style="--c:${efColor(r.b.main.ef)}"` : ''} id="w${r.key}">
    <div class="row"><span><b>${dm(r.mon)}–${dm(addDays(r.mon, 6))}</b> ${r.key === today ? nowChip : ''}</span>${r.holF && !r.holW ? `<a class="btn sm pri" href="#${kid('/ferien')}" aria-label="Ferien aus der Ferienliste, Übersicht öffnen">🏖 Ferienliste ›</a>` : `<button class="btn sm ${r.hol ? 'pri' : ''}" data-a="sHol" data-k="${r.key}">${r.hol ? 'Ferien ✓' : 'Ferien'}</button>`}</div>
    ${r.hol ? `<div class="small muted">${r.holF ? '🏖 ' + esc(r.holF.name || 'Ferien') + (r.holW ? ' · Ferienwoche' : ' (aus der Ferienliste)') : 'Ferienwoche'}</div>` : r.b ? `<div class="small"><a href="#${kid('/rtp/' + st.id + '/' + r.b.nr)}">Block ${r.b.nr}${r.w ? ` · RTP-Woche ${r.w.w}` : ''}</a> · ${esc(r.b.main.sp || r.b.main.ef)}</div>${ferLine(r)}
      ${r.first ? `<button class="btn sm" data-a="sBlock" data-k="${r.b.nr}">Ganzen Block ${r.b.nr} planen</button>` : ''}${r.ev.length ? `<div class="chips">${r.ev.map(e => chip('📌 ' + e)).join('')}</div>` : ''}` : '<div class="small muted">Saisonpause / frei</div>'}
    ${lines(r.key, false)}
    ${!r.hol && r.b ? `<div class="chips">${missChips(r, byDate, st)}</div>` : ''}</div>`).join('')}
  ${restCard(rest)}`;
}

function seasonCreate(st, b, w, idx, date, sess, tm) {   // sess = Einheit, auf die das Training fällt (Startzeit, Ort, Dauer); tm = Mannschaft oder null
  const t = st.slots && !(w && w.trainings[idx]) ? newTraining({ stage: st.id, date, ef: b.main.ef, sp: b.main.sp, ziel: b.main.ziel, rtp: { stage: st.id, block: b.nr, week: w ? w.w : 0, idx }, title: `${st.id} · Block ${b.nr} · Zusatztraining` })
    : trainingFromRtp(st.id, b.nr, w ? w.w : 0, idx, date);
  if (tm) applyTeam(t, tm, sess, true); else if (sess && sess.time) t.start = sess.time; save(); return t;
}

// ---------- Ablauf: Block planen ----------
// S.plan = { team, stage, block, mode: 'season' (nach Saisonplan) | 'own' (eigener Start), start, days, time } – die Vorgaben stehen auch in der Adresse (tm, st, bl, md), die Herkunft in o
function openPlan(o) { S.plan = { team: o.team || '', stage: o.stage || '', block: +o.block || 0, mode: o.mode || 'season', start: '', days: null, time: null }; go(kid('/plan', { tm: o.team, st: o.stage, bl: o.block ? String(o.block) : '', md: o.mode })); }
function planInfo(P) {   // wo der Saisonplan den Block vorsieht
  const tm = teamById(P.team), st = stageById(P.stage), b = st && st.blocks.find(x => x.nr === +P.block); if (!b) return null;
  const rows = seasonWeeks({ ...seasonCfgFor(tm), stage: st.id }, tm).filter(r => r.b && r.b.nr === b.nr && !r.hol), days = rows.flatMap(r => r.days);
  if (!rows.length || !days.length) return null;
  const ws = rows.map(r => r.w && r.w.w).filter(Boolean);
  return { rows, first: days[0].date, label: ws.length ? `Woche ${Math.min(...ws)}–${Math.max(...ws)}` : b.monat || b.phase || '' };
}
// Vergleich Einheiten pro Woche (Mannschaft bzw. gewählte Tage) mit den RTP-Trainings pro Woche.
// N = Länge des Blocks in RTP-Wochen (Stufen mit Mikroplanung: seine Wochen; sonst die Wochen des Blocks im Saisonplan, sonst 4), M = Anzahl Trainings (sonst 12).
// exact: gleich viele Einheiten wie RTP-Trainings pro Woche – dann ist «Länge» und «Anzahl» dasselbe.
function planFit(P, st, b, tm) {
  const have = tm ? teamSessions(tm, true).length : (P.mode === 'own' ? (P.days || []).length : seasonCfgFor(null).days.length);
  const rtp = st.slots ? Math.max(0, ...b.weeks.map(w => w.trainings.length)) : st.perWeek, info = st.slots ? null : planInfo(P);
  const N = st.slots ? b.weeks.length : (info ? info.rows.length : 4), M = st.slots ? b.weeks.reduce((a, w) => a + w.trainings.length, 0) : 12;
  const exact = have === rtp && (!st.slots || b.weeks.every(w => w.trainings.length === rtp));
  return { have, rtp, N, M, exact, less: have > 0 && have < rtp, more: have > rtp, slots: !!st.slots };
}
const spanWeeks = (a, z) => Math.round((monday(pd(z)) - monday(pd(a))) / 6048e5) + 1;
// Zwei Arten, den Block zu planen (P.keep): 'len' = ursprüngliche Länge behalten (N RTP-Wochen = N×7 Tage ab Starttermin; jeder 7-Tage-Abschnitt k bekommt die Trainings der RTP-Woche k),
// 'cnt' = ursprüngliche Anzahl Trainings behalten (alle Trainings der Reihe nach auf die Einheiten). P.mode: 'own' = Block jetzt planen (ab Starttermin), 'season' = nach Saisonplan.
function planCompute(P) {
  const tm = teamById(P.team), st = stageById(P.stage), b = st && st.blocks.find(x => x.nr === +P.block), c = { tm, st, b, items: [], skipped: [], hol: 0, holSess: 0, range: null, total: 0, noSess: false, dropped: 0, free: 0, fit: null };
  if (!b) return c;
  const cfg = seasonCfgFor(tm), ts = DB.trainings.filter(t => t.date && !isMatch(t) && (!tm || (teamOf(t) || {}).id === tm.id)), day = date => ts.filter(t => t.date === date);
  const list = st.slots ? b.weeks.flatMap(w => w.trainings.map((_, i) => ({ w, idx: i }))) : Array.from({ length: 12 }, (_, i) => ({ w: null, idx: i }));
  c.total = list.length;
  const fit = c.fit = planFit(P, st, b, tm);
  let start = P.start;
  if (P.mode === 'season') {
    const info = planInfo(P); if (!info) return c;
    if (P.keep === 'cnt' && fit.less) start = info.first; else {
    c.holSess = info.rows.reduce((n, r) => n + r.fer.length, 0);   // Termine an Ferientagen in teilweise betroffenen Wochen
    info.rows.forEach(r => [...new Set(r.days.map(d => d.date))].forEach(date => {
      const ds = r.days.filter(d => d.date === date), m = matchDay(day(date), ds.map(d => d.sess));
      ds.forEach((d, i) => m.hit[i] ? c.skipped.push({ date, sess: d.sess }) : c.items.push({ date, sess: d.sess, w: r.w, idx: d.idx }));
    }));
    return c; }
  }
  if (!start) return c;
  const sess = tm ? teamSessions(tm, true) : (P.days || []).map(wd => ({ id: 'd' + wd, wd, time: P.time || '', min: 0, ort: '' }));
  if (!sess.length) { c.noSess = true; return c; }
  const hol = new Set(cfg.hol || []), seen = new Set(), wds = [...new Set(sess.map(x => x.wd))], holWk = mk => hol.has(mk) || !!ferWeek(cfg, pd(mk), wds);   // Ferienwoche: per Knopf oder alle Trainingstage in einer Ferienperiode
  if (P.mode === 'own' && (P.keep !== 'cnt' || fit.exact)) {   // Länge behalten: N RTP-Wochen = N×7 Tage ab Starttag (eingeschlossen), Abschnitt k (je 7 Tage) bekommt RTP-Woche k; Tage in Ferienwochen entfallen, der Block wird nicht länger
    const from = pd(start); let cnt = 0;
    c.range = { from: start, to: iso(addDays(from, fit.N * 7 - 1)), days: fit.N * 7 };
    for (let k = 0; k < fit.N; k++) {
      const free = [], wk = st.slots ? b.weeks[k] : null;
      for (let o = 0; o < 7; o++) {
        const d = addDays(from, k * 7 + o);
        const ds = sess.filter(x => x.wd === d.getDay()).sort((a, b2) => a.time.localeCompare(b2.time)); if (!ds.length) continue;
        const date = iso(d);
        if (holWk(iso(monday(d))) || ferAt(cfg, date)) { ds.forEach(se => free.push({ date, sess: se, hol: true })); continue; }   // Ferientag: Termin entfällt, die RTP-Woche verschiebt sich nicht
        const m = matchDay(day(date), ds);
        ds.forEach((se, i) => m.hit[i] ? c.skipped.push({ date, sess: se }) : free.push({ date, sess: se }));
      }
      free.forEach((x, i) => {
        if (x.hol) { c.holSess++; return; }
        if (!wk) c.items.push({ date: x.date, sess: x.sess, w: null, idx: cnt++ % 12 }); else if (i < wk.trainings.length) c.items.push({ date: x.date, sess: x.sess, w: wk, idx: i }); else c.free++;
      });
      if (wk && wk.trainings.length > free.length) c.dropped += wk.trainings.length - free.length;
    }
    return c;
  }
  let d = pd(start), q = 0;
  for (let n = 0; n < 800 && q < list.length; n++, d = addDays(d, 1)) {
    const mk = iso(monday(d)); if (holWk(mk)) { seen.add(mk); continue; }
    const ds = sess.filter(x => x.wd === d.getDay()).sort((a, b2) => a.time.localeCompare(b2.time)); if (!ds.length) continue;
    const date = iso(d); if (ferAt(cfg, date)) { c.holSess += ds.length; continue; }
    const m = matchDay(day(date), ds);
    ds.forEach((se, i) => { if (q >= list.length) return; if (m.hit[i]) c.skipped.push({ date, sess: se }); else c.items.push({ date, sess: se, ...list[q++] }); });
  }
  c.hol = seen.size; return c;
}
function viewPlan() {
  const P = S.plan || (S.plan = { team: '', stage: '', block: 0, mode: 'season', start: '', days: null, time: null });
  const tm = teamById(P.team); if (P.team && !tm) P.team = '';
  const gen = seasonCfgFor(null);
  if (!P.stage) P.stage = tm ? seasonCfgFor(tm).stage || tm.stage : gen.stage || DB.stage;
  if (!P.days) { P.days = [...gen.days]; P.time = gen.time || ''; }
  const st = stageById(P.stage) || R.stages[0]; P.stage = st.id;
  if (!st.blocks.some(b => b.nr === +P.block)) P.block = 0;
  const info = P.block ? planInfo(P) : null;
  if (P.block && P.mode === 'season' && !info) P.mode = 'own';
  if (P.mode === 'own' && !P.start) P.start = iso(new Date());
  if (P.keep !== 'cnt') P.keep = 'len';
  const c = P.block ? planCompute(P) : null, n = !P.block ? 1 : (P.mode === 'own' && !P.start ? 2 : 3);
  const first = c && c.items[0], last = c && c.items[c.items.length - 1], who = tm ? tm.name : 'ohne Mannschaft';
  const fit = c && c.fit, perW = x => x === 1 ? 'einmal' : x === 2 ? 'zweimal' : x + '-mal', wk = x => x + ' Woche' + (x === 1 ? '' : 'n'), pl = (x, e, m) => x + ' ' + (x === 1 ? e : m);
  const sh = fit && fit.less && P.mode === 'season' ? fit : null;
  const keepCard = (k, title, body) => `<button class="card choice ${P.keep === k ? 'sel' : ''}" data-a="planKeep" data-k="${k}"><b>${title}</b><span class="small muted">${body}</span></button>`;
  const lenTitle = f => `Ursprüngliche Länge behalten (${wk(f.N)} = ${f.N * 7} Tage)`, cntTitle = f => `Ursprüngliche Anzahl Trainings behalten (${f.M} Trainings)`;
  const lenBody = (f, own) => own ? `Der Block belegt genau ${f.N * 7} Tage ab dem Starttermin (${wk(f.N)} × 7 Tage, unabhängig vom Wochentag des Starts). ${!f.slots ? 'Jede Einheit wird ein Training mit dem Schwerpunkt des Blocks.' : f.less ? 'Pro Abschnitt von 7 Tagen ' + (f.have === 1 ? 'kommt nur das erste Training der RTP-Woche dran, das zweite fällt' : 'kommen nur die ersten ' + f.have + ' Trainings der RTP-Woche dran, die übrigen fallen') + ' weg.' : 'Pro Abschnitt von 7 Tagen kommen die Trainings der RTP-Woche der Reihe nach auf die Einheiten, ' + (f.have - f.rtp === 1 ? 'die zusätzliche Einheit bleibt' : 'die zusätzlichen Einheiten bleiben') + ' frei.'} Ferienwochen verlängern den Block nicht.`
    : !f.slots ? `Der Block dauert ${wk(f.N)}, jede Einheit wird ein Training mit dem Schwerpunkt des Blocks.`
    : f.less ? `Jede Woche bekommt die Trainings ihrer RTP-Woche. Pro Woche ${f.have === 1 ? 'kommt nur das erste RTP-Training dran, das zweite fällt' : 'kommen nur die ersten ' + f.have + ' RTP-Trainings dran, die übrigen fallen'} weg.`
    : `Jede Woche bekommt die Trainings ihrer RTP-Woche. Die ${f.rtp} RTP-Trainings pro Woche kommen der Reihe nach auf die Einheiten, ${f.have - f.rtp === 1 ? 'die zusätzliche Einheit bleibt' : 'die zusätzlichen Einheiten bleiben'} frei.`;
  const rangeTxt = r => `${fmtDate(r.from)} bis ${fmtDate(r.to)} (${wk(r.days / 7)} = ${r.days} Tage)`;
  const sumOf = x => x.range ? ` <br>→ ${pl(x.items.length, 'Training', 'Trainings')}, ${rangeTxt(x.range)}` : x.items.length ? ` <br>→ ${pl(x.items.length, 'Training', 'Trainings')}, ${fmtDate(x.items[0].date)} bis ${fmtDate(x.items[x.items.length - 1].date)} (${wk(spanWeeks(x.items[0].date, x.items[x.items.length - 1].date))})` : '';
  const shortBox = sh ? `<div class="gbox"><b>${esc(tm ? tm.name + ' trainiert' : 'Du trainierst')} ${perW(sh.have)} pro Woche, der RTP sieht ${sh.rtp} Trainings pro Woche vor.</b>
      <p class="small">Wie willst du den Block planen?</p>
      ${keepCard('len', lenTitle(sh), lenBody(sh))}
      ${keepCard('cnt', cntTitle(sh), `Alle ${sh.M} Trainings kommen der Reihe nach ab dem Saisonplan-Start auf die Einheiten. Der Block dauert etwa ${wk(Math.ceil(sh.M / sh.have))} statt ${wk(sh.N)}, die folgenden Blöcke rücken nach hinten.`)}</div>` : fit && fit.exact && P.mode === 'season' ? `<p class="small"><b>Passt genau:</b> ${wk(fit.N)}, ${fit.M} Trainings.</p>` : '';
  const note = !c || !c.items.length ? '' : P.mode === 'season'
    ? (sh ? (P.keep !== 'cnt' ? `<p class="small warn">${c.total - c.items.length} RTP-Training${c.total - c.items.length === 1 ? '' : 's'} dieses Blocks ${c.total - c.items.length === 1 ? 'fällt' : 'fallen'} weg, weil pro Woche nur ${sh.have} Einheit${sh.have > 1 ? 'en' : ''} zur Verfügung ${sh.have > 1 ? 'stehen' : 'steht'}.</p>`
        : `<p class="small muted">Der Block dauert ${wk(spanWeeks(first.date, last.date))} statt ${wk(sh.N)}, weil pro Woche nur ${sh.have} von ${sh.rtp} RTP-Trainings Platz ${sh.have === 1 ? 'hat' : 'haben'}.</p>`)
        : (c.items.length < c.total ? `<p class="small muted nomargin">Der Block hat ${c.total} Trainings; ${c.total - c.items.length} davon fallen nicht in den Saisonplan oder auf schon belegte Tage.</p>` : ''))
    : !c.range ? (fit.N !== spanWeeks(first.date, last.date) ? `<p class="small muted">Der Block dauert ${wk(spanWeeks(first.date, last.date))} (RTP: ${wk(fit.N)}).</p>` : '')
    : `${c.holSess ? `<p class="small warn">${pl(c.holSess, 'Termin entfällt', 'Termine entfallen')} wegen Ferien (Ferienliste oder Ferienwoche der Saison); der Block wird dadurch nicht länger.</p>` : ''}${c.dropped ? `<p class="small warn">${pl(c.dropped, 'RTP-Training', 'RTP-Trainings')} ${c.dropped === 1 ? 'fällt' : 'fallen'} weg, weil in diesen Wochen weniger Einheiten als RTP-Trainings zur Verfügung stehen.</p>` : ''}${c.free ? `<p class="small muted">${pl(c.free, 'Einheit bleibt', 'Einheiten bleiben')} frei, weil der RTP in diesen Wochen weniger Trainings vorsieht.</p>` : ''}`;
  const sessTxt = tm ? teamSessions(tm, true).map(x => esc(sessSummary(tm, x))).join('<br>') || 'Noch keine Trainingszeit' : '';
  let ownBox = '';
  if (P.mode === 'own' && fit) {
    const cl = !fit.exact && planCompute({ ...P, keep: 'len' }), cc = !fit.exact && planCompute({ ...P, keep: 'cnt' });
    ownBox = `<label>Starttermin<input type="date" data-b="p:start" data-r="1" value="${esc(P.start)}"></label>
      ${fit.exact ? `<p class="small"><b>Passt genau:</b> ${wk(fit.N)} = ${fit.N * 7} Tage, ${fit.M} Trainings (${pl(fit.have, 'Einheit', 'Einheiten')} pro Woche).</p>`
        : `<p class="small" style="margin-top:12px"><b>${esc(tm ? tm.name + ' trainiert' : 'Du trainierst')} ${perW(fit.have)} pro Woche, der RTP sieht ${fit.rtp} Trainings pro Woche vor.</b> Wie willst du den Block planen?</p>
        ${keepCard('len', lenTitle(fit), lenBody(fit, true) + sumOf(cl))}
        ${keepCard('cnt', cntTitle(fit), `Alle ${fit.M} Trainings kommen der Reihe nach auf die Einheiten ab dem Starttermin. Der Block dauert dann ${wk(cc.items.length ? spanWeeks(cc.items[0].date, cc.items[cc.items.length - 1].date) : Math.ceil(fit.M / Math.max(1, fit.have)))} statt ${wk(fit.N)}.` + sumOf(cc))}`}
      ${tm ? `<div class="small muted" style="margin-top:10px">Trainingszeiten von ${esc(tm.name)}</div><p class="small nomargin">${sessTxt}</p><p class="small"><a href="#${kid('/team/' + tm.id + '/edit')}">Trainingszeiten bearbeiten</a></p>`
        : `<div class="small muted" style="margin-top:10px">Trainingstage</div><div class="chips">${[1, 2, 3, 4, 5, 6, 0].map(d => `<button class="chip ${P.days.includes(d) ? 'sel' : ''}" data-a="planDay" data-k="${d}">${WD[d]}</button>`).join('')}</div><label>Startzeit<input type="time" data-b="p:time" value="${esc(P.time || '')}"></label>`}`;
  }
  const startCards = P.block ? `<div class="card"><h3 class="nomargin">2 · Start und Länge</h3>
    <button class="card choice ${P.mode === 'own' ? 'sel' : ''}" data-a="planMode" data-k="own"><b>Block jetzt planen</b><span class="small muted">Du wählst den Starttermin (Vorgabe: heute). Die Trainings kommen der Reihe nach auf die Trainingszeiten.</span></button>
    ${ownBox}${P.mode === 'own' || tm ? '' : `<p class="small muted nomargin">Ohne Mannschaft gelten die Trainingstage der allgemeinen Saison-Konfiguration (${gen.days.map(d => WD[d]).join(', ')}).</p>`}
    <button class="card choice ${P.mode === 'season' ? 'sel' : ''}" data-a="planMode" data-k="season" ${info ? '' : 'disabled'}><b>Block nach Saisonplan einplanen</b><span class="small muted">${info ? esc(info.label) + ', ab ' + fmtDate(info.first) : 'Dieser Block liegt nicht im Saisonplan' + (tm ? ' von ' + esc(tm.name) : '') + ' (Saison-Start ' + fmtDate(seasonCfgFor(tm).start) + ').'}</span></button>
    ${shortBox}</div>` : '';
  const prev = c ? `<div class="card item" style="--c:${efColor(c.b.main.ef)}"><h3 class="nomargin">3 · Vorschau</h3>${c.noSess ? '<p class="warn">Keine Trainingszeit vorhanden – lege Trainingstage fest.</p>' : c.items.length ? `<p class="nomargin"><b>${pl(c.items.length, 'Training', 'Trainings')}</b> · ${st.id} · Block ${c.b.nr} (${esc(c.b.main.sp || c.b.main.ef)}) · ${esc(who)}</p><p class="nomargin">${c.range ? rangeTxt(c.range) : `${fmtDate(first.date)} bis ${fmtDate(last.date)} · ${wk(spanWeeks(first.date, last.date))}`}</p>${note}` : '<p class="muted">Keine Trainings zu planen (Datum prüfen).</p>'}
    ${c.skipped.length ? `<p class="small warn">${c.skipped.length} Tag${c.skipped.length > 1 ? 'e sind' : ' ist'} schon mit einem Training belegt und ${c.skipped.length > 1 ? 'werden' : 'wird'} nicht doppelt belegt: ${c.skipped.slice(0, 6).map(x => dm(pd(x.date)) + (x.sess.time ? ' ' + x.sess.time : '')).join(', ')}${c.skipped.length > 6 ? ' …' : ''}${P.mode === 'own' ? (c.range ? ' (diese Termine entfallen, der Block wird nicht länger).' : ' (der Block rückt auf den nächsten freien Termin).') : '.'}</p>` : ''}
    ${c.hol && !c.range ? `<p class="small muted">${c.hol} Ferienwoche${c.hol > 1 ? 'n' : ''} der Saison ${c.hol > 1 ? 'werden' : 'wird'} übersprungen.</p>` : ''}
    ${c.holSess && !c.range ? `<p class="small muted">${pl(c.holSess, 'Termin entfällt', 'Termine entfallen')} wegen Ferien (Ferienliste).</p>` : ''}
    ${c.items.length ? `<details><summary class="small">Alle Termine</summary>${c.items.map(x => `<div class="small">${fmtDate(x.date)}${x.sess.time ? ' · ' + x.sess.time : ''} · ${x.w ? 'Woche ' + x.w.w + ' · ' : ''}Training ${x.idx + 1}</div>`).join('')}</details><button class="btn pri block" data-a="planGo">${pl(c.items.length, 'Training', 'Trainings')} anlegen</button>` : ''}</div>` : '';
  return head('Block planen', null, '', esc(who), ctxBar('plan', n)) + `<div class="card"><h3 class="nomargin">1 · Mannschaft und Block</h3>
    <label>Mannschaft<select data-b="p:team" data-r="1">${opt('', 'Ohne Mannschaft', P.team)}${DB.teams.map(x => opt(x.id, x.name, P.team)).join('')}</select></label>
    <label>Stufe<select data-b="p:stage" data-r="1">${stageOpts(P.stage)}</select></label>
    <label>Block<select data-b="p:block" data-r="1">${opt('', '– Block wählen –', P.block ? String(P.block) : '')}${st.blocks.map(b => opt(String(b.nr), `Block ${b.nr} · ${b.main.sp || b.main.ef} (${b.monat || b.phase})`, String(P.block))).join('')}</select></label></div>
    ${startCards}${prev}`;
}

// ---------- Ansicht: Kalender ----------
function viewCal() {
  const now = new Date(), todayIso = iso(now), tf = tFilter();
  const c = S.cal || (S.cal = { y: now.getFullYear(), m: now.getMonth(), day: todayIso });
  const byDate = {}; DB.trainings.forEach(t => { if (!t.date) return; const tm = teamOf(t); if (tf && (!tm || tm.id !== tf)) return; (byDate[t.date] = byDate[t.date] || []).push(t); });
  const first = new Date(c.y, c.m, 1), start = monday(first), weeks = Math.ceil(((first.getDay() + 6) % 7 + new Date(c.y, c.m + 1, 0).getDate()) / 7);
  const fm = S.calFer, ftm = tf ? [teamById(tf)] : DB.teams, fcf = [...ftm.map(x => (x && DB.seasons[x.id]) || {}), ...(!tf && ferienOf(DB.season).length ? [DB.season] : [])];   // Konfigurationen, deren Ferien der Kalender zeigt
  const fz = k => { const n = fcf.filter(s => ferAt(s, k)).length; return n ? (n === fcf.length ? 2 : 1) : 0; };   // 2 = alle gezeigten Mannschaften in den Ferien, 1 = nur einige
  const cells = []; for (let i = 0; i < weeks * 7; i++) {
    const d = addDays(start, i), k = iso(d), fk = fz(k), ts = byDate[k] || [], cols = ts.map(t => (teamOf(t) || { color: '#6b7785' }).color), ms = ts.map(isMatch);
    cells.push(`<button class="cal-d ${d.getMonth() !== c.m ? 'oth' : ''} ${k === todayIso ? 'today' : ''} ${k === c.day && !fm ? 'sel' : ''} ${fk === 2 ? 'fer' : fk === 1 ? 'ferp' : ''} ${fm && fm.a === k ? 'fsel' : ''}" data-a="calDay" data-d="${k}" aria-label="${WDL[d.getDay()]}, ${dm(d)}${fk ? ', Ferien' : ''}${ts.length ? ', ' + ts.length + ' Training' + (ts.length > 1 ? 's' : '') : ''}"><span class="n">${d.getDate()}</span><span class="dots">${cols.slice(0, 3).map((col, j) => `<i${ms[j] ? ' class="m"' : ''} style="background:${esc(col)}"></i>`).join('')}${cols.length > 3 ? `<b>+${cols.length - 3}</b>` : ''}</span></button>`);
  }
  const day = c.day ? pd(c.day) : null, dts = day ? (byDate[c.day] || []).slice().sort((a, b) => (a.start || '').localeCompare(b.start || '')) : [];
  const card = t => { const tm = teamOf(t); return `<a class="card tcard item ${reflDone(t) ? 'done' : ''}" style="--c:${esc(tm ? tm.color : '#6b7785')}" href="#${kid('/t/' + t.id)}"><div class="row"><b>${tIco(t)}${esc(t.title || 'Ohne Titel')}</b><span class="muted">${tMin(t)}</span></div><div class="muted small">${tm ? teamDot(tm) + '<b>' + esc(tm.name) + '</b> · ' : ''}${[tTime(t), t.ort, tSub(t)].filter(Boolean).map(esc).join(' · ') || 'ohne Uhrzeit'}</div></a>`; };
  const fday = c.day ? ferGroups(tf).filter(g => g.von <= c.day && c.day <= g.bis) : [];
  const fhint = fm ? `<div class="card ferhint"><b>🏖 Ferien eintragen</b><p class="small nomargin">${!fm.a ? 'Schritt 1 von 2: Tippe auf den <b>ersten</b> Ferientag. Mit ‹ › wechselst du den Monat.' : `Schritt 2 von 2: Tippe auf den <b>letzten</b> Ferientag (erster Tag: ${esc(fmtDate(fm.a))}). Für einen einzelnen Tag tippst du denselben Tag nochmals an.`}</p><button class="btn sm" data-a="calFerX" style="margin-top:6px">Abbrechen</button></div>` : '';
  return trTop('cal') + fhint + `
  <div class="row calnav"><button class="btn" data-a="calNav" data-d="-1" aria-label="Voriger Monat">‹</button><b class="grow center">${MONTHS[c.m]} ${c.y}</b><button class="btn" data-a="calNav" data-d="1" aria-label="Nächster Monat">›</button><button class="btn sm" data-a="calToday">Heute</button></div>
  <div class="cal"><div class="cal-h">${[1, 2, 3, 4, 5, 6, 0].map(d => `<span>${WD[d]}</span>`).join('')}</div><div class="cal-g">${cells.join('')}</div></div>
  ${fm ? '' : `<div class="row wrap" style="margin-top:10px"><button class="btn" data-a="calFer">🏖 Ferien eintragen</button><a class="btn" href="#${kid('/ferien')}">Ferien ansehen</a></div>`}
  ${fm ? '' : day ? `<h2>${WDL[day.getDay()]}, ${dm(day)}${day.getFullYear()}</h2>${fday.map(g => ferCard(g)).join('')}${dts.map(card).join('') || '<p class="muted">An diesem Tag ist kein Training geplant.</p>'}<button class="btn pri block" data-a="newT" data-team="${esc(tf)}" data-date="${c.day}">+ Training an diesem Tag</button>` : '<p class="muted small center">Tippe auf einen Tag, um seine Trainings zu sehen oder eines anzulegen.</p>'}`;
}

// ---------- Ansichten: Mannschaften ----------
const teamInfo = tm => [(stageById(tm.stage) || {}).name].filter(Boolean);
const sessLines = tm => teamSessions(tm).map(x => `<div class="small">${esc(sessSummary(tm, x))}</div>`).join('') || '<div class="small muted">Noch keine Trainingszeit</div>';
function viewTeams() {
  const today = iso(new Date());
  return head('Mannschaften', null, `<a class="btn pri" href="#/team/new">+ Neu</a>`) + doneBar('/teams') + (DB.teams.length ? DB.teams.map(tm => {
    const ts = teamTrainings(tm), next = ts.filter(t => t.date >= today).sort((a, b) => a.date.localeCompare(b.date))[0];
    return `<a class="card item" style="--c:${esc(tm.color)}" href="#/team/${tm.id}"><div class="row"><b>${esc(tm.name)}${SYNC_ON && spOf(tm.id) ? ' <span title="Mit Co-Trainern abgeglichen">🔄</span>' : ''}</b><span class="muted small">${ts.length} Training${ts.length === 1 ? '' : 's'}</span></div><div class="small muted">${esc(teamInfo(tm).join(' · '))}</div><div class="muted">${sessLines(tm)}</div><div class="small">${next ? 'Nächstes: ' + esc(fmtDate(next.date)) : 'Kein kommendes Training'}</div></a>`;
  }).join('') : `<div class="card empty"><h2>Noch keine Mannschaft</h2><p>Lege deine Mannschaft an (Name, Stufe, Farbe, Ort, Trainingstage). Dann planst du ihre Trainings und die Saison direkt dort und siehst sie im Kalender in ihrer Farbe.</p><p><a class="btn pri" href="#/team/new">Mannschaft anlegen</a></p></div>`);
}
function viewTeam(id) {
  const tm = teamById(id); if (!tm) return head('Mannschaft', '/teams') + '<p class="muted center">Mannschaft nicht gefunden.</p>';
  const today = iso(new Date()), all = teamTrainings(tm).sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999') || (a.start || '').localeCompare(b.start || '')), up = all.filter(t => !t.date || t.date >= today), past = all.filter(t => t.date && t.date < today).reverse();
  const card = t => `<a class="card tcard ${t.date && t.date < today ? 'past' : ''} ${reflDone(t) ? 'done' : ''}" href="#${kid('/t/' + t.id)}"><div class="row"><b>${tIco(t)}${esc(t.title || 'Ohne Titel')}</b><span class="muted">${tMin(t)}</span></div><div class="muted small">${metaLine(t, false)}</div>${reflTag(t)}<div class="bar">${t.items.map(i => `<i style="flex:${+i.min || 1};background:${(TYPES[i.type] || TYPES.sonst)[1]}"></i>`).join('')}</div></a>`;
  return head(tm.name, '/teams', `<a class="btn" href="#${kid('/team/' + tm.id + '/edit')}">Bearbeiten</a>`, esc((stageById(tm.stage) || {}).name || '')) + doneBar('/team/' + tm.id) + `
  <div class="card item" style="--c:${esc(tm.color)}"><div class="small muted">Trainingszeiten (Vorgaben für neue Trainings)</div>${sessLines(tm)}</div>
  <div class="small muted">Einzeln</div><div class="row wrap"><button class="btn pri" data-a="newT" data-team="${tm.id}">+ Training</button><button class="btn" data-a="matchNew" data-team="${tm.id}">+ Wettkampf</button></div><div class="small muted" style="margin-top:10px">Mehrere Trainings auf einmal</div><div class="row wrap"><button class="btn" data-a="teamSeason" data-k="${tm.id}">Saison planen</button><button class="btn" data-a="planOpen" data-team="${tm.id}" data-mode="season">Block planen</button></div><div class="row wrap" style="margin-top:10px"><button class="btn" data-a="calTeam" data-k="${tm.id}">Kalender</button><a class="btn" href="#${kid('/ferien')}">🏖 Ferien</a>${canShareTeam(tm) ? `<button class="btn" data-a="teamShare" data-k="${tm.id}">Mannschaft teilen</button>` : ''}</div>
  ${spCard(tm)}${memCard(tm)}${playersCard(tm)}${awSection(tm)}${rbCard(tm)}<h2>Kommende Trainings (${up.length})</h2>${up.map(card).join('') || '<p class="muted">Noch nichts geplant. Tippe auf «+ Training», «Block planen» oder «Saison planen».</p>'}
  ${past.length ? `<details><summary>Vergangene Trainings (${past.length})</summary>${past.map(card).join('')}</details>` : ''}`;
}
function viewTeamForm(id) {
  const tm = id ? teamById(id) : null;
  if (id && !tm) return head('Mannschaft', '/teams') + '<p class="muted center">Mannschaft nicht gefunden.</p>';
  if (!S.mf || S.mf.key !== (id || 'new')) S.mf = tm ? { ...JSON.parse(JSON.stringify(tm)), sessions: JSON.parse(JSON.stringify(teamSessions(tm))), minEdited: 1, key: id } : { key: 'new', id: null, name: '', stage: DB.stage, color: TEAM_COLORS[DB.teams.length % TEAM_COLORS.length], ort: '', sessions: [{ id: uid(), wd: 2, time: '', min: (stageById(DB.stage) || R.stages[0]).minutes, ort: '' }] };
  const f = S.mf, n = tm ? teamTrainings(tm).length : 0;
  return head(tm ? 'Mannschaft bearbeiten' : 'Neue Mannschaft', tm ? '/team/' + tm.id : '/teams', '', tm ? esc(tm.name) : 'Name, Stufe und Vorgaben festlegen') + `<div class="card">
    <label>Name<input data-b="m:name" value="${esc(f.name)}" placeholder="z.B. D2-Junioren"></label>
    <label>Stufe<select data-b="m:stage" data-r="1">${stageOpts(f.stage)}</select></label>
    <div class="small muted" style="margin-top:10px">Farbe</div><div class="chips">${TEAM_COLORS.map(c => `<button class="chip swatch ${f.color === c ? 'sel' : ''}" style="--c:${c};background:${c}" data-a="mColor" data-k="${c}" aria-label="Farbe ${c}"></button>`).join('')}</div>
    <label>Ort / Halle (Standard)<input data-b="m:ort" value="${esc(f.ort)}" placeholder="Halle"></label>
    <div class="small muted" style="margin-top:14px"><b>Trainingszeiten</b> – jede Einheit der Woche mit eigenem Tag, Start, Dauer und Ort</div>
    ${f.sessions.map((x, i) => `<div class="sess"><div class="sgrid"><label>Wochentag<select data-b="ms:${esc(x.id)}:wd">${[1, 2, 3, 4, 5, 6, 0].map(d => opt(String(d), WDL[d], String(x.wd))).join('')}</select></label><label>Start<input type="time" data-b="ms:${esc(x.id)}:time" value="${esc(x.time)}"></label><label>Min.<input type="number" inputmode="numeric" data-b="ms:${esc(x.id)}:min" value="${esc(x.min || '')}" placeholder="${(stageById(f.stage) || {}).minutes || ''}"></label></div>
      <div class="row"><label class="grow">Ort / Halle<input data-b="ms:${esc(x.id)}:ort" value="${esc(x.ort)}" placeholder="${esc(f.ort || 'wie Standard')}"></label><button class="btn sm danger" data-a="mDelS" data-id="${esc(x.id)}" aria-label="Trainingszeit ${i + 1} entfernen">Entfernen</button></div></div>`).join('') || '<p class="small muted">Noch keine Trainingszeit – ohne sie plant die Saison keine Tage.</p>'}
    <button class="btn block" data-a="mAddS">+ Trainingszeit hinzufügen</button>
    <p class="small muted">Diese Zeiten füllen neue Trainings (Datum → passende Einheit: Start, Ort, Dauer) und die Saisonplanung der Mannschaft vor. Zwei Einheiten am selben Tag sind möglich.</p>
    <button class="btn pri block" data-a="saveTeam">Speichern</button>${tm && !(spOf(tm.id) || {}).via ? `<button class="btn danger block" data-a="delTeam" data-id="${tm.id}">Mannschaft löschen${n ? ` (${n} Trainings)` : ''}</button>` : ''}</div>`;
}

// ---------- Spielerliste, Anwesenheit, Export für J+S ----------
const attLink = t => {
  const tm = teamOf(t), pl = playersOf(tm).length;
  return `<a class="card attlink" href="#${kid('/t/' + t.id + '/att')}"><b>👥 Anwesenheit</b><span class="muted small">${tm ? (pl ? attCount(t, tm) + ' von ' + pl + ' anwesend' : 'Spielerliste anlegen') : 'Mannschaft nötig'}</span><span class="muted">›</span></a>`;
};
const attSum = (t, tm) => `${attCount(t, tm)} von ${playersOf(tm).length} anwesend`;
const attBody = (t, tm, pl) => `
  <div class="row sum"><b id="attn">${attSum(t, tm)}</b><button class="btn sm" data-a="attAll">Alle anwesend</button><button class="btn sm" data-a="attNone">Keine</button></div>
  ${pl.map(p => `<button class="att ${attOf(t)[p.id] ? 'on' : ''}" data-a="attTog" data-id="${esc(p.id)}" aria-pressed="${attOf(t)[p.id] ? 'true' : 'false'}"><span class="box"></span><span class="grow"><b>${esc(pName(p))}</b>${p.rn || p.role === 'L' ? `<br><span class="small muted">${[p.rn && '#' + p.rn, p.role === 'L' && 'Leiter/in'].filter(Boolean).map(esc).join(' · ')}</span>` : ''}</span></button>`).join('')}`;   // Zähler, «Alle anwesend» und Abhak-Liste (auch im Abschluss-Ablauf)
function viewAtt(t) {
  const tm = teamOf(t), pl = playersOf(tm), hd = head('Anwesenheit', '/t/' + t.id, '', esc(t.title || 'Ohne Titel')) + `<div class="muted small">${metaLine(t, true)}</div>`;
  if (!tm) return hd + `<div class="card empty"><p>Dieses Training gehört zu keiner Mannschaft. Wähle im Training eine Mannschaft, dann kannst du ihre Spieler*innen abhaken.</p><p><a class="btn pri" href="#${kid('/t/' + t.id)}">Zum Training</a> <a class="btn" href="#/teams">Mannschaften</a></p></div>`;
  if (!pl.length) return hd + `<div class="card empty"><p>Für «${esc(tm.name)}» gibt es noch keine Spielerliste. Lege sie an, dann kannst du hier pro Training abhaken, wer da war.</p><p><button class="btn pri" data-a="toPlayers" data-k="${esc(tm.id)}">Zur Spielerliste</button></p></div>`;
  return hd + `<div class="card">${isMatch(t) ? '<b>J+S-Aktivitätstyp: Wettkampf</b>' : `<label>J+S-Aktivitätstyp<select data-b="t:jsType">${JS_TYPES.map(k => opt(k, k, jsTypeOf(t))).join('')}</select></label>`}<p class="small muted nomargin">Wird beim Export für J+S verwendet. Bei «Wettkampf» und «Trainingstag» bleiben Startzeit und Ort in der Datei leer.</p></div>
  ${attBody(t, tm, pl)}
  <p class="small muted">Die Anwesenheit bleibt auf diesem Gerät und wird beim Teilen des Trainings nicht mitgegeben.</p>`;
}

function playersCard(tm) {
  const l = playersOf(tm), dk = dupKeys(tm), hasDup = Object.values(dk).some(n => n > 1);
  return `<details class="card tsec" data-k="pl" ${S.tsec.has('pl') ? 'open' : ''}><summary><b>Spielerliste</b> <span class="muted small">${l.length ? l.length + (l.length === 1 ? ' Person' : ' Personen') : 'noch leer'}</span></summary>
    <p class="small muted">Pro Person nur Name, Rolle und Rückennummer. Der Name muss in der Mannschaft eindeutig sein. Die Liste bleibt auf diesem Gerät und geht beim Teilen eines Trainings nie mit.</p>
    ${hasDup ? `<p class="small warn">Es gibt gleiche Namen. ${DUP_HINT}</p>` : ''}
    ${l.map(p => `<button class="prow" data-a="plEdit" data-tm="${esc(tm.id)}" data-id="${esc(p.id)}"><span class="pn">${esc(pName(p))}</span><span class="small muted">${[p.rn && '#' + p.rn, p.role === 'L' && 'Leiter/in'].filter(Boolean).map(esc).join(' · ')}</span>${dk[nameKey(p)] > 1 ? '<span class="small warn">Name doppelt</span>' : ''}<span class="muted">›</span></button>`).join('')}
    ${l.length ? '' : '<p class="small muted">Noch niemand erfasst. Du kannst dich selbst als Leiter/in eintragen.</p>'}
    <div class="row wrap" style="margin-top:10px"><button class="btn" data-a="plAdd" data-tm="${esc(tm.id)}" data-role="T">+ Spieler/in</button><button class="btn" data-a="plAdd" data-tm="${esc(tm.id)}" data-role="L">+ Leiter/in</button><button class="btn" data-a="plBulk" data-tm="${esc(tm.id)}">Mehrere einfügen</button></div></details>`;
}
function playerModal() {
  const f = S.pf;
  modal(`<h2>${f.id ? 'Person bearbeiten' : 'Person hinzufügen'}</h2>
    <label>Name<input data-b="pl:name" value="${esc(f.name)}" placeholder="z. B. Anna Muster" autocomplete="off"></label>
    <div class="grid2"><label>Rückennummer (optional)<input inputmode="numeric" data-b="pl:rn" value="${esc(f.rn)}" autocomplete="off"></label><label>Rolle<select data-b="pl:role">${opt('T', 'Teilnehmer/in', f.role)}${opt('L', 'Leiter/in', f.role)}</select></label></div>
    ${f.err ? `<p class="small warn">${esc(f.err)}</p>` : ''}
    <p class="small muted">Es werden bewusst nur Name, Rolle und Rückennummer gespeichert (keine J+S-Personennummer, kein Geburtsdatum, keine AHV-Nummer, keine Adresse). Der Name muss in der Mannschaft eindeutig sein.</p>
    <div class="row wrap"><button class="btn pri" data-a="plSave">Speichern</button>${f.id ? '<button class="btn danger" data-a="plDel">Entfernen</button>' : ''}<button class="btn" data-a="close">Abbrechen</button></div>`);
}
function bulkModal() {
  const b = S.pb, tm = teamById(b.tm), prev = b.prev;
  modal(`<h2>Mehrere Personen einfügen</h2><p class="small">Eine Person pro Zeile, der Name so, wie er in der Liste stehen soll (z. B. «Anna Muster» oder «Daniel M.»). Du kannst eine Liste aus Excel oder einem Dokument einfügen. Zahlen am Zeilenende (frühere J+S-Nummern) werden nicht gespeichert. Gleiche Namen sind nicht möglich – bei zwei Personen mit demselben Namen ergänze z. B. einen zweiten Buchstaben (Daniel M. / Daniel Mü.).</p>
    <textarea rows="7" data-b="pb:text" placeholder="Anna Muster&#10;Beispiel, Ben&#10;Chiara Probe" autocomplete="off">${esc(b.text)}</textarea>
    <label class="chk"><input type="checkbox" data-b="pb:leader" ${b.leader ? 'checked' : ''}>Als Leiter/in eintragen</label>
    ${prev ? `<p class="small nomargin"><b>${prev.length} Person${prev.length === 1 ? '' : 'en'} erkannt</b> – prüfe die Namen:</p><ul class="small">${prev.slice(0, 40).map(p => `<li><b>${esc(p.name)}</b>${p.cut ? ' <span class="muted">(Nummer abgeschnitten)</span>' : ''}${p.dup ? ' <span class="warn">' + esc(DUP_HINT) + ' Wird nicht hinzugefügt.</span>' : ''}</li>`).join('')}${prev.length > 40 ? `<li>… und ${prev.length - 40} weitere</li>` : ''}</ul>${prev.some(p => p.cut) ? '<p class="small muted">Zahlen am Zeilenende werden nicht übernommen – die App speichert keine J+S-Nummern.</p>' : ''}` : ''}
    <div class="row wrap"><button class="btn ${prev ? '' : 'pri'}" data-a="pbPrev">Prüfen</button>${prev ? `<button class="btn pri" data-a="pbAdd">${prev.filter(p => !p.dup).length} hinzufügen</button>` : ''}<button class="btn" data-a="close">Abbrechen</button></div>`);
}
const isDupPlayer = (tm, p) => { const k = nameKey(p); return !!k && playersOf(tm).some(x => nameKey(x) === k); };
const bulkMark = (tm, list) => { const seen = new Set(); return list.map(p => { const k = nameKey(p), dup = isDupPlayer(tm, p) || (!!k && seen.has(k)); if (k) seen.add(k); return { ...p, dup }; }); };   // schon in der Liste oder weiter oben in der Eingabe

// Anwesenheit / J+S auf der Mannschaftsseite
function awRange(tm) {
  const s = DB.seasons[tm.id], def = s ? seasonStart(s, seasonYearNow()) : seasonDefault(seasonYearNow());
  if (!S.aw || S.aw.id !== tm.id) S.aw = { id: tm.id, from: '', to: '' };
  return { from: S.aw.from || def, to: S.aw.to || iso(new Date()) };
}
const awTrainings = (tm, r) => teamTrainings(tm).filter(t => t.date && t.date >= r.from && t.date <= r.to).sort((a, b) => a.date.localeCompare(b.date) || (a.start || '').localeCompare(b.start || ''));
const dmy = s => { const [y, m, d] = s.split('-'); return `${d}.${m}.${y}`; };
function awSection(tm) {
  const pl = playersOf(tm), r = awRange(tm), ts = awTrainings(tm, r), rec = ts.filter(t => attCount(t, tm) > 0);
  let body;
  if (!pl.length) body = '<p class="small muted">Lege zuerst die Spielerliste an. Dann hakst du in jedem Training ab, wer da war, und siehst hier die Übersicht.</p>';
  else body = `<div class="grid2"><label>Von<input type="date" data-b="aw:from" data-r="1" value="${esc(r.from)}"></label><label>Bis<input type="date" data-b="aw:to" data-r="1" value="${esc(r.to)}"></label></div>
    ${ts.length ? `<div class="tscroll"><table class="aw"><thead><tr><th>Name</th><th>Anwesend</th>${ts.map(t => `<th><a href="#${kid('/t/' + t.id + '/att')}" aria-label="Anwesenheit ${esc(fmtDate(t.date))}">${dm(pd(t.date))}</a></th>`).join('')}</tr></thead><tbody>
      ${pl.map(p => { const n = rec.filter(t => attOf(t)[p.id]).length; return `<tr><th>${esc(pName(p))}</th><td class="tot">${rec.length ? n + '/' + rec.length + ' · ' + Math.round(100 * n / rec.length) + '%' : '–'}</td>${ts.map(t => attCount(t, tm) ? `<td class="${attOf(t)[p.id] ? 'y' : 'n'}">${attOf(t)[p.id] ? '✓' : '·'}</td>` : '<td class="x">–</td>').join('')}</tr>`; }).join('')}</tbody></table></div>
      <p class="small muted">${ts.length} Training${ts.length === 1 ? '' : 's'} im Zeitraum, bei ${rec.length} ist die Anwesenheit erfasst («–» = nicht erfasst, zählt nicht mit). Tippe auf ein Datum, um die Anwesenheit zu bearbeiten.</p>` : '<p class="small muted">In diesem Zeitraum gibt es keine Trainings dieser Mannschaft.</p>'}
    <div class="col"><button class="btn pri" data-a="awExport" data-tm="${esc(tm.id)}" data-k="awk">AWK für J+S exportieren (CSV)</button><button class="btn" data-a="awExport" data-tm="${esc(tm.id)}" data-k="act">Aktivitäten exportieren (CSV)</button></div>
    <p class="small muted">Für die Abrechnung bei Jugend+Sport (Import in die NDS, Nationale Datenbank Sport). Die AWK-Datei enthält Namen statt J+S-Nummern, die du vor dem Import mit «Suchen und Ersetzen» austauschst. Vor dem Download siehst du, was auffällt.</p>`;
  return `<details class="card tsec" data-k="aw" ${S.tsec.has('aw') ? 'open' : ''}><summary><b>Anwesenheit / J+S</b></summary>${body}</details>`;
}

// Export für J+S: CSV nach den Vorlagen von jugendundsport.ch (Datenimport): Semikolon, UTF-8 mit BOM, CRLF, feste Kopfzeile
const JS_AWK = 'PERSONENNUMMER;FUNKTION;DATUM;AKTIVITAETSTYP;ZEIT;DAUER;ORT', JS_ACT = 'AKTIVITAETSTYP;DATUM;ZEIT;DAUER;ORT;FOKUS';
const JS_DUR = { Training: [60, 75, 90, 120, 150, 180, 210, 240, 270, 300], Trainingstag: [240, 300] };
const csvCell = v => { v = String(v ?? '').replace(/[\r\n]+/g, ' ').trim(); return /[;"]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
const csvName = p => plName(p).replace(/[;"\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Ohne Namen';   // AWK: der Name genau wie erfasst, ohne Semikolon, Anführungszeichen und Zeilenumbruch
const jsMin = t => +t.min || total(t) || 0;   // J+S: geplante Trainingsdauer (Feld «Dauer», Hallenzeit), sonst Summe der Blöcke
function jsExport(tm, kind) {
  const r = awRange(tm), ts = awTrainings(tm, r), pl = playersOf(tm), awk = kind === 'awk', rows = [], issues = [], names = new Set(), seenP = new Map(), used = new Set(); let wk = false;
  ts.forEach(t => {
    const type = jsTypeOf(t), min = jsMin(t), lab = `${fmtDate(t.date)} «${t.title || 'Ohne Titel'}»`, tr = type === 'Training';
    if (awk && !attCount(t, tm)) { issues.push(`${lab}: Anwesenheit nicht erfasst – nicht in der Datei.`); return; }
    if (tr) { const miss = [!t.start && 'Startzeit', !t.ort && 'Ort'].filter(Boolean); if (miss.length) { issues.push(`${lab}: ${miss.join(' und ')} fehlt (bei «Training» Pflicht) – nicht in der Datei. Ergänze es im Training und exportiere nochmals.`); return; } }
    if (type === 'Wettkampf') { if (!wk) issues.push('Wettkampf: J+S verlangt je nach Nutzergruppe eine Dauer oder keine. Prüfe das beim Import in der NDS.'); wk = true; }
    else if (!min || !JS_DUR[type].includes(min)) issues.push(`${lab}: Dauer ${min || 'leer'} Min. – J+S akzeptiert je nach Sportart nur bestimmte Werte, z. B. 60, 75, 90. Der Wert steht trotzdem in der Datei.`);
    const zeit = tr ? t.start : '', ort = tr ? t.ort : '', base = [dmy(t.date), type, zeit, min || '', ort];
    if (awk) { pl.forEach(p => { if (!attOf(t)[p.id]) return; const nm = csvName(p); names.add(nm); seenP.set(p.id, p); rows.push([nm, p.role === 'L' ? 'Leiter/in' : 'Teilnehmer/in', ...base]); used.add(t.id); }); }
    else { rows.push([type, dmy(t.date), zeit, min || '', ort, '']); used.add(t.id); }
  });
  if (awk) { const dk = dupKeys(tm), d = [...new Set([...seenP.values()].filter(p => dk[nameKey(p)] > 1).map(csvName))]; if (d.length) issues.unshift(`Gleicher Name mehrfach in der Mannschaft: ${d.join(', ')}. Mit «Ersetzen» liessen sich diese Personen nicht auseinanderhalten. Ändere einen der Namen in der Spielerliste (z. B. Daniel M. / Daniel Mü.) und exportiere nochmals.`); }
  const text = '﻿' + [awk ? JS_AWK : JS_ACT, ...rows.map(x => x.map(csvCell).join(';'))].join('\r\n') + '\r\n';
  return { kind, rows: rows.length, nt: used.size, issues, names: [...names].sort((a, b) => a.localeCompare(b, 'de')), text, from: r.from, to: r.to, name: `${awk ? 'awk' : 'aktivitaeten'}_${norm(tm.name).replace(/ /g, '-') || 'mannschaft'}${awk ? '_NAMEN_ERSETZEN' : ''}_${r.from}_${r.to}.csv` };
}
function jsModal(tm, kind) {
  const r = S.jsx = jsExport(tm, kind), act = kind === 'act';
  modal(`<h2>${act ? 'Aktivitäten für J+S' : 'Anwesenheitskontrolle (AWK) für J+S'}</h2>
    ${act ? '<div class="warnbox"><b>Achtung:</b> Beim Import von Aktivitäten in der NDS gehen alle bereits im Kurs erfassten Aktivitäten samt Anwesenheiten verloren (Angabe des BASPO). Das BASPO empfiehlt, den Import erst nach Abschluss des Kurses zu machen und nicht parallel in der NDS und anderswo zu verwalten.</div>' : ''}
    <p>${r.rows ? `<b>${r.rows} Zeile${r.rows === 1 ? '' : 'n'}</b> aus ${r.nt} Training${r.nt === 1 ? '' : 's'}, ${dmy(r.from)} bis ${dmy(r.to)}.` : '<b>Für diesen Zeitraum gibt es nichts zu exportieren.</b>'}</p>
    ${r.issues.length ? `<div class="gbox"><b>Das fällt auf</b><ul class="small">${r.issues.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>` : '<p class="small muted">Beim Prüfen ist nichts aufgefallen.</p>'}
    <p class="small"><b>Reihenfolge in der NDS:</b> zuerst die Personen, dann die Aktivitäten, dann die Anwesenheitskontrolle. Personen und Aktivitäten müssen im Kurs schon erfasst sein. Importiere erst nach Kursende.</p>
    ${act ? '' : `<div class="gbox"><b>So geht es mit den Namen</b><ol class="small"><li>Datei in Excel oder einem Editor öffnen.</li><li>Mit «Suchen und Ersetzen» jeden Namen in der Spalte PERSONENNUMMER durch die J+S-Personennummer aus der NDS ersetzen. In Excel «Gesamten Zelleninhalt vergleichen» ankreuzen, sonst wird «Anna Muster» auch in «Anna Musterfrau» ersetzt.</li><li>Als CSV (UTF-8) speichern.</li><li>In der NDS importieren.</li></ol>
      <p class="small nomargin"><b>Diese ${r.names.length} Name${r.names.length === 1 ? '' : 'n'} musst du ersetzen</b> (genau so, wie sie in der Spielerliste stehen):</p><ul class="small" style="max-height:30vh;overflow:auto">${r.names.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>
    <p class="small warn">Die Datei enthält Namen von Kindern. Lösche sie nach dem Import, auch aus dem Download-Ordner und aus Mails oder Cloud-Ablagen.</p>`}
    <p class="small muted">Ob die NDS die Datei annimmt, zeigt sich erst beim Import; hier lässt sich das nicht vorab prüfen.</p>
    <div class="row wrap"><button class="btn pri" data-a="awDownload" ${r.rows ? '' : 'disabled'}>Herunterladen</button><button class="btn" data-a="close">Abbrechen</button></div>`);
}

// Mannschaft teilen (Kopie weitergeben, kein Abgleich). Format: { v: 2, k: 'team', t: Trainings, m: [Mannschaft (+ players nur auf Wunsch)], c, n, s: { teamId: Saison-Einstellung } }
const qrSvg = (url, msg) => { try { const q = qrcode(0, 'L'); q.addData(url, 'Byte'); q.make(); return q.createSvgTag({ cellSize: 4, margin: 2, scalable: true }); } catch (e) { return `<p class="small muted">${msg}</p>`; } };
async function buildTeamShare() {
  const o = S.tsh, tm = teamById(o.id); if (!tm) return;
  const today = iso(new Date()), all = teamTrainings(tm), ts = o.which === 'none' ? [] : o.which === 'all' ? all : all.filter(t => !t.date || t.date >= today), c = [], n = {}, seen = new Set();
  ts.forEach(t => t.items.forEach(it => { const cx = customOf(it); if (cx && !seen.has(cx.id)) { seen.add(cx.id); c.push(cx); } for (const k of [it.lib, matNoteKey(it)]) if (k && DB.notes[k]) n[k] = DB.notes[k]; }));
  const data = { v: 2, k: 'team', t: ts.map(slim), m: [teamMeta(tm, o.pl)], c, n };
  if (DB.seasons[tm.id]) data.s = { [tm.id]: JSON.parse(JSON.stringify(DB.seasons[tm.id])) };
  const seq = buildTeamShare.n = (buildTeamShare.n || 0) + 1, url = appUrl() + '#i=' + await pack(data); if (seq !== buildTeamShare.n || !S.tsh) return;
  S.share = { url, t: { title: tm.name }, data, file: `mannschaft-${norm(tm.name).replace(/ /g, '-')}.json`, text: 'Unihockey-Trainingsplaner, Mannschaft: ' + tm.name };
  const up = all.filter(t => !t.date || t.date >= today).length;
  modal(`<h2>«${esc(tm.name)}» teilen</h2><p class="small">Du gibst eine Kopie weiter: Mannschaft (Name, Stufe, Farbe, Trainingszeiten, Saison-Einstellung) und, wenn du willst, ihre Trainings samt den eigenen Übungen und Notizen darin. Anwesenheiten und Spieler-Notizen gehen nie mit. Danach gleicht sich nichts mehr ab; wer etwas ändert, teilt neu.</p>
    <label>Trainings mitgeben<select data-b="tsh:which">${opt('up', `Nur kommende (${up})`, o.which)}${opt('all', `Alle (${all.length})`, o.which)}${opt('none', 'Keine', o.which)}</select></label>
    <label class="chk"><input type="checkbox" data-b="tsh:pl" ${o.pl ? 'checked' : ''}>Spielerliste mitgeben (Namen, Rolle, Rückennummer)</label>
    ${o.pl ? '<p class="small warn">Der Link enthält dann Personendaten, auch von Kindern. Schicke ihn nur direkt an die Person, die ihn braucht – nicht in Gruppenchats und nicht öffentlich.</p>' : ''}
    <div class="qr">${qrSvg(url, 'Für einen QR-Code ist das zu umfangreich – nutze den Link oder die Datei.')}</div>
    <div class="row wrap"><button class="btn pri" data-a="shNative">Teilen …</button><button class="btn" data-a="shCopy">Link kopieren</button><button class="btn" data-a="shFile">Als Datei</button><button class="btn" data-a="close">Schliessen</button></div>`);
}

// ---------- Training abschliessen: Anwesenheit, Reflexion ----------
// Optionales Feld am Training: t.refl = { at (ms, beim Abschliessen gesetzt), goal 0|1|2 (Ziel erreicht: nicht|teilweise|ja), int/conc/lead 1–5, items: { <itemId>: { v: 1|0|-1, why } }, good, change, players: { <playerId>: { k: 'plus'|'foerdern', note } } }.
// t.reflSeen = true: die Karte «Vom letzten Training» wurde weggetippt. «Fertig» ist eine Reflexion mit at > 0; Entwürfe (ohne at) bleiben am Training, zählen aber nirgends.
// Spieler-Notizen (refl.players) sind Personendaten: slim() entfernt sie beim Teilen (wie t.att); sie gehen nur im Mannschaftsraum (ganzes Training, verschlüsselt) und in die eigene Datensicherung mit.
const RF_GOAL = ['Nicht', 'Teilweise', 'Ja'];
const RF_SC = [
  { k: 'int', t: 'Intensität', s: 'Intensität', ends: ['zu tief', 'passend', 'zu hoch'], txt: ['zu tief', 'eher tief', 'passend', 'eher hoch', 'zu hoch'], lo: 'zu tief', mid: 'passend', hi: 'zu hoch' },
  { k: 'conc', t: 'Konzentration / Engagement der Spieler', s: 'Konzentration', ends: ['unkonzentriert', 'mittel', 'voll dabei'], txt: ['unkonzentriert', 'eher schwach', 'mittel', 'gut', 'voll dabei'], lo: 'schwach', mid: 'mittel', hi: 'gut' },
  { k: 'lead', t: 'Eigene Leitung (Erklärungen, Organisation)', s: 'Leitung', ends: ['holprig', 'solide', 'souverän'], txt: ['holprig', 'eher holprig', 'solide', 'gut', 'souverän'], lo: 'holprig', mid: 'solide', hi: 'souverän' }
];
const RF_VOTE = [[1, '👍', 'Gut'], [0, '➖', 'Mittel'], [-1, '👎', 'Schlecht']];
const RF_RECENT = 30 * 864e5;   // «Reflexion offen» nur bei Trainings der letzten 30 Tage
const reflOf = t => t && t.refl && typeof t.refl === 'object' ? t.refl : null;
const reflDone = t => { const r = reflOf(t); return !!(r && +r.at > 0); };
const reflEdit = t => t.refl = reflOf(t) || {};
const reflItem = (t, id) => { const m = (reflOf(t) || {}).items; return m && typeof m === 'object' && m[id] && typeof m[id] === 'object' ? m[id] : {}; };
const reflPast = t => !!t.date && t.date <= iso(new Date());
const reflKey = it => it.lib || norm(it.name || '');   // Bibliotheks-Schlüssel der Übung (Übungen aus dem RTP haben kein it.lib: dort ist es der normierte Name)
function reflFill(t) {   // 5 Bereiche: Ziel, Skalen, Übungen, «Was hat funktioniert», «Was ändere ich» (Wettkampf: reflFillM)
  if (isMatch(t)) return reflFillM(t);
  const r = reflOf(t) || {};
  return [[0, 1, 2].includes(r.goal), RF_SC.some(s => +r[s.k] > 0), t.items.some(i => [1, 0, -1].includes(reflItem(t, i.id).v)), !!String(r.good || '').trim(), !!String(r.change || '').trim()].filter(Boolean).length;
}
const reflProg = t => { const n = Math.min(5, reflFill(t)); return `<b>${n} von 5 ausgefüllt</b><span class="rfbarw"><i style="width:${n * 20}%"></i></span>`; };
const reflUp = t => { const e = $('#rfprog'); if (e) e.innerHTML = reflProg(t); };
const pk = (on, attrs, label, cls = '') => `<button class="pk ${cls} ${on ? 'sel' : ''}" aria-pressed="${on ? 'true' : 'false'}" ${attrs}>${label}</button>`;
const pkMark = (el, on) => [...el.parentElement.children].forEach(b => { const s = b === el && on; b.classList.toggle('sel', s); b.setAttribute('aria-pressed', s ? 'true' : 'false'); });
// Antwort-Texte, kompakt
const reflScaleTxt = (r, s) => +r[s.k] >= 1 && +r[s.k] <= 5 ? s.txt[+r[s.k] - 1] : '';
// Das Training davor (dieselbe Mannschaft, nächstes Datum davor), nur wenn es eine fertige Reflexion hat
function reflPrev(t) {
  const tm = teamOf(t); if (!tm || !t.date) return null;
  const key = x => (x.date || '') + ' ' + (x.start || ''), before = teamTrainings(tm).filter(x => x !== t && x.date && key(x) < key(t)).sort((a, b) => key(b).localeCompare(key(a)))[0];
  return before && !isMatch(before) && reflDone(before) ? before : null;   // nach einem Wettkampf zeigt matchPrevCard dessen Punkte
}
function reflPrevCard(t) { return matchPrevCard(t) + trainingPrevCard(t); }
function trainingPrevCard(t) {
  if (t.reflSeen) return '';
  const p = reflPrev(t); if (!p) return '';
  const ch = String(p.refl.change || '').trim(), bad = p.items.filter(i => reflItem(p, i.id).v === -1);
  if (!ch && !bad.length) return '';
  const d = pd(p.date);
  return `<div class="card rfprev"><div class="row"><b class="grow">Vom letzten Training <span class="muted small">${WD[d.getDay()]}, ${dm(d)}</span></b><button class="btn sm" data-a="reflSeen" aria-label="Wegtippen">✕</button></div>
    ${ch ? `<p><b>Ändern:</b> ${esc(ch)}</p>` : ''}${bad.map(i => { const w = String(reflItem(p, i.id).why || '').trim(); return `<p class="small">👎 ${esc(i.name || (TYPES[i.type] || TYPES.sonst)[0])}${w ? ' – ' + esc(w) : ''}</p>`; }).join('')}</div>`;
}
// Hinweis zu einer Übung aus allen Reflexionen (Bibliothek, Editor): «Zuletzt: 👍 2× · 👎 1× (‹Grund›)»
function reflHint(key) {
  if (!key) return '';
  let up = 0, mid = 0, down = 0, why = '', whyAt = -1;
  for (const t of DB.trainings) {
    if (!reflDone(t)) continue;
    for (const it of t.items) {
      if (reflKey(it) !== key) continue; const x = reflItem(t, it.id);
      if (x.v === 1) up++; else if (x.v === 0) mid++; else if (x.v === -1) { down++; const w = String(x.why || '').trim(), at = +t.refl.at || 0; if (w && at >= whyAt) { why = w; whyAt = at; } }
    }
  }
  if (!up && !mid && !down) return '';
  return `<p class="small rfhint">Zuletzt: ${[up && '👍 ' + up + '×', mid && '➖ ' + mid + '×', down && '👎 ' + down + '×'].filter(Boolean).join(' · ')}${why ? ` (‹${esc(why.length > 80 ? why.slice(0, 80) + '…' : why)}›)` : ''}</p>`;
}
// Symbol in Trainingsliste und Mannschaftsseite (tippen: Reflexion öffnen)
function reflTag(t) {
  if (S.sel || !t.date || (!t.items.length && !isMatch(t)) || !reflPast(t)) return '';
  if (reflDone(t)) return `<div class="rftag ok" role="button" data-a="reflOpen" data-id="${t.id}">✓ Reflexion${isMatch(t) && mResult(t) ? ' · ' + esc(mResult(t)) : ''}${[0, 1, 2].includes(t.refl.goal) ? ' · Ziel: ' + RF_GOAL[t.refl.goal] : ''}</div>`;
  if (pd(t.date).getTime() < Date.now() - RF_RECENT) return '';
  return `<div class="rftag" role="button" data-a="reflOpen" data-id="${t.id}">✎ Reflexion offen</div>`;
}
const reflLink = t => !reflPast(t) ? '' : `<a class="card attlink noprint" href="#${kid('/t/' + t.id + '/end/2')}"><b>✎ Reflexion</b><span class="muted small">${reflDone(t) ? '✓ ausgefüllt' + ([0, 1, 2].includes(t.refl.goal) ? ' · Ziel: ' + RF_GOAL[t.refl.goal] : '') : 'noch offen'}</span><span class="muted">›</span></a>`;
// Kompakte Darstellung (Übersicht, Druck); Spieler-Notizen erscheinen hier bewusst nicht
function reflCompact(t) {
  if (!reflDone(t)) return '';
  const r = t.refl, l = [];
  if ([0, 1, 2].includes(r.goal)) l.push(`<b>Ziel erreicht:</b> ${RF_GOAL[r.goal]}`);
  const sc = RF_SC.filter(s => reflScaleTxt(r, s)).map(s => `${s.s}: ${reflScaleTxt(r, s)}`); if (sc.length) l.push(sc.map(esc).join(' · '));
  const ex = RF_VOTE.map(([v, ic]) => { const n = t.items.filter(i => reflItem(t, i.id).v === v).map(i => { const w = v === -1 ? String(reflItem(t, i.id).why || '').trim() : ''; return esc(i.name || (TYPES[i.type] || TYPES.sonst)[0]) + (w ? ' (' + esc(w) + ')' : ''); }); return n.length ? `${ic} ${n.join(', ')}` : ''; }).filter(Boolean);
  if (ex.length) l.push(ex.join('<br>'));
  if (String(r.good || '').trim()) l.push(`<b>Hat funktioniert:</b> ${nl2br(r.good)}`);
  if (String(r.change || '').trim()) l.push(`<b>Nächstes Mal ändern:</b> ${nl2br(r.change)}`);
  return `<div class="card rfcard"><b>✎ Reflexion</b>${l.map(x => `<p class="small">${x}</p>`).join('')}</div>`;
}
// Anwesenheit (Schritt 1) und Reflexion (Schritt 2); Route /t/<id>/end/1 und /t/<id>/end/2
function viewEnd(t, step) {
  const tm = teamOf(t), pl = playersOf(tm), sub = esc(t.title || 'Ohne Titel');
  if (step === 1) {
    const body = !tm ? '<div class="card empty"><p>Dieses Training gehört zu keiner Mannschaft, darum gibt es keine Anwesenheitsliste.</p></div>'
      : !pl.length ? `<div class="card empty"><p>Für «${esc(tm.name)}» gibt es noch keine Spielerliste. Du kannst sie später bei der Mannschaft anlegen.</p></div>` : `<h2>Wer war da?</h2>${attBody(t, tm, pl)}`;
    return head(isMatch(t) ? 'Wettkampf abschliessen' : 'Training abschliessen', null, '', sub, ctxBar('end', 1)) + `<div class="muted small">${metaLine(t, true)}</div>${body}<button class="btn pri block" data-a="endNext">Weiter zur Reflexion ›</button>`;
  }
  if (isMatch(t)) return viewEndMatch(t);
  const r = reflOf(t) || {}, b = rtpBlockOf(t), ziel = String((b && b.main && b.main.ziel) || t.ziel || '').replace(/^können /, ''), sp = (b && b.main && b.main.sp) || t.sp, prev = reflPrev(t);
  const scales = RF_SC.map(s => `<div class="rfs"><div><b>${esc(s.t)}</b> <span class="muted small" id="rfv-${s.k}">${reflScaleTxt(r, s) ? '· ' + esc(reflScaleTxt(r, s)) : ''}</span></div>
    <div class="scale">${[1, 2, 3, 4, 5].map(n => pk(+r[s.k] === n, `data-a="reflScale" data-k="${s.k}" data-v="${n}" aria-label="${esc(s.txt[n - 1])}"`, n, n === 3 ? 'mid' : '')).join('')}</div>
    <div class="scale-l small muted"><span>${esc(s.ends[0])}</span><span>${esc(s.ends[1])}</span><span>${esc(s.ends[2])}</span></div></div>`).join('');
  const rows = t.items.map(it => {
    const x = reflItem(t, it.id), ty = TYPES[it.type] || TYPES.sonst;
    return `<div class="rfx" style="--c:${ty[1]}"><div class="row"><span class="nm">${esc(it.name || ty[0])} <span class="muted small">${esc(it.min)}′</span></span><div class="pick3">${RF_VOTE.map(([v, ic, lab]) => pk(x.v === v, `data-a="reflVote" data-id="${esc(it.id)}" data-v="${v}" aria-label="${lab}"`, ic)).join('')}</div></div>
      <label class="rfwhy" ${x.v === -1 ? '' : 'hidden'}>Warum / was ändern?<textarea data-b="rf:why:${esc(it.id)}" rows="2">${esc(x.why || '')}</textarea></label></div>`;
  }).join('');
  const present = pl.filter(p => attOf(t)[p.id]), plist = present.length ? present : pl, pm = r.players && typeof r.players === 'object' ? r.players : {};
  const players = tm && pl.length ? `<details class="card rfpl" ${S.rfPl ? 'open' : ''}><summary><b>Spieler</b> <span class="muted small">optional – wer fiel auf?</span></summary>
    <p class="small muted">Für Gespräche und Beurteilung. Die Notizen bleiben auf deinem Gerät (und im Mannschaftsraum) und gehen beim Teilen nie mit.</p>
    ${plist.map(p => { const x = pm[p.id] && typeof pm[p.id] === 'object' ? pm[p.id] : {}; return `<div class="rfp"><div class="row"><span class="nm">${esc(pName(p))}</span><div class="pick3 wide">${pk(x.k === 'plus', `data-a="reflPl" data-id="${esc(p.id)}" data-k="plus"`, '⭐ Stark')}${pk(x.k === 'foerdern', `data-a="reflPl" data-id="${esc(p.id)}" data-k="foerdern"`, '🌱 Fördern')}</div></div>
      <label class="rfwhy" ${x.k ? '' : 'hidden'}>Notiz zu ${esc(pName(p))}<textarea data-b="rf:pn:${esc(p.id)}" rows="2">${esc(x.note || '')}</textarea></label></div>`; }).join('')}</details>` : '';
  return head('Training abschliessen', null, '', sub, ctxBar('end', 2)) + `<div class="muted small">${metaLine(t, true)}</div>
  ${prev && String(prev.refl.change || '').trim() ? `<div class="card rfprev small"><b>Dein Vorsatz vom letzten Mal:</b> ${esc(String(prev.refl.change).trim())}</div>` : ''}
  <div class="card"><h3 class="nomargin">Ziel erreicht?</h3>${ziel || sp ? `<p class="small rfz">${sp ? `<b>${esc(sp)}</b> – ` : ''}${ziel ? 'Die Spieler*innen können ' + esc(ziel) : ''}</p>` : ''}
    <div class="pick3">${RF_GOAL.map((l, i) => pk(r.goal === i, `data-a="reflGoal" data-v="${i}"`, l)).join('')}</div></div>
  <div class="card"><h3 class="nomargin">Wie war das Training?</h3>${scales}</div>
  ${t.items.length ? `<div class="card"><h3 class="nomargin">Übungen</h3><p class="small muted nomargin">Ein Tipp pro Übung. Das taucht bei der Übung wieder auf.</p>${rows}</div>` : ''}
  <div class="card"><label class="nomargin">Was hat funktioniert? (1 Satz)<textarea data-b="rf:good" rows="2" placeholder="z.B. Die Passübung lief flüssig, alle waren aktiv.">${esc(r.good || '')}</textarea></label>
    <label>Was ändere ich nächstes Mal? (1 konkreter Punkt)<textarea data-b="rf:change" rows="2" placeholder="z.B. Station 2 kleiner machen und mehr Pässe verlangen.">${esc(r.change || '')}</textarea></label></div>
  ${players}
  <div class="rfbar"><div class="rfprog" id="rfprog">${reflProg(t)}</div><button class="btn pri" data-a="reflSave">Speichern und abschliessen</button></div>`;
}
// Rückblick auf der Mannschaftsseite: letzte Reflexionen und Häufigkeiten
function rbCard(tm) {
  const ts = teamTrainings(tm).filter(reflDone).sort((a, b) => (b.date || '').localeCompare(a.date || '') || (+b.refl.at || 0) - (+a.refl.at || 0)), last = ts.slice(0, 5), rec = ts.filter(t => !isMatch(t)).slice(0, 10);
  const freq = s => { const v = rec.map(t => +t.refl[s.k]).filter(n => n >= 1 && n <= 5); if (v.length < 3) return ''; const lo = v.filter(n => n <= 2).length, hi = v.filter(n => n >= 4).length, m = v.length - lo - hi, h = v.length / 2; const w = lo > h ? s.lo : hi > h ? s.hi : m > h ? s.mid : ''; return w ? `${s.s} meist ${w}` : ''; };
  const g = [0, 1, 2].map(i => [i, rec.filter(t => t.refl.goal === i).length]).filter(x => x[1]), ml = mScore(ts.filter(isMatch).flatMap(mGames)), fl = [ml.n ? `Wettkämpfe: ${ml.s} S · ${ml.u} U · ${ml.v} N, Tore ${ml.gf}:${ml.ga}` : '', ...RF_SC.map(freq), g.length ? 'Ziel erreicht: ' + g.reverse().map(([i, n]) => RF_GOAL[i] + ' ' + n + '×').join(' · ') : ''].filter(Boolean);
  return `<details class="card tsec" data-k="rb" ${S.tsec.has('rb') ? 'open' : ''}><summary><b>Reflexion</b> <span class="muted small">${ts.length ? ts.length + (ts.length === 1 ? ' Eintrag' : ' Einträge') : 'noch leer'}</span></summary>
    ${ts.length ? `${fl.length ? `<p class="small">${fl.map(esc).join('<br>')}</p>` : ''}${last.map(t => { const d = pd(t.date), r = t.refl, mt = isMatch(t), int = mt ? '' : reflScaleTxt(r, RF_SC[0]), ch = String(r.change || '').trim(); return `<a class="rbrow" href="#${kid('/t/' + t.id + '/end/2')}"><span class="small muted">${WD[d.getDay()]}, ${dm(d)}</span> ${[mt && '🏆 ' + (mResult(t) || 'Wettkampf'), [0, 1, 2].includes(r.goal) && 'Ziel: ' + RF_GOAL[r.goal], int && 'Intensität: ' + int].filter(Boolean).map(esc).join(' · ')}${ch ? `<div class="small">${mt ? 'Mitnehmen' : 'Ändern'}: ${esc(ch)}</div>` : ''}</a>`; }).join('')}`
      : '<p class="small muted">Nach dem Hallenmodus («Training beenden») oder über «Reflexion» bei einem vergangenen Training. Hier siehst du dann die letzten fünf und was sich wiederholt.</p>'}</details>`;
}

// ---------- Wettkämpfe ----------
// Eintragstyp am Training: t.kind = 'match' (fehlt = Training). Ein Wettkampf hat keine Übungen (items bleibt []), keinen Hallenmodus, kein Material, keinen RTP-Überblick.
// t.m = { art: 'Meisterschaft'|'Cup'|'Turnier'|'Freundschaftsspiel', opp: [Gegner, …] (Turnier: mehrere Spiele), ziel: 'Ziel für diesen Wettkampf' }; Datum, Anspielzeit (t.start), Ort und Notiz wie beim Training; J+S-Typ immer «Wettkampf».
// Reflexion am Wettkampf: t.refl wie beim Training (at, goal, players) plus t.refl.m = { games: [{ opp, gf, ga }], sc: { ein, ums, spv, tg, co: 1–5 }, ph: { <Phase>: { v: 1|0|-1, w: Stichwort } }, take: [1–3 Punkte], st: { <playerId>: { g, a } } }.
// refl.m.st (Tore/Assists je Spieler) sind Personendaten: slim() entfernt sie beim Teilen wie refl.players. t.reflSeenM = true: die Karte «Vom letzten Wettkampf» beim nächsten Training wurde weggetippt.
const MATCH_ART = ['Meisterschaft', 'Cup', 'Turnier', 'Freundschaftsspiel'];
const matchOf = t => { const m = t && t.m && typeof t.m === 'object' ? t.m : {}; return { art: MATCH_ART.includes(m.art) ? m.art : 'Meisterschaft', opp: Array.isArray(m.opp) && m.opp.length ? m.opp.map(x => String(x ?? '')) : [''], ziel: String(m.ziel || '') }; };
const matchEdit = t => { t.m = { ...(t.m && typeof t.m === 'object' ? t.m : {}), ...matchOf(t) }; return t.m; };
const matchTitle = t => { const m = matchOf(t), o = m.opp.map(x => x.trim()).filter(Boolean); return m.art === 'Turnier' ? 'Turnier' + (o.length ? ': ' + o.join(', ') : '') : m.art + (o.length ? ' gegen ' + o[0] : ''); };
const tIco = t => isMatch(t) ? '🏆 ' : '';
const tMin = t => isMatch(t) ? '' : total(t) + '′';
const tTime = t => isMatch(t) ? (t.start || '') : t.start ? `${t.start}–${endTime(t)}` : '';
const tSub = t => isMatch(t) ? [matchOf(t).art, matchOf(t).opp.map(x => x.trim()).filter(Boolean).join(', ')].filter(Boolean).join(' · ') : t.sp;
const RF_MSC = [
  { k: 'ein', t: 'Einsatz / Kampfgeist', s: 'Einsatz', ends: ['lasch', 'solide', 'kämpferisch'], txt: ['lasch', 'eher schwach', 'solide', 'stark', 'kämpferisch'] },
  { k: 'ums', t: 'Umsetzung des Trainingsschwerpunkts', s: 'Schwerpunkt', ends: ['kaum', 'teils', 'klar'], txt: ['kaum', 'eher wenig', 'teils', 'meist', 'klar sichtbar'] },
  { k: 'spv', t: 'Spielverständnis / Entscheidungen', s: 'Spielverständnis', ends: ['unsicher', 'wechselhaft', 'klar'], txt: ['unsicher', 'eher unsicher', 'wechselhaft', 'gut', 'klar'] },
  { k: 'tg', t: 'Teamgeist / Kommunikation', s: 'Teamgeist', ends: ['einzeln', 'ok', 'als Team'], txt: ['einzeln', 'eher still', 'ok', 'gut', 'als Team'] },
  { k: 'co', t: 'Coaching (eigene Leitung)', s: 'Coaching', ends: ['holprig', 'solide', 'souverän'], txt: ['holprig', 'eher holprig', 'solide', 'gut', 'souverän'] }
];
const RF_PH = [['ang', 'Angriff'], ['ver', 'Verteidigung'], ['um', 'Umschalten (Ball gewonnen / verloren)'], ['std', 'Standards'], ['pp', 'Powerplay / Boxplay'], ['gk', 'Goalie']];
const mOf = t => { const r = reflOf(t); return r && r.m && typeof r.m === 'object' ? r.m : {}; };
const reflEditM = t => { const r = reflEdit(t); r.m = r.m && typeof r.m === 'object' ? r.m : {}; return r.m; };
const mGames = t => { const g = mOf(t).games; return Array.isArray(g) ? g.filter(x => x && typeof x === 'object') : []; };
const numOk = v => v !== '' && v != null && isFinite(+v);
const gRes = g => numOk(g.gf) && numOk(g.ga) ? (+g.gf > +g.ga ? 'Sieg' : +g.gf < +g.ga ? 'Niederlage' : 'Unentschieden') : '';
const gTxt = g => numOk(g.gf) && numOk(g.ga) ? `${+g.gf}:${+g.ga} ${gRes(g)}` : '';
function mScore(list) { const o = { n: 0, s: 0, u: 0, v: 0, gf: 0, ga: 0 }; for (const g of list) if (gRes(g)) { o.n++; o.gf += +g.gf; o.ga += +g.ga; if (+g.gf > +g.ga) o.s++; else if (+g.gf < +g.ga) o.v++; else o.u++; } return o; }
const mScoreTxt = o => o.n ? `${o.gf}:${o.ga}` + (o.n > 1 ? ` (${o.s} S · ${o.u} U · ${o.v} N)` : ' ' + (o.s ? 'Sieg' : o.v ? 'Niederlage' : 'Unentschieden')) : '';
const mResult = t => mScoreTxt(mScore(mGames(t)));
function reflFillM(t) {   // 5 Bereiche: Resultat, Ziel, Skalen, Spielphasen, «Was nehmen wir mit?»
  const r = reflOf(t) || {}, m = mOf(t), sc = m.sc || {}, ph = m.ph || {};
  return [mGames(t).some(g => gRes(g)), [0, 1, 2].includes(r.goal), RF_MSC.some(s => +sc[s.k] > 0), RF_PH.some(([k]) => ph[k] && [1, 0, -1].includes(ph[k].v)), (Array.isArray(m.take) ? m.take : []).some(x => String(x || '').trim())].filter(Boolean).length;
}
// Schwerpunkt des aktuellen RTP-Blocks der Mannschaft zum Datum: nächstes Training mit RTP-Bezug (zuerst davor, sonst danach), sonst der Saisonplan
function curBlockSp(tm, date) {
  if (!tm) return '';
  const ts = teamTrainings(tm).filter(x => x.rtp && x.date && !isMatch(x)), before = ts.filter(x => x.date <= date).sort((a, b) => b.date.localeCompare(a.date))[0], after = ts.filter(x => x.date > date).sort((a, b) => a.date.localeCompare(b.date))[0];
  const b = rtpBlockOf(before || after); if (b) return b.main.sp || b.main.ef || '';
  try { const r = seasonWeeks({ ...seasonCfgFor(tm) }, tm).find(x => x.key === iso(monday(pd(date)))); if (r && r.b && r.b.main) return r.b.main.sp || r.b.main.ef || ''; } catch (e) { /* ohne Vorschlag */ }
  return '';
}
function newMatch(tm, date) {
  const d = date || iso(new Date()), t = newTraining({ title: 'Wettkampf', kind: 'match', date: d, min: 0, stage: tm ? tm.stage : DB.stage, jsType: 'Wettkampf', m: { art: 'Meisterschaft', opp: [''], ziel: curBlockSp(tm, d) } });
  if (tm) setTeam(t, tm);
  t.title = matchTitle(t); save(); return t;
}
// Karte «Vom letzten Wettkampf» beim nächsten Training: nur wenn der Eintrag direkt davor ein Wettkampf mit fertiger Reflexion ist
function matchPrev(t) {
  if (t.reflSeenM || isMatch(t)) return null;
  const tm = teamOf(t); if (!tm || !t.date) return null;
  const key = x => (x.date || '') + ' ' + (x.start || ''), before = teamTrainings(tm).filter(x => x !== t && x.date && key(x) < key(t)).sort((a, b) => key(b).localeCompare(key(a)))[0];
  return before && isMatch(before) && reflDone(before) ? before : null;
}
function matchPrevCard(t) {
  const p = matchPrev(t); if (!p) return '';
  const m = mOf(p), take = (Array.isArray(m.take) ? m.take : []).map(x => String(x || '').trim()).filter(Boolean), d = pd(p.date), res = mResult(p);
  const bad = RF_PH.filter(([k]) => m.ph && m.ph[k] && m.ph[k].v === -1).map(([k, l]) => `${l}${String(m.ph[k].w || '').trim() ? ' (' + esc(String(m.ph[k].w).trim()) + ')' : ''}`);
  if (!take.length && !bad.length) return '';
  return `<div class="card rfprev"><div class="row"><b class="grow">Vom letzten Wettkampf <span class="muted small">${WD[d.getDay()]}, ${dm(d)}${res ? ' · ' + esc(res) : ''}</span></b><button class="btn sm" data-a="reflSeenM" aria-label="Wegtippen">✕</button></div>
    ${take.length ? `<p class="nomargin"><b>Ins Training mitnehmen:</b></p><ul class="small">${take.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}${bad.length ? `<p class="small">👎 ${bad.join(' · ')}</p>` : ''}</div>`;
}
// Wettkampf: Eintrag (Daten, Ziel, Anwesenheit, Abschluss); auch für /view, /run und /newex eines Wettkampfs
function viewMatch(t) {
  const m = matchOf(t), tn = m.art === 'Turnier', tm = teamOf(t);
  const opp = tn ? `<div class="small muted" style="margin-top:10px">Gegner (ein Spiel pro Zeile)</div>${m.opp.map((o, i) => `<div class="row"><input data-b="mo:${i}" value="${esc(o)}" placeholder="Gegner ${i + 1}" aria-label="Gegner ${i + 1}">${m.opp.length > 1 ? `<button class="btn sm" data-a="matchDelOpp" data-i="${i}" aria-label="Gegner ${i + 1} entfernen">✕</button>` : ''}</div>`).join('')}<button class="btn sm" data-a="matchAddOpp">+ Spiel / Gegner</button>`
    : `<label>Gegner<input data-b="mo:0" value="${esc(m.opp[0])}" placeholder="Gegner"></label>`;
  return head('Wettkampf', null, '', esc(t.title || 'Wettkampf'), tNav(t)) + doneBar('/t/' + t.id) + reflPrevCard(t) + `
  <div class="card item" style="--c:${esc(tm ? tm.color : '#6b7785')}"><div class="grid2"><label>Datum<input type="date" data-b="t:date" value="${esc(t.date)}"></label><label>Anspielzeit (optional)<input type="time" data-b="t:start" value="${esc(t.start)}"></label>
      <label>Mannschaft<select data-b="t:teamId" data-r="1">${opt('', 'Keine Mannschaft', tm ? tm.id : t.team ? '__txt' : '')}${DB.teams.map(x => opt(x.id, x.name, tm ? tm.id : '')).join('')}${!tm && t.team ? opt('__txt', t.team + ' (keine Mannschaft)', '__txt') : ''}</select></label><label>Ort (optional)<input data-b="t:ort" value="${esc(t.ort)}" placeholder="Halle"></label></div>
    <label>Art<select data-b="mt:art" data-r="1">${MATCH_ART.map(a => opt(a, a, m.art)).join('')}</select></label>${opp}
    <label>Ziel für diesen Wettkampf<textarea data-b="mt:ziel" rows="2" placeholder="z.B. der Schwerpunkt des aktuellen Blocks">${esc(m.ziel)}</textarea></label>
    <label>Notiz<textarea data-b="t:notes" rows="2">${esc(t.notes)}</textarea></label></div>
  ${attLink(t)}${reflLink(t)}${reflCompactM(t)}
  <button class="btn pri block" data-a="matchEnd">Wettkampf abschliessen</button>
  <div class="row wrap foot">${canShare(t) ? '<button class="btn" data-a="share">Teilen</button>' : ''}<button class="btn" data-a="dupT">Duplizieren</button><button class="btn danger" data-a="delT">Löschen</button></div>`;
}
// Kompakte Darstellung der Wettkampf-Reflexion (Spieler-Notizen und Tore/Assists erscheinen bewusst nicht)
function reflCompactM(t) {
  if (!reflDone(t)) return '';
  const r = t.refl, m = mOf(t), l = [], gl = mGames(t).filter(g => gRes(g));
  if (gl.length) l.push(gl.map(g => `<b>${esc(g.opp || 'Spiel')}:</b> ${esc(gTxt(g))}`).join('<br>'));
  if ([0, 1, 2].includes(r.goal)) l.push(`<b>Ziel erreicht:</b> ${RF_GOAL[r.goal]}${matchOf(t).ziel.trim() ? ' <span class="muted">(' + esc(matchOf(t).ziel.trim()) + ')</span>' : ''}`);
  const sc = RF_MSC.filter(s => m.sc && +m.sc[s.k] >= 1 && +m.sc[s.k] <= 5).map(s => `${s.s}: ${s.txt[+m.sc[s.k] - 1]}`); if (sc.length) l.push(sc.map(esc).join(' · '));
  const ph = RF_VOTE.map(([v, ic]) => { const n = RF_PH.filter(([k]) => m.ph && m.ph[k] && m.ph[k].v === v).map(([k, lb]) => esc(lb.split(' (')[0]) + (String(m.ph[k].w || '').trim() ? ' (' + esc(String(m.ph[k].w).trim()) + ')' : '')); return n.length ? `${ic} ${n.join(', ')}` : ''; }).filter(Boolean); if (ph.length) l.push(ph.join('<br>'));
  const take = (Array.isArray(m.take) ? m.take : []).map(x => String(x || '').trim()).filter(Boolean); if (take.length) l.push(`<b>Ins Training mitnehmen:</b><br>${take.map(esc).join('<br>')}`);
  return `<div class="card rfcard"><b>✎ Reflexion</b>${l.map(x => `<p class="small">${x}</p>`).join('')}</div>`;
}
// Wettkampf abschliessen, Schritt 2: ausführliche, aber schnell ausfüllbare Reflexion
function viewEndMatch(t) {
  const tm = teamOf(t), pl = playersOf(tm), r = reflOf(t) || {}, m = mOf(t), mm = matchOf(t), sub = esc(t.title || 'Wettkampf');
  const gl = mGames(t).length ? mGames(t) : mm.opp.map(o => ({ opp: o.trim() }));
  const games = gl.map((g, i) => `<div class="rfg"><div class="row"><input class="rfopp" data-b="rf:go:${i}" value="${esc(g.opp || '')}" placeholder="Gegner" aria-label="Gegner Spiel ${i + 1}">${gl.length > 1 ? `<button class="btn sm" data-a="mgDel" data-i="${i}" aria-label="Spiel ${i + 1} entfernen">✕</button>` : ''}</div>
    <div class="rfsc"><label>Tore für<input type="number" inputmode="numeric" min="0" data-b="rf:gf:${i}" value="${esc(g.gf ?? '')}"></label><b>:</b><label>Tore gegen<input type="number" inputmode="numeric" min="0" data-b="rf:ga:${i}" value="${esc(g.ga ?? '')}"></label><span class="rfres" id="rfg-${i}">${esc(gRes(g))}</span></div></div>`).join('');
  const sc = m.sc && typeof m.sc === 'object' ? m.sc : {};
  const scales = RF_MSC.map(s => `<div class="rfs"><div><b>${esc(s.t)}</b> <span class="muted small" id="rfv-${s.k}">${+sc[s.k] >= 1 && +sc[s.k] <= 5 ? '· ' + esc(s.txt[+sc[s.k] - 1]) : ''}</span></div>
    <div class="scale">${[1, 2, 3, 4, 5].map(n => pk(+sc[s.k] === n, `data-a="reflMScale" data-k="${s.k}" data-v="${n}" aria-label="${esc(s.txt[n - 1])}"`, n, n === 3 ? 'mid' : '')).join('')}</div>
    <div class="scale-l small muted"><span>${esc(s.ends[0])}</span><span>${esc(s.ends[1])}</span><span>${esc(s.ends[2])}</span></div></div>`).join('');
  const ph = m.ph && typeof m.ph === 'object' ? m.ph : {};
  const phases = RF_PH.map(([k, lb]) => { const x = ph[k] && typeof ph[k] === 'object' ? ph[k] : {}; return `<div class="rfx"><div class="row"><span class="nm">${esc(lb)}</span><div class="pick3">${RF_VOTE.map(([v, ic, lab]) => pk(x.v === v, `data-a="reflMPh" data-k="${k}" data-v="${v}" aria-label="${lab}"`, ic)).join('')}</div></div>
      <label class="rfwhy" ${[1, 0, -1].includes(x.v) ? '' : 'hidden'}>Stichwort (optional)<input data-b="rf:ph:${k}" value="${esc(x.w || '')}" maxlength="300"></label></div>`; }).join('');
  const take = Array.isArray(m.take) ? m.take : [];
  const present = pl.filter(p => attOf(t)[p.id]), plist = present.length ? present : pl, pm = r.players && typeof r.players === 'object' ? r.players : {}, st = m.st && typeof m.st === 'object' ? m.st : {};
  const players = tm && pl.length ? `<details class="card rfpl" ${S.rfPl ? 'open' : ''}><summary><b>Spieler</b> <span class="muted small">optional – wer fiel auf? Tore und Assists</span></summary>
    <p class="small muted">Für Gespräche und Beurteilung. Notizen, Tore und Assists bleiben auf deinem Gerät (und im Mannschaftsraum) und gehen beim Teilen nie mit.</p>
    ${plist.map(p => { const x = pm[p.id] && typeof pm[p.id] === 'object' ? pm[p.id] : {}, s = st[p.id] && typeof st[p.id] === 'object' ? st[p.id] : {}; return `<div class="rfp"><div class="row"><span class="nm">${esc(pName(p))}</span><div class="pick3 wide">${pk(x.k === 'plus', `data-a="reflPl" data-id="${esc(p.id)}" data-k="plus"`, '⭐ Stark')}${pk(x.k === 'foerdern', `data-a="reflPl" data-id="${esc(p.id)}" data-k="foerdern"`, '🌱 Fördern')}</div></div>
      <div class="rfst"><label>Tore<input type="number" inputmode="numeric" min="0" data-b="rf:pg:${esc(p.id)}" value="${esc(s.g ?? '')}"></label><label>Assists<input type="number" inputmode="numeric" min="0" data-b="rf:pa:${esc(p.id)}" value="${esc(s.a ?? '')}"></label></div>
      <label class="rfwhy" ${x.k ? '' : 'hidden'}>Notiz zu ${esc(pName(p))}<textarea data-b="rf:pn:${esc(p.id)}" rows="2">${esc(x.note || '')}</textarea></label></div>`; }).join('')}</details>` : '';
  return head('Wettkampf abschliessen', null, '', sub, ctxBar('end', 2)) + `<div class="muted small">${metaLine(t, true)}</div>
  <div class="card"><h3 class="nomargin">Resultat</h3>${games}${mm.art === 'Turnier' ? '<button class="btn sm" data-a="mgAdd">+ Spiel</button>' : ''}</div>
  <div class="card"><h3 class="nomargin">Ziel erreicht?</h3>${mm.ziel.trim() ? `<p class="small rfz"><b>Ziel:</b> ${esc(mm.ziel.trim())}</p>` : '<p class="small muted rfz">Kein Ziel notiert – du kannst es im Eintrag ergänzen.</p>'}
    <div class="pick3">${RF_GOAL.map((lb, i) => pk(r.goal === i, `data-a="reflGoal" data-v="${i}"`, lb)).join('')}</div></div>
  <div class="card"><h3 class="nomargin">Wie war der Wettkampf?</h3>${scales}</div>
  <div class="card"><h3 class="nomargin">Spielphasen</h3><p class="small muted nomargin">Ein Tipp pro Phase, das Stichwort ist freiwillig.</p>${phases}</div>
  <div class="card"><h3 class="nomargin">Was nehmen wir ins Training mit?</h3><p class="small muted nomargin">1–3 Punkte. Sie erscheinen beim nächsten Training der Mannschaft.</p>
    ${[0, 1, 2].map(i => `<label>${i + 1}.<input data-b="rf:take:${i}" value="${esc(take[i] || '')}" maxlength="300" placeholder="${i ? '(optional)' : 'z.B. Umschalten nach Ballgewinn'}"></label>`).join('')}</div>
  ${players}
  <div class="rfbar"><div class="rfprog" id="rfprog">${reflProg(t)}</div><button class="btn pri" data-a="reflSave">Speichern und abschliessen</button></div>`;
}
// Eingaben der Wettkampf-Reflexion (data-b = rf:<feld>:<nr oder Schlüssel>); true = behandelt
function rfMatch(t, a, b, v) {
  const m = reflEditM(t), txt = String(v).slice(0, 300);
  if (a === 'go' || a === 'gf' || a === 'ga') {
    const i = +b; if (!(i >= 0 && i < 30)) return true;
    if (!Array.isArray(m.games) || !m.games.length) m.games = matchOf(t).opp.map(o => ({ opp: o.trim() }));
    while (m.games.length <= i) m.games.push({ opp: '' });
    const g = m.games[i]; if (a === 'go') g.opp = txt; else if (numOk(v) && +v >= 0 && +v < 100) g[a] = Math.floor(+v); else delete g[a];
    const e = $('#rfg-' + i); if (e) e.textContent = gRes(g); return true;
  }
  if (a === 'take') { const i = +b; if (i >= 0 && i < 3) { m.take = Array.isArray(m.take) ? m.take : []; while (m.take.length <= i) m.take.push(''); m.take[i] = txt; } return true; }
  if (a === 'ph' && RF_PH.some(x => x[0] === b)) { m.ph = m.ph && typeof m.ph === 'object' ? m.ph : {}; const x = m.ph[b] = m.ph[b] && typeof m.ph[b] === 'object' ? m.ph[b] : {}; x.w = txt; return true; }
  if ((a === 'pg' || a === 'pa') && spSafe(b)) {
    m.st = m.st && typeof m.st === 'object' ? m.st : {}; const x = m.st[b] = m.st[b] && typeof m.st[b] === 'object' ? m.st[b] : {}, f = a === 'pg' ? 'g' : 'a';
    if (numOk(v) && +v >= 0 && +v < 100) x[f] = Math.floor(+v); else delete x[f]; if (!('g' in x) && !('a' in x)) delete m.st[b]; return true;
  }
  return false;
}

// ---------- Ansicht: Mehr ----------
let installEvt = null;
const isStandalone = () => { try { return matchMedia('(display-mode: standalone)').matches || navigator.standalone === true; } catch (e) { return false; } };
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
function installHtml() {   // passender Installationsweg: schon installiert, Android/Chrome mit Knopf, iPhone/Safari mit Anleitung, sonst beide Wege
  if (isStandalone()) return '<p class="ok nomargin">✓ installiert</p>';
  if (installEvt) return '<p class="small">Mit einem Tipp legst du die App auf deinen Startbildschirm. Danach läuft sie auch ohne Internet.</p><button class="btn pri" data-a="install">Jetzt installieren</button>';
  if (isIOS()) return '<ol class="small helps"><li>Tippe in Safari unten auf das Teilen-Symbol (Quadrat mit Pfeil nach oben).</li><li>Wähle «Zum Home-Bildschirm».</li><li>Tippe oben rechts auf «Hinzufügen».</li></ol><p class="small muted nomargin">Das geht in Safari. Öffne die Adresse dort, falls du gerade in einem anderen Browser bist.</p>';
  if (/android/i.test(navigator.userAgent)) return '<ol class="small helps"><li>Tippe oben rechts in Chrome auf das Menü ⋮.</li><li>Wähle «App installieren» (oder «Zum Startbildschirm hinzufügen»).</li></ol>';
  return '<ul class="small"><li><b>Android (Chrome):</b> Menü ⋮ → «App installieren»</li><li><b>iPhone (Safari):</b> Teilen-Symbol → «Zum Home-Bildschirm»</li></ul>';
}
const instRefresh = () => { const el = $('#instSlot'); if (el) el.innerHTML = installHtml(); };
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; if (location.hash === '#/more') render(); else instRefresh(); });
addEventListener('appinstalled', () => { installEvt = null; if (location.hash === '#/more') render(); else instRefresh(); });
function viewMore() {
  return head('Mehr') + `
  <a class="card choice" href="#${kid('/help')}"><b>❓ Hilfe</b><span class="small muted">Erste Schritte, Training vorbereiten, Hallenmodus, Anwesenheit, Reflexion und häufige Fragen</span></a>
  ${clubMoreCard()}
  ${isHelperDevice() ? '' : `<div class="card"><h2 class="nomargin">Teilen &amp; Sichern</h2><p class="small">${SYNC_ON ? 'Deine Co-Trainer lädst du auf der Mannschaftsseite über «Mannschaft teilen» ein: Sie gleichen sich automatisch ab. ' : ''}Einzelne Trainings gibst du im Training über «Teilen» als Kopie weiter (Link, QR-Code oder Datei) – für Trainer anderer Mannschaften. Hier kannst du alle Daten auf einmal sichern oder auf ein anderes Gerät übertragen.${SYNC_ON ? ' Die Sicherungsdatei enthält dann auch die Zugangsschlüssel zu deinen Mannschaftsräumen – bewahre sie sicher auf und gib sie nicht weiter.' : ''}</p>
    <div class="row wrap"><button class="btn pri" data-a="expAll">Alles exportieren</button><button class="btn" data-a="impFile">Datei importieren</button><button class="btn" data-a="shareApp">App-Link teilen</button></div><input type="file" id="file" accept=".json,application/json" hidden></div>`}
  <div class="card"><h2 class="nomargin">Als App installieren</h2>${installEvt ? '<p><button class="btn pri" data-a="install">Jetzt installieren</button></p>' : ''}
    <ul class="small"><li><b>Android (Chrome):</b> Menü ⋮ → «App installieren» bzw. «Zum Startbildschirm hinzufügen»</li><li><b>iPhone (Safari):</b> Teilen-Symbol → «Zum Home-Bildschirm»</li></ul><p class="small muted">Nach dem ersten Öffnen funktioniert die App auch ohne Internet (z.B. in der Halle).</p></div>
  <div class="card"><h2 class="nomargin">Daten</h2><p class="small">${DB.trainings.length} Trainings · ${DB.custom.length} eigene Übungen · ${Object.keys(DB.notes).length} Notizen.</p><button class="btn danger" data-a="wipe">Alle Daten löschen</button></div>
  <div class="card"><h2 class="nomargin">Über</h2><p class="small">Struktur, Schwerpunkte, Ausbildungsziele, Trainingsformen und Athletik stammen aus den Rahmentrainingsplänen (RTP) von swiss unihockey (Stand ${esc(R.generated)}; U16/U18 «in Arbeit»). Beschreibungen, Skizzen und Videos der Trainingsformen gibt es im <a href="https://utp.swissunihockey.ch" target="_blank" rel="noopener">Unihockey-Trainingsplaner (UTP)</a>.</p><p class="small">Die Texte zu den Trainingsformen (Beschreibung, Keypoints, Coachingfragen, Rad der Variation) stammen aus dem Unihockey-Trainingsplaner (UTP): © swiss unihockey. Skizzen und Videos gibt es im UTP (Link bei jeder Übung).</p></div>`;
}

// ---------- Ansicht: Hilfe ----------
// Texte stehen als statischer Inhalt in help.js (window.HELP). Abschnitte für Haupttrainer stehen auf Geräten, die nur Co-Trainer-/Nur-Lesen-Mannschaften haben, am Ende.
function viewHelp() {
  const H = window.HELP || [], helper = isHelperDevice(), host = H.filter(x => x.host), rest = H.filter(x => !x.host);
  const sec = (x, i, late) => `<details class="card help"${i === 0 ? ' open' : ''}><summary>${esc(x.t)}${late ? ' <span class="small muted">(für Haupttrainer)</span>' : ''}</summary><ol class="small helps">${x.s.map(t => `<li>${t}</li>`).join('')}</ol></details>`;
  const list = helper ? [...rest.map((x, i) => sec(x, i)), ...host.map(x => sec(x, 1, true))] : H.map((x, i) => sec(x, i));
  return head('Hilfe', null, '', 'Kurz erklärt, für Trainer unterwegs') + (list.length ? list.join('') : '<p class="muted center">Keine Hilfe gefunden.</p>');
}

// ---------- Teilen / Import ----------
const b64u = bytes => { let s = ''; for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
async function pack(obj) {
  const bytes = new TextEncoder().encode(JSON.stringify(obj));
  if (!window.CompressionStream) return 'p' + b64u(bytes);
  const cs = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return 'z' + b64u(new Uint8Array(await new Response(cs).arrayBuffer()));
}
async function unpack(s) {
  let bytes = unb64u(s.slice(1));
  if (s[0] === 'z') bytes = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
  return JSON.parse(new TextDecoder().decode(bytes));
}
const slim = t => { const c = JSON.parse(JSON.stringify(t)); delete c.att; delete c.reflSeen; delete c.reflSeenM; if (c.refl && typeof c.refl === 'object') { delete c.refl.players; if (c.refl.m && typeof c.refl.m === 'object') delete c.refl.m.st; } c.items.forEach(i => { for (const k of ['desc', 'coach']) if (!i[k]) delete i[k]; }); return c; };   // Anwesenheit (t.att) und Spieler-Notizen der Reflexion (t.refl.players) bleiben auf dem Gerät
const saveBlob = (name, blob) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };
const download = (name, obj) => saveBlob(name, new Blob([JSON.stringify(obj)], { type: 'application/json' }));
const appUrl = () => location.origin + location.pathname;
async function shareTraining(t) {
  const tm = teamOf(t), m = tm ? [teamMeta(tm, false)] : [], data = { v: 1, t: [slim(t)], m }, url = appUrl() + '#i=' + await pack(data);
  const qr = qrSvg(url, 'Für einen QR-Code ist dieses Training zu umfangreich – nutze den Link oder die Datei.');
  S.share = { url, t, data, file: `training-${norm(t.title).replace(/ /g, '-')}.json`, text: 'Unihockey-Training: ' + t.title };
  modal(`<h2>«${esc(t.title)}» teilen</h2><p class="small"><b>Kopie – für Trainer anderer Mannschaften.</b> ${SYNC_ON ? 'Deine Co-Trainer haben die Mannschaft im Mannschaftsraum ohnehin automatisch (Mannschaftsseite → «Mannschaft teilen»). ' : ''}Die Empfängerin öffnet den Link oder scannt den Code – das Training wird in ihre App importiert. Danach gleicht sich nichts mehr ab; bei Änderungen einfach nochmals teilen. Anwesenheit und Spieler-Notizen gehen nie mit.</p>
    <div class="qr">${qr}</div><div class="row wrap"><button class="btn pri" data-a="shNative">Teilen …</button><button class="btn" data-a="shCopy">Link kopieren</button><button class="btn" data-a="shFile">Als Datei</button><button class="btn" data-a="close">Schliessen</button></div>`);
}
function importData(d) {
  if (!d || !Array.isArray(d.t)) { toast('Keine gültigen Trainingsdaten'); return; }
  S.imp = d;
  const dup = d.t.filter(t => getT(t.id)).length, meta = {}; (d.m || []).forEach(m => { if (m && m.id) meta[m.id] = m; });
  const m0 = d.k === 'team' && d.m && d.m[0] && d.m[0].name ? d.m[0] : null;
  if (m0) {   // geteilte Mannschaft
    const byId = teamById(m0.id), byName = byId || teamByName(m0.name), np = Array.isArray(m0.players) ? m0.players.length : 0;
    modal(`<h2>Mannschaft importieren?</h2><p><b>${teamDot({ color: m0.color || '#6b7785' })}${esc(m0.name)}</b> <span class="muted small">${esc((stageById(m0.stage) || {}).name || '')}</span></p>
      <p class="small">${byId ? 'Diese Mannschaft hast du schon. Name, Trainingszeiten und Saison-Einstellung werden aktualisiert.' : byName ? 'Du hast schon eine Mannschaft mit diesem Namen. Ihre Einstellungen bleiben; Trainings und Spielerliste werden dort ergänzt.' : 'Die Mannschaft wird neu angelegt.'}</p>
      <ul class="small"><li>${d.t.length ? `${d.t.length} Training${d.t.length === 1 ? '' : 's'}${dup ? ` (${dup} schon vorhanden – werden durch die importierte Version ersetzt; deine Anwesenheiten dazu bleiben)` : ''}` : 'Keine Trainings'}</li>
      <li>${np ? `<b>Spielerliste enthalten:</b> ${np} Person${np === 1 ? '' : 'en'} (mit Namen)${byName ? ', wird mit deiner Liste zusammengeführt' : ''}` : 'Keine Spielerliste enthalten'}</li>${d.c && d.c.length ? `<li>${d.c.length} eigene Übung${d.c.length === 1 ? '' : 'en'}</li>` : ''}</ul>
      <div class="row"><button class="btn pri" data-a="impOk">Importieren</button><button class="btn" data-a="close">Abbrechen</button></div>`);
    return;
  }
  const newTm = [...new Set(d.t.map(t => String(t.team || (meta[t.teamId] || {}).name || '').trim()).filter(n => n && !teamByName(n)))];
  modal(`<h2>Importieren?</h2><ul>${d.t.slice(0, 12).map(t => `<li>${esc(t.title)}${t.date ? ` <span class="muted small">${fmtDate(t.date)}</span>` : ''}</li>`).join('')}${d.t.length > 12 ? `<li>… und ${d.t.length - 12} weitere</li>` : ''}</ul>
    ${d.c && d.c.length ? `<p class="small">+ ${d.c.length} eigene Übungen und Notizen</p>` : ''}${d.sp && Object.keys(d.sp).length ? `<p class="small">+ Zugang zu ${Object.keys(d.sp).length} Mannschaftsraum${Object.keys(d.sp).length === 1 ? '' : 'räumen'} (aus deiner Sicherung)</p>` : ''}${newTm.length ? `<p class="small">Neue Mannschaft${newTm.length > 1 ? 'en' : ''} wird angelegt: ${newTm.map(n => '«' + esc(n) + '»').join(', ')}</p>` : ''}${dup ? `<p class="small warn">${dup} davon schon vorhanden – wird durch die importierte Version ersetzt.</p>` : ''}
    <div class="row"><button class="btn pri" data-a="impOk">Importieren</button><button class="btn" data-a="close">Abbrechen</button></div>`);
}
function doImport() {
  const d = S.imp; S.imp = null;
  const meta = {}, isTeam = d.k === 'team'; let shared = null;
  (d.m || []).forEach(m => {
    if (!m || !m.id || !m.name) return; meta[m.id] = m;
    let tm = teamById(m.id); const byId = !!tm; if (!tm) tm = teamByName(m.name);
    if (!tm) { tm = mkTeam(m.name, m.stage); Object.assign(tm, { color: m.color || tm.color, ort: m.ort || '', time: m.time || '', days: Array.isArray(m.days) ? m.days : tm.days, min: +m.min || 0, id: m.id }); tm.sessions = Array.isArray(m.sessions) ? m.sessions.map(s => ({ ...s })) : legacySessions(tm); if (isTeam && d.s && d.s[m.id]) DB.seasons[tm.id] = JSON.parse(JSON.stringify(d.s[m.id])); }
    else if (isTeam && byId) {   // schon vorhanden: Name, Stufe, Farbe, Ort, Trainingszeiten und Saison aktualisieren
      if (!DB.teams.some(x => x.id !== tm.id && x.name.trim().toLowerCase() === String(m.name).trim().toLowerCase())) tm.name = m.name;
      Object.assign(tm, { stage: m.stage || tm.stage, color: m.color || tm.color, ort: m.ort || '' }); if (Array.isArray(m.sessions)) tm.sessions = m.sessions.map(s => ({ ...s })); mirrorLegacy(tm);
      if (d.s && d.s[m.id]) DB.seasons[tm.id] = JSON.parse(JSON.stringify(d.s[m.id]));
      teamTrainings(tm).forEach(t => setTeam(t, tm));
    }
    if (Array.isArray(m.players)) mergePlayers(tm, m.players);
    if (isTeam && !shared) shared = tm;
  });
  if (d.s) for (const [id, cfg] of Object.entries(d.s)) if (teamById(id) && !DB.seasons[id] && cfg) DB.seasons[id] = JSON.parse(JSON.stringify(cfg));   // Datensicherung: Saison pro Mannschaft
  spImport(d.sp);
  if (d.season && !DB.season.set) DB.season = JSON.parse(JSON.stringify(d.season));
  for (const t of d.t) {
    if (!t.id || !Array.isArray(t.items)) continue; resolveTeam(t, meta);
    const i = DB.trainings.findIndex(x => x.id === t.id);
    if (i >= 0) { const o = DB.trainings[i]; if (!t.att && o.att) t.att = o.att; if (!t.jsType && o.jsType) t.jsType = o.jsType; if (o.refl && !t.refl) t.refl = o.refl; else if (o.refl && o.refl.players && t.refl && typeof t.refl === 'object' && !t.refl.players) t.refl.players = o.refl.players; if (o.refl && o.refl.m && o.refl.m.st && t.refl && t.refl.m && typeof t.refl.m === 'object' && !t.refl.m.st) t.refl.m.st = o.refl.m.st; if (o.reflSeen && !t.reflSeen) t.reflSeen = o.reflSeen; if (o.reflSeenM && !t.reflSeenM) t.reflSeenM = o.reflSeenM; DB.trainings[i] = t; } else DB.trainings.push(t);   // eigene Anwesenheit bleibt erhalten
  }
  for (const c of d.c || []) { const i = DB.custom.findIndex(x => x.id === c.id); if (i >= 0) DB.custom[i] = c; else DB.custom.push(c); }
  if (d.n) DB.notes = { ...d.n, ...DB.notes };
  normSp(); LIB = null; flush(); closeModal();
  if (shared) { toast(`«${shared.name}» importiert (${d.t.length} Training${d.t.length === 1 ? '' : 's'})`); go('/team/' + shared.id); return; }
  toast(`${d.t.length} Training(s) importiert`); go(d.t.length === 1 ? `/t/${d.t[0].id}` : '/');
}

// ---------- Mannschaftsraum: Abgleich mit Co-Trainern ----------
// Pro Mannschaft ein Raum auf dem Server (tools/supabase.sql). Der Inhalt wird auf dem Gerät mit AES-GCM verschlüsselt; der Schlüssel steht nur im Einladungslink (#j=Raum.Token.Schlüssel),
// der Server sieht nur Chiffretext. Lokal: DB.spaces[teamId] = { id, t (eigenes Token), k (Schlüssel), role 'o'|'w'|'r', o/w/r (nur Besitzer: Token), ver, last, hash, del: { t: {trainingId: ms}, p: {playerId: ms} } }.
// Raum-Inhalt (Klartext): { v: 1, team (mit players), trainings, season, custom, notes, del }. Zusammenführen: spMerge (rein lokal). Ohne SYNC_ON ist alles unsichtbar.
const SP_BAD = 'Dieser Link ist ungültig oder wurde erneuert – frag den Haupttrainer nach einem neuen Link.';
const SP_PRUNE = 400 * 864e5;   // Löschmarkierungen älter als rund 13 Monate verfallen
const SP_RANK = { F: 0, r: 1, w: 2, o: 3, A: 4 };
const SP_ROLE = { o: 'Trainer', w: 'Assistenz', r: 'Nur lesen', A: 'Admin', F: 'Funktionär' };
const spOf = id => (DB.spaces && DB.spaces[id]) || null;
// Rollen: Teilen und Sichern liegt beim Haupttrainer (eigene Mannschaften oder Besitzer eines Mannschaftsraums). Wer nur als Co-Trainer (w) oder Nur-Lesen (r) in Mannschaftsräumen ist, braucht es nicht.
const canShareTeam = tm => { const sp = tm && spOf(tm.id); return !sp || sp.role === 'o'; };   // Mannschaft teilen / Einladen / einzelne Trainings der Mannschaft teilen
const canShare = t => { const tm = teamOf(t); return !tm || canShareTeam(tm); };
const isHelperDevice = () => SYNC_ON && DB.teams.length > 0 && DB.teams.every(tm => { const sp = spOf(tm.id); return sp && (sp.role === 'w' || sp.role === 'r' || sp.role === 'F'); });   // alle Mannschaften stammen aus Räumen als Co-Trainer/Nur lesen, keine eigene
const spIds = () => SYNC_ON ? Object.keys(DB.spaces || {}).filter(id => teamById(id)) : [];
const spClone = x => JSON.parse(JSON.stringify(x));
const spSafe = k => typeof k === 'string' && k !== '__proto__' && k !== 'constructor' && k !== 'prototype';
const spById = (a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
const sj = v => v === null || typeof v !== 'object' ? JSON.stringify(v) : Array.isArray(v) ? '[' + v.map(sj).join(',') + ']' : '{' + Object.keys(v).filter(k => v[k] !== undefined).sort().map(k => JSON.stringify(k) + ':' + sj(v[k])).join(',') + '}';
const spRnd = n => crypto.getRandomValues(new Uint8Array(n));
const spErrObj = (msg, extra) => Object.assign(new Error(msg), extra);

// Verschlüsselung: 'e1.' + base64url(IV 12 Byte + Chiffretext), AES-GCM 256, neuer IV bei jedem Schreiben
const spKeys = new Map();
async function spKey(k) {
  if (!spKeys.has(k)) { const raw = unb64u(String(k)); if (raw.length !== 32) throw spErrObj('Schlüssel ungültig', { bad: true }); spKeys.set(k, await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt'])); }
  return spKeys.get(k);
}
async function spEnc(k, obj) {
  const iv = spRnd(12), ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await spKey(k), new TextEncoder().encode(JSON.stringify(obj)))), all = new Uint8Array(12 + ct.length);
  all.set(iv); all.set(ct, 12); return 'e1.' + b64u(all);
}
async function spDec(k, s) {
  try {
    if (typeof s !== 'string' || !s.startsWith('e1.')) throw 0;
    const all = unb64u(s.slice(3)); if (all.length < 29) throw 0;
    return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.slice(0, 12) }, await spKey(k), all.slice(12))));
  } catch (e) { throw spErrObj('Entschlüsseln fehlgeschlagen', { bad: true }); }
}
async function spHash(s) { return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].slice(0, 12).map(b => b.toString(16).padStart(2, '0')).join(''); }

// Server (Supabase-RPC). Token und Schlüssel erscheinen nie in Meldungen.
async function spRpc(fn, params) {
  const r = await fetch(SYNCCFG.url + '/rest/v1/rpc/' + fn, { method: 'POST', headers: { apikey: SYNCCFG.key, Authorization: 'Bearer ' + SYNCCFG.key, 'Content-Type': 'application/json' }, body: JSON.stringify(params) });
  let j = null; try { j = await r.json(); } catch (e) { /* ohne Antworttext */ }
  if (!r.ok) throw spErrObj(String((j && j.message) || 'HTTP ' + r.status).slice(0, 160), { status: r.status });
  return j;
}
function spErr(e) {
  const m = e && e.message || '';
  if (e && (e.bad || (e.status === 400 && m === 'kein zugriff'))) return { state: 'bad', msg: SP_BAD };
  if (e instanceof TypeError) return { state: 'off', msg: 'Offline – wird abgeglichen, sobald Internet da ist' };
  if (m === 'zu gross') return { state: 'err', msg: 'Fehler: Die Mannschaft ist für den Abgleich zu gross.' };
  if (m === 'kein schreibrecht') return { state: 'err', msg: 'Fehler: Mit diesem Zugang darfst du nur lesen.' };
  if (m === 'limit erreicht') return { state: 'err', msg: 'Fehler: Der Server hat sein Limit erreicht.' };
  if (m === 'nur besitzer' || m === 'nur besitzer oder admin') return { state: 'err', msg: 'Fehler: Das darf nur der Trainer oder der Admin.' };
  if (m === 'nur admin') return { state: 'err', msg: 'Fehler: Das darf nur der Admin.' };
  if (/^code ungueltig/.test(m)) return { state: 'err', msg: 'Der Code stimmt nicht, oder der Verein ist schon eingerichtet.' };
  return { state: 'err', msg: 'Fehler: ' + (m || 'unbekannt') };
}

// Inhalt eines Raums aus dem lokalen Stand (Klartext)
const SP_SEASON = s => { if (!s || typeof s !== 'object') return null; const c = spClone(s); delete c.start; delete c.days; return c; };   // start/days werden lokal neu berechnet
function spContent(tm, sp) {
  const ts = teamTrainings(tm).map(t => ({ ...spClone(t), teamId: tm.id, team: tm.name })), c = [], n = {}, seen = new Set();
  ts.forEach(t => t.items.forEach(it => { const cx = customOf(it); if (cx && !seen.has(cx.id)) { seen.add(cx.id); c.push(spClone(cx)); } for (const k of [it.lib, matNoteKey(it)]) if (k && DB.notes[k]) n[k] = spClone(DB.notes[k]); }));
  const d = (sp && sp.del) || {};
  const team = spClone(tm); if (Array.isArray(team.players)) team.players.forEach(p => { if (p) delete p.jsnr; });   // keine J+S-Nummern im Raum
  return { v: 1, team, trainings: ts, season: SP_SEASON(DB.seasons && DB.seasons[tm.id]), custom: c, notes: n, del: { t: { ...d.t }, p: { ...d.p } } };
}
function spNorm(c) {
  const t = (c && c.team) || {}, d = (c && c.del) || {};
  return { v: 1, team: { ...t, players: [...(Array.isArray(t.players) ? t.players : [])].sort(spById) }, trainings: [...(c.trainings || [])].sort(spById), season: SP_SEASON(c.season), custom: [...(c.custom || [])].sort(spById), notes: c.notes && typeof c.notes === 'object' ? c.notes : {}, del: { t: { ...d.t }, p: { ...d.p } } };
}
const spCanon = c => sj(spNorm(c));

// Zusammenführen (rein lokal). rm = entschlüsselter Server-Inhalt oder null. Gibt zurück, ob sich der lokale Stand geändert hat.
// Trainings, Spieler, Übungen, Merkzettel: der neuere Zeitstempel (updated bzw. u) gewinnt, bei Gleichstand der grössere kanonische Text (damit beide Seiten gleich entscheiden).
// Gelöscht-Markierung (del) gewinnt gegen einen Eintrag mit kleinerem Zeitstempel. Mannschaftseinstellungen und Saison: grösseres tm.u gewinnt. Rolle «nur lesen»: der Server gewinnt immer.
const spWins = (l, r, ul, ur) => ur !== ul ? ur > ul : sj(r) > sj(l);
function spMerge(tm, sp, rm) {
  const ro = spRo(sp), now = Date.now(), before = spCanon(spContent(tm, sp)), od = (rm && rm.del) || {}, del = { t: {}, p: {} };
  for (const kind of ['t', 'p']) for (const src of [sp.del && sp.del[kind], od[kind]]) for (const [id, ms] of Object.entries(src || {})) { if (!spSafe(id) || !(+ms > 0) || +ms < now - SP_PRUNE) continue; del[kind][id] = Math.max(del[kind][id] || 0, +ms); }
  sp.del = del;
  if (rm) {
    // Trainings
    const seenT = new Set();
    for (const r0 of Array.isArray(rm.trainings) ? rm.trainings : []) {
      if (!r0 || !spSafe(r0.id) || !Array.isArray(r0.items)) continue; seenT.add(r0.id);
      const r = { ...spClone(r0), teamId: tm.id, team: tm.name }, ur = +r.updated || 0;
      if ((del.t[r.id] || 0) > ur) continue;
      const l = getT(r.id), i = DB.trainings.indexOf(l);
      if (!l) DB.trainings.push(r);
      else if (ro) DB.trainings[i] = r;
      else if ((teamOf(l) || {}).id !== tm.id) del.t[r.id] = Math.max(del.t[r.id] || 0, now);   // liegt hier in einer anderen Mannschaft: im Raum als verschoben markieren
      else if (spWins({ ...l, teamId: tm.id, team: tm.name }, r, +l.updated || 0, ur)) DB.trainings[i] = r;
    }
    DB.trainings = DB.trainings.filter(l => (teamOf(l) || {}).id !== tm.id || ((ro ? seenT.has(l.id) : true) && (del.t[l.id] || 0) <= (+l.updated || 0)));
    // Spieler
    const rp = (rm.team && Array.isArray(rm.team.players)) ? rm.team.players : [];
    if (ro) tm.players = rp.filter(p => p && spSafe(p.id)).map(p => cleanPlayer(p));
    else {
      const list = [...playersOf(tm)];
      for (const r0 of rp) { if (!r0 || !spSafe(r0.id)) continue; const r = cleanPlayer(r0), i = list.findIndex(x => x.id === r.id); if (i < 0) list.push(r); else if (spWins(list[i], r, +list[i].u || 0, +r.u || 0)) list[i] = r; }
      const had = Array.isArray(tm.players); tm.players = list.filter(p => (del.p[p.id] || 0) <= (+p.u || 0)); if (!had && !tm.players.length) delete tm.players;
    }
    // Mannschaftseinstellungen und Saison
    const strip = t => { const c = spClone(t || {}); delete c.players; return c; }, lt = strip(tm), rs = strip(rm.team), lsea = SP_SEASON(DB.seasons && DB.seasons[tm.id]), rsea = SP_SEASON(rm.season);
    if (rs.id === tm.id) {
      const lu = +lt.u || 0, ru = +rs.u || 0, rw = ro || (ru !== lu ? ru > lu : (!!rsea !== !!lsea ? !!rsea : sj([rs, rsea]) > sj([lt, lsea])));
      if (rw) {
        const pl = tm.players; Object.keys(tm).forEach(k => delete tm[k]); Object.assign(tm, rs); if (pl) tm.players = pl;
        if (!DB.seasons) DB.seasons = {};
        if (rsea) DB.seasons[tm.id] = rsea; else if (ro) delete DB.seasons[tm.id];
      }
    }
    // Eigene Übungen und Merkzettel: vereinigen (bei gleichem Eintrag der neuere)
    for (const c of Array.isArray(rm.custom) ? rm.custom : []) { if (!c || !spSafe(c.id)) continue; const i = DB.custom.findIndex(x => x.id === c.id); if (i < 0) DB.custom.push(spClone(c)); else if (ro || spWins(DB.custom[i], c, +DB.custom[i].u || 0, +c.u || 0)) DB.custom[i] = spClone(c); }
    for (const [k, v] of Object.entries(rm.notes && typeof rm.notes === 'object' ? rm.notes : {})) { if (!spSafe(k) || !v || typeof v !== 'object') continue; const l = DB.notes[k]; if (!l || ro || spWins(l, v, +l.u || 0, +v.u || 0)) DB.notes[k] = spClone(v); }
  }
  DB.trainings.forEach(t => { if (t.teamId === tm.id) t.team = tm.name; });
  LIB = null;
  return before !== spCanon(spContent(tm, sp));
}

// Ablauf: Server lesen, entschlüsseln, zusammenführen, bei Unterschied hochladen (Versionskonflikt: neu lesen, bis zu 3 Versuche). Immer nur ein Vorgang gleichzeitig (spLock).
const spLock = fn => { const p = SP.chain.then(fn); SP.chain = p.catch(() => { }); return p; };
function spSync(id) {
  if (SP.pend.has(id)) return SP.pend.get(id);
  const p = spLock(() => { SP.pend.delete(id); return spSyncInner(id); }); SP.pend.set(id, p); return p;
}
async function spSyncCore(id) {
  const sp = spOf(id), tm = teamById(id); if (!sp || !tm) return false;
  const set = (state, msg, changed) => { SP.st[id] = { state, msg }; spPaint(); if (changed) spRender(); };
  if (!navigator.onLine) { const e = spErr(new TypeError()); set(e.state, e.msg); return false; }
  try {
    for (let n = 0; n < 3; n++) {
      const row = (await spRpc('space_get', { p_id: sp.id, p_t: sp.t }))[0]; if (!row) throw spErrObj('kein zugriff', { status: 400 });
      sp.role = row.role;
      const h0 = await spHash(spCanon(spContent(tm, sp)));
      if (n === 0 && row.ver === sp.ver && h0 === sp.hash) { sp.last = new Date().toISOString(); flush(); set('ok'); return true; }   // nichts Neues auf beiden Seiten
      const rm = row.data ? await spDec(sp.k, row.data) : null;
      if (rm && (rm.v !== 1 || !rm.team || rm.team.id !== tm.id)) throw spErrObj('Dieser Raum passt nicht zu dieser Mannschaft oder braucht eine neuere App.');
      const changed = !!(spMerge(tm, sp, rm) | normSp()), mine = spContent(tm, sp), canon = spCanon(mine);
      if (changed) flush();
      if (spRo(sp) || (rm && canon === spCanon(rm))) { sp.ver = row.ver; sp.hash = await spHash(canon); sp.last = new Date().toISOString(); flush(); set('ok', '', changed); return true; }
      const put = (await spRpc('space_put', { p_id: sp.id, p_t: sp.t, p_data: await spEnc(sp.k, mine), p_ver: row.ver }))[0];
      if (put && put.ok) { sp.ver = put.ver; sp.hash = await spHash(canon); sp.last = new Date().toISOString(); flush(); set('ok', '', changed); return true; }
    }
    throw spErrObj('Gleichzeitige Änderungen – gleiche später nochmals ab');
  } catch (e) { const x = spErr(e); set(x.state, x.msg); return false; }
}
async function spSyncInner(id) {   // Abgleich, danach Name melden und (Besitzer) Verpackungen für Admin/Funktionäre nachtragen
  const ok = await spSyncCore(id);
  if (ok) { const sp = spOf(id); if (sp) { await roomPing(sp); await roomWraps(sp); } }
  return ok;
}
function spAuto(force) {
  if (!SYNC_ON) return;
  const run = () => { for (const id of spIds()) { const sp = spOf(id); if ((SP.st[id] && SP.st[id].state === 'bad') || (!force && sp.via && sp.last && Date.now() - Date.parse(sp.last) < 9e4)) continue; spSync(id); } };
  if (viaMode() && (!SP.viaAt || Date.now() - SP.viaAt > 3e5)) { SP.viaAt = Date.now(); viaRefresh().then(run, run); } else run();
  clubPing().catch(() => { });
}
function spDirty() { if (!SYNC_ON || !DB.spaces || !Object.keys(DB.spaces).length) return; clearTimeout(SP.t); SP.t = setTimeout(() => spAuto(true), 3000); }
function spRender() {   // nach einem Abgleich mit neuen Daten die Ansicht auffrischen – aber nicht mitten in einer Eingabe und nicht im Hallenmodus
  const a = document.activeElement;
  if (route().path.endsWith('/run') || (a && a.closest && a.closest('#app') && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName))) return;
  render();
}
function spStatus(id) {
  const sp = spOf(id), st = SP.st[id] || {};
  const ago = () => { const m = Math.max(0, Math.round((Date.now() - Date.parse(sp.last)) / 6e4)); return m < 1 ? 'gerade eben' : m < 60 ? `vor ${m} Min.` : m < 1440 ? `vor ${Math.round(m / 60)} Std.` : `vor ${Math.round(m / 1440)} Tg.`; };
  if (st.state === 'run') return 'Gleicht ab …';
  if (st.state === 'bad') return 'Link ungültig oder erneuert – frag den Haupttrainer nach einem neuen Link.';
  if (st.state === 'off' || st.state === 'err') return st.msg + (sp.last ? ` (zuletzt abgeglichen ${ago()})` : '');
  return sp.last ? 'Abgeglichen ' + ago() : 'Noch nicht abgeglichen';
}
function spPaint() { document.querySelectorAll('[data-spst]').forEach(el => { if (spOf(el.dataset.spst)) el.textContent = spStatus(el.dataset.spst); }); }

// Löschmarkierung (für abgeglichene Mannschaften): kind 't' Training, 'p' Spieler; undo = wieder entfernen
function spDel(kind, tmId, ids, undo) {
  const sp = SYNC_ON && tmId && spOf(tmId); if (!sp || spRo(sp)) return;
  sp.del = sp.del || { t: {}, p: {} }; const d = sp.del[kind] = sp.del[kind] || {};
  for (const id of [].concat(ids)) { if (undo) delete d[id]; else d[id] = Date.now(); }
}

// Mannschaft nur lesen? (Ansicht der Mannschaft, des Trainings oder der Saison)
function roTeam() {
  if (!SYNC_ON) return null;
  const p = route().p; let tm = null;
  if (p[0] === 't' && !['run', 'view'].includes(p[2])) { const t = getT(p[1]); tm = t && teamOf(t); }
  else if (p[0] === 'team' && p[1] && p[1] !== 'new') tm = teamById(p[1]);
  else if (p[0] === 'season') tm = teamById(S.team);
  const sp = tm && spOf(tm.id); return tm && (spRo(sp) || curRole() === 'F') ? tm : null;
}
const RO_A = new Set(['newT', 'mv', 'grip', 'delI', 'dupI', 'newEx', 'freeToC', 'addG', 'pick', 'dupT', 'delT', 'attTog', 'attAll', 'attNone', 'plAdd', 'plEdit', 'plBulk', 'planOpen', 'sBlock', 'sNew', 'sDay', 'sHol', 'calFer', 'ferNew', 'ferEdit', 'ferDel', 'ferSave', 'swNew', 'saveTeam', 'delTeam', 'mAddS', 'mDelS', 'mColor', 'flow', 'reflGoal', 'reflScale', 'reflVote', 'reflPl', 'reflSave', 'reflSeen', 'reflSeenM', 'matchNew', 'matchAddOpp', 'matchDelOpp', 'matchEnd', 'mgAdd', 'mgDel', 'reflMScale', 'reflMPh']);
function roApply() {
  const tm = roTeam(); if (!tm) return;
  const app = $('#app'); app.querySelectorAll('.grip').forEach(e => e.remove()); app.querySelectorAll('[data-b]').forEach(e => e.disabled = true); app.querySelectorAll('[data-a]').forEach(e => { if (RO_A.has(e.dataset.a)) e.disabled = true; });
  const h = $('#app header.top'), f = curRole() === 'F' || (spOf(tm.id) || {}).role === 'F', html = f ? '<div class="card rotop">🔒 Funktionär – nur ansehen</div>' : '<div class="card rotop">🔒 Nur lesen – Änderungen macht der Haupttrainer</div>';
  if (h) h.insertAdjacentHTML('afterend', html); else app.insertAdjacentHTML('afterbegin', html);
}

// Oberfläche: Karte auf der Mannschaftsseite
function spCard(tm) {
  if (!SYNC_ON) return '';
  const sp = spOf(tm.id), id = esc(tm.id);
  if (!sp) return `<div class="card spcard"><b>🔄 Mit der Assistenz abgleichen</b><p class="small">Wer deinen Link hat, sieht dieselben Daten. Verschlüsselt, der Server sieht keine Namen. Spielerliste, Anwesenheit und Reflexionen gehen mit.</p><button class="btn pri" data-a="spSetup" data-k="${id}">Mannschaftsraum einrichten</button></div>`;
  const o = sp.role === 'o', full = o || sp.role === 'A';
  return `<div class="card spcard"><div class="row"><b>🔄 ${sp.via ? 'Raum des Vereins' : 'Abgleich im Mannschaftsraum'}</b><span class="chip">${esc(SP_ROLE[sp.role] || '')}</span></div><div class="small" data-spst="${id}">${esc(spStatus(tm.id))}</div>
    <div class="row wrap"><button class="btn" data-a="spNow" data-k="${id}">Jetzt abgleichen</button>${o ? `<button class="btn" data-a="spInvite" data-k="${id}" data-r="w">Assistenz einladen</button>` : sp.via ? '' : `<button class="btn" data-a="spLeave" data-k="${id}">Abgleich beenden</button>`}</div>
    ${full ? `<div class="row wrap"><button class="btn" data-a="spRenew" data-k="${id}">Zugang erneuern</button><button class="btn danger" data-a="spDissolve" data-k="${id}">Raum auflösen</button></div>` : ''}</div>`;
}
const spLink = (sp, kind) => appUrl() + '#j=' + [sp.id, sp[kind], sp.k].join('.');
function spInviteModal(id, kind, renewed) {   // nur Assistenz-Links (der Nur-Lesen-Link ist aus der Oberfläche entfernt; Funktionäre kommen über den Verein)
  const tm = teamById(id), sp = spOf(id), tok = sp && sp.w;
  if (!tm || !sp || !tok) return spInfoModal('Assistenz einladen', 'Für diesen Raum gibt es noch keinen Einladungslink. Tippe auf «Zugang erneuern»: Dann entsteht ein neuer.');
  const url = spLink(sp, 'w');
  S.share = { url, t: { title: tm.name }, data: null, file: '', text: 'Unihockey-Trainingsplaner, Mannschaftsraum: ' + tm.name };
  modal(`<h2>Assistenz einladen</h2>
    <p class="small">Wer diesen Link öffnet, sieht und ändert die Daten von «${esc(tm.name)}». Als Assistenz organisiert und führt man Trainings durch, kann den Raum aber nicht löschen, nicht einladen und den Zugang nicht erneuern.</p>
    <div class="warnbox"><b>Wichtig:</b> Der Link ist ein Schlüssel zur Mannschaft, mit Namen von Kindern. Schicke ihn nur einzeln an die Assistenz, nicht in Gruppenchats und nicht öffentlich.</div>
    ${renewed ? '<div class="warnbox"><b>Zugang erneuert.</b> Alle bisherigen Links funktionieren nicht mehr. Schicke jetzt allen, die dabei bleiben, den neuen Link.</div>' : ''}<div id="invChk"></div>
    <div class="qr">${qrSvg(url, 'Für einen QR-Code ist der Link zu lang – nutze «Link kopieren».')}</div>
    <div class="row wrap"><button class="btn pri" data-a="shNative">Teilen …</button><button class="btn" data-a="shCopy">Link kopieren</button><button class="btn" data-a="close">Schliessen</button></div>`);
  if (!renewed) spRpc('space_get', { p_id: sp.id, p_t: tok }).catch(e => { if (e && e.status === 400 && e.message === 'kein zugriff') { const el = $('#invChk'); if (el) el.innerHTML = '<div class="warnbox"><b>Dieser Link gilt nicht mehr</b> (der Zugang wurde erneuert). Tippe auf «Zugang erneuern», dann entsteht ein neuer Link.</div>'; } });   // gilt der Link noch? (z. B. wenn der Admin den Zugang erneuert hat)
}
function spInfoModal(title, text) { modal(`<h2>${esc(title)}</h2><p>${esc(text)}</p><div class="row"><button class="btn pri" data-a="close">Schliessen</button></div>`); }

// Raum einrichten / Beitreten / Zugang erneuern
function spSetup(id) {
  const tm = teamById(id); if (!tm || spOf(id)) return Promise.resolve(false);
  return spLock(async () => {
    const sp = { id: b64u(spRnd(16)), t: '', k: b64u(spRnd(32)), role: 'o', o: b64u(spRnd(24)), w: b64u(spRnd(24)), r: b64u(spRnd(24)), ver: 1, last: '', hash: '', del: { t: {}, p: {} } };
    sp.t = sp.o; const c = spContent(tm, sp);
    const par = { p_id: sp.id, p_o: sp.o, p_w: sp.w, p_r: sp.r, p_data: await spEnc(sp.k, c) }, cl = await clubGet(0);
    if (cl && cl.ready && cl.pub_admin) { par.p_wa = await wrapRoomKey(cl.pub_admin, sp.k); if (cl.pub_func) par.p_wf = await wrapRoomKey(cl.pub_func, sp.k); sp.wr = await spHash(cl.pub_admin + '|' + cl.pub_func); }   // Raumschlüssel für Admin (und Funktionäre) verpacken
    await spRpc('space_create', par);
    sp.hash = await spHash(spCanon(c)); sp.last = new Date().toISOString(); if (!DB.spaces) DB.spaces = {}; DB.spaces[id] = sp; SP.st[id] = { state: 'ok' }; flush(); return true;
  });
}
async function spJoinOpen(v) {
  if (!SYNC_ON) return spInfoModal('Mannschaftsraum beitreten', 'Abgleich ist in dieser App noch nicht eingerichtet.');
  const [id, t, k] = String(v).split('.');
  if (!id || !t || !k || !/^[\w-]+$/.test(id + t + k)) return spInfoModal('Mannschaftsraum beitreten', SP_BAD);
  try {
    const row = (await spRpc('space_get', { p_id: id, p_t: t }))[0]; if (!row) throw spErrObj('kein zugriff', { status: 400 });
    const rm = await spDec(k, row.data);
    if (!rm || rm.v !== 1 || !rm.team || !spSafe(rm.team.id) || !rm.team.name) throw spErrObj('Raum unlesbar', { bad: true });
    let ex = spOf(rm.team.id); if (ex && ex.via) ex = null; const tm = teamById(rm.team.id), nT = (rm.trainings || []).length, nP = (rm.team.players || []).length;
    S.join = { id, t, k, role: row.role, rm };
    let note = '', can = true;
    if (ex && ex.id !== id) { note = 'Diese Mannschaft ist auf diesem Gerät schon mit einem anderen Raum verbunden. Beende dort zuerst den Abgleich.'; can = false; }
    else if (ex && SP_RANK[ex.role] > SP_RANK[row.role]) { note = ex.role === 'o' ? 'Das ist dein eigener Raum – du musst nicht beitreten.' : 'Du hast schon einen Zugang mit mehr Rechten.'; can = false; }
    else if (tm) note = row.role === 'r' ? 'Diese Mannschaft hast du schon. Deine Fassung wird durch den Stand des Haupttrainers ersetzt.' : 'Diese Mannschaft hast du schon. Die Daten werden zusammengeführt.';
    modal(`<h2>Mannschaftsraum beitreten</h2><p><b>${esc(rm.team.name)}</b> <span class="muted small">${esc((stageById(rm.team.stage) || {}).name || '')}</span></p>
      <ul class="small"><li>Deine Rolle: <b>${esc(SP_ROLE[row.role] || '')}</b>${row.role === 'r' ? ' (Änderungen sind gesperrt)' : ''}</li><li>${nT} Training${nT === 1 ? '' : 's'}, ${nP} Person${nP === 1 ? '' : 'en'} in der Spielerliste</li></ul>
      ${note ? `<p class="small ${can ? '' : 'warn'}">${esc(note)}</p>` : ''}<p class="small muted">Die Daten werden auf diesem Gerät gespeichert und bei Änderungen automatisch abgeglichen.</p>
      <label>Dein Name<input data-b="me:name" value="${esc(meGet().name)}" maxlength="40" placeholder="z. B. Sämi L." autocomplete="off"></label><p class="small muted">Die anderen in der Mannschaft sehen, dass du dabei bist.</p>
      <div class="row wrap">${can ? '<button class="btn pri" data-a="spJoinOk">Beitreten</button>' : ''}<button class="btn" data-a="close">${can ? 'Abbrechen' : 'Schliessen'}</button></div>`);
  } catch (e) { const x = spErr(e); spInfoModal('Mannschaftsraum beitreten', x.state === 'off' ? 'Keine Verbindung zum Server. Öffne den Link nochmals, wenn du Internet hast.' : x.msg); }
}
async function spJoinDo() {
  const j = S.join; if (!j) return; if (!meName()) return toast('Gib deinen Namen ein'); S.join = null; closeModal();
  const tid = j.rm.team.id, ex = spOf(tid); let created = null;
  await spLock(async () => {
    let tm = teamById(tid);
    if (!tm) { tm = created = { id: tid, name: '', stage: j.rm.team.stage || DB.stage, color: j.rm.team.color || TEAM_COLORS[0], ort: '', sessions: [], u: -1 }; DB.teams.push(tm); }
    if (!DB.spaces) DB.spaces = {};
    DB.spaces[tid] = { id: j.id, t: j.t, k: j.k, role: j.role, ver: 0, last: '', hash: '', del: ex && ex.id === j.id && ex.del ? ex.del : { t: {}, p: {} } };
    if (j.role === 'o') DB.spaces[tid].o = j.t;
    const ok = await spSyncInner(tid);
    if (!ok && created) { DB.teams = DB.teams.filter(x => x !== created); delete DB.spaces[tid]; flush(); }
    else if (!ok && ex) { DB.spaces[tid] = ex; flush(); }
  });
  if (teamById(tid) && spOf(tid)) { toast('Mannschaftsraum beigetreten'); go('/team/' + tid); } else toast('Beitritt fehlgeschlagen – versuche es später nochmals');
}
function spRenewDo(id) {   // Trainer: neuer Schlüssel und neue Verpackungen. Admin: Schlüssel bleibt (der Trainer behält seinen Zugang), nur die Links von Assistenz und Lesenden wechseln.
  return spLock(async () => {
    const sp = spOf(id), tm = teamById(id); if (!sp || !tm || (sp.role !== 'o' && sp.role !== 'A')) return false;
    if (!(await spSyncInner(id))) return false;
    const own = sp.role === 'o', nk = own ? b64u(spRnd(32)) : sp.k, nw = b64u(spRnd(24)), nr = b64u(spRnd(24)), c = spContent(tm, sp);
    const par = { p_id: sp.id, p_o: own ? sp.o : sp.t, p_w: nw, p_r: nr, p_data: own ? await spEnc(nk, c) : null }; let wr = '';
    if (own) { const cl = await clubGet(0); if (cl && cl.ready && cl.pub_admin) { par.p_wa = await wrapRoomKey(cl.pub_admin, nk); if (cl.pub_func) par.p_wf = await wrapRoomKey(cl.pub_func, nk); wr = await spHash(cl.pub_admin + '|' + cl.pub_func); } }
    const ver = await spRpc('space_rekey', par);
    Object.assign(sp, { k: nk, w: nw, r: nr, ver: +ver, hash: await spHash(spCanon(c)), last: new Date().toISOString() }); if (own) sp.wr = wr; SP.st[id] = { state: 'ok' }; flush(); return true;
  });
}
const spU = id => { const tm = teamById(id); if (tm) tm.u = Date.now(); };   // Mannschaftseinstellung/Saison geändert (Zeitstempel fürs Zusammenführen)
const SPID = /^[\w-]{16,}$/;
function spImport(sp) {   // Datensicherung: Zugänge zu Mannschaftsräumen wiederherstellen (nur für vorhandene Mannschaften ohne eigenen Zugang)
  for (const [id, v] of Object.entries(sp && typeof sp === 'object' ? sp : {})) {
    if (!spSafe(id) || !teamById(id) || spOf(id) || !v || !SPID.test(v.id) || !SPID.test(v.t) || !SPID.test(v.k) || !SP_RANK[v.role]) continue;
    const e = { id: v.id, t: v.t, k: v.k, role: v.role, ver: 0, last: '', hash: '', del: { t: {}, p: {} } };
    for (const x of ['o', 'w', 'r']) if (SPID.test(v[x])) e[x] = v[x];
    for (const kind of ['t', 'p']) for (const [i, ms] of Object.entries((v.del || {})[kind] || {})) if (spSafe(i) && +ms > 0) e.del[kind][i] = +ms;
    if (!DB.spaces) DB.spaces = {}; DB.spaces[id] = e;
  }
}

// ---------- Verein und Rollen: Admin, Funktionär, Trainer, Assistenz (tools/supabase-verein.sql) ----------
// Kein Login: Identität = Schlüssel auf dem Gerät. DB.me = { dev (zufällige ID), name }. DB.club = { role: 'A'|'F', t (Token), priv (privater ECDH-Schlüssel als JWK), pub, saved, func: { t, pub, priv } (nur Admin) }.
// Ende-zu-Ende: Der Raumschlüssel wird für den Admin (wa) und die Funktionäre (wf) mit ECDH P-256 + AES-GCM verpackt ('w1.'); die privaten Schlüssel verlassen die Geräte nie. Namen: in Räumen mit dem Raumschlüssel, vereinsweit für den Admin verpackt.
// Rollen eines Geräts: A Admin, F Funktionär, T Trainer (eigene Mannschaft ohne Raum oder Raumrolle o), W Assistenz (w), R nur lesen (r). Aktive Rolle = DB.activeRole.
// Admin und Funktionär sehen alle Räume als Mannschaften: lokale Kopien mit DB.spaces[teamId].via ('A'|'F'). Sie sind nur in dieser Rolle sichtbar; in einer persönlichen Rolle liegen sie in DB.via (versteckt, nicht gelöscht).
const te = new TextEncoder(), td = new TextDecoder();
const ROLE_NAME = { A: 'Admin', F: 'Funktionär', T: 'Trainer', W: 'Assistenz', R: 'Nur lesen' };
const CL = { st: null, at: 0, bad: false, busy: false };   // club_get-Zwischenspeicher { ready, pub_admin, pub_func }, Zeitpunkt, Zugang ungültig?
SP.mem = {};   // Personenlisten der Räume: { [teamId]: { list, at, err, busy } }
const spRo = sp => !!sp && (sp.role === 'r' || sp.role === 'F');   // Raum nur lesen (r oder Funktionär)
const agoTxt = v => { const ms = typeof v === 'number' ? v : Date.parse(v); if (!(ms > 0)) return ''; const m = Math.max(0, Math.round((Date.now() - ms) / 6e4)); return m < 1 ? 'gerade eben' : m < 60 ? `vor ${m} Min.` : m < 1440 ? `vor ${Math.round(m / 60)} Std.` : `vor ${Math.round(m / 1440)} Tg.`; };

// --- Identität ---
function meGet() {
  if (!DB.me || typeof DB.me !== 'object') DB.me = { dev: '', name: '' };
  if (!/^[\w-]{8,64}$/.test(DB.me.dev || '')) DB.me.dev = b64u(spRnd(16));
  if (typeof DB.me.name !== 'string') DB.me.name = '';
  return DB.me;
}
const meName = () => String((DB.me && DB.me.name) || '').replace(/\s+/g, ' ').trim();
function askName(cb, why) {   // «Wie heisst du?»; danach läuft cb
  S.nameCb = cb;
  modal(`<h2>Wie heisst du?</h2><p class="small">${why || 'Dein Name erscheint bei den anderen Personen deiner Mannschaft, damit man sieht, wer dabei ist. Er liegt verschlüsselt auf dem Server; nur die Mannschaft kann ihn lesen.'}</p><label>Dein Name<input id="nameIn" maxlength="40" placeholder="z. B. Sämi L." autocomplete="off" value="${esc(meGet().name)}"></label><div class="row"><button class="btn pri" data-a="nameOk">Weiter</button><button class="btn" data-a="close">Abbrechen</button></div>`);
  setTimeout(() => { const e = $('#nameIn'); if (e) e.focus(); }, 50);
}

// --- Verpacken (ECIES): ephemeres ECDH-Paar → AES-GCM-Schlüssel → verschlüsseln. 'w1.' + base64url(JSON { e, iv, c }) ---
const ECDH = { name: 'ECDH', namedCurve: 'P-256' };
const jwkClean = j => { const o = { kty: j.kty, crv: j.crv, x: j.x, y: j.y }; if (j.d) o.d = j.d; return o; };
async function newPair() {
  const kp = await crypto.subtle.generateKey(ECDH, true, ['deriveKey']);
  const pub = jwkClean(await crypto.subtle.exportKey('jwk', kp.publicKey)); delete pub.d;
  return { priv: jwkClean(await crypto.subtle.exportKey('jwk', kp.privateKey)), pub: JSON.stringify(pub) };
}
async function wrapFor(pubText, raw) {   // raw: Uint8Array (z. B. 32-Byte-Raumschlüssel)
  const pub = await crypto.subtle.importKey('jwk', jwkClean(JSON.parse(pubText)), ECDH, false, []), eph = await crypto.subtle.generateKey(ECDH, true, ['deriveKey']);
  const aes = await crypto.subtle.deriveKey({ name: 'ECDH', public: pub }, eph.privateKey, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const iv = spRnd(12), c = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aes, raw)), e = jwkClean(await crypto.subtle.exportKey('jwk', eph.publicKey)); delete e.d;
  return 'w1.' + b64u(te.encode(JSON.stringify({ e, iv: b64u(iv), c: b64u(c) })));
}
async function unwrapWith(priv, text) {
  try {
    if (typeof text !== 'string' || !text.startsWith('w1.')) throw 0;
    const o = JSON.parse(td.decode(unb64u(text.slice(3)))), pk = await crypto.subtle.importKey('jwk', jwkClean(priv), ECDH, false, ['deriveKey']), ep = await crypto.subtle.importKey('jwk', jwkClean(o.e), ECDH, false, []);
    const aes = await crypto.subtle.deriveKey({ name: 'ECDH', public: ep }, pk, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64u(o.iv) }, aes, unb64u(o.c)));
  } catch (e) { throw spErrObj('Entpacken fehlgeschlagen', { bad: true }); }
}
const wrapRoomKey = (pubText, k) => wrapFor(pubText, unb64u(String(k)));   // Raumschlüssel (base64url) für einen öffentlichen Schlüssel verpacken
const wrapKeys = new Map();   // Verpackung → Raumschlüssel (Zwischenspeicher)
async function roomKeyOf(row) {   // Raumschlüssel aus der Verpackung des eigenen Vereinszugangs (Admin: wa, Funktionär: wf); '' wenn noch nicht verpackt
  if (!row || !row.wrap || !DB.club) return '';
  if (!wrapKeys.has(row.wrap)) { const raw = await unwrapWith(DB.club.priv, row.wrap); if (raw.length !== 32) throw spErrObj('Schlüssel ungültig', { bad: true }); wrapKeys.set(row.wrap, b64u(raw)); }
  return wrapKeys.get(row.wrap);
}

// --- Vereinszustand (club_get) ---
async function clubGet(maxAge) {
  if (!SYNC_ON) return null;
  if (CL.st && Date.now() - CL.at < (maxAge == null ? 3e5 : maxAge)) return CL.st;
  try { const r = (await spRpc('club_get', {}))[0]; if (r) { CL.st = { ready: !!r.ready, pub_admin: r.pub_admin || '', pub_func: r.pub_func || '' }; CL.at = Date.now(); } } catch (e) { /* alter Stand bleibt */ }
  return CL.st;
}
const clubErr = e => { if (e && e.status === 400 && e.message === 'kein zugriff') CL.bad = true; };

// --- Rollen ---
const personalTeams = () => DB.teams.filter(tm => !(spOf(tm.id) || {}).via);
function myRoles() {
  const out = [], c = DB.club;
  if (c && c.role === 'A') out.push({ k: 'A', teams: [] });
  if (c && c.role === 'F') out.push({ k: 'F', teams: [] });
  const g = { T: [], W: [], R: [] };
  for (const tm of personalTeams()) { const sp = spOf(tm.id), r = sp ? sp.role : 'o'; (r === 'w' ? g.W : r === 'r' ? g.R : g.T).push(tm); }
  for (const k of ['T', 'W', 'R']) if (g[k].length) out.push({ k, teams: g[k] });
  return out;
}
function curRole() {
  const ks = myRoles().map(r => r.k);
  if (DB.activeRole && ks.includes(DB.activeRole)) return DB.activeRole;
  return ['T', 'W', 'R', 'A', 'F'].find(k => ks.includes(k)) || '';
}
const viaMode = () => { const r = curRole(); return DB.club && DB.club.role === r ? r : ''; };   // 'A' oder 'F', wenn die Räume des Vereins gerade sichtbar sind
const roleLine = () => { const n = meName(), r = curRole(); return { n, r: r ? ROLE_NAME[r] : '' }; };
function roleBtn() {
  if (!SYNC_ON) return '';
  const { n, r } = roleLine();
  return `<button class="rolebtn" data-a="roleOpen" aria-label="Name und Rolle: ${esc([n, r].filter(Boolean).join(', ') || 'noch nicht angegeben')}">${n || r ? `${n ? `<span class="rn">${esc(n)}</span>` : ''}${r ? `<span class="rr${n ? ' sep' : ''}">${esc(r)}</span>` : ''}` : '<span class="rr">Name angeben</span>'}<span class="rr" aria-hidden="true">✎</span></button>`;
}
const roleDesc = r => ({ A: 'Alle Mannschaften des Vereins ansehen und bearbeiten, Personen und Räume verwalten', F: 'Alle Mannschaften des Vereins ansehen, nichts ändern', T: 'Deine Mannschaften: ' + r.teams.map(t => t.name).join(', '), W: 'Assistenz in: ' + r.teams.map(t => t.name).join(', '), R: 'Nur lesen in: ' + r.teams.map(t => t.name).join(', ') })[r.k];
function roleModal() {
  const me = meGet(), rs = myRoles(), cur = curRole();
  modal(`<h2>Name und Rolle</h2>
    <label>Dein Name<input data-b="me:name" value="${esc(me.name)}" maxlength="40" placeholder="z. B. Sämi L." autocomplete="off"></label>
    <p class="small muted">Der Name erscheint bei den anderen Personen deiner Mannschaften (verschlüsselt, nur für sie lesbar).</p>
    ${rs.length ? `<h3>Deine Rollen auf diesem Gerät</h3><div class="col">${rs.map(r => `<button class="btn rolepick${r.k === cur ? ' sel' : ''}" data-a="roleSet" data-k="${r.k}"><b>${ROLE_NAME[r.k]}${r.k === cur ? ' ✓' : ''}</b><span class="small">${esc(roleDesc(r))}</span></button>`).join('')}</div>${rs.length > 1 ? '<p class="small muted">Tippe auf eine Rolle, um zu wechseln.</p>' : ''}`
      : '<p class="small">Du hast noch keine Rolle: Lege eine Mannschaft an (Trainer), tritt mit einem Einladungslink bei (Assistenz) oder öffne den Link des Admins (Funktionär).</p>'}
    ${CL.bad && DB.club ? `<div class="warnbox">${DB.club.role === 'F' ? 'Dein Funktionärs-Zugang gilt nicht mehr. Frag den Admin nach einem neuen Link.' : 'Dein Admin-Schlüssel wird vom Server nicht akzeptiert.'}</div>` : ''}
    <div class="row"><button class="btn pri" data-a="roleDone">Fertig</button></div>`);
}

// --- Vereinsweit sichtbare Kopien (via) ---
const viaBox = () => { const v = DB.via = DB.via && typeof DB.via === 'object' ? DB.via : {}; v.teams = Array.isArray(v.teams) ? v.teams : []; v.trainings = Array.isArray(v.trainings) ? v.trainings : []; v.seasons = v.seasons && typeof v.seasons === 'object' ? v.seasons : {}; v.spaces = v.spaces && typeof v.spaces === 'object' ? v.spaces : {}; return v; };
function viaStash() {   // alle sichtbaren Vereinskopien verstecken (nicht löschen)
  const v = viaBox();
  for (const id of Object.keys(DB.spaces || {}).filter(i => DB.spaces[i].via)) {
    const tm = teamById(id);
    if (tm) { const ts = teamTrainings(tm); v.teams = v.teams.filter(x => x.id !== id); v.teams.push(tm); DB.teams = DB.teams.filter(x => x !== tm); v.trainings = v.trainings.filter(t => t.teamId !== id).concat(ts); DB.trainings = DB.trainings.filter(t => !ts.includes(t)); if (DB.seasons[id]) v.seasons[id] = DB.seasons[id]; delete DB.seasons[id]; }
    v.spaces[id] = DB.spaces[id]; delete DB.spaces[id];
  }
}
function viaUnstash() {   // Kopien des eigenen Vereinszugangs wieder sichtbar machen; Rest (anderer Zugang, Kollision mit einer eigenen Mannschaft) verwerfen
  const v = viaBox(), mode = DB.club && DB.club.role;
  for (const id of Object.keys(v.spaces)) {
    const sp = v.spaces[id], tm = v.teams.find(x => x.id === id);
    if (!mode || sp.via !== mode || !tm || teamById(id) || (DB.spaces && DB.spaces[id])) continue;
    DB.teams.push(tm); DB.trainings.push(...v.trainings.filter(t => t.teamId === id)); if (v.seasons[id]) DB.seasons[id] = v.seasons[id]; if (!DB.spaces) DB.spaces = {}; DB.spaces[id] = sp;
  }
  v.teams = []; v.trainings = []; v.seasons = {}; v.spaces = {};
}
function applyRole() { viaStash(); if (viaMode()) viaUnstash(); }
function viaDrop(tid) {   // Vereinskopie einer Mannschaft ganz entfernen (Raum gibt es nicht mehr oder Zugang gewechselt)
  const v = viaBox(), tm = teamById(tid);
  if (tm && (spOf(tid) || {}).via) { const ids = new Set(teamTrainings(tm).map(t => t.id)); DB.trainings = DB.trainings.filter(t => !ids.has(t.id)); DB.teams = DB.teams.filter(x => x !== tm); }
  if (DB.spaces && (DB.spaces[tid] || {}).via) { delete DB.spaces[tid]; delete DB.seasons[tid]; }
  v.teams = v.teams.filter(x => x.id !== tid); v.trainings = v.trainings.filter(t => t.teamId !== tid); delete v.seasons[tid]; delete v.spaces[tid]; delete SP.st[tid]; delete SP.mem[tid];
  if (S.team === tid) S.team = '';
}
function viaDropAll() { for (const id of Object.keys(DB.spaces || {}).filter(i => DB.spaces[i].via)) viaDrop(id); const v = viaBox(); v.teams = []; v.trainings = []; v.seasons = {}; v.spaces = {}; }

// Räume des Vereins laden (Admin: space_list mit wa, Funktionär: mit wf), als Mannschaften anlegen, verschwundene entfernen
function viaRefresh() {
  return spLock(async () => {
    const c = DB.club, m = viaMode(); if (!SYNC_ON || !c || !m || navigator.onLine === false) return false;
    let list; try { list = await spRpc('space_list', { p_t: c.t }); CL.bad = false; } catch (e) { clubErr(e); if (CL.bad) spRender(); return false; }
    const seen = new Set(); let changed = false;
    for (const row of list) {
      seen.add(row.id);
      const ex = Object.entries(DB.spaces || {}).find(([, s]) => s.id === row.id);
      if (ex && !ex[1].via) continue;   // eigene Mannschaft (Trainer/Assistenz): wird dort abgeglichen
      let k = ''; try { k = await roomKeyOf(row); } catch (e) { k = ''; }
      if (!k) continue;   // noch nicht für uns verpackt: der Trainer trägt das beim nächsten Abgleich nach
      if (ex) { const sp = ex[1]; if (sp.k !== k) { sp.k = k; sp.ver = 0; sp.hash = ''; } sp.t = c.t; sp.role = m; if (SP.st[ex[0]] && SP.st[ex[0]].state === 'bad') delete SP.st[ex[0]]; continue; }
      try {
        const g = (await spRpc('space_get', { p_id: row.id, p_t: c.t }))[0], rm = await spDec(k, g.data), tid = rm && rm.team && rm.team.id;
        if (!rm || rm.v !== 1 || !spSafe(tid) || teamById(tid)) continue;
        DB.teams.push({ id: tid, name: String(rm.team.name || '').slice(0, 80), stage: rm.team.stage || DB.stage, color: rm.team.color || TEAM_COLORS[0], ort: '', sessions: [], u: -1 });
        if (!DB.spaces) DB.spaces = {}; DB.spaces[tid] = { id: row.id, t: c.t, k, role: m, via: m, ver: 0, last: '', hash: '', del: { t: {}, p: {} } }; changed = true;
      } catch (e) { /* dieser Raum später */ }
    }
    for (const [tid, sp] of Object.entries(DB.spaces || {})) if (sp.via && !seen.has(sp.id)) { viaDrop(tid); changed = true; }
    flush(); if (changed) spRender();
    return true;
  });
}

// --- Meldung mit Namen (Personenliste) ---
async function roomPing(sp, force) {   // Name mit dem Raumschlüssel verschlüsselt; höchstens alle paar Minuten
  const nm = meName(); if (!nm || !sp || !sp.k) return;
  const me = meGet(), sig = await spHash(nm + '|' + sp.role);
  if (!force && sp.pg === sig && Date.now() - (sp.pgAt || 0) < 3e5) return;
  try { await spRpc('member_ping', { p_id: sp.id, p_t: sp.t, p_dev: me.dev, p_name_enc: await spEnc(sp.k, { n: nm }) }); sp.pg = sig; sp.pgAt = Date.now(); } catch (e) { /* nächstes Mal */ }
}
async function clubPing(force) {   // Admin und Funktionär: vereinsweit, Name für den Admin verpackt
  const c = DB.club, nm = meName(); if (!SYNC_ON || !c || !nm || navigator.onLine === false) return;
  const cs = await clubGet(); if (!cs || !cs.pub_admin) return;
  const me = meGet(), sig = await spHash(nm + '|' + cs.pub_admin);
  if (!force && c.pg === sig && Date.now() - (c.pgAt || 0) < 3e5) return;
  try { await spRpc('club_ping', { p_t: c.t, p_dev: me.dev, p_name_enc: await wrapFor(cs.pub_admin, te.encode(JSON.stringify({ n: nm }))) }); c.pg = sig; c.pgAt = Date.now(); CL.bad = false; } catch (e) { clubErr(e); }
}
async function roomWraps(sp) {   // Besitzer trägt die Verpackungen für Admin/Funktionäre nach (Raum vor der Einrichtung angelegt, oder neuer Funktionärs-Schlüssel)
  if (!sp || sp.role !== 'o' || sp.via || !sp.o) return;
  const c = await clubGet(); if (!c || !c.ready || !c.pub_admin) return;
  const sig = await spHash(c.pub_admin + '|' + c.pub_func); if (sp.wr === sig) return;
  try { await spRpc('space_setwrap', { p_id: sp.id, p_t: sp.o, p_wa: await wrapRoomKey(c.pub_admin, sp.k), p_wf: c.pub_func ? await wrapRoomKey(c.pub_func, sp.k) : null }); sp.wr = sig; flush(); } catch (e) { /* nächstes Mal */ }
}
async function memList(sp) {   // Personen eines Raums: Namen mit dem Raumschlüssel entschlüsseln
  const rows = await spRpc('member_list', { p_id: sp.id, p_t: sp.t }), me = meGet().dev;
  return Promise.all(rows.map(async r => { let name = ''; try { name = String((await spDec(sp.k, r.name_enc)).n || ''); } catch (e) { /* ohne Namen */ } return { dev: r.dev, name, role: r.role, last: r.last_seen, me: r.dev === me }; }));
}
async function memLoad(tid, force) {
  const sp = spOf(tid); if (!SYNC_ON || !sp || !sp.k) return;
  const m = SP.mem[tid] = SP.mem[tid] || {};
  if (m.busy || (!force && m.at && Date.now() - m.at < 6e4)) return;
  m.busy = true;
  try { m.list = await memList(sp); m.err = ''; } catch (e) { m.err = spErr(e).state === 'off' ? 'Offline – die Liste kommt, sobald Internet da ist.' : 'Die Liste ist gerade nicht verfügbar.'; }
  m.busy = false; m.at = Date.now(); memPaint(tid);
}
const roleChip = r => `<span class="chip">${esc(SP_ROLE[r] || r)}</span>`;
const personRow = (p, rm, k, room) => `<div class="person"><div class="row"><b>${esc(p.name || 'Ohne Namen')}${p.me ? ' <span class="muted small">(du)</span>' : ''}</b>${roleChip(p.role)}</div><div class="row"><span class="small muted grow">${p.last ? 'zuletzt aktiv ' + esc(agoTxt(p.last)) : ''}</span>${rm && !p.me && k ? `<button class="btn sm" data-a="memRm" data-k="${esc(k)}" data-room="${esc(room || '')}" data-dev="${esc(p.dev)}">Entfernen</button>` : ''}</div></div>`;
function memHtml(tid) {
  const m = SP.mem[tid], sp = spOf(tid), rm = !!sp && (sp.role === 'o' || sp.role === 'A');
  if (!m || (!m.list && !m.err)) return '<p class="small muted nomargin">Lädt …</p>';
  if (!m.list) return `<p class="small muted nomargin">${esc(m.err)}</p>`;
  return (m.list.map(p => personRow(p, rm, tid)).join('') || '<p class="small muted nomargin">Noch niemand gemeldet. Jedes Gerät meldet sich beim Abgleich mit seinem Namen.</p>') + (rm ? '<p class="small muted">«Entfernen» nimmt eine Person aus der Liste. Den Zugang sperrt erst «Zugang erneuern».</p>' : '');
}
function memPaint(tid) { document.querySelectorAll('[data-spmem]').forEach(el => { if (el.dataset.spmem === tid) el.innerHTML = memHtml(tid); }); }
function memCard(tm) { const sp = SYNC_ON && spOf(tm.id); return sp ? `<div class="card"><h2 class="nomargin">Personen im Raum</h2><div data-spmem="${esc(tm.id)}">${memHtml(tm.id)}</div></div>` : ''; }

// --- Admin einrichten, sichern, wiederherstellen ---
const backupObj = () => { const c = DB.club; return { v: 1, kind: 'unihockey-admin', created: new Date().toISOString(), name: meName(), role: 'A', t: c.t, priv: c.priv, pub: c.pub, ...(c.func ? { func: c.func } : {}) }; };
function backupModal() {
  S.bkDl = false;
  modal(`<h2>Admin-Schlüssel sichern</h2><p class="small">Dein Admin-Schlüssel liegt nur auf diesem Gerät. Er öffnet alle Mannschaftsräume des Vereins. Geht das Gerät verloren oder löschst du die App-Daten, kann niemand ihn wiederherstellen – dann sind alle Räume für dich verloren.</p>
    <div class="warnbox"><b>Lade die Datei herunter und bewahre sie sicher auf</b> (z. B. Passwort-Manager oder verschlüsselter USB-Stick), nicht in einem Chat und nicht per E-Mail. Wer die Datei hat, ist Admin.</div>
    <div class="col"><button class="btn pri" data-a="admBackupDl">Schlüssel-Datei herunterladen</button><button class="btn" data-a="admBackupOk" disabled>Ich habe die Datei sicher abgelegt</button></div>
    <p class="small muted">Bis du bestätigst, erinnert dich die App oben an die Sicherung.</p>`);
}
async function clubSetupDo(code) {
  const kp = await newPair(), tok = b64u(spRnd(24));
  const ok = await spRpc('club_setup', { p_code: code, p_admin: tok, p_pub_admin: kp.pub });
  if (ok !== true) throw spErrObj('Der Code stimmt nicht, oder der Verein ist schon eingerichtet.', { local: true });
  viaDropAll(); DB.club = { role: 'A', t: tok, priv: kp.priv, pub: kp.pub, saved: false }; DB.activeRole = 'A'; CL.at = 0; CL.bad = false; applyRole(); flush();
}
async function clubRestore(d) {
  if (!d || d.kind !== 'unihockey-admin' || typeof d.t !== 'string' || !d.priv || !d.priv.d || !d.priv.x || !d.priv.y || typeof d.pub !== 'string') throw spErrObj('Das ist keine Admin-Schlüssel-Datei.', { local: true });
  try { await spRpc('club_members_list', { p_admin: d.t }); } catch (e) { if (e.status === 400) throw spErrObj('Dieser Schlüssel gilt nicht mehr (der Admin-Zugang wurde gewechselt).', { local: true }); throw e; }
  viaDropAll(); DB.club = { role: 'A', t: d.t, priv: jwkClean(d.priv), pub: d.pub, saved: true, savedAt: Date.now(), ...(d.func && d.func.t && d.func.priv ? { func: { t: d.func.t, pub: d.func.pub, priv: jwkClean(d.func.priv) } } : {}) };
  if (!meName() && d.name) meGet().name = String(d.name).slice(0, 40);
  DB.activeRole = 'A'; CL.bad = false; CL.at = 0; wrapKeys.clear(); applyRole(); flush();
}

// --- Funktionärs-Zugang ---
const funcLink = f => appUrl() + '#f=' + f.t + '.' + b64u(te.encode(JSON.stringify(jwkClean(f.priv))));
async function rewrapAll(pubFunc) {   // wf in allen Räumen neu setzen (Raumschlüssel mit dem Funktionärs-Schlüssel verpacken)
  const c = DB.club, list = await spRpc('space_list', { p_t: c.t }); let done = 0, pending = 0;
  for (const row of list) {
    let k = ''; try { k = await roomKeyOf(row); } catch (e) { k = ''; }
    if (!k) { pending++; continue; }
    await spRpc('space_setwrap', { p_id: row.id, p_t: c.t, p_wa: null, p_wf: await wrapRoomKey(pubFunc, k) }); done++;
  }
  return { done, pending };
}
async function funcMake() {   // neues Funktionärs-Paar: alte Links werden ungültig
  const c = DB.club, kp = await newPair(), tok = b64u(spRnd(24));
  await spRpc('club_func_set', { p_admin: c.t, p_func: tok, p_pub_func: kp.pub });
  c.func = { t: tok, pub: kp.pub, priv: kp.priv }; flush(); CL.at = 0;
  const r = await rewrapAll(kp.pub); await clubGet(0); return r;
}
function funcModal(extra) {
  const f = DB.club && DB.club.func; if (!f) return;
  const url = funcLink(f);
  S.share = { url, t: { title: 'Funktionär' }, data: null, file: '', text: 'Unihockey-Trainingsplaner: Zugang als Funktionär' };
  modal(`<h2>Funktionärs-Link</h2><p class="small">Wer diesen Link öffnet, sieht alle Mannschaften des Vereins (mit Namen von Kindern), kann aber nichts ändern.</p>
    <div class="warnbox"><b>Wichtig:</b> Der Link ist ein Schlüssel. Schicke ihn nur einzeln an Personen im Vorstand, nicht in Gruppenchats und nicht öffentlich.</div>${extra || ''}
    <div class="qr">${qrSvg(url, 'Für einen QR-Code ist der Link zu lang – nutze «Link kopieren».')}</div>
    <div class="row wrap"><button class="btn pri" data-a="shNative">Teilen …</button><button class="btn" data-a="shCopy">Link kopieren</button><button class="btn" data-a="close">Schliessen</button></div>`);
}
async function funcJoinOpen(v) {
  if (!SYNC_ON) return spInfoModal('Als Funktionär beitreten', 'Abgleich ist in dieser App noch nicht eingerichtet.');
  const [t, p] = String(v).split('.');
  let priv = null; try { priv = jwkClean(JSON.parse(td.decode(unb64u(p || '')))); } catch (e) { /* ungültig */ }
  if (!t || !/^[\w-]+$/.test(t) || !priv || !priv.d || !priv.x || !priv.y) return spInfoModal('Als Funktionär beitreten', 'Dieser Link ist ungültig. Frag den Admin nach einem neuen Link.');
  if (DB.club && DB.club.role === 'A') return spInfoModal('Als Funktionär beitreten', 'Dieses Gerät ist als Admin eingerichtet. Öffne den Funktionärs-Link auf einem anderen Gerät.');
  try {
    await spRpc('space_list', { p_t: t });
    S.fjoin = { t, priv };
    modal(`<h2>Als Funktionär beitreten</h2><ul class="small"><li>Du siehst danach <b>alle Mannschaften des Vereins</b> – mit Trainings, Anwesenheit und Namen.</li><li>Du kannst <b>nichts ändern</b>.</li></ul>${DB.club ? '<p class="small warn">Dieses Gerät hatte schon einen Funktionärs-Zugang. Er wird ersetzt.</p>' : ''}
      <label>Dein Name<input data-b="me:name" value="${esc(meGet().name)}" maxlength="40" placeholder="z. B. Sämi L." autocomplete="off"></label><p class="small muted">Der Admin sieht den Namen in der Personenliste.</p>
      <div class="row wrap"><button class="btn pri" data-a="funcJoinOk">Beitreten</button><button class="btn" data-a="close">Abbrechen</button></div>`);
  } catch (e) { const x = spErr(e); spInfoModal('Als Funktionär beitreten', x.state === 'off' ? 'Keine Verbindung zum Server. Öffne den Link nochmals, wenn du Internet hast.' : 'Dieser Link ist ungültig oder wurde erneuert. Frag den Admin nach einem neuen Link.'); }
}
async function funcJoinDo() {
  const j = S.fjoin; if (!j) return;
  if (!meName()) return toast('Gib deinen Namen ein');
  S.fjoin = null; closeModal();
  viaDropAll(); DB.club = { role: 'F', t: j.t, priv: j.priv }; DB.activeRole = 'F'; CL.at = 0; CL.bad = false; wrapKeys.clear(); applyRole(); flush(); goR('/'); toast('Du bist jetzt Funktionär');
  SP.viaAt = 0; clubPing(true); viaRefresh().then(() => spAuto());
}

// --- Admin-Seite «Personen und Räume» ---
async function admLoad(force) {
  const c = DB.club; if (!SYNC_ON || !c || c.role !== 'A') return;
  const a = S.adm = S.adm || {};
  if (a.busy || (!force && a.at && Date.now() - a.at < 3e4)) return;
  a.busy = true;
  try {
    const [rooms, cm] = await Promise.all([spRpc('space_list', { p_t: c.t }), spRpc('club_members_list', { p_admin: c.t })]), me = meGet().dev;
    a.club = await Promise.all(cm.map(async r => { let name = ''; try { name = String(JSON.parse(td.decode(await unwrapWith(c.priv, r.name_enc))).n || ''); } catch (e) { /* ohne Namen */ } return { dev: r.dev, name, role: r.role, last: r.last_seen, me: r.dev === me }; }));
    a.rooms = await Promise.all(rooms.map(async row => {
      const o = { id: row.id, upd: row.updated, keyed: false, name: '', n: 0, tid: '', persons: [] };
      try {
        const k = await roomKeyOf(row);
        if (k) { o.keyed = true; const g = (await spRpc('space_get', { p_id: row.id, p_t: c.t }))[0], rm = await spDec(k, g.data); o.name = String((rm.team || {}).name || ''); o.n = (rm.trainings || []).length; o.tid = String((rm.team || {}).id || ''); o.persons = await memList({ id: row.id, t: c.t, k }); }
      } catch (e) { /* Raum nicht lesbar */ }
      return o;
    }));
    a.err = ''; CL.bad = false;
  } catch (e) { clubErr(e); a.err = spErr(e).state === 'off' ? 'Offline – die Übersicht kommt, sobald Internet da ist.' : (CL.bad ? 'Der Server akzeptiert deinen Admin-Schlüssel nicht.' : 'Die Übersicht ist gerade nicht verfügbar.'); }
  a.busy = false; a.at = Date.now(); if (route().p[0] === 'admin') render();
}
function viewAdmin() {
  const c = DB.club, hd = head('Verein', '/more', '', 'Personen und Räume');
  if (!c || c.role !== 'A') return hd + '<div class="card"><p>Diese Seite ist nur für den Admin des Vereins.</p></div>';
  if (curRole() !== 'A') return hd + '<div class="card"><p>Du bist gerade nicht als Admin unterwegs.</p><button class="btn pri" data-a="roleSet" data-k="A">Als Admin weiterarbeiten</button></div>';
  const a = S.adm || {}, cs = CL.st || {}, wait = a.busy && !a.rooms;
  const func = cs.pub_func ? (c.func ? '<p class="small">Funktionäre sehen alle Mannschaften, ändern aber nichts. Du schickst ihnen einen Link.</p><div class="row wrap"><button class="btn pri" data-a="funcShow">Link und QR anzeigen</button><button class="btn" data-a="funcRenew">Zugang erneuern</button></div>' : '<p class="small">Es gibt einen Funktionärs-Zugang, aber den Link kann dieses Gerät nicht mehr anzeigen. Mit «Zugang erneuern» entsteht ein neuer Link.</p><button class="btn" data-a="funcRenew">Zugang erneuern</button>')
    : '<p class="small">Funktionäre (Vorstand) sehen alle Mannschaften, ändern aber nichts. Erzeuge einen Link und schick ihn einzeln an die Personen.</p><button class="btn pri" data-a="funcNew">Funktionärs-Link erzeugen</button>';
  const rooms = (a.rooms || []).map(r => {
    const tm = r.tid && spOf(r.tid) && (spOf(r.tid).via || spOf(r.tid).role === 'o') ? 1 : 0;
    return `<div class="card"><div class="row"><b>${esc(r.name || (r.keyed ? 'Raum ' + r.id.slice(0, 6) : 'Raum ' + r.id.slice(0, 6) + ' (noch nicht freigegeben)'))}</b><span class="muted small">${r.keyed ? r.n + ' Training' + (r.n === 1 ? '' : 's') : ''}</span></div>
      <div class="small muted">zuletzt geändert ${esc(agoTxt(r.upd))}</div>
      ${r.keyed ? (r.persons.length ? r.persons.map(p => personRow(p, true, r.tid, r.id)).join('') : '<p class="small muted">Noch niemand hat sich mit Namen gemeldet.</p>') : '<p class="small muted">Der Trainer dieser Mannschaft muss die App einmal öffnen, damit der Raum für den Admin freigegeben wird.</p>'}
      <div class="row wrap">${tm ? `<button class="btn sm" data-a="admRenew" data-k="${esc(r.tid)}">Zugang erneuern</button>` : ''}<button class="btn sm danger" data-a="admDelRoom" data-r="${esc(r.id)}" data-n="${esc(r.name)}">Raum löschen</button></div></div>`;
  }).join('') || (wait ? '' : '<p class="muted small">Noch keine Räume.</p>');
  const cm = (a.club || []).map(p => `<div class="person"><div class="row"><b>${esc(p.name || 'Ohne Namen')}${p.me ? ' <span class="muted small">(du)</span>' : ''}</b>${roleChip(p.role)}</div><div class="row"><span class="small muted grow">${p.last ? 'zuletzt aktiv ' + esc(agoTxt(p.last)) : ''}</span>${p.me ? '' : `<button class="btn sm" data-a="admCmRm" data-dev="${esc(p.dev)}" data-n="${esc(p.name)}">Entfernen</button>`}</div></div>`).join('');
  return hd + `${a.err ? `<div class="card warnbox">${esc(a.err)}</div>` : ''}
    <div class="card"><h2 class="nomargin">Verein</h2><p class="small">Eingerichtet. Admin-Schlüssel: <b>${c.saved ? 'gesichert' : 'noch nicht gesichert'}</b>${c.saved && c.savedAt ? ' (' + esc(agoTxt(c.savedAt)) + ')' : ''}.</p><button class="btn${c.saved ? '' : ' pri'}" data-a="admBackup">${c.saved ? 'Sicherung nochmals herunterladen' : 'Jetzt sichern'}</button></div>
    <div class="card"><h2 class="nomargin">Funktionärs-Zugang</h2>${func}</div>
    <div class="card"><h2 class="nomargin">Funktionäre und Admin</h2>${cm || (wait ? '<p class="small muted">Lädt …</p>' : '<p class="small muted">Noch niemand gemeldet.</p>')}<p class="small muted">«Entfernen» nimmt eine Person nur aus der Liste. Den Zugang sperrt erst «Funktionärs-Zugang erneuern».</p></div>
    <h2>Mannschaftsräume</h2>${wait ? '<p class="small muted">Lädt …</p>' : ''}${rooms}
    <div class="row"><button class="btn sm" data-a="admReload">Aktualisieren</button></div>`;
}
function clubBanner() {
  const c = DB.club; let html = '';
  if (!c) return;
  if (c.role === 'A' && !c.saved) html = '<div class="card warnbox clubwarn"><b>⚠ Admin-Schlüssel noch nicht gesichert.</b> Ohne Sicherung verlierst du den Zugang zu allen Räumen, wenn dieses Gerät ausfällt. <button class="btn sm" data-a="admBackup">Jetzt sichern</button></div>';
  else if (CL.bad) html = `<div class="card warnbox clubwarn">${c.role === 'F' ? 'Dein Funktionärs-Zugang gilt nicht mehr. Frag den Admin nach einem neuen Link.' : 'Der Server akzeptiert deinen Admin-Schlüssel nicht.'}</div>`;
  if (!html) return;
  const h = $('#app header.top'); if (h) h.insertAdjacentHTML('afterend', html); else $('#app').insertAdjacentHTML('afterbegin', html);
}
function clubMoreCard() {
  if (!SYNC_ON) return '';
  const c = DB.club, cs = CL.st;
  if (c && c.role === 'A') return `<div class="card"><h2 class="nomargin">Verein</h2><p class="small">Du bist Admin: Personen und Räume ansehen, Funktionärs-Zugang verwalten.</p>${c.saved ? '' : '<p class="small warn">Admin-Schlüssel noch nicht gesichert.</p>'}<a class="btn pri" href="#${kid('/admin')}">Verein verwalten</a></div>`;
  if (c && c.role === 'F') return '<div class="card"><h2 class="nomargin">Verein</h2><p class="small">Du bist Funktionär: Du siehst alle Mannschaften des Vereins, kannst aber nichts ändern.</p></div>';
  return `<details class="card"><summary><b>Verein (für den Admin)</b></summary>${cs && cs.ready === false ? `<p class="small">Der Verein ist noch nicht eingerichtet. Das macht der Admin (Haupttrainer) einmalig mit dem Einmal-Code.</p><a class="btn pri" href="#${kid('/clubsetup')}">Verein einrichten</a>` : ''}
    <p class="small">Hast du den Admin-Schlüssel schon einmal gesichert (Datei)? Hier stellst du ihn auf diesem Gerät wieder her.</p><button class="btn" data-a="admRestore">Admin-Schlüssel wiederherstellen</button><input type="file" id="clubFile" accept=".json,application/json" hidden></details>`;
}
function viewClubSetup() {
  const hd = head('Verein einrichten', '/more', '', 'Einmalig, für den Admin'), cs = CL.st;
  if (DB.club) return hd + '<div class="card"><p>Dieses Gerät ist schon mit dem Verein verbunden.</p></div>';
  if (cs && cs.ready) return hd + '<div class="card"><p>Der Verein ist schon eingerichtet. Bist du der Admin? Dann stelle deinen Schlüssel unter «Mehr» → «Verein» wieder her.</p></div>';
  if (!cs) return hd + '<div class="card"><p class="small muted">Verbinde mit dem Server …</p></div>';
  return hd + `<div class="card"><p class="small">Als Admin siehst du alle Mannschaftsräume und siehst, wer dabei ist. Das richtest du <b>einmal</b> ein, mit dem Einmal-Code. Die App erzeugt dann deinen Admin-Schlüssel; er liegt nur auf diesem Gerät. Danach lädst du eine Sicherungsdatei herunter.</p>
    <label>Einmal-Code<input data-b="cs:code" value="${esc((S.cs || {}).code || '')}" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Einmal-Code"></label>
    <button class="btn pri block" data-a="clubSetup">Verein einrichten</button></div>`;
}
function roleHooks(p) {   // nach jedem Zeichnen: Personenliste, Admin-Übersicht, Vereinsstatus nachladen
  if (!SYNC_ON) return;
  if (p[0] === 'team' && p[1] && p[1] !== 'new' && !p[2]) memLoad(p[1]);
  if (p[0] === 'admin') admLoad();
  if ((p[0] === 'more' || p[0] === 'clubsetup') && !CL.st && !CL.busy) { CL.busy = true; clubGet(0).finally(() => { CL.busy = false; if (CL.st && ['more', 'clubsetup'].includes(route().p[0])) render(); }); }
}

// ---------- Router ----------
const NEWV = () => head('Neues Training', '/', '', 'Für wen und wie möchtest du starten?') + `<div class="card"><div class="grid2"><label>Mannschaft<select data-b="f:team">${opt('', 'Keine', S.seed.team)}${DB.teams.map(x => opt(x.id, x.name, S.seed.team)).join('')}</select></label><label>Datum (optional)<input type="date" data-b="f:date" value="${esc(S.seed.date)}"></label></div><p class="small muted nomargin">${DB.teams.length ? 'Stufe und – passend zum Wochentag des Datums – Startzeit, Dauer und Ort werden von der Mannschaft übernommen.' : 'Du hast noch keine Mannschaft – <a href="#/teams">Mannschaft anlegen</a>.'}</p></div><div class="col">
  <button class="card choice" data-a="flow" data-k="rtp"><b>📋 Aus dem Plan</b><span class="small muted">Du wählst Stufe, Block und Training (2 Schritte). Das Training enthält gleich alle Blöcke des Plans.</span></button>
  <button class="card choice" data-a="flow" data-k="season"><b>📅 Über die Saisonplanung</b><span class="small muted">Du siehst den Wochenplan und legst Trainings direkt auf einen Tag.</span></button>
  <button class="card choice" data-a="flow" data-k="blank"><b>✏️ Leeres Training</b><span class="small muted">Ohne Vorlage: du fügst Blöcke selbst hinzu, auch aus der Bibliothek.</span></button>
  <button class="card choice" data-a="flow" data-k="match"><b>🏆 Wettkampf</b><span class="small muted">Spiel oder Turnier mit Gegner und Ziel – für die Anwesenheitskontrolle (AWK) und die Reflexion, ohne Übungen.</span></button></div>`;
const NAV = [['/', 'Trainings', '📋'], ['/teams', 'Teams', '👥'], ['/lib', 'Bibliothek', '📚'], ['/rtp', 'Pläne', '🗺️'], ['/more', 'Mehr', '⋯']];
function render() {
  const h = location.hash.slice(1) || '/';
  if (h.startsWith('i=')) { unpack(h.slice(2)).then(importData).catch(() => toast('Link konnte nicht gelesen werden')); history.replaceState(null, '', location.pathname + '#/'); return render(); }
  if (h.startsWith('j=')) { const jv = h.slice(2); history.replaceState(null, '', location.pathname + location.search + '#/'); spJoinOpen(jv); return render(); }
  if (h.startsWith('f=')) { const fv = h.slice(2); history.replaceState(null, '', location.pathname + location.search + '#/'); funcJoinOpen(fv); return render(); }   // Funktionärs-Link: sofort aus der Adresse entfernen
  const r = route(h), p = r.p;
  let html = '', tab = '/' + (p[0] || ''), run = false;
  // Zustand aus der Adresse (nicht aus flüchtigen Variablen): Ablauf «Neues Training», Übungswahl für ein Training, Blockplanung, Mannschaftsbereich
  const fk = r.Q.fl === 'rtp' || r.Q.fl === 'season' ? r.Q.fl : '';
  S.flow = fk && ['rtp', 'season', 'new'].includes(p[0]) ? { k: fk, team: r.Q.tm || '', date: r.Q.d || '' } : null;
  S.pick = pickOf(r) || null;
  if (p[0] === 'new') { if (render.newKey !== h) S.seed = { team: r.Q.tm || '', date: r.Q.d || '' }; render.newKey = h; }
  else { render.newKey = ''; if (!S.flow) S.seed = { team: '', date: '' }; }
  if (p[0] !== 'team') S.mf = null;
  if (p[0] !== 'cal') S.calFer = null;   // Ferien-Auswahl im Kalender gilt nur, solange man dort bleibt
  if (p[0] !== 'plan') S.plan = null; else if (!S.plan) S.plan = { team: r.Q.tm || '', stage: r.Q.st || '', block: +r.Q.bl || 0, mode: r.Q.md || 'season', start: '', days: null, time: null };
  const ctk = ctxTeam(r);   // Kalender/Saison/Planung aus der Mannschaftsseite: der Mannschaftsfilter ist diese Mannschaft; der eigene Filter der Trainings-Ansicht kommt danach zurück
  if (ctk) { if (S.tf === undefined) S.tf = S.team || ''; S.team = ctk.id; } else if (S.tf !== undefined) { S.team = S.tf; S.tf = undefined; }
  if (S.form && S.formKey !== r.path) { S.form = null; S.fx = null; }   // Formular «eigene Übung» nur, solange man auf seiner Seite bleibt
  if (S.done && S.done.h.split('?')[0] !== '/' + p.map(encodeURIComponent).join('/')) S.done = null;
  if (!p.length) html = viewHome();
  else if (p[0] === 'new') { html = NEWV(); tab = '/'; }
  else if (p[0] === 'cal') html = viewCal();
  else if (p[0] === 'teams') html = viewTeams();
  else if (p[0] === 'team') html = p[1] === 'new' ? viewTeamForm() : p[2] === 'edit' ? viewTeamForm(p[1]) : viewTeam(p[1]);
  else if (p[0] === 't') {
    const t = getT(p[1]); tab = '/';
    if (t) { const tmx = teamOf(t), spx = SYNC_ON && tmx && spOf(tmx.id); if (!(spx && spx.role === 'r')) swEnsure(t); }   // Swiss-Way-Beschreibung erzeugen (nicht bei «Nur lesen»)
    if (!t) html = head('Training', '/') + '<p class="muted center">Training nicht gefunden.</p>';
    else if (isMatch(t) && !['att', 'end'].includes(p[2])) html = viewMatch(t);
    else if (p[2] === 'run') { html = viewRun(t); run = true; } else if (p[2] === 'view') html = viewRead(t); else if (p[2] === 'att') html = viewAtt(t); else if (p[2] === 'end') html = viewEnd(t, +p[3] === 2 ? 2 : 1); else if (p[2] === 'newex') html = viewNewEx(t); else html = viewEdit(t);
  } else if (p[0] === 'lib') {
    if (p[1] === 'new') html = viewLibForm(); else if (p[1] === 'edit') html = viewLibForm(p[2]);
    else if (p[1] === 'x') { const e = libGet(p.slice(2).join('/')); html = e ? viewLibItem(e) : head('Übung', '/lib') + '<p class="muted center">Übung nicht gefunden.</p>'; }
    else html = viewLib();
  } else if (p[0] === 'rtp') {
    const st = stageById(p[1]), b = st && st.blocks.find(x => x.nr === +p[2]);
    html = b ? viewBlock(st, b) : viewRtp();
  } else if (p[0] === 'season') html = viewSeason();
  else if (p[0] === 'plan') { html = viewPlan(); tab = '/'; }
  else if (p[0] === 'ferien') { html = viewFerien(); tab = '/'; }
  else if (p[0] === 'admin') { html = viewAdmin(); tab = '/more'; }
  else if (p[0] === 'clubsetup') { html = viewClubSetup(); tab = '/more'; }
  else if (p[0] === 'more') html = viewMore();
  else if (p[0] === 'help') { html = viewHelp(); tab = '/more'; }
  else html = viewHome();
  const c0 = r.chain.length ? r.chain[0][0] : '';   // Reiter = Bereich, aus dem man kam (erster Eintrag der Herkunft)
  if (c0) tab = c0 === 'k' ? '/teams' : c0 === 'b' ? '/rtp' : c0 === 'x' ? '/lib' : '/';
  if (tab === '/season' || tab === '/cal') tab = '/';
  if (tab === '/team') tab = '/teams';
  if (!run) S.runBack = false;
  if (!run && S.run) { S.run = null; runKeep(); wakeLock(false); }
  document.body.classList.toggle('running', run);
  $('#app').innerHTML = html; roApply(); clubBanner(); roleHooks(p);
  if (S.slide) { const k = S.slide, el = $('#app'); S.slide = null; el.classList.remove('sl-n', 'sl-p'); void el.offsetWidth; el.classList.add('sl-' + k); setTimeout(() => el.classList.remove('sl-' + k), 450); }   // kurze Wechsel-Animation beim Blättern zwischen Trainings
  const cb = $('.crumbs'); if (cb) cb.scrollLeft = cb.scrollWidth;   // Brotkrumen: bei Platzmangel die aktuelle Seite (rechts) sichtbar machen
  $('#nav').innerHTML = NAV.map(([k, l, i]) => `<a href="#${k}" class="${tab === k ? 'on' : ''}" ${tab === k ? 'aria-current="page"' : ''}><span>${i}</span>${l}</a>`).join('');
  if (run && !render.wasRun && S.run && S.run.i === 0 && !S.run.started) scrollTo(0, 0);   // Hallenmodus frisch geöffnet: Titel, Timer und Start oben, nicht auf der Scrollposition der Trainingsseite
  render.wasRun = run;
  if (render.last !== r.path.split('/').slice(0, 3).join('/')) scrollTo(0, 0);
  render.last = r.path.split('/').slice(0, 3).join('/');
  hdrH(); const sc = $('.top .chips.one .sel'); if (sc) sc.parentNode.scrollLeft = Math.max(0, sc.offsetLeft - 24);   // gewählte Mannschaft im Filter sichtbar
  if (p[0] === 'season' && !render.seasonScrolled) { const el = $('.week.now'); if (el) { el.scrollIntoView({ block: 'start' }); render.seasonScrolled = true; } }   // scroll-margin-top (CSS) hält die Woche unter der Kopfzeile
}
// Höhe der klebrigen Kopfzeile als CSS-Variable --hh (für scroll-margin-top und mitlaufende Leisten)
function hdrH() { const h = $('#app header.top'); document.documentElement.style.setProperty('--hh', (h ? h.offsetHeight : 0) + 'px'); }
addEventListener('resize', hdrH);
addEventListener('hashchange', () => { closeModal(); render(); });   // Zurück schliesst ein offenes Fenster nicht erst nach der Seite

// ---------- Aktionen ----------
const curT = () => { const r = route(); return r.p[0] === 't' ? getT(r.p[1]) : undefined; };
const A = {
  close: closeModal,
  swNew(el) {   // Swiss Way Warm-up: andere Auswahl der Übungen, mit Rückgängig
    const t = curT(), it = t && t.items.find(x => x.id === el.dataset.id); if (!it) return;
    const old = { desc: it.desc, sw: it.sw }; swFill(it, t, Math.floor(Math.random() * 1e6)); touch(t); render();
    toast('Andere Auswahl erstellt', 'Rückgängig', () => { it.desc = old.desc; if (old.sw) it.sw = old.sw; else delete it.sw; touch(t); render(); });
  },
  tNav(el, ev) { S.open.clear(); S.slide = el.classList.contains('n') ? 'n' : 'p'; if (ev) { ev.preventDefault(); location.replace(el.getAttribute('href')); } },   // Blättern zum anderen Training ersetzt den Verlaufseintrag (Zurück führt dorthin, woher man ins Training kam); aufgeklappte Blöcke zurücksetzen
  crumbStage(el) { DB.stage = el.dataset.k; save(); },   // Brotkrumen «RTP › D-Junioren»: Stufe merken, der Link öffnet die Stufenübersicht
  calNav(el) { const c = S.cal, d = new Date(c.y, c.m + +el.dataset.d, 1); c.y = d.getFullYear(); c.m = d.getMonth(); c.day = ''; render(); },
  calToday() { const n = new Date(); S.cal = { ...(S.cal || {}), y: n.getFullYear(), m: n.getMonth(), day: iso(n) }; render(); },
  calDay(el) {
    const c = S.cal, F = S.calFer, k = el.dataset.d;
    if (F) {   // Ferien eintragen: erster Tag, dann letzter Tag, dann Fenster mit Name, Von/Bis und Mannschaften
      if (!F.a) { F.a = k; render(); return; }
      S.calFer = null; render(); ferOpen({ von: F.a < k ? F.a : k, bis: F.a < k ? k : F.a }); return;
    }
    const d = pd(k); c.day = k; c.y = d.getFullYear(); c.m = d.getMonth(); render();
  },
  calFer() { if (ferCanNew()) { S.calFer = { a: '' }; render(); scrollTo(0, 0); } },
  calFerX() { S.calFer = null; render(); },
  ferNew() { if (ferCanNew()) ferOpen({}); },
  ferEdit(el) {
    const g = ferFind(el.dataset.id); if (!g) return;
    if (!ferEditable(g)) return toast('Nur ansehen: Diese Ferien kannst du nicht ändern');
    ferOpen({ id: g.id, name: g.name, von: g.von, bis: g.bis, tms: g.tms.filter(canEditTeam).map(x => x.id), none: g.none, ro: g.tms.filter(x => !canEditTeam(x)).map(x => x.name) });
  },
  ferSave() {
    const F = S.fer; if (!F) return; const err = m => { const e = $('#ferErr'); if (e) e.textContent = m; };
    const name = String(F.name || '').trim().slice(0, 40), real = s => ISO.test(s || '') && iso(pd(s)) === s;
    if (!real(F.von) || !real(F.bis)) return err('Trage «Von» und «Bis» als Datum ein.');
    if (F.bis < F.von) return err('«Bis» liegt vor «Von».');
    const sel = ferTeams().filter(tm => F.tms.includes(tm.id)), none = !!F.none && curRole() !== 'F';
    if (!sel.length && !none) return err('Wähle mindestens eine Mannschaft.');
    const f = { id: F.id || uid(), name, von: F.von, bis: F.bis };
    for (const tm of ferTeams()) { const has = ferRaw(DB.seasons[tm.id]).some(x => x && x.id === f.id); if (sel.includes(tm)) { ferPut(seasonCfgFor(tm), f); spU(tm.id); } else if (has) { ferDrop(DB.seasons[tm.id], f.id); spU(tm.id); } }
    if (curRole() !== 'F') { if (none) ferPut(DB.season, f); else if (ferRaw(DB.season).some(x => x && x.id === f.id)) ferDrop(DB.season, f.id); }
    closeModal(); save(); render();
    const g = { ...f, tms: sel, none }, ts = ferTrainings(g), n = ts.length;
    if (n) toast(`Ferien gespeichert. ${n === 1 ? '1 geplantes Training liegt' : n + ' geplante Trainings liegen'} in diesen Ferien.`, 'Ansehen', () => ferSeeModal(g, ts)); else toast('Ferien gespeichert');
  },
  ferDel(el) {
    const g = ferFind(el.dataset.id); if (!g) return;
    const cfgs = [...g.tms.filter(canEditTeam).map(tm => ({ tm, s: DB.seasons[tm.id] })), ...(g.none && curRole() !== 'F' ? [{ tm: null, s: DB.season }] : [])];
    if (!cfgs.length) return toast('Nur ansehen: Diese Ferien kannst du nicht ändern');
    const snap = cfgs.map(({ tm, s }) => ({ tm, old: JSON.parse(JSON.stringify(ferRaw(s))) }));
    cfgs.forEach(({ tm, s }) => { ferDrop(s, g.id); if (tm) spU(tm.id); }); save(); render();
    toast(`Ferien «${g.name || 'Ferien'}» gelöscht`, 'Rückgängig', () => { snap.forEach(({ tm, old }) => { const s = tm ? DB.seasons[tm.id] : DB.season; if (!s) return; s.ferien = old; if (tm) spU(tm.id); }); save(); render(); });
  },
  ferSee(el) { const g = ferFind(el.dataset.id); if (g) ferSeeModal(g, ferTrainings(g)); },
  calTeam(el) { go(kid('/cal')); },   // «Kalender» auf der Mannschaftsseite: Teams › Mannschaft › Kalender
  newT(el) { go(kid('/new', { tm: el.dataset.team, d: el.dataset.date })); },
  flow(el) { const k = el.dataset.k; if (k === 'blank') return A.blankT(); if (k === 'match') return A.matchNew({ dataset: { team: S.seed.team, date: S.seed.date } }); const tm = teamById(S.seed.team); if (tm) { if (k === 'rtp') DB.stage = tm.stage; else S.team = tm.id; save(); } go(mk(k === 'rtp' ? '/rtp' : '/season', route().chain, { fl: k, tm: S.seed.team, d: S.seed.date })); },
  flowCancel() { const r = route(); S.flow = null; S.seed = { team: '', date: '' }; go(r.p[0] === 'new' && !r.chain.length ? '/' : parentOf(r)); },
  mColor(el) { S.mf.color = el.dataset.k; document.querySelectorAll('[data-a=mColor]').forEach(b => b.classList.toggle('sel', b === el)); },
  mAddS() {
    const f = S.mf, used = new Set(f.sessions.map(x => x.wd)), last = f.sessions[f.sessions.length - 1] || {}, wd = [2, 4, 5, 1, 3, 6, 0].find(d => !used.has(d));
    f.sessions.push({ id: uid(), wd: wd ?? 2, time: last.time || '', min: last.min || (stageById(f.stage) || {}).minutes || 0, ort: last.ort || '' }); render();
  },
  mDelS(el) { S.mf.sessions = S.mf.sessions.filter(x => x.id !== el.dataset.id); render(); },
  teamSeason(el) { render.seasonScrolled = false; go(kid('/season')); },
  saveTeam() {
    const f = S.mf, name = f.name.trim(); if (!name) return toast('Gib einen Namen ein');
    if (DB.teams.some(x => x.id !== f.id && x.name.trim().toLowerCase() === name.toLowerCase())) return toast('Diese Mannschaft gibt es schon');
    const vals = { name, stage: f.stage, color: f.color, ort: f.ort.trim(), sessions: f.sessions.map(x => ({ id: x.id, wd: +x.wd, time: x.time || '', min: +x.min || 0, ort: String(x.ort || '').trim() })) }; let tm;
    if (f.id) { tm = teamById(f.id); const mine = teamTrainings(tm); Object.assign(tm, vals); mine.forEach(t => setTeam(t, tm)); }
    else { tm = { id: uid(), ...vals }; DB.teams.push(tm); }
    mirrorLegacy(tm); tm.u = Date.now();
    S.mf = null; save(); done((f.id ? `Mannschaft «${name}» gespeichert.` : `Mannschaft «${name}» angelegt – plane jetzt das erste Training.`) + (vals.sessions.some(x => !x.time) ? ' Tipp: Trage über «Bearbeiten» noch die Startzeit ein, dann ist sie in jedem neuen Training schon ausgefüllt.' : ''), `/team/${tm.id}`);
  },
  delTeam(el) {
    const tm = teamById(el.dataset.id), n = teamTrainings(tm).length;
    modal(`<h2>«${esc(tm.name)}» löschen?</h2><p>${n ? `Die Mannschaft hat ${n} Training${n > 1 ? 's' : ''}. Was soll damit geschehen?` : 'Die Mannschaft hat keine Trainings.'}</p>${spOf(tm.id) ? '<p class="small warn">Diese Mannschaft ist mit einem Mannschaftsraum verbunden. Auf diesem Gerät endet der Abgleich' + (spOf(tm.id).role === 'o' ? '; den Raum auf dem Server löschst du vorher mit «Raum auflösen».' : '.') + '</p>' : ''}<div class="col"><button class="btn danger" data-a="delTeamDo" data-id="${tm.id}" data-m="keep">Nur die Mannschaft löschen${n ? ' – Trainings bleiben, ohne Mannschaft' : ''}</button>${n ? `<button class="btn danger" data-a="delTeamDo" data-id="${tm.id}" data-m="all">Mannschaft und ${n} Training${n > 1 ? 's' : ''} löschen</button>` : ''}<button class="btn" data-a="close">Abbrechen</button></div><p class="small muted">Direkt danach kannst du es noch rückgängig machen.</p>`);
  },
  delTeamDo(el) {
    closeModal(); const tm = teamById(el.dataset.id), mine = teamTrainings(tm), prev = mine.map(t => [t, t.team, t.teamId]), cfg = DB.seasons[tm.id], idx = DB.teams.indexOf(tm), all = el.dataset.m === 'all';
    const spx = spOf(tm.id); if (spx) delete DB.spaces[tm.id];
    DB.teams.splice(idx, 1); delete DB.seasons[tm.id];
    if (all) { const ids = new Set(mine.map(t => t.id)); DB.trainings = DB.trainings.filter(t => !ids.has(t.id)); } else mine.forEach(t => setTeam(t, null));
    if (S.team === tm.id) S.team = ''; save(); goR('/teams');
    toast(all ? `«${tm.name}» und ${mine.length} Trainings gelöscht` : `«${tm.name}» gelöscht – ${mine.length} Trainings bleiben ohne Mannschaft`, 'Rückgängig', () => { DB.teams.splice(idx, 0, tm); if (cfg) DB.seasons[tm.id] = cfg; if (spx) DB.spaces[tm.id] = spx; if (all) DB.trainings.push(...mine); else prev.forEach(([t, tn, ti]) => { t.team = tn; t.teamId = ti; }); save(); render(); });
  },
  pickCancel() { const r = route(); S.pick = null; go(parentOf(r)); },
  doneX() { S.done = null; render(); },
  blankT() { const f = { ...S.seed, ...(S.flow || {}) }, tm = teamById(f.team), t = newTraining(tm ? { stage: tm.stage, min: +tm.min || stageById(tm.stage).minutes } : {}); applyFlow(t); S.flow = null; done('Leeres Training angelegt – gib ihm einen Titel und füge Blöcke hinzu.', mk('/t/' + t.id, route().chain)); },
  tog(el) { const id = el.dataset.id; S.open.has(id) ? S.open.delete(id) : S.open.add(id); render(); },
  togAll() { const t = curT(), all = t.items.every(i => S.open.has(i.id)); t.items.forEach(i => all ? S.open.delete(i.id) : S.open.add(i.id)); render(); },
  mv(el) { const t = curT(), i = t.items.findIndex(x => x.id === el.dataset.id), j = i + +el.dataset.d; if (j < 0 || j >= t.items.length) return; [t.items[i], t.items[j]] = [t.items[j], t.items[i]]; touch(t); render(); },
  delI(el) { const t = curT(), i = t.items.findIndex(x => x.id === el.dataset.id), it = t.items.splice(i, 1)[0]; touch(t); render(); toast('Block entfernt', 'Rückgängig', () => { t.items.splice(i, 0, it); touch(t); render(); }); },
  dupI(el) { const t = curT(), i = t.items.findIndex(x => x.id === el.dataset.id); t.items.splice(i + 1, 0, { ...JSON.parse(JSON.stringify(t.items[i])), id: uid() }); touch(t); render(); },
  addG() { const t = curT(); S.pick = t.id; S.lib.kind = 'goalie'; S.lib.stage = t.stage; S.lib.sp = ''; go(kid('/lib', { pk: 1 })); },
  pick() { const t = curT(); S.pick = t.id; S.lib.stage = t.stage; if (S.lib.kind === 'goalie') S.lib.kind = ''; go(kid('/lib', { pk: 1 })); },
  dupT() { const t = curT(), c = JSON.parse(JSON.stringify(t)); c.id = uid(); delete c.att; delete c.refl; delete c.reflSeen; delete c.reflSeenM; c.title += ' (Kopie)'; c.items.forEach(i => i.id = uid()); c.updated = Date.now(); DB.trainings.push(c); save(); toast('Training dupliziert'); go(sib(`/t/${c.id}`)); },
  delT() { const t = curT(), r = route(); removeTrainings([t]); goR(parentOf(r)); },
  toastAct() { const fn = toast.fn; toast.fn = null; $('#toast').className = ''; fn && fn(); },
  teamF(el) { S.team = el.dataset.k; render.seasonScrolled = false; render(); },
  selMode() { S.sel = S.sel ? null : new Set(); render(); },
  selT(el) { const id = el.dataset.id; S.sel.has(id) ? S.sel.delete(id) : S.sel.add(id); render(); },
  selAll() { const all = S.visible.every(id => S.sel.has(id)); S.sel = new Set(all ? [] : S.visible); render(); },
  delSel() { removeTrainings(DB.trainings.filter(t => S.sel.has(t.id))); S.sel = null; render(); },
  grp(el) {
    const k = el.dataset.k, g = DB.trainings.filter(t => grpKey(t) === k), dated = g.some(t => t.date);
    modal(`<h2>${g.length} Training${g.length > 1 ? 's' : ''}</h2><div class="col">${dated ? `<button class="btn" data-a="grpShift" data-k="${esc(k)}" data-d="7">Alle eine Woche später</button><button class="btn" data-a="grpShift" data-k="${esc(k)}" data-d="-7">Alle eine Woche früher</button>` : ''}
      <button class="btn" data-a="grpSel" data-k="${esc(k)}">Alle auswählen</button><button class="btn danger" data-a="grpDel" data-k="${esc(k)}">Ganzen Block löschen</button><button class="btn" data-a="close">Abbrechen</button></div>`);
  },
  grpDel(el) { closeModal(); removeTrainings(DB.trainings.filter(t => grpKey(t) === el.dataset.k)); render(); },
  grpSel(el) { closeModal(); S.sel = new Set(DB.trainings.filter(t => grpKey(t) === el.dataset.k).map(t => t.id)); render(); },
  grpShift(el) { closeModal(); DB.trainings.forEach(t => { if (grpKey(t) === el.dataset.k && t.date) { t.date = iso(addDays(pd(t.date), +el.dataset.d)); t.updated = Date.now(); } }); save(); toast('Trainings verschoben'); render(); },
  sBlock(el) { openPlan({ team: S.team, stage: seasonCfg().stage, block: el.dataset.k, mode: 'season' }); },
  planOpen(el) { const d = el.dataset; let team = d.team || ''; if (!team && d.auto) { const l = DB.teams.filter(x => x.stage === d.s); if (l.length === 1) team = l[0].id; } openPlan({ team, stage: d.s || (teamById(team) || {}).stage || '', block: d.b2, mode: d.mode || (d.b2 ? 'season' : 'own') }); },
  planMode(el) { const P = S.plan; P.mode = el.dataset.k; if (P.mode === 'own' && !P.start) P.start = iso(new Date()); render(); },
  planKeep(el) { S.plan.keep = el.dataset.k; render(); },   // Block planen: 'len' Länge behalten, 'cnt' Anzahl Trainings behalten
  planDay(el) { const P = S.plan, k = +el.dataset.k; P.days = P.days.includes(k) ? P.days.filter(x => x !== k) : [...P.days, k]; render(); },
  planCancel() { const r = route(); S.plan = null; go(parentOf(r)); },
  planGo() {
    const P = S.plan, c = planCompute(P); if (!c.items.length) return;
    const made = c.items.map(x => seasonCreate(c.st, c.b, x.w, x.idx, x.date, x.sess, c.tm)), ids = made.map(t => t.id), h = c.tm ? '/team/' + c.tm.id : '/';
    S.plan = null; done(`${made.length} Trainings geplant (${c.st.id} · Block ${c.b.nr}${c.tm ? ' · ' + c.tm.name : ''}), ${fmtDate(c.items[0].date)} bis ${fmtDate(c.items[c.items.length - 1].date)}.`, h, ids);
  },
  doneUndo() {
    const ids = new Set((S.done && S.done.undo) || []), n = DB.trainings.filter(t => ids.has(t.id)).length;
    DB.trainings.filter(t => ids.has(t.id)).forEach(t => spDel('t', (teamOf(t) || {}).id, t.id));
    DB.trainings = DB.trainings.filter(t => !ids.has(t.id)); S.done = null; save(); toast(`${n} Trainings zurückgenommen`); render();
  },
  toPlayers(el) { S.tsec.add('pl'); closeModal(); go('/team/' + el.dataset.k); },
  attTog(el) {
    const t = curT(), id = el.dataset.id; t.att = attOf(t); if (t.att[id]) delete t.att[id]; else t.att[id] = 1;
    touch(t); const on = !!t.att[id]; el.classList.toggle('on', on); el.setAttribute('aria-pressed', on ? 'true' : 'false'); const n = $('#attn'); if (n) n.textContent = attSum(t, teamOf(t));
  },
  attAll() { const t = curT(); t.att = attOf(t); playersOf(teamOf(t)).forEach(p => t.att[p.id] = 1); touch(t); render(); },
  attNone() { const t = curT(), tm = teamOf(t); playersOf(tm).forEach(p => delete attOf(t)[p.id]); touch(t); render(); },
  plAdd(el) { S.pf = { tm: el.dataset.tm, id: '', name: '', rn: '', role: el.dataset.role === 'L' ? 'L' : 'T' }; playerModal(); },
  plEdit(el) { const tm = teamById(el.dataset.tm), p = playersOf(tm).find(x => x.id === el.dataset.id); if (!p) return; S.pf = { tm: tm.id, ...p, name: plName(p) }; playerModal(); },
  plSave() {
    const f = S.pf, tm = teamById(f.tm); if (!tm) return;
    if (!plName(f)) return toast('Gib einen Namen ein');
    const p = cleanPlayer({ ...f, u: Date.now() }), k = nameKey(p);
    if (k && playersOf(tm).some(x => x.id !== p.id && nameKey(x) === k)) { f.err = DUP_HINT; return playerModal(); }
    f.err = ''; tm.players = playersOf(tm); const i = tm.players.findIndex(x => x.id === p.id);
    if (i >= 0) tm.players[i] = p; else tm.players.push(p);
    S.tsec.add('pl'); save(); closeModal(); render(); toast('Gespeichert');
  },
  plDel() {
    const f = S.pf, tm = teamById(f.tm), i = playersOf(tm).findIndex(x => x.id === f.id); if (i < 0) return;
    const p = tm.players.splice(i, 1)[0]; spDel('p', tm.id, p.id); save(); closeModal(); render();
    toast(`«${pName(p)}» entfernt`, 'Rückgängig', () => { p.u = Date.now(); spDel('p', tm.id, p.id, true); tm.players.splice(Math.min(i, tm.players.length), 0, p); save(); render(); });
  },
  plBulk(el) { S.pb = { tm: el.dataset.tm, text: '', leader: false, prev: null }; bulkModal(); },
  pbPrev() { const b = S.pb, tm = teamById(b.tm); b.prev = bulkMark(tm, parsePlayers(b.text)); bulkModal(); },
  pbAdd() {
    const b = S.pb, tm = teamById(b.tm), all = bulkMark(tm, parsePlayers(b.text)), list = all.filter(p => !p.dup), skipped = all.length - list.length; if (!list.length) return toast(skipped ? 'Diese Namen gibt es schon – ergänze z. B. einen zweiten Buchstaben im Namen' : 'Nichts Neues zum Hinzufügen');
    tm.players = playersOf(tm); const added = list.map(p => cleanPlayer({ ...p, role: b.leader ? 'L' : 'T', u: Date.now() })); tm.players.push(...added);
    S.tsec.add('pl'); S.pb = null; save(); closeModal(); render();
    toast(`${added.length} Person${added.length === 1 ? '' : 'en'} hinzugefügt${skipped ? `, ${skipped} nicht (Name gibt es schon)` : ''}`, 'Rückgängig', () => { const ids = new Set(added.map(p => p.id)); tm.players = tm.players.filter(p => !ids.has(p.id)); ids.forEach(x => spDel('p', tm.id, x)); save(); render(); });
  },
  awExport(el) { jsModal(teamById(el.dataset.tm), el.dataset.k); },
  awDownload() { const r = S.jsx; if (!r || !r.rows) return; saveBlob(r.name, new Blob([r.text], { type: 'text/csv;charset=utf-8' })); toast('Datei heruntergeladen'); },
  tshOpen(el) { S.tsh = { id: el.dataset.k, which: 'up', pl: false }; buildTeamShare(); },
  share() { const t = curT(); if (t && canShare(t)) shareTraining(t); },
  teamShare(el) {   // «Mannschaft teilen» = Mannschaftsraum: einrichten (falls nötig) und Co-Trainer einladen; ohne Server in dieser App bleibt die Kopie als Rückfall
    const id = el.dataset.k, tm = teamById(id); if (!tm || !canShareTeam(tm)) return;
    if (!SYNC_ON) return A.tshOpen(el);
    if (spOf(id)) return spInviteModal(id, 'w');
    modal(`<h2>«${esc(tm.name)}» teilen</h2><p>Du teilst die Mannschaft über einen <b>Mannschaftsraum</b>: Deine Co-Trainer sehen und ändern dieselben Daten (Trainings, Spielerliste, Anwesenheit, Reflexionen), und alles gleicht sich <b>automatisch</b> ab.</p>
      <p class="small">Die Daten liegen verschlüsselt auf einem Server, der keine Namen sieht. Der Schlüssel steht nur im Einladungslink. Danach wählst du, ob du Co-Trainer (können ändern) oder Personen nur zum Lesen einlädst.</p>
      <div class="col"><button class="btn pri" data-a="spSetup" data-k="${esc(id)}">Raum einrichten und einladen</button><button class="btn" data-a="close">Abbrechen</button></div>`);
  },
  print() { print(); },
  shNative() { const { url, t, text } = S.share; if (navigator.share) navigator.share({ title: t.title, text, url }).catch(() => { }); else A.shCopy(); },
  shCopy() { navigator.clipboard.writeText(S.share.url).then(() => toast('Link kopiert'), () => prompt('Link kopieren:', S.share.url)); },
  shFile() { download(S.share.file, S.share.data); },
  shareApp() { const url = appUrl(); if (navigator.share) navigator.share({ title: 'Unihockey Trainingsplaner', url }).catch(() => { }); else navigator.clipboard.writeText(url).then(() => toast('Link kopiert')); },
  expAll() {   // ohne die Vereinskopien (Admin/Funktionär): die gehören nicht in eine Sicherungsdatei
    const vt = new Set(DB.teams.filter(tm => (spOf(tm.id) || {}).via).map(tm => tm.id)), sp = Object.fromEntries(Object.entries(DB.spaces || {}).filter(([, v]) => !v.via)), s = Object.fromEntries(Object.entries(DB.seasons).filter(([k]) => !vt.has(k)));
    download(`unihockey-trainings-${iso(new Date())}.json`, { v: 1, t: DB.trainings.filter(t => !vt.has(t.teamId)), c: DB.custom, n: DB.notes, m: DB.teams.filter(tm => !vt.has(tm.id)).map(tm => teamMeta(tm, true)), s, season: DB.season, ...(Object.keys(sp).length ? { sp } : {}) });
  },
  impFile() { $('#file').click(); },
  impOk: doImport,
  spSetup(el) {
    if (!meName()) return askName(() => A.spSetup(el));
    const id = el.dataset.k; el.disabled = true; toast('Raum wird eingerichtet …');
    spSetup(id).then(ok => { render(); if (ok) spInviteModal(id, 'w'); }).catch(e => { el.disabled = false; const x = spErr(e); toast(x.state === 'off' ? 'Keine Verbindung zum Server – versuche es mit Internet nochmals.' : x.msg); });
  },
  spNow(el) { const id = el.dataset.k; SP.st[id] = { state: 'run' }; spPaint(); spSync(id); },
  spInvite(el) { spInviteModal(el.dataset.k, el.dataset.r === 'r' ? 'r' : 'w'); },
  spJoinOk: spJoinDo,
  spRenew(el) {
    const id = el.dataset.k;
    modal(`<h2>Zugang erneuern?</h2><p>Es gibt dann neue Links. <b>Alle bisherigen Links – auch deine bereits verschickten – funktionieren nicht mehr.</b> Wer weiter abgleichen soll, braucht den neuen Link.</p><p class="small muted">Nutze das, wenn jemand nicht mehr dabei sein soll oder ein Link in falsche Hände geraten ist.</p><div class="col"><button class="btn danger" data-a="spRenewOk" data-k="${esc(id)}">Zugang erneuern</button><button class="btn" data-a="close">Abbrechen</button></div>`);
  },
  spRenewOk(el) {
    const id = el.dataset.k; el.disabled = true;
    spRenewDo(id).then(ok => { render(); if (ok) spInviteModal(id, 'w', true); else { closeModal(); toast((SP.st[id] && SP.st[id].msg) || 'Zugang konnte nicht erneuert werden'); } }).catch(e => { closeModal(); toast(spErr(e).msg); });
  },
  spDissolve(el) {
    const id = el.dataset.k, tm = teamById(id);
    modal(`<h2>Raum auflösen?</h2><p>Der Raum von «${esc(tm.name)}» wird auf dem Server gelöscht. Deine Daten und die Kopien der Co-Trainer bleiben auf den Geräten erhalten, gleichen sich aber nicht mehr ab. Das lässt sich nicht rückgängig machen.</p><div class="col"><button class="btn danger" data-a="spDissolveOk" data-k="${esc(id)}">Raum auflösen</button><button class="btn" data-a="close">Abbrechen</button></div>`);
  },
  spDissolveOk(el) {
    const id = el.dataset.k, sp = spOf(id); el.disabled = true;
    spLock(async () => { try { await spRpc('space_delete', { p_id: sp.id, p_o: sp.role === 'A' ? sp.t : sp.o }); } catch (e) { if (!(e.status === 400 && e.message === 'kein zugriff')) throw e; } if (sp.via) viaDrop(id); else delete DB.spaces[id]; flush(); })
      .then(() => { closeModal(); if (!teamById(id)) goR('/teams'); else render(); toast('Raum aufgelöst – deine Daten bleiben'); }).catch(e => { closeModal(); toast(spErr(e).msg); });
  },
  spLeave(el) {
    const id = el.dataset.k, tm = teamById(id);
    modal(`<h2>Abgleich beenden?</h2><p>«${esc(tm.name)}» bleibt als Kopie auf diesem Gerät, gleicht sich aber nicht mehr mit den anderen ab. Mit dem Einladungslink kannst du später wieder beitreten.</p><div class="col"><button class="btn danger" data-a="spLeaveOk" data-k="${esc(id)}">Abgleich beenden</button><button class="btn" data-a="close">Abbrechen</button></div>`);
  },
  spLeaveOk(el) { delete DB.spaces[el.dataset.k]; flush(); closeModal(); render(); toast('Abgleich beendet – die Kopie bleibt'); },
  install() { const e = installEvt; installEvt = null; if (e) e.prompt(); instRefresh(); },
  joinPaste() {   // Einladungslink eingefügt: wie ein geöffneter #j=-Link behandeln, aber nur Links der eigenen App-Adresse
    const v = (($('#joinLink') || {}).value || '').trim(), m = v.match(/(\S*)#j=([\w.-]+)/);
    if (!v) return toast('Füge zuerst den Link ein');
    const bare = u => u.replace(/[?#].*$/, '').replace(/index\.html$/, '').replace(/\/+$/, '');
    if (!m || (m[1] && bare(m[1]) !== bare(appUrl()))) return modal(`<h2>Das ist kein Einladungslink</h2><p class="small">Ein Einladungslink dieser App beginnt mit <b>${esc(appUrl())}</b> und enthält <b>#j=</b>. Öffne am besten direkt den Link, den dir dein Haupttrainer geschickt hat, oder frag ihn nach einem neuen.</p><button class="btn" data-a="close">Schliessen</button>`);
    spJoinOpen(m[2]);
  },
  wipe() {   // Bestätigung mit klarer Auflistung; gelöscht wird erst in wipeOk
    const sp = Object.keys(DB.spaces || {}).length, nT = DB.trainings.length, nM = DB.teams.length;
    modal(`<h2>Alle Daten auf diesem Gerät löschen?</h2><p class="small nomargin">Das wird gelöscht:</p>
      <ul class="small"><li>${nT} Training${nT === 1 ? '' : 's'} samt Anwesenheit und Reflexionen</li><li>${nM} Mannschaft${nM === 1 ? '' : 'en'} mit Spielerlisten und Saisonplanung</li><li>${DB.custom.length} eigene Übung${DB.custom.length === 1 ? '' : 'en'} und ${Object.keys(DB.notes).length} Notiz${Object.keys(DB.notes).length === 1 ? '' : 'en'}</li>${sp ? `<li>${sp} Zugang${sp === 1 ? '' : 'e'} zu Mannschaftsräumen</li>` : ''}<li>der Stand des Hallenmodus</li></ul>
      ${DB.club ? (DB.club.role === 'A' ? '<p class="small warn"><b>Auch dein Admin-Schlüssel wird gelöscht.</b> Ohne Sicherungsdatei verlierst du den Zugang zu allen Räumen des Vereins.</p>' : '<p class="small warn"><b>Auch dein Funktionärs-Zugang wird gelöscht.</b> Du brauchst dann einen neuen Link vom Admin.</p>') : ''}
      <p class="small"><b>Das lässt sich nicht rückgängig machen.</b>${isHelperDevice() ? '' : ' Sichere vorher mit «Alles exportieren».'}</p>
      ${sp ? '<p class="small"><b>Mannschaftsräume auf dem Server werden dadurch nicht gelöscht.</b> Die anderen Trainer behalten ihre Daten, und mit dem Einladungslink kannst du wieder beitreten. Willst du einen eigenen Raum ganz entfernen, löse ihn vorher auf der Mannschaftsseite mit «Raum auflösen» auf.</p>' : ''}
      <div class="col"><button class="btn danger" data-a="wipeOk">Alles löschen</button><button class="btn" data-a="close">Abbrechen</button></div>`);
  },
  wipeOk() {   // alles auf dem Gerät entfernen und neu laden (setzt auch den Zustand im Speicher zurück); Mannschaftsräume auf dem Server bleiben
    clearTimeout(saveT); clearTimeout(SP.t); wiped = true; DB = EMPTY(); LIB = null; S.run = null;
    for (const st of ['localStorage', 'sessionStorage']) { try { const w = window[st]; for (let k = w.length - 1; k >= 0; k--) { const n = w.key(k); if (n && n.startsWith('unihockey') && n !== 'unihockey-sync-dev') w.removeItem(n); } } catch (e) { /* Speicher nicht erreichbar */ } }   // Schalter 'unihockey-sync-dev' (nur localhost, Entwickler) bleibt
    closeModal(); location.replace(location.pathname + location.search);
  },
  libKind(el) { S.lib.kind = el.dataset.k; S.lib.sp = ''; S.lib.limit = 60; render(); },
  libMore() { S.lib.limit += 100; $('#liblist').innerHTML = libList(); },
  utp(el) { navigator.clipboard && navigator.clipboard.writeText(el.dataset.n).then(() => toast('Name kopiert'), () => { }); open('https://utp.swissunihockey.ch', '_blank', 'noopener'); },
  addLib(el) {
    const e = libGet(el.dataset.k), add = t => { const it = itemFromLib(e, t); t.items.push(it); S.open.add(it.id); touch(t); closeModal(); const back = S.pick ? parentOf(route()) : '/t/' + t.id; S.pick = null; done(`«${it.name}» zum Training hinzugefügt (ganz unten, aufgeklappt).`, back); setTimeout(() => { const c = document.querySelector(`[data-id="${it.id}"]`); c && c.scrollIntoView({ block: 'center' }); }, 50); };
    if (el.dataset.t) return add(el.dataset.t === 'new' ? newTraining({}) : getT(el.dataset.t));
    if (S.pick && getT(S.pick)) return add(getT(S.pick));
    const ts = [...DB.trainings].sort((a, b) => b.updated - a.updated).slice(0, 8);
    modal(`<h2>Zu welchem Training?</h2><div class="col">${ts.map(t => `<button class="btn" data-a="addLib" data-k="${esc(e.key)}" data-t="${t.id}">${esc(t.title)}${t.date ? ' · ' + fmtDate(t.date) : ''}</button>`).join('')}<button class="btn pri" data-a="addLib" data-k="${esc(e.key)}" data-t="new">+ Neues Training</button><button class="btn" data-a="close">Abbrechen</button></div>`);
  },
  newEx() { const t = curT(); if (!t) return; S.form = null; go(kid('/t/' + t.id + '/newex')); },
  freeToC(el) {   // freier Block ohne Bibliotheksbezug: Formular mit den Angaben des Blocks, danach ist der Block mit der neuen eigenen Übung verknüpft
    const t = curT(), it = t && t.items.find(x => x.id === el.dataset.id); if (!it) return;
    S.form = { ...exBlank(t), name: it.name || '', kind: TYPES[it.type] ? it.type : 'gp', min: +it.min || 15, mat: it.mat || '', desc: it.desc || '', coach: it.coach || '' };
    S.fx = { bad: {}, allSp: false, tid: t.id, adopt: it.id }; S.formKey = '/t/' + t.id + '/newex'; go(kid(S.formKey));
  },
  newExCancel() { const id = S.fx && S.fx.tid; S.form = null; S.fx = null; go(id && getT(id) ? sib('/t/' + id) : '/lib'); },
  cStage(el) { exTog('stages', el.dataset.k); },
  cEf(el) { exTog('efs', el.dataset.k); },
  cSp(el) { exTog('sps', el.dataset.k); },
  cSpAll() { S.fx.allSp = !S.fx.allSp; render(); },
  saveC() {
    const f = S.form, fx = S.fx; if (!f) return;
    const miss = exMissing(f); if (Object.keys(miss).length) { fx.bad = miss; render(); toast('Fülle die rot markierten Pflichtfelder aus'); setTimeout(() => { const e = $('#app .bad'); if (e) e.scrollIntoView({ block: 'start' }); }, 30); return; }
    const c = { ...f, name: String(f.name).trim(), min: +f.min || 10, stages: [...f.stages], efs: [...f.efs], sps: [...f.sps] };
    let tgt = c.id && DB.custom.find(x => x.id === c.id);
    if (tgt) { linkC(tgt); Object.assign(tgt, c); syncCustom(tgt); } else { c.id = c.id || uid(); c.u = Date.now(); DB.custom.push(c); tgt = c; }
    LIB = null; save();
    const t = fx.tid && getT(fx.tid), adopt = fx.adopt; S.form = null; S.fx = null;
    if (!t) { toast('Gespeichert'); return go(sib(`/lib/x/${encodeURIComponent('c:' + tgt.id)}`)); }
    let it = adopt && t.items.find(x => x.id === adopt);
    if (it) { it.lib = 'c:' + tgt.id; it.name = tgt.name; if (TYPES[tgt.kind]) it.type = tgt.kind; Object.assign(it, customTxt(tgt)); if (tgt.mat) it.mat = tgt.mat; }
    else { it = itemFromLib(libGet('c:' + tgt.id), t); t.items.push(it); }
    S.open.add(it.id); touch(t);
    done(adopt ? `«${tgt.name}» ist jetzt eine eigene Übung (in der Bibliothek gespeichert).` : `«${tgt.name}» in der Bibliothek gespeichert und ins Training eingefügt (ganz unten, aufgeklappt).`, sib('/t/' + t.id));
    setTimeout(() => { const e = document.querySelector(`[data-id="${it.id}"]`); if (e) e.scrollIntoView({ block: 'center' }); }, 50);
  },
  delC(el) { if (!confirm('Eigene Übung löschen?')) return; DB.custom = DB.custom.filter(x => x.id !== el.dataset.id); LIB = null; save(); goR('/lib'); },
  stage(el) { DB.stage = el.dataset.k; save(); render(); },
  fromRtp(el) { const d = el.dataset, t = trainingFromRtp(d.s, +d.b2, +d.w, +d.i, d.d); applyFlow(t); const to = kid('/t/' + t.id); S.flow = null; done(`Training erstellt aus ${d.s} · Block ${d.b2}${+d.w ? ' · Woche ' + d.w : ''} – ${t.items.length} Blöcke${t.team ? ' · ' + t.team : ''}. Jetzt kannst du es anpassen.`, to); },
  sNew(el) { const d = el.dataset, st = stageById(d.s), b = st.blocks.find(x => x.nr === +d.b2), tm = teamById(S.team), sess = planSessions(seasonCfg(), tm).find(x => x.id === d.x), t = seasonCreate(st, b, b.weeks.find(x => x.w === +d.w), +d.i, d.d, sess, tm); applyFlow(t); const to = kid('/t/' + t.id); S.flow = null; done(`Training für ${fmtDate(d.d)} erstellt (${st.id} · Block ${b.nr}). Jetzt kannst du es anpassen.`, to); },
  sDay(el) { const s = seasonCfg(), k = +el.dataset.k; s.days = s.days.includes(k) ? s.days.filter(x => x !== k) : [...s.days, k]; s.set = 1; save(); render(); },
  sHol(el) { const s = seasonCfg(), k = el.dataset.k; s.hol = s.hol.includes(k) ? s.hol.filter(x => x !== k) : [...s.hol, k]; s.set = 1; spU(S.team); save(); render(); },
  runTog() { const r = S.run; r.started = true; r.on = !r.on; r.last = Date.now(); wakeLock(r.on); runKeep(); render(); },
  runReset() { runSet(curT(), S.run.i); render(); },
  runGo(el) { const t = curT(), i = +el.dataset.i; if (i < 0 || i >= t.items.length) return; S.run.started = true; runSet(t, i); runKeep(); render(); scrollTo(0, 0); },
  runStart() { S.runBack = true; },   // Hallenmodus über «▶ Start» geöffnet: «Beenden» geht dann im Verlauf zurück (kein doppelter Eintrag)
  runExit(el, ev) { wakeLock(false); S.run = null; runKeep(); if (S.runBack) { S.runBack = false; ev.preventDefault(); history.back(); } },
  runEnd() { const t = curT(); if (!t) return; wakeLock(false); S.run = null; runKeep(); go(kid(`/t/${t.id}/end/${playersOf(teamOf(t)).length ? 1 : 2}`)); scrollTo(0, 0); },   // letzte Übung: Training beenden -> Anwesenheit (ohne Spielerliste gleich Reflexion)
  endNext() { const t = curT(); if (!t) return; go(kid(`/t/${t.id}/end/2`)); scrollTo(0, 0); },
  endLater() { const t = curT(); go(t ? kid('/t/' + t.id) : '/'); },
  reflOpen(el) { go(kid(`/t/${el.dataset.id}/end/2`)); scrollTo(0, 0); },
  reflGoal(el) { const t = curT(), r = reflEdit(t), v = +el.dataset.v; if (r.goal === v) delete r.goal; else r.goal = v; pkMark(el, r.goal === v); touch(t); reflUp(t); },
  reflScale(el) {
    const t = curT(), r = reflEdit(t), k = el.dataset.k, v = +el.dataset.v, s = RF_SC.find(x => x.k === k); if (!s) return;
    if (+r[k] === v) delete r[k]; else r[k] = v; pkMark(el, +r[k] === v); const e = $('#rfv-' + k); if (e) e.textContent = reflScaleTxt(r, s) ? '· ' + reflScaleTxt(r, s) : ''; touch(t); reflUp(t);
  },
  reflVote(el) {
    const t = curT(), id = el.dataset.id, v = +el.dataset.v; if (!spSafe(id)) return; const r = reflEdit(t); r.items = r.items && typeof r.items === 'object' ? r.items : {};
    const x = r.items[id] = r.items[id] && typeof r.items[id] === 'object' ? r.items[id] : {}; if (x.v === v) delete x.v; else x.v = v; pkMark(el, x.v === v);
    const w = el.closest('.rfx').querySelector('.rfwhy'); if (w) w.hidden = x.v !== -1; if (x.v === undefined && !String(x.why || '').trim()) delete r.items[id]; touch(t); reflUp(t);
  },
  reflPl(el) {
    const t = curT(), id = el.dataset.id, k = el.dataset.k === 'plus' ? 'plus' : 'foerdern'; if (!spSafe(id)) return; const r = reflEdit(t); r.players = r.players && typeof r.players === 'object' ? r.players : {};
    const x = r.players[id] = r.players[id] && typeof r.players[id] === 'object' ? r.players[id] : {}; if (x.k === k) delete x.k; else x.k = k; pkMark(el, x.k === k);
    const w = el.closest('.rfp').querySelector('.rfwhy'); if (w) w.hidden = !x.k; if (!x.k && !String(x.note || '').trim()) delete r.players[id]; touch(t);
  },
  reflSave() {
    const t = curT(), r = reflEdit(t), mt = isMatch(t); r.at = Date.now();
    if (mt) { const m = reflEditM(t); m.take = (Array.isArray(m.take) ? m.take : []).map(x => String(x || '').trim()).filter(Boolean).slice(0, 3); r.change = m.take.join('; '); }   // «Ändern» spiegelt die Punkte (Rückblick)
    touch(t); S.rfPl = false; done(mt ? 'Wettkampf-Reflexion gespeichert. Die Punkte erscheinen beim nächsten Training der Mannschaft.' : 'Reflexion gespeichert. Sie erscheint beim nächsten Training und bei den Übungen wieder.', kid('/t/' + t.id));
  },
  reflSeen() { const t = curT(); if (!t) return; t.reflSeen = true; touch(t); render(); },
  reflSeenM() { const t = curT(); if (!t) return; t.reflSeenM = true; touch(t); render(); },
  matchNew(el) {   // neuer Wettkampf: von der Mannschaftsseite (data-team) oder aus «Neues Training»
    const tm = teamById(el.dataset.team || ''), r = route(), t = newMatch(tm, el.dataset.date || ''); S.seed = { team: '', date: '' };
    done('Wettkampf angelegt – ergänze Gegner und Ziel.', r.p[0] === 'new' ? mk('/t/' + t.id, r.chain) : kid('/t/' + t.id));
  },
  matchAddOpp() { const t = curT(); if (!t || !isMatch(t)) return; const m = matchEdit(t); m.opp.push(''); t.title = matchTitle(t); touch(t); render(); },
  matchDelOpp(el) { const t = curT(); if (!t || !isMatch(t)) return; const m = matchEdit(t); m.opp.splice(+el.dataset.i, 1); if (!m.opp.length) m.opp = ['']; t.title = matchTitle(t); touch(t); render(); },
  matchEnd() { const t = curT(); if (!t) return; go(kid(`/t/${t.id}/end/${playersOf(teamOf(t)).length ? 1 : 2}`)); scrollTo(0, 0); },   // Wettkampf abschliessen: Anwesenheit, dann Reflexion
  mgAdd() { const t = curT(), m = reflEditM(t); if (!Array.isArray(m.games) || !m.games.length) m.games = matchOf(t).opp.map(o => ({ opp: o.trim() })); m.games.push({ opp: '' }); touch(t); render(); },
  mgDel(el) { const t = curT(), m = reflEditM(t); if (!Array.isArray(m.games) || !m.games.length) m.games = matchOf(t).opp.map(o => ({ opp: o.trim() })); if (m.games.length > 1) m.games.splice(+el.dataset.i, 1); touch(t); render(); },
  reflMScale(el) {
    const t = curT(), m = reflEditM(t), k = el.dataset.k, v = +el.dataset.v, s = RF_MSC.find(x => x.k === k); if (!s) return;
    m.sc = m.sc && typeof m.sc === 'object' ? m.sc : {}; if (+m.sc[k] === v) delete m.sc[k]; else m.sc[k] = v; pkMark(el, +m.sc[k] === v);
    const e = $('#rfv-' + k); if (e) e.textContent = +m.sc[k] >= 1 ? '· ' + s.txt[+m.sc[k] - 1] : ''; touch(t); reflUp(t);
  },
  reflMPh(el) {
    const t = curT(), m = reflEditM(t), k = el.dataset.k, v = +el.dataset.v; if (!RF_PH.some(x => x[0] === k)) return;
    m.ph = m.ph && typeof m.ph === 'object' ? m.ph : {}; const x = m.ph[k] = m.ph[k] && typeof m.ph[k] === 'object' ? m.ph[k] : {}; if (x.v === v) delete x.v; else x.v = v; pkMark(el, x.v === v);
    const w = el.closest('.rfx').querySelector('.rfwhy'); if (w) w.hidden = x.v === undefined; if (x.v === undefined && !String(x.w || '').trim()) delete m.ph[k]; touch(t); reflUp(t);
  },
};
// ---------- Aktionen: Verein und Rollen ----------
const personOf = (tid, room, dev) => { const l = room ? ((((S.adm || {}).rooms || []).find(r => r.id === room) || {}).persons || []) : ((SP.mem[tid] || {}).list || []); return l.find(p => p.dev === dev) || null; };
Object.assign(A, {
  roleOpen: roleModal,
  roleDone() { closeModal(); render(); },
  roleSet(el) {
    const k = el.dataset.k; if (!myRoles().some(r => r.k === k)) return;
    DB.activeRole = k; applyRole(); save(); closeModal(); goR('/'); toast('Rolle: ' + ROLE_NAME[k]);
    SP.viaAt = 0; spAuto();
  },
  nameOk() {
    const v = String(($('#nameIn') || {}).value || '').replace(/\s+/g, ' ').trim(); if (!v) return toast('Gib einen Namen ein');
    meGet().name = v.slice(0, 40); flush(); const cb = S.nameCb; S.nameCb = null; closeModal(); if (cb) cb(); else render();
  },
  clubSetup() {
    const code = String((S.cs || {}).code || '').trim(); if (!code) return toast('Gib den Einmal-Code ein');
    if (!meName()) return askName(() => A.clubSetup(), 'Als Admin erscheinst du mit diesem Namen in der Personenliste des Vereins.');
    toast('Verein wird eingerichtet …');
    clubSetupDo(code).then(() => { S.cs = null; clubPing(true); goR('/admin'); setTimeout(backupModal, 80); }).catch(e => { const x = spErr(e); toast(x.state === 'off' ? 'Keine Verbindung zum Server – versuche es mit Internet nochmals.' : x.msg); });
  },
  admBackup: backupModal,
  admBackupDl() { download(`unihockey-admin-schluessel-${iso(new Date())}.json`, backupObj()); S.bkDl = true; const b = $('[data-a=admBackupOk]'); if (b) b.disabled = false; toast('Datei heruntergeladen'); },
  admBackupOk() { if (!S.bkDl || !DB.club) return; DB.club.saved = true; DB.club.savedAt = Date.now(); flush(); closeModal(); render(); toast('Admin-Schlüssel gesichert'); },
  admRestore() { const f = $('#clubFile'); if (f) f.click(); },
  admRestoreOk() {
    const d = S.restore; S.restore = null; if (!d) return; closeModal(); toast('Schlüssel wird geprüft …');
    clubRestore(d).then(() => { goR('/admin'); toast('Admin-Schlüssel wiederhergestellt'); SP.viaAt = 0; clubPing(true); viaRefresh().then(() => spAuto()); }).catch(e => toast(e && e.local ? e.message : spErr(e).state === 'off' ? 'Keine Verbindung zum Server.' : spErr(e).msg));
  },
  funcNew() {
    closeModal(); toast('Funktionärs-Zugang wird eingerichtet …');
    funcMake().then(r => { SP.viaAt = 0; render(); funcModal(r.pending ? `<p class="small">${r.pending} Raum${r.pending === 1 ? ' ist' : 'räume sind'} für dich noch nicht freigegeben. Der Zugang dafür folgt automatisch, sobald der Trainer die App öffnet.</p>` : ''); }).catch(e => toast(spErr(e).msg));
  },
  funcShow() { funcModal(); },
  funcRenew() { modal('<h2>Funktionärs-Zugang erneuern?</h2><p>Es gibt einen neuen Funktionärs-Link. <b>Alle bisherigen Funktionärs-Links funktionieren dann nicht mehr.</b> Schicke den neuen Link allen Funktionären, die weiter dabei sein sollen.</p><div class="col"><button class="btn danger" data-a="funcNew">Zugang erneuern</button><button class="btn" data-a="close">Abbrechen</button></div>'); },
  funcPaste() {
    const v = (($('#funcLink') || {}).value || '').trim(), m = v.match(/(\S*)#f=([\w.-]+)/);
    if (!v) return toast('Füge zuerst den Link ein');
    const bare = u => u.replace(/[?#].*$/, '').replace(/index\.html$/, '').replace(/\/+$/, '');
    if (!m || (m[1] && bare(m[1]) !== bare(appUrl()))) return modal(`<h2>Das ist kein Funktionärs-Link</h2><p class="small">Ein Funktionärs-Link dieser App beginnt mit <b>${esc(appUrl())}</b> und enthält <b>#f=</b>. Frag den Admin nach einem neuen Link.</p><button class="btn" data-a="close">Schliessen</button>`);
    funcJoinOpen(m[2]);
  },
  funcJoinOk: funcJoinDo,
  admReload() { toast('Wird aktualisiert …'); admLoad(true); },
  admRenew(el) { modal(`<h2>Zugang erneuern?</h2><p>Es gibt neue Assistenz-Links. <b>Alle bisherigen Links dieser Mannschaft funktionieren dann nicht mehr.</b> Wer weiter dabei sein soll, braucht den neuen Link.</p><div class="col"><button class="btn danger" data-a="admRenewOk" data-k="${esc(el.dataset.k)}">Zugang erneuern</button><button class="btn" data-a="close">Abbrechen</button></div>`); },
  admRenewOk(el) {
    const id = el.dataset.k; el.disabled = true;
    spRenewDo(id).then(ok => { admLoad(true); if (ok) { render(); spInviteModal(id, 'w', true); } else { closeModal(); toast((SP.st[id] && SP.st[id].msg) || 'Zugang konnte nicht erneuert werden'); } }).catch(e => { closeModal(); toast(spErr(e).msg); });
  },
  admDelRoom(el) { modal(`<h2>Raum${el.dataset.n ? ' «' + esc(el.dataset.n) + '»' : ''} löschen?</h2><p>Der Raum wird auf dem Server gelöscht. Die Kopien auf den Geräten der Trainer bleiben erhalten, gleichen sich aber nicht mehr ab. <b>Das lässt sich nicht rückgängig machen.</b></p><div class="col"><button class="btn danger" data-a="admDelRoomDo" data-r="${esc(el.dataset.r)}">Raum löschen</button><button class="btn" data-a="close">Abbrechen</button></div>`); },
  admDelRoomDo(el) {
    const rid = el.dataset.r, c = DB.club; el.disabled = true; if (!c) return;
    spLock(async () => { await spRpc('space_delete', { p_id: rid, p_o: c.t }); for (const [tid, sp] of Object.entries(DB.spaces || {})) if (sp.id === rid) { if (sp.via) viaDrop(tid); else delete DB.spaces[tid]; } flush(); })
      .then(() => { closeModal(); toast('Raum gelöscht'); admLoad(true); render(); }).catch(e => { closeModal(); toast(spErr(e).msg); });
  },
  admCmRm(el) { modal(`<h2>«${esc(el.dataset.n || 'Ohne Namen')}» entfernen?</h2><p class="small">Die Person verschwindet aus der Liste. <b>Den Zugang sperrt das noch nicht:</b> Dafür gibt es «Funktionärs-Zugang erneuern» (dann brauchen alle einen neuen Link).</p><div class="col"><button class="btn danger" data-a="admCmRmDo" data-dev="${esc(el.dataset.dev)}">Aus der Liste entfernen</button><button class="btn" data-a="close">Abbrechen</button></div>`); },
  admCmRmDo(el) { const c = DB.club; if (!c) return; el.disabled = true; spRpc('club_member_remove', { p_admin: c.t, p_dev: el.dataset.dev }).then(() => { closeModal(); toast('Aus der Liste entfernt'); admLoad(true); }).catch(e => { closeModal(); toast(spErr(e).msg); }); },
  memRm(el) {
    const d = el.dataset, sp = spOf(d.k), p = personOf(d.k, d.room, d.dev), canRenew = !!sp && (sp.role === 'o' || sp.role === 'A'), nm = esc((p && p.name) || 'Ohne Namen');
    modal(`<h2>«${nm}» entfernen?</h2><p class="small">Die Person verschwindet aus der Liste. <b>Den Zugang sperrt das noch nicht</b> – wer den Link schon hat, kann weiter abgleichen. Dafür gibt es «Zugang erneuern»: Dann funktionieren alle alten Links nicht mehr, und alle anderen brauchen einen neuen Link.</p>
      <div class="col">${canRenew ? `<button class="btn danger" data-a="memRmDo" data-k="${esc(d.k)}" data-room="${esc(d.room || '')}" data-dev="${esc(d.dev)}" data-renew="1">Entfernen und Zugang erneuern</button>` : ''}<button class="btn" data-a="memRmDo" data-k="${esc(d.k)}" data-room="${esc(d.room || '')}" data-dev="${esc(d.dev)}" data-renew="0">Nur aus der Liste entfernen</button><button class="btn" data-a="close">Abbrechen</button></div>`);
  },
  memRmDo(el) {
    const d = el.dataset, tid = d.k, sp = spOf(tid), room = d.room ? { id: d.room, t: DB.club && DB.club.t } : sp && { id: sp.id, t: sp.t };
    if (!room || !room.t) return closeModal(); el.disabled = true;
    spRpc('member_remove', { p_id: room.id, p_t: room.t, p_dev: d.dev }).then(async () => {
      if (d.renew === '1' && sp) { const ok = await spRenewDo(tid); closeModal(); memLoad(tid, true); admLoad(true); if (ok) { render(); spInviteModal(tid, 'w', true); } else toast((SP.st[tid] && SP.st[tid].msg) || 'Zugang konnte nicht erneuert werden'); }
      else { closeModal(); memLoad(tid, true); admLoad(true); toast('Aus der Liste entfernt – der Zugang ist noch nicht gesperrt'); }
    }).catch(e => { closeModal(); toast(spErr(e).msg); });
  },
});
document.addEventListener('toggle', ev => { const c = ev.target.classList; if (!c) return; if (c.contains('rtpsum')) S.sumClosed = !ev.target.open; else if (c.contains('rfpl')) S.rfPl = ev.target.open; else if (c.contains('tsec')) ev.target.open ? S.tsec.add(ev.target.dataset.k) : S.tsec.delete(ev.target.dataset.k); else if (c.contains('expl')) ev.target.open ? S.expl.add(ev.target.dataset.k) : S.expl.delete(ev.target.dataset.k); }, true);
document.addEventListener('keydown', ev => {   // Eingabetaste in einem Feld eines offenen Fensters = Hauptknopf des Fensters (z. B. «Speichern» bei einer neuen Person)
  if (ev.key !== 'Enter' || ev.isComposing || !ev.target.closest || ev.target.tagName !== 'INPUT' || ['checkbox', 'radio', 'button', 'submit'].includes(ev.target.type)) return;
  const sh = ev.target.closest('#modal .sheet'), b = sh && sh.querySelector('.btn.pri:not(:disabled)'); if (!b) return;
  ev.preventDefault(); b.click();
});
document.addEventListener('click', ev => {
  const el = ev.target.closest('[data-a]'); if (!el) return;
  const fn = A[el.dataset.a]; if (!fn) return;
  if (RO_A.has(el.dataset.a) && (roTeam() || curRole() === 'F')) { ev.preventDefault(); toast(curRole() === 'F' ? 'Funktionär – nur ansehen' : 'Nur lesen – Änderungen macht der Haupttrainer'); return; }
  if (el.tagName !== 'A') ev.preventDefault();
  fn(el, ev);
});
function onInput(ev) {
  const el = ev.target.closest('[data-b]'); if (!el) return;
  if (!/^(aw|l|f|tsh|me|cs):/.test(el.dataset.b) && roTeam()) return;
  const [k, a, b] = el.dataset.b.split(':'), v = el.type === 'number' ? (el.value === '' ? '' : +el.value) : el.value;
  const rer = el.dataset.r && ev.type === 'change';
  if (k === 't' && a === 'teamId') { const t = curT(), tm = teamById(v); if (v === '__txt') return; const old = teamOf(t); if (tm) applyTeam(t, tm); else setTeam(t, null); if (old && (!tm || old.id !== tm.id)) spDel('t', old.id, t.id); touch(t); }
  else if (k === 't') { const t = curT(); t[a] = v; touch(t); if (a === 'min') $('#sum').innerHTML = sumHtml(t); }
  else if (k === 'mt' || k === 'mo') {   // Wettkampf: Art, Ziel, Gegner
    const t = curT(); if (!t || !isMatch(t)) return; const m = matchEdit(t);
    if (k === 'mt') { if (a === 'art' && MATCH_ART.includes(v)) m.art = v; else if (a === 'ziel') m.ziel = String(v).slice(0, 500); }
    else { const i = +a; if (!(i >= 0 && i < 30)) return; while (m.opp.length <= i) m.opp.push(''); m.opp[i] = String(v).slice(0, 80); }
    t.title = matchTitle(t); touch(t); const s = $('.ttl .sub'); if (s) s.textContent = t.title;
  }
  else if (k === 'i' || k === 'g') {
    const t = curT(), it = t.items.find(x => x.id === a); if (!it) return;
    if (k === 'g') { it.g[b] = v; if (b === 'mode' && v !== 'own') it.g.name = ''; } else it[b] = v;
    touch(t); if (b === 'min') $('#sum').innerHTML = sumHtml(t);
    if (k === 'i' && (b === 'desc' || b === 'coach')) {   // eigene Notizen/Keypoints bei der Übung merken (nicht bei eigenen Übungen und Athletik: dort ist das Feld der Übungstext selbst)
      const key = matNoteKey(it), e = key && libGet(key); if (e && e.src === 'rtp' && it.type !== 'athletik' && !isSw(it)) { const n = DB.notes[key] = DB.notes[key] || {}; n[b] = v; n.u = Date.now(); if (!n.desc && !n.goalie && !n.mat && !n.coach) delete DB.notes[key]; save(); }
    }
    if (k === 'i' && b === 'mat') {
      if ($('#mat')) $('#mat').innerHTML = matCard(t, 'edit');
      const key = matNoteKey(it); if (key) { const n = DB.notes[key] = DB.notes[key] || {}; n.mat = v; n.u = Date.now(); if (!n.desc && !n.goalie && !n.mat && !n.coach) delete DB.notes[key]; save(); }
    }
  }
  else if (k === 'n') { const key = el.dataset.b.slice(2, el.dataset.b.lastIndexOf(':')), f = el.dataset.b.slice(el.dataset.b.lastIndexOf(':') + 1); (DB.notes[key] = DB.notes[key] || {})[f] = v; DB.notes[key].u = Date.now(); if (!DB.notes[key].desc && !DB.notes[key].goalie && !DB.notes[key].mat && !DB.notes[key].coach) delete DB.notes[key]; save(); }
  else if (k === 'rf') {   // Reflexion: Freitexte, Warum-Feld je Übung, Notiz je Spieler
    const t = curT(); if (!t) return; const r = reflEdit(t), val = String(v).slice(0, 2000);
    if (a === 'good' || a === 'change') r[a] = val;
    else if (isMatch(t) && rfMatch(t, a, b, v)) { /* Wettkampf-Reflexion */ }
    else if ((a === 'why' || a === 'pn') && spSafe(b)) { const f = a === 'why' ? 'items' : 'players'; r[f] = r[f] && typeof r[f] === 'object' ? r[f] : {}; const x = r[f][b] = r[f][b] && typeof r[f][b] === 'object' ? r[f][b] : {}; x[a === 'why' ? 'why' : 'note'] = val; }
    touch(t); reflUp(t);
  }
  else if (k === 'c') { S.form[a] = v; if (S.fx && S.fx.bad[a]) { delete S.fx.bad[a]; const l = el.closest('label'); if (l) { l.classList.remove('bad'); const m = l.querySelector('.reqmsg'); if (m) m.remove(); } } }
  else if (k === 'x') { const t = curT(), it = t && t.items.find(x => x.id === a), c = it && customOf(it); if (c) { if (b === 'name') { if (!String(v).trim()) return; linkC(c); c.name = String(v); } else c[b] = v; syncCustom(c); } }
  else if (k === 'me') { meGet().name = String(v).slice(0, 40); save(); return; }
  else if (k === 'cs') { S.cs = S.cs || {}; S.cs[a] = String(v).trim(); return; }
  else if (k === 'pl') S.pf[a] = v;
  else if (k === 'pb') S.pb[a] = a === 'leader' ? el.checked : v;
  else if (k === 'aw') S.aw[a] = v;
  else if (k === 'tsh') { S.tsh[a] = a === 'pl' ? el.checked : v; buildTeamShare(); return; }
  else if (k === 'f') { S.seed[a] = v; return; }
  else if (k === 'fe') {   // Ferien-Fenster: Name, Von, Bis, Mannschaften
    const F = S.fer; if (!F) return;
    if (a === 't') { const id = el.dataset.id; F.tms = el.checked ? [...new Set([...F.tms, id])] : F.tms.filter(x => x !== id); }
    else if (a === 'none') F.none = el.checked;
    else if (a === 'name') F.name = String(v).slice(0, 40);
    else if (a === 'von' || a === 'bis') { F[a] = String(v); if (a === 'von' && v && !F.bis) { F.bis = F.von; const bi = $('[data-b="fe:bis"]'); if (bi) bi.value = F.bis; } }
    const e = $('#ferErr'); if (e) e.textContent = ''; return;
  }
  else if (k === 'p') { const P = S.plan; P[a] = a === 'block' ? +v || 0 : v; if (a === 'team') { const tm = teamById(v); P.stage = tm ? seasonCfgFor(tm).stage || tm.stage : P.stage; P.block = 0; } if (a === 'stage') P.block = 0; }
  else if (k === 'm') { const f = S.mf; f[a] = v; if (a === 'stage' && !f.minEdited) f.sessions.forEach(x => x.min = stageById(v).minutes); }
  else if (k === 'ms') { const f = S.mf, x = f.sessions.find(y => y.id === a); if (!x) return; x[b] = b === 'wd' ? +v : v; if (b === 'min') f.minEdited = 1; }
  else if (k === 's' && a === 'year') { S.sYear = +v === seasonYearNow() ? 0 : +v; render.seasonScrolled = false; render(); return; }
  else if (k === 's' && a === 'startOwn') { const s = seasonCfg(), y = seasonYear(); s.starts = s.starts || {}; if (!v || v === seasonDefault(y)) delete s.starts[y]; else s.starts[y] = v; s.set = 1; spU(S.team); render.seasonScrolled = false; save(); }
  else if (k === 's') { const s = seasonCfg(); s[a] = v; s.set = 1; spU(S.team); if (a === 'stage') DB.stage = v; render.seasonScrolled = false; save(); }
  else if (k === 'l') { S.lib[a] = v; S.lib.limit = 60; if (a === 'q') { $('#liblist').innerHTML = libList(); return; } if (a === 'stage') S.lib.sp = ''; }
  if (rer) render();
}
document.addEventListener('input', onInput);
document.addEventListener('change', ev => {
  if (ev.target.id === 'clubFile') { const f = ev.target.files[0]; ev.target.value = ''; if (f) f.text().then(x => { const d = JSON.parse(x); S.restore = d; modal('<h2>Admin-Schlüssel wiederherstellen?</h2><p class="small">Dieses Gerät wird Admin des Vereins: Es sieht alle Mannschaftsräume und kann sie ändern. Ein bisheriger Vereinszugang auf diesem Gerät wird ersetzt.</p><div class="col"><button class="btn pri" data-a="admRestoreOk">Wiederherstellen</button><button class="btn" data-a="close">Abbrechen</button></div>'); }).catch(() => toast('Datei konnte nicht gelesen werden')); return; }
  if (ev.target.id === 'file') { const f = ev.target.files[0]; if (f) f.text().then(x => importData(JSON.parse(x))).catch(() => toast('Datei konnte nicht gelesen werden')); ev.target.value = ''; return; }
  if (ev.target.dataset.r) onInput(ev);
});

if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => { });
applyRole();
render();
if (SYNC_ON) {   // Abgleich: beim Start, bei Rückkehr in die App, wenn wieder online, und jede Minute solange die App sichtbar ist
  addEventListener('online', spAuto); document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') spAuto(); });
  setInterval(() => { if (document.visibilityState === 'visible') spAuto(); }, 60000); setTimeout(spAuto, 400);
}
// Wischen nach links/rechts im Editor und in der Übersicht blättert zum nächsten/vorherigen Training. Bewusst streng: nur ein deutlich waagrechter, schneller Strich,
// nicht von Feldern, Knöpfen, Links, scrollbaren Leisten oder den Bildschirmrändern (Zurück-Geste) aus und nicht bei markiertem Text oder offenem Fenster.
(() => {
  let x0, y0, t0, ok = false;
  document.addEventListener('touchstart', ev => {
    const c = ev.touches[0]; ok = ev.touches.length === 1 && (() => { const q = route().p; return q[0] === 't' && (q.length === 2 || (q.length === 3 && q[2] === 'view')); })() && c.clientX > 28 && c.clientX < innerWidth - 28 && !$('#modal').classList.contains('on')
      && !(ev.target.closest && ev.target.closest('input,textarea,select,button,a,summary,label,.crumbs,.chips,.tnav,.aw,[contenteditable]'));
    x0 = c.clientX; y0 = c.clientY; t0 = Date.now();
  }, { passive: true });
  document.addEventListener('touchend', ev => {
    if (!ok) return; ok = false; const c = ev.changedTouches[0], dx = c.clientX - x0, dy = c.clientY - y0;
    if (Date.now() - t0 > 600 || Math.abs(dx) < 90 || Math.abs(dy) > Math.abs(dx) * 0.35 || String(getSelection()).length) return;
    const a = $(dx < 0 ? '.tnav .n:not(.dis)' : '.tnav .p:not(.dis)'); if (a) { S.open.clear(); S.slide = dx < 0 ? 'n' : 'p'; location.replace(a.getAttribute('href')); }   // Blättern ersetzt den Verlaufseintrag: Zurück führt dorthin, woher man ins Training kam
  }, { passive: true });
})();
// Übungen per Ziehen am Griff ⠿ umordnen (Pointer Events: Finger und Maus). Gezogen wird nur am Griff, damit Scrollen und Wischen normal bleiben.
// Speichern wie bei A.mv: Reihenfolge in t.items ändern, touch(t) (neuer Zeitstempel für den Mannschaftsraum-Abgleich), neu zeichnen.
(function () {
  let d = null;
  const others = () => [...document.querySelectorAll('#app .card.item[data-iid]')].filter(c => c !== d.card);
  function update() {
    if (!d) return;
    d.card.style.transform = 'translateY(' + (d.y - d.y0 + (scrollY - d.s0)) + 'px)';
    const o = others(); let to = 0;
    o.forEach(c => { const r = c.getBoundingClientRect(); if (r.top + r.height / 2 < d.y) to++; c.classList.remove('dropb', 'dropa'); });
    d.to = to; if (o.length) (to < o.length ? o[to] : o[o.length - 1]).classList.add(to < o.length ? 'dropb' : 'dropa');
  }
  function loop() {
    if (!d) return;
    const m = 90, sp = d.y < m ? -Math.ceil((m - d.y) / 5) : d.y > innerHeight - m ? Math.ceil((d.y - (innerHeight - m)) / 5) : 0;
    if (sp) { scrollBy(0, sp); update(); }
    d.raf = requestAnimationFrame(loop);
  }
  function stop() {
    if (!d) return; cancelAnimationFrame(d.raf);
    document.querySelectorAll('#app .card.item').forEach(c => c.classList.remove('dropb', 'dropa'));
    d.card.classList.remove('dragging'); d.card.style.transform = ''; document.body.classList.remove('dragmode');
    try { d.g.releasePointerCapture(d.pid); } catch (e) { /* schon frei */ }
  }
  document.addEventListener('pointerdown', ev => {
    const g = ev.target.closest && ev.target.closest('.grip'); if (!g || d || ev.button > 0 || roTeam()) return;
    const card = g.closest('.card.item'), t = curT(); if (!card || !t) return;
    ev.preventDefault(); try { g.setPointerCapture(ev.pointerId); } catch (e) { /* ohne Capture weiter */ }
    d = { g, card, id: card.dataset.iid, t, pid: ev.pointerId, y: ev.clientY, y0: ev.clientY, s0: scrollY, to: 0, raf: 0 };
    card.classList.add('dragging'); document.body.classList.add('dragmode'); update(); d.raf = requestAnimationFrame(loop);
  });
  document.addEventListener('pointermove', ev => { if (d && ev.pointerId === d.pid) { d.y = ev.clientY; update(); } });
  const end = (ev, ok) => {
    if (!d || ev.pointerId !== d.pid) return;
    const x = d; update(); stop(); d = null;
    const i = x.t.items.findIndex(v => v.id === x.id); if (!ok || i < 0 || x.to === i) return;
    const [it] = x.t.items.splice(i, 1); x.t.items.splice(Math.min(x.to, x.t.items.length), 0, it); touch(x.t); render();
  };
  document.addEventListener('pointerup', ev => end(ev, true)); document.addEventListener('pointercancel', ev => end(ev, false));
})();
// UTP-Links: Verbindung schon beim Berühren des Knopfs aufbauen, damit die Erklärung schneller aufgeht.
document.addEventListener('pointerdown', ev => {
  const a = ev.target.closest && ev.target.closest('a.utp'); if (!a) return;
  const l = document.createElement('link'); l.rel = 'preconnect'; l.href = new URL(a.href).origin; document.head.appendChild(l); setTimeout(() => l.remove(), 15000);
}, { passive: true });
// Hinweis, wenn der gespeicherte Stand beim Start nicht lesbar war (siehe LOADFAIL oben)
A.loadFailDl = () => { try { saveBlob('trainingsplaner-sicherung-' + iso(new Date()) + '.json', new Blob([localStorage.getItem(LOADFAIL) || ''], { type: 'application/json' })); } catch (e) { toast('Kopie nicht erreichbar'); } };
if (LOADFAIL) setTimeout(() => modal(LOADFAIL === '!'
  ? '<h2>Speicher nicht lesbar</h2><p class="small">Deine gespeicherten Daten konnten nicht gelesen werden. Damit nichts verloren geht, speichert die App in dieser Sitzung nichts. Schliesse die App und öffne sie neu. Hilft das nicht, melde dich beim Admin.</p><div class="col"><button class="btn" data-a="close">Verstanden</button></div>'
  : '<h2>Daten nicht lesbar</h2><p class="small">Deine gespeicherten Daten konnten nicht gelesen werden. Die App hat sie unverändert als Kopie auf diesem Gerät gesichert, sie gehen nicht verloren. Lade die Kopie herunter und schick sie dem Admin, damit er sie wiederherstellen kann.</p><div class="col"><button class="btn pri" data-a="loadFailDl">Kopie herunterladen</button><button class="btn" data-a="close">Später</button></div>'), 300);
