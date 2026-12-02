// life-push: morning brief and evening "close the day" notifications for the Life app.
//
//   POST {action:'key'}   signed-in user  -> { publicKey } (VAPID key for pushManager.subscribe)
//   POST {action:'test'}  signed-in user  -> sends a test notification to that user's devices
//   POST {action:'tick'}  pg_cron (x-cron-key header, every 15 min) -> sends whatever is due
//
// Auth is done here (deployed with verify_jwt off): a user call must carry a valid
// Supabase session token; the cron call must carry life.push_config.cron_key, which
// only the database and this function (service role) can read. The VAPID key pair is
// generated on first use and stored in life.push_config, so no secret is ever typed in.
import { createClient } from 'jsr:@supabase/supabase-js@2';
import { generateVapid, sendPush } from './webpush.js';
import { goalActionLines, goalActionsOpenTonight } from './goalbrief.js';
import { readiness } from './readiness.js';
import { readinessLine } from './readinessline.js';
import { paymentLines, payDayInMonth } from './money.js';

const SUBJECT = 'https://app.chris-mcmillan.co.uk/life/';
const TZ = 'Europe/London';
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS'
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
const life = () => admin.schema('life');
const fitness = () => admin.schema('fitness');

async function config(){
  const { data, error } = await life().from('push_config').select('*').eq('id', 1).single();
  if (error) throw error;
  if (!data.vapid) {
    data.vapid = await generateVapid();
    const { error: e2 } = await life().from('push_config').update({ vapid: data.vapid }).eq('id', 1);
    if (e2) throw e2;
  }
  return data;
}

function londonNow(){
  const now = new Date();
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(now);
  const dow = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, weekday: 'short' }).format(now);
  return { date, time, dow };
}
const minutes = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
const addDays = (iso: string, n: number) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const mondayOf = (iso: string) => { const d = new Date(iso + 'T12:00:00Z'); const dow = (d.getUTCDay() + 6) % 7; return addDays(iso, -dow); };

type Prefs = { morning_on: boolean; morning: string; evening_on: boolean; evening: string; prep_on: boolean; prep: string; payday_on: boolean; payday: string; events_on: boolean; events: string; weigh_on: boolean; weigh: string };
function prefsOf(data: Record<string, unknown> | null): Prefs {
  const n = (data && (data.notify as Record<string, unknown>)) || {};
  const t = (k: string, d: string) => (typeof n[k] === 'string' && /^\d\d:\d\d$/.test(n[k] as string) ? (n[k] as string) : d);
  return {
    morning_on: n.morning_on !== false, morning: t('morning', '07:00'),
    evening_on: n.evening_on !== false, evening: t('evening', '21:00'),
    prep_on: n.prep_on !== false, prep: t('prep', '17:00'),         // meal prep reminders, Sunday and Wednesday / Thursday
    payday_on: n.payday_on !== false, payday: t('payday', '08:00'),  // pay day
    events_on: n.events_on !== false, events: t('events', '18:00'),  // the day before an event or race, and race week
    weigh_on: n.weigh_on !== false, weigh: t('weigh', '08:30')       // no weigh-in yet today (weekdays)
  };
}

// Life is a fresh plan that starts on 30 Nov 2026: nothing is sent before then (same date as life/js/start.js).
const LIFE_START = '2026-11-30';

// On a break or trip (settings.data.breaks, set in the app; the old single settings.data.away
// is still honoured until the app migrates it): `from` is the first day away (null = already
// away), `until` is the day you're back, so you're away on every day before it.
function awayNow(data: Record<string, unknown> | null, date: string): boolean {
  const d = (data || {}) as Record<string, any>;
  const list: Array<{ from?: string | null; until?: string }> = Array.isArray(d.breaks) ? [...d.breaks] : [];
  if (d.away && typeof d.away.until === 'string') list.push({ from: null, until: d.away.until });
  return list.some((b) => typeof b.until === 'string' && (typeof b.from === 'string' ? b.from : '0000-01-01') <= date && date < b.until);
}

