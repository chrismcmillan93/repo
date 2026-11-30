// UFC schedule: upcoming events by week, with each fight card. Data is ESPN's public, keyless scoreboard feed (it allows
// browser requests), read straight from the page and kept in localStorage so the last answer still shows offline. Nothing about
// you is sent. The parsing and grouping are pure (no network, no DOM), so they can be tested on their own (tests/ufc.test.mjs).
const FEED = 'https://site.api.espn.com/apis/site/v2/sports/mma/ufc/scoreboard';
const TZ = 'Europe/London';

const fmt = (opts) => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, ...opts });
export const ukDate = (iso) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
export const ukTime = (iso) => fmt({ hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));
export const ukDay = (iso) => fmt({ weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(iso));

const addDays = (s, n) => { const d = new Date(`${s}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const mondayOf = (s) => addDays(s, -((new Date(`${s}T12:00:00Z`).getUTCDay() + 6) % 7));

// ESPN's answer -> [{ id, name, date, venue, place, bouts: [{ date, weight, a, b, aRec, bRec, state }] }], soonest first.
// A bout's `state` is pre, in or post. Bouts come back in card order (earliest first, main event last).
export function parseEvents(json){
  const events = (json && json.events) || [];
  return events.map((e) => {
    const bouts = (e.competitions || []).map((c) => {
      const f = (c.competitors || []).slice().sort((x, y) => (x.order || 0) - (y.order || 0));
      const name = (x) => (x && x.athlete ? x.athlete.displayName || x.athlete.fullName : '') || '';
      const rec = (x) => ((x && x.records) || []).find((r) => r.type === 'total' || r.name === 'overall');
      return { date: c.date || e.date, weight: (c.type && (c.type.abbreviation || c.type.text)) || '', a: name(f[0]), b: name(f[1]), aRec: (rec(f[0]) || {}).summary || '', bRec: (rec(f[1]) || {}).summary || '', state: (c.status && c.status.type && c.status.type.state) || 'pre' };
    }).filter((b) => b.a && b.b);
    const v = (e.venues && e.venues[0]) || (e.competitions && e.competitions[0] && e.competitions[0].venue) || {};
    const addr = v.address || {};
    return { id: e.id, name: e.name || e.shortName || 'UFC', date: e.date, venue: v.fullName || '', place: [addr.city, addr.country].filter(Boolean).join(', '), bouts };
  }).filter((e) => e.date).sort((a, b) => a.date.localeCompare(b.date));
}

// Still to come: today or later in UK time, and not every bout finished.
export function upcoming(events, today){
  return (events || []).filter((e) => ukDate(e.date) >= today && !(e.bouts.length && e.bouts.every((b) => b.state === 'post')));
}

// The card in groups, main card first and each group's main bout first: [{ label, bouts }].
export function cardGroups(event){
  const times = [...new Set(event.bouts.map((b) => b.date))].sort();
  const labels = times.length >= 3 ? ['Early prelims', 'Prelims', 'Main card'] : times.length === 2 ? ['Prelims', 'Main card'] : ['Fight card'];
  const label = (i) => (times.length > 3 && i < times.length - 2 ? 'Early prelims' : labels[Math.max(0, i - (times.length - labels.length))]);
  return times.map((t, i) => ({ label: label(i), time: t, bouts: event.bouts.filter((b) => b.date === t).reverse() })).reverse();
}

// The headline bout: the last one on the card.
export const mainEvent = (event) => event.bouts[event.bouts.length - 1] || null;

// `n` Monday-to-Sunday weeks from the week containing `today`, each with its events (empty weeks kept).
export function weeksAhead(events, today, n = 8){
  const start = mondayOf(today), out = [];
  for (let i = 0; i < n; i++) {
    const s = addDays(start, i * 7), e = addDays(s, 6);
    out.push({ start: s, end: e, events: (events || []).filter((x) => { const d = ukDate(x.date); return d >= s && d <= e; }) });
  }
  return out;
}

// ---- network (not covered by tests) ----
const KEY = 'life-ufc';
const compact = (s) => s.replace(/-/g, '');
export async function loadUfc(today, weeks = 8){
  const from = mondayOf(today), to = addDays(from, weeks * 7 - 1);
  try {
    const res = await fetch(`${FEED}?dates=${compact(from)}-${compact(to)}`, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`UFC feed ${res.status}`);
    const events = parseEvents(await res.json());
    try { localStorage.setItem(KEY, JSON.stringify({ at: new Date().toISOString(), events })); } catch (_) { /* storage full or blocked */ }
    return { events, at: null };
  } catch (err) {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (_) { saved = null; }
    if (saved && Array.isArray(saved.events)) return { events: saved.events, at: saved.at };
    throw err;
  }
}