async function morningBrief(userId: string, today: string, dow: string){
  const tomorrow = addDays(today, 1);
  // Readiness compares last night with the 28 days before it. Garmin is device data, so the fresh start does not limit it.
  const since = addDays(today, -29);
  const [tasks, plan, picks, events, races, night, gday, goalTasks, goals, sleepRange, daysRange, payRows] = await Promise.all([
    life().from('tasks').select('title, top_date, due_date').eq('user_id', userId).eq('status', 'open').or(`due_date.lte.${today},top_date.eq.${today}`),
    fitness().from('plan_days').select('session, type').eq('plan_version', 'v2').eq('date', today),
    fitness().from('pick_sessions').select('kind, session').eq('user_id', userId).eq('log_date', today),
    life().from('events').select('title, start_date, repeats_yearly').eq('user_id', userId).gte('start_date', today).order('start_date').limit(1),
    fitness().from('races').select('name, race_date').gte('race_date', today).order('race_date').limit(1),
    // Last night from Garmin, when the watch has synced by now (garmin-sync runs every half hour).
    fitness().from('garmin_sleep').select('sleep_s, score, hrv_last_night').eq('user_id', userId).eq('day', today).maybeSingle(),
    fitness().from('garmin_days').select('resting_hr').eq('user_id', userId).eq('day', today).maybeSingle(),
    // One-off actions on goals that are overdue, due today or due tomorrow (named below), and the active goals they belong to.
    life().from('tasks').select('title, due_date, goal_id, status').eq('user_id', userId).eq('status', 'open').not('goal_id', 'is', null).lte('due_date', tomorrow),
    life().from('goals').select('id, title').eq('user_id', userId).eq('status', 'active'),
    fitness().from('garmin_sleep').select('day, sleep_s, hrv_last_night').eq('user_id', userId).gte('day', since).lte('day', today),
    fitness().from('garmin_days').select('day, resting_hr, avg_stress').eq('user_id', userId).gte('day', since).lte('day', today),
    // Regular payments (the only Money table this function may read): named below when something goes out in the next few days.
    life().from('money_payments').select('title, amount, cadence, next_due').eq('user_id', userId).eq('active', true)
  ]);
  const t = tasks.data || [];
  const top = t.filter((x) => x.top_date === today).map((x) => x.title);
  const lines: string[] = [];
  const session = (picks.data || []).map((p) => p.session).filter(Boolean).join(' + ') || (plan.data || []).filter((p) => p.type !== 'rest').map((p) => p.session).join(' + ');
  lines.push(session ? `Training: ${session}` : 'No session planned. Pick one in the app.');
  const n = night.data, rhr = gday.data?.resting_hr;
  if (n && n.sleep_s) {
    const mins = Math.round(n.sleep_s / 60);
    lines.push([`Slept ${Math.floor(mins / 60)}h ${String(mins % 60).padStart(2, '0')}m${n.score != null ? ` (score ${n.score})` : ''}`, n.hrv_last_night != null ? `HRV ${n.hrv_last_night}` : '', rhr != null ? `resting HR ${rhr}` : ''].filter(Boolean).join(' · '));
  }
  // Readiness only once last night has synced (a score without sleep would mislead), and only when there is enough history.
  const ready = n && n.sleep_s ? readinessLine(readiness(today, sleepRange.data || [], daysRange.data || []), !!session) : null;
  if (ready) lines.push(ready);
  if (top.length) lines.push(`Top three: ${top.join(', ')}`);
  lines.push(t.length ? `${t.length} task${t.length === 1 ? '' : 's'} due today` : 'Nothing due yet. Pick your top three.');
  lines.push(...goalActionLines(goalTasks.data || [], goals.data || [], today, tomorrow));
  lines.push(...paymentLines(payRows.data || [], today, 3));
  try { const cut = await cutLine(userId, today); if (cut) lines.push(cut); } catch (err) { console.warn('cut line', (err as Error).message); }
  const next = [...(events.data || []).map((e) => ({ t: e.title, d: e.start_date })), ...(races.data || []).map((r) => ({ t: r.name, d: r.race_date }))].sort((a, b) => (a.d < b.d ? -1 : 1))[0];
  if (next) {
    const days = Math.round((Date.parse(next.d) - Date.parse(today)) / 864e5);
    lines.push(days === 0 ? `Today: ${next.t}` : `${next.t} in ${days} day${days === 1 ? '' : 's'}`);
  }
  if (dow === 'Mon') lines.push('New week: set your commitments.');
  return { title: 'Good morning', body: lines.join('\n'), url: '#/today', tag: 'life-morning' };
}

async function eveningReminder(userId: string, today: string, dow: string){
  const [closed, due, goalTasks, goals] = await Promise.all([
    life().from('journal').select('id').eq('user_id', userId).eq('entry_date', today).eq('kind', 'close').limit(1),
    life().from('tasks').select('status, done_on').eq('user_id', userId).or(`due_date.eq.${today},top_date.eq.${today},done_on.eq.${today}`),
    // Open one-off goal actions that are overdue or due today, and the active goals they belong to.
    life().from('tasks').select('title, due_date, goal_id, status').eq('user_id', userId).eq('status', 'open').not('goal_id', 'is', null).lte('due_date', today),
    life().from('goals').select('id, title').eq('user_id', userId).eq('status', 'active')
  ]);
  const lines: string[] = [];
  if (!(closed.data || []).length) {
    const all = due.data || [];
    const done = all.filter((x) => x.status === 'done').length;
    lines.push(all.length ? `${done} of ${all.length} tasks done. Close the day and give a reason for anything missed.` : 'Close the day before bed.');
    lines.push(...goalActionsOpenTonight(goalTasks.data || [], goals.data || [], today));
  }
  if (dow === 'Sun' && mondayOf(today) >= LIFE_START) { // no review prompt for a week that began before the start
    const { data } = await life().from('reviews').select('status').eq('user_id', userId).eq('period_type', 'week').eq('period_start', mondayOf(today)).eq('status', 'complete').limit(1);
    if (!(data || []).length) lines.push('Sunday: do your weekly review and set next week\'s commitments.');
  }
  if (!lines.length) return null;
  return { title: 'Evening review', body: lines.join('\n'), url: dow === 'Sun' ? '#/review' : '#/today', tag: 'life-evening' };
}

// ---- the extra reminders (each sent at most once a day per device) ----

// Meal prep: Sunday evening for next week's Monday to Wednesday meals, Wednesday and Thursday for Thursday to Sunday. The meals come from the
// plan's lunch, afternoon snack and dinner on each day (three a day); it says how many of them are not yet ticked on the Week page.
async function prepReminder(userId: string, today: string, dow: string){
  let ws: string, from: string, days: number, label: string;
  if (dow === 'Sun') { ws = addDays(mondayOf(today), 7); from = ws; days = 3; label = 'Monday to Wednesday (next week)'; }
  else if (dow === 'Wed' || dow === 'Thu') { ws = mondayOf(today); from = addDays(ws, 3); days = 4; label = 'Thursday to Sunday'; }
  else return null;
  const { data } = await fitness().from('week_list_ticks').select('item_key').eq('user_id', userId).eq('week_start_date', ws).eq('list', 'prep').eq('is_checked', true);
  const dates = new Set(Array.from({ length: days }, (_, i) => addDays(from, i)));
  const ticked = (data || []).filter((r) => { const m = /^meal:(\d{4}-\d\d-\d\d):/.exec(r.item_key as string); return !!m && dates.has(m[1]); }).length;
  const total = days * 3;
  if (ticked >= total) return null;
  return { title: 'Meal prep', body: `${label}: ${total - ticked} of ${total} meals still to prep. Tick them off on the Week page.`, url: '#/week', tag: 'life-prep' };
}

// Pay day (a day of the month, or the last working day): a plain nudge to move the pot money. It deliberately says nothing about amounts:
// the function cannot read pots or deposits, only the pay day setting.
async function paydayReminder(userId: string, today: string){
  const { data } = await life().from('settings').select('data').eq('user_id', userId).maybeSingle();
  const spec = data && (data.data as Record<string, any>) && (data.data as Record<string, any>).money ? (data.data as Record<string, any>).money.payday : 1;
  const [y, m] = today.split('-').map(Number);
  if (payDayInMonth(spec ?? 1, y, m) !== today) return null;
  return { title: 'Pay day', body: 'Time to move this month\'s money into your pots. Tick each one off in Money when it is done.', url: '#/money', tag: 'life-payday' };
}

// The day before an event or race, and race week (a race exactly 7 days away). Events repeat yearly when marked so (birthdays, renewals).
async function eventsHeadsUp(userId: string, today: string){
  const tomorrow = addDays(today, 1), week = addDays(today, 7);
  const [ev, races] = await Promise.all([
    life().from('events').select('title, start_date, repeats_yearly').eq('user_id', userId),
    fitness().from('races').select('name, race_date').in('race_date', [tomorrow, week])
  ]);
  const md = (d: string) => d.slice(5);
  const on = (e: { start_date: string; repeats_yearly: boolean }, d: string) => e.start_date === d || (!!e.repeats_yearly && md(e.start_date) === md(d));
  const lines: string[] = [];
  (ev.data || []).filter((e) => on(e as any, tomorrow)).forEach((e) => lines.push(`Tomorrow: ${e.title}`));
  (races.data || []).filter((r) => r.race_date === tomorrow).forEach((r) => lines.push(`Race tomorrow: ${r.name}. Fuel and kit tonight.`));
  (races.data || []).filter((r) => r.race_date === week).forEach((r) => lines.push(`Race week: ${r.name} is in 7 days.`));
  if (!lines.length) return null;
  return { title: 'Coming up', body: lines.join('\n'), url: '#/events', tag: 'life-events' };
}

// Weekdays only, and only when no weight has been logged for today (Hevy, or typed in the app).
async function weighReminder(userId: string, today: string, dow: string){
  if (dow === 'Sat' || dow === 'Sun') return null;
  const { data } = await fitness().from('daily_logs').select('weight_kg').eq('user_id', userId).eq('log_date', today).not('weight_kg', 'is', null).limit(1);
  if ((data || []).length) return null;
  return { title: 'Weigh-in', body: 'No weigh-in logged yet today. Morning, before food, after the toilet.', url: '#/today', tag: 'life-weigh' };
}

// The cut phase (nutrition plan v5) ends when the weekly average reaches its target weight: say so in the morning brief, once there are
// three weigh-ins in the last seven days to call an average.
async function cutLine(userId: string, today: string){
  const { data: plan } = await fitness().from('nutrition_plans').select('start_date, end_date, rules').eq('plan_version', 'v5').maybeSingle();
  if (!plan || today < plan.start_date || today > plan.end_date) return null;
  const target = Number((plan.rules as Record<string, unknown> | null)?.ends_when_weekly_avg_kg_at_or_below);
  if (!target) return null;
  const { data: logs } = await fitness().from('daily_logs').select('weight_kg').eq('user_id', userId).gte('log_date', addDays(today, -6)).lte('log_date', today).not('weight_kg', 'is', null);
  if (!logs || logs.length < 3) return null;
  const avg = logs.reduce((t, l) => t + Number(l.weight_kg), 0) / logs.length;
  return avg <= target ? `Cut target reached: your weekly average is ${avg.toFixed(1)} kg, at or under ${target} kg. Time to end the cut and go back to the base plan.` : null;
}

async function deliver(subs: Record<string, unknown>[], payload: Record<string, unknown>, vapid: unknown){
  let sent = 0;
  for (const s of subs) {
    try {
      const status = await sendPush(s, payload, vapid, SUBJECT);
      if (status === 404 || status === 410) await life().from('push_subscriptions').delete().eq('id', s.id);
      else if (status >= 200 && status < 300) sent += 1;
      else console.warn('push status', status);
    } catch (err) { console.warn('push failed', (err as Error).message); }
  }
  return sent;
}

async function tick(vapid: unknown){
  const { date, time, dow } = londonNow();
  const now = minutes(time);
  if (date < LIFE_START) return { sent: 0, note: 'before the start date' };
  const { data: subs } = await life().from('push_subscriptions').select('*');
  if (!subs || !subs.length) return { sent: 0 };
  const byUser = new Map<string, Record<string, unknown>[]>();
  subs.forEach((s) => { const k = s.user_id as string; byUser.set(k, [...(byUser.get(k) || []), s]); });
  let sent = 0;
  for (const [userId, list] of byUser) {
    const { data: set } = await life().from('settings').select('data').eq('user_id', userId).maybeSingle();
    // On a break or trip: nothing is sent until you're back.
    if (awayNow(set ? set.data : null, date)) continue;
    const p = prefsOf(set ? set.data : null);
    // Due once a day, from the chosen time until 3 hours after (so a late cron run still sends, a very late one doesn't).
    const due = (on: boolean, at: string) => on && now >= minutes(at) && now < minutes(at) + 180;
    // Each kind: when it is due, which "last sent" column stops a repeat, and how to build it (null = nothing to say today).
    const kinds: { on: boolean; at: string; col: string; build: () => Promise<Record<string, unknown> | null> }[] = [
      { on: p.morning_on, at: p.morning, col: 'last_morning_on', build: () => morningBrief(userId, date, dow) },
      { on: p.evening_on, at: p.evening, col: 'last_evening_on', build: () => eveningReminder(userId, date, dow) },
      { on: p.prep_on, at: p.prep, col: 'last_prep_on', build: () => prepReminder(userId, date, dow) },
      { on: p.payday_on, at: p.payday, col: 'last_payday_on', build: () => paydayReminder(userId, date) },
      { on: p.events_on, at: p.events, col: 'last_events_on', build: () => eventsHeadsUp(userId, date) },
      { on: p.weigh_on, at: p.weigh, col: 'last_weigh_on', build: () => weighReminder(userId, date, dow) }
    ];
    for (const k of kinds) {
      if (!due(k.on, k.at)) continue;
      const pending = list.filter((s) => s[k.col] !== date);
      if (!pending.length) continue;
      try {
        const msg = await k.build();
        if (msg) sent += await deliver(pending, msg, vapid);
      } catch (err) { console.warn(k.col, (err as Error).message); }
      await life().from('push_subscriptions').update({ [k.col]: date }).in('id', pending.map((s) => s.id));
    }
  }
  return { sent };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'method' }, 405);
  try {
    const body = await req.json().catch(() => ({}));
    const cfg = await config();
    const cronKey = req.headers.get('x-cron-key');
    if (cronKey) {
      if (cronKey !== cfg.cron_key) return json({ error: 'forbidden' }, 403);
      return json(await tick(cfg.vapid));
    }
    const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    const { data: who, error } = await admin.auth.getUser(token);
    if (error || !who || !who.user) return json({ error: 'not_signed_in' }, 401);
    const userId = who.user.id;
    if (body.action === 'key') return json({ publicKey: cfg.vapid.publicKey });
    if (body.action === 'test') {
      const { data: subs } = await life().from('push_subscriptions').select('*').eq('user_id', userId);
      if (!subs || !subs.length) return json({ sent: 0, error: 'no_devices' });
      const { date, dow } = londonNow();
      const brief = await morningBrief(userId, date, dow);
      return json({ sent: await deliver(subs, { ...brief, title: 'Test: your morning brief' }, cfg.vapid) });
    }
    return json({ error: 'unknown_action' }, 400);
  } catch (err) {
    console.error(err);
    return json({ error: 'server', message: (err as Error).message }, 500);
  }
});
