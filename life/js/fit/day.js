// One day of training and food, read from and written to the `fitness` schema's
// tables (this app's training and food backend): the session (planned or picked), the
// Weights / Cardio / Both picker that also decides the day's meals and calories,
// each lift's exercises, each meal's foods, ticks, and the morning weigh-in.
// Used by Today (compact) and Health > Day (full). Both offer the day swap.
import { db } from './db.js';
import { loadNutrition, inNutritionPlan, buildDay, effectiveWeight, sessionFacts, pickDayKey, describeScaling, adjustEnabled } from './nutrition.js';
import { sessionOptions } from './sessionChoices.js';
import { escapeHtml as esc, toast, round1 } from './utils.js';
import { userId } from '../store.js';
import { sourcesFor, swapDays, resetWeek, dayOptionsHtml } from './daySwap.js';
import { startOfWeek, endOfWeek, dateRange, formatDayLabel } from './utils.js';
import { bar, wire, options } from '../ui.js';
import { garmin, dayHtml as garminDayHtml, distance as garminDistance } from './garmin.js';
import { runCheck } from '../runmatch.js';
import { stairMatch, STAIR_TICK } from '../sessions.js';

let templatesCache = null;
export async function liftTemplates(){
  if (!templatesCache) templatesCache = db.liftTemplates.list('v2').catch(() => []);
  return templatesCache;
}

async function loadSwap(date){
  const dates = dateRange(startOfWeek(date), endOfWeek(date));
  const [planDays, swaps] = await Promise.all([db.planDays.listRange('v2', dates[0], dates[6]), db.daySwaps.listRange(userId(), dates[0], dates[6])]);
  if (!planDays.length) return null;
  // A date can hold more than one session (Wednesday: lift AM + stair climber PM), so each date maps to its rows in order.
  const planByDate = {};
  planDays.slice().sort((a, b) => (a.session_order || 1) - (b.session_order || 1)).forEach((p) => { (planByDate[p.date] = planByDate[p.date] || []).push(p); });
  return { dates, swaps, planByDate };
}

async function loadDay(date){
  const uid = userId();
  // Garmin is extra: if it isn't connected (or the tables can't be read) the day still loads.
  const [bundle, nut, tpls, swap, acts, ticks, hevyWk, hevyTicks, logRows] = await Promise.all([db.getDayBundle(date), loadNutrition(), liftTemplates(), loadSwap(date).catch(() => null),
    garmin.activities(date, date).catch(() => []), garmin.autoticks(date, date).catch(() => []),
    db.hevy.listWorkouts(uid, new Date(Date.parse(`${date}T00:00:00Z`) - 864e5).toISOString()).catch(() => []), db.hevy.autoticks(uid, date, date).catch(() => []),
    db.dailyLogs.listRange(uid, date, date, { allHistory: true }).catch(() => [])]);
  let day = null, weightInfo = null;
  if (inNutritionPlan(nut, date)) {
    weightInfo = await effectiveWeight(uid, date);
    const { miles, isRaceDay } = sessionFacts(bundle);
    const key = pickDayKey(bundle.picks, bundle.pick_sessions);
    day = buildDay(nut, { date, weight: weightInfo.weight, enabled: adjustEnabled(), miles, isRaceDay, key: key || undefined });
    day.fromPick = !!key;
  }
  return {
    bundle, nut, tpls, day, weightInfo, weightSource: (logRows[0] || {}).weight_source || null,
    garmin: { acts, ticked: (ticks.find((t) => (t.item_id || 'session:run') === 'session:run') || {}).activity_id ?? null, stairTicked: ticks.some((t) => t.item_id === STAIR_TICK) },
    hevy: { workouts: hevyWk.filter((w) => londonDay(w.start_time) === date), ticked: hevyTicks.length > 0 },
    checks: { ...(bundle.checks || {}) },
    picks: bundle.picks || { weights: false, cardio: false },
    names: bundle.pick_sessions || {},
    swap,
    meals: day ? day.meals : (bundle.meals || []),
    dayType: day ? day.key : bundle.day_type
  };
}

function exercisesHtml(tpl){
  if (!tpl || !tpl.exercises || !tpl.exercises.length) return '';
  return `<details class="drop" data-k="ex-${esc(tpl.name)}"><summary>Exercises (${tpl.exercises.length})</summary><ol class="exlist">${tpl.exercises.map((x) => `
    <li><b>${esc(x.name)}</b><span>${esc(x.sets || '')}</span>${x.note ? `<em>${esc(x.note)}</em>` : ''}</li>`).join('')}</ol></details>`;
}

const londonDay = (iso) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));

// What Hevy shows for the day against the plan. A title that matches the planned (or picked) lift ticks the session
// by itself (hevy-sync, every half hour). One that doesn't is only flagged: on a day with no lift planned it suggests a swap.
function hevyFlag(c, sessions){
  const wk = c.hevy.workouts;
  if (!wk.length) return null;
  const lifts = sessions.filter((s) => s.session_type === 'lift').map((s) => String(s.title || '').trim().toLowerCase());
  const matched = wk.find((w) => lifts.includes(String(w.title || '').trim().toLowerCase()));
  if (matched) return { kind: c.hevy.ticked ? 'ticked' : 'matched', title: matched.title };
  const t = wk[0].title;
  return lifts.length ? { kind: 'nomatch', title: t, planned: sessions.find((s) => s.session_type === 'lift').title } : { kind: 'offplan', title: t };
}

function hevyHtml(c, sessions){
  const f = hevyFlag(c, sessions);
  if (!f) return '';
  const q = (x) => `"${esc(x)}"`;
  if (f.kind === 'ticked') return `<p class="hint"><span class="pill good">Ticked from Hevy</span> ${q(f.title)} is in Hevy, so the session is ticked.</p>`;
  if (f.kind === 'matched') return `<p class="hint">${q(f.title)} is in Hevy. It ticks the session on the next sync (every half hour).</p>`;
  if (f.kind === 'nomatch') return `<p class="hint">Hevy has ${q(f.title)} today, which doesn't match the planned ${q(f.planned)}, so I haven't ticked it. Tick it yourself if it counts.</p>`;
  return `<p class="hint"><b>You lifted today</b> (${q(f.title)} in Hevy) but today isn't a lift day in the plan. If it should count, use "Swap with another day this week" below; it ticks on the next sync once the day matches.</p>`;
}

// What Garmin's running shows for the day against the plan (same rule as the sync that ticks the run, see runmatch.js): a run that covers the
// planned distance ticks the session by itself; a short one, or a run on a day with no run planned, is only flagged, actual against planned.
function garminFlag(c, sessions){
  if (!c.garmin.acts.length) return null;
  const sess = sessions.find((s) => ['run', 'race', 'hike_or_run', 'walk'].includes(s.session_type)) || sessions[0] || null;
  const km = sess && sess.plan_day && sess.plan_day.distance_km != null ? Number(sess.plan_day.distance_km) : null;
  const r = runCheck({ planType: sess ? sess.session_type : null, plannedKm: km, acts: c.garmin.acts });
  return r ? { ...r, ticked: c.garmin.ticked != null && !!c.checks['session:run'], planned: sess && sess.plan_day ? sess.title : '' } : null;
}

function garminFlagHtml(c, sessions){
  const f = garminFlag(c, sessions);
  if (!f) return '';
  const ran = f.actualM ? garminDistance(f.actualM) : 'a workout';
  const plan = f.plannedKm ? `${garminDistance(f.plannedKm * 1000)}` : '';
  if (f.state === 'offplan') return `<p class="hint"><b>You ran today</b>: ${esc(ran)} in Garmin, but today isn't a run day in the plan. If it should count, use "Swap with another day this week" below; it ticks on the next sync once the day matches.</p>`;
  if (f.state === 'short') return `<p class="hint">Garmin has ${esc(ran)} of running today, against ${esc(plan)} planned (${Math.round(f.ratio * 100)}%), so I haven't ticked it. Tick it yourself if it counts.</p>`;
  if (f.ticked) return `<p class="hint"><span class="pill good">Ticked from Garmin</span> ${esc(ran)}${plan ? ` against ${esc(plan)} planned${f.over ? ' (more than planned)' : ''}` : ''}.</p>`;
  return `<p class="hint">Garmin has ${esc(ran)}${plan ? ` against ${esc(plan)} planned` : ''}. It ticks the session on the next sync (every half hour).</p>`;
}

function sessionHtml(s, c, compact){
  const d = s.plan_day || {};
  const id = `session:${s.session_type}`;
  const stair = s.session_type === 'stair';
  const chips = [
    d.time_of_day || '',
    stair && d.duration_min ? `${d.duration_min} min` : '',
    s.session_type === 'lift' && d.mode ? `Mode: ${d.mode}` : '',
    d.time_cap_min ? `Time cap ${d.time_cap_min} min` : '',
    d.load_label ? `Load: ${d.load_label}` : '',
    d.optional && !stair ? 'Optional' : '',
    s.source === 'pick' ? 'Your pick' : ''
  ].filter(Boolean);
  const lines = [
    d.effort && d.effort !== 'See session' ? d.effort : '',
    d.finisher ? `Stair finisher: ${d.finisher}` : '',
    stair && d.venue_hint === 'hotel' ? 'In the hotel gym: stair climber, or an incline walk if there is none.' : (d.venue_hint || ''),
    stair && d.min_gap_hours ? `Evening, at least ${d.min_gap_hours} h after the morning lift.` : '',
    stair && d.hevy_routine ? `Hevy routine: ${d.hevy_routine}` : '',
    !compact && s.session_type === 'lift' && d.mode_description ? d.mode_description : ''
  ].filter(Boolean);
  const tpl = s.session_type === 'lift' ? c.tpls.find((t) => t.name === s.title) : null;
  return `<div class="sess${stair ? ' sess-stair' : ''}">
    ${stair && d.optional ? '<p class="sess-opt"><span class="pill warn">Optional</span> Drop this first in a busy week.</p>' : ''}
    <label class="row ${c.checks[id] ? 'done' : ''}"><input type="checkbox" data-act="tick" data-id="${id}" ${c.checks[id] ? 'checked' : ''}>
      <span class="rt"><span class="rtitle"><b>${esc(s.title)}</b></span>
      <span class="rmeta">${chips.map((x) => `<span class="pill">${esc(x)}</span>`).join('')}</span></span></label>
    ${lines.map((l) => `<p class="hint">${esc(l)}</p>`).join('')}
    ${stair ? stairFlagHtml(c, d) : ''}
    ${exercisesHtml(tpl)}
  </div>`;
}

// What Garmin has for a planned stair session (the same rule garmin-sync ticks by: js/sessions.js stairMatch).
function stairFlagHtml(c, d){
  const hit = stairMatch(c.garmin.acts, d);
  if (!hit) return '';
  const mins = Math.round(Number(hit.duration_s) / 60);
  if (c.garmin.stairTicked && c.checks[STAIR_TICK]) return `<p class="hint"><span class="pill good">Ticked from Garmin</span> ${mins} min of ${esc(String(hit.type_key).replace(/_/g, ' '))}.</p>`;
  if (c.checks[STAIR_TICK]) return '';
  return `<p class="hint">Garmin has ${mins} min of ${esc(String(hit.type_key).replace(/_/g, ' '))}. It ticks this on the next sync (every half hour).</p>`;
}

function pickerHtml(c, hasPlanned){
  const active = c.picks.weights && c.picks.cardio ? 'both' : c.picks.weights ? 'weights' : c.picks.cardio ? 'cardio' : null;
  const btn = (k, label) => `<button type="button" class="${active === k ? 'on' : ''}" data-act="pick" data-pick="${k}" aria-pressed="${active === k}">${label}</button>`;
  const selects = ['weights', 'cardio'].filter((k) => c.picks[k]).map((k) => `
    <label class="lab">Which ${k} session?<select class="field" data-act="pickname" data-kind="${k}">${options(sessionOptions(k).map((n) => [n, n]), c.names[k], 'Not specified')}</select></label>`).join('');
  const body = `<div class="seg">${btn('weights', 'Weights')}${btn('cardio', 'Cardio')}${btn('both', 'Both')}</div>${selects}`;
  if (hasPlanned && !active) return `<details class="drop" data-k="picker"><summary>Do something different today?</summary><p class="hint">Replaces the planned session, and the meals follow it. Tap your pick again to go back to the plan.</p>${body}</details>`;
  return `<p class="sub">${hasPlanned ? 'Your pick (replaces the plan)' : 'Pick the session'}</p>${body}
    <p class="hint">${active ? 'Tap your pick again to clear it. Meals and calories follow the pick.' : 'Weights or Both gives lift-day meals; Cardio gives run-day meals.'}</p>`;
}

function foodHtml(f){
  const qty = f.quantity == null ? '' : f.unit === 'g' ? `${f.quantity}g` : `${f.quantity} ${f.unit || ''}`;
  return `<li class="${f.is_swap_option ? 'swap' : ''}"><span><b>${esc(f.name)}</b><em>${f.kcal ?? 0} kcal · ${f.protein_g ?? 0}g protein · ${f.carbs_g ?? 0}g carbs · ${f.fat_g ?? 0}g fat</em></span><span class="qty">${esc(qty)}</span></li>`;
}

function mealsHtml(c, compact){
  if (!c.meals.length || !c.dayType) return '<p class="hint">No meal plan covers this date.</p>';
  let kcal = 0, protein = 0;
  const rows = c.meals.map((m) => {
    const id = `meal:${c.dayType}:${m.slot_order}`;
    const on = !!c.checks[id];
    if (on) { kcal += Number(m.kcal) || 0; protein += Number(m.protein_g) || 0; }
    const foods = m.foods && m.foods.length ? m.foods : [{ name: m.name, quantity: null, kcal: m.kcal, protein_g: m.protein_g, carbs_g: m.carbs_g, fat_g: m.fat_g }];
    return `<div class="meal ${on ? 'done' : ''}"><input type="checkbox" data-act="tick" data-id="${id}" ${on ? 'checked' : ''} aria-label="Mark ${esc(m.name)} as eaten">
      <details class="drop" data-k="${id}"><summary><span class="rtitle">${esc(m.name)}</span> <span class="hint">${esc(m.time_label || '')}</span>
        <span class="mm">${m.kcal} kcal · ${round1(m.protein_g)}g protein</span></summary>
        <ul class="foods">${foods.filter((f) => !f.is_swap_option).map(foodHtml).join('')}</ul>
        ${foods.some((f) => f.is_swap_option) ? `<p class="sub">Or swap the protein for</p><ul class="foods">${foods.filter((f) => f.is_swap_option).map(foodHtml).join('')}</ul>` : ''}
      </details></div>`;
  }).join('');
  const target = c.meals.reduce((s, m) => s + (Number(m.kcal) || 0), 0);
  const floor = c.day ? Number(c.day.proteinFloor) : (c.bundle.target && c.bundle.target.protein_floor_g) || 0;
  const label = c.day ? c.day.label : c.dayType;
  return `<p class="sub">${esc(label)} meals${c.day && c.day.fromPick ? ' · following your pick' : ''}</p>
    <div class="fuel"><div><span>Calories</span><b>${Math.round(kcal)} / ${target} kcal</b>${bar(100 * kcal / (target || 1), null, kcal > target ? 'warn' : '')}</div>
    <div><span>Protein</span><b>${round1(protein)} / ${floor} g</b>${bar(100 * protein / (floor || 1), null, 'good')}</div></div>
    ${rows}
    ${!compact && c.day ? `<p class="hint">${esc(describeScaling(c.day, c.weightInfo))}</p>` : ''}`;
}

const STATUS = [['yes', 'Yes'], ['partial', 'Partly'], ['no', 'No']];
function reviewHtml(c){
  const log = c.bundle.log || {};
  const row = (field, label, values, cur) => `<div class="qrow"><span>${label}</span><div class="seg sm">${values.map(([v, t]) => `<button type="button" class="${cur === v ? 'on' : ''}" data-act="log" data-field="${field}" data-v="${v}" aria-pressed="${cur === v}">${t}</button>`).join('')}</div></div>`;
  const yn = (b) => (b === true ? 'yes' : b === false ? 'no' : null);
  return `<details class="drop" data-k="review" ${log.nutrition_status || log.training_status ? '' : 'open'}><summary>How did today go?${log.nutrition_status || log.training_status ? ` <span class="hint">food ${log.nutrition_status || '-'}, training ${log.training_status || '-'}</span>` : ''}</summary>
    ${row('nutrition_status', 'Stuck to the food plan', STATUS, log.nutrition_status)}
    ${row('training_status', 'Did the training', STATUS, log.training_status)}
    ${row('read_pages', 'Read 1 chapter / 10 pages', [['yes', 'Yes'], ['no', 'No']], yn(log.read_pages))}
    <label class="lab">Notes<textarea class="field" rows="2" data-act="lognotes" placeholder="Energy, cravings, how the session felt">${esc(log.notes || '')}</textarea></label></details>`;
}

function swapHtml(c, date){
  if (!c.swap || !c.swap.dates.includes(date)) return '';
  const sources = sourcesFor(c.swap.dates, c.swap.swaps);
  const from = sources[date] !== date ? sources[date] : null;
  const flagged = (() => { const f = hevyFlag(c, c.bundle.sessions || []), g = garminFlag(c, c.bundle.sessions || []); return (!!f && f.kind === 'offplan') || (!!g && g.state === 'offplan'); })();
  return `<details class="drop" data-k="swap" ${from || flagged ? 'open' : ''}><summary>Swap with another day this week${from ? ' (swapped)' : ''}</summary>
    ${from ? `<p class="hint">Showing ${esc(formatDayLabel(from))}'s planned session.</p>` : '<p class="hint">Trade today\'s planned session with another day in the same week. The plan itself never changes.</p>'}
    <div class="wrapf"><select class="field" id="swapWith" aria-label="Swap with">${dayOptionsHtml(c.swap.dates, sources, c.swap.planByDate, { exclude: date })}</select>
    <button type="button" class="btn" data-act="swap">Swap</button>${c.swap.swaps.length ? '<button type="button" class="btn ghost" data-act="swapreset">Reset this week</button>' : ''}</div></details>`;
}

// What Garmin recorded that day, against the planned run distance when there is one.
function garminHtml(c, sessions, compact){
  const run = sessions.find((s) => s.session_type === 'run' && s.plan_day && s.plan_day.distance_km != null);
  return garminDayHtml(c.garmin.acts, {
    plannedKm: run ? run.plan_day.distance_km : null, plannedMiles: run ? run.plan_day.distance_miles : null,
    ticked: c.checks['session:run'] ? c.garmin.ticked : null, compact
  });
}

function html(c, opts){
  const sessions = c.bundle.sessions || [];
  const hasPlanned = !!(c.bundle.plan && c.bundle.plan.has_day);
  const pw = c.bundle.plan && c.bundle.plan.week;
  const w = c.bundle.log && c.bundle.log.weight_kg;
  return `
    ${pw ? `<p class="hint">Week ${pw.week_number} of ${pw.total_weeks} · ${esc(pw.phase)} · ${esc(pw.load)} load${!opts.compact && pw.notes ? ` · ${esc(pw.notes)}` : ''}</p>` : ''}
    ${sessions.length ? sessions.map((s) => sessionHtml(s, c, opts.compact)).join('') : '<p class="hint">Nothing is planned for this day.</p>'}
    ${hevyHtml(c, sessions)}
    ${garminFlagHtml(c, sessions)}
    ${garminHtml(c, sessions, opts.compact)}
    ${pickerHtml(c, hasPlanned)}
    ${mealsHtml(c, opts.compact)}
    ${swapHtml(c, opts.date)}
    <form class="add" data-act="weigh"><label class="lab" style="flex:1">Morning weigh-in (kg)<input class="field" name="kg" type="number" step="0.1" min="50" max="200" inputmode="decimal" value="${w != null ? Number(w) : ''}" placeholder="${c.weightInfo && c.weightInfo.weight ? c.weightInfo.weight : ''}"></label><button class="btn">Save</button></form>
    ${w != null ? `<p class="hint">${{ hevy: 'This weigh-in came from Hevy. Type one here to override it.', garmin: 'An older weigh-in copied from the Garmin scale. Garmin is no longer used for weight.', manual: 'You typed this weigh-in.' }[c.weightSource] || 'Weigh-ins come from Hevy, or type one here.'}</p>` : ''}
    ${reviewHtml(c)}`;
}

export async function mountDay(host, date, opts = {}){
  const el = document.createElement('div');
  el.className = 'fitday';
  el.innerHTML = '<p class="hint">Loading training and food…</p>';
  host.replaceChildren(el);
  let c;
  opts = { ...opts, date };
  try { c = await loadDay(date); } catch (err) {
    el.innerHTML = `<p class="hint">Couldn't load training and food: ${esc(err.message)}</p>`;
    return;
  }
  const draw = () => {
    const open = new Set(Array.from(el.querySelectorAll('details[open]')).map((d) => d.dataset.k));
    el.innerHTML = html(c, opts);
    el.querySelectorAll('details').forEach((d) => { if (open.has(d.dataset.k)) d.open = true; });
  };
  const reload = async () => { c = await loadDay(date); draw(); if (opts.onChange) opts.onChange(); };
  draw();
  wire(el, {
    async tick(n){
      c.checks[n.dataset.id] = n.checked;
      draw();
      await db.dailyChecks.upsert(userId(), date, n.dataset.id, n.checked);
      if (opts.onChange) opts.onChange();
    },
    async pick(n){
      const want = { weights: n.dataset.pick !== 'cardio', cardio: n.dataset.pick !== 'weights' };
      const same = want.weights === !!c.picks.weights && want.cardio === !!c.picks.cardio;
      const next = same ? { weights: false, cardio: false } : want;
      await Promise.all(['weights', 'cardio'].map((k) => db.dailyChecks.upsert(userId(), date, `pick:${k}`, next[k])));
      await db.pickSessions.remove(userId(), date, ['weights', 'cardio'].filter((k) => !next[k]));
      await reload();
    },
    async pickname(n){
      if (n.value) await db.pickSessions.set(userId(), date, n.dataset.kind, n.value);
      else await db.pickSessions.remove(userId(), date, [n.dataset.kind]);
      await reload();
    },
    async log(n){
      const field = n.dataset.field, cur = (c.bundle.log || {})[field];
      const bool = field === 'progress_pics' || field === 'read_pages';
      const val = bool ? (n.dataset.v === 'yes') : n.dataset.v;
      const next = cur === val ? null : val;
      c.bundle.log = { ...(c.bundle.log || {}), [field]: next };
      draw();
      await db.dailyLogs.upsert(userId(), date, { [field]: next });
    },
    async lognotes(n){
      c.bundle.log = { ...(c.bundle.log || {}), notes: n.value };
      await db.dailyLogs.upsert(userId(), date, { notes: n.value });
      toast('Notes saved');
    },
    async swap(){
      await swapDays(userId(), c.swap.dates, c.swap.swaps, date, el.querySelector('#swapWith').value);
      toast('Swapped');
      await reload();
    },
    async swapreset(){ await resetWeek(userId(), c.swap.dates); toast('Week reset to the plan'); await reload(); },
    async weigh(f){
      const kg = Number(new FormData(f).get('kg'));
      if (!kg) return;
      await db.dailyLogs.upsert(userId(), date, { weight_kg: kg, weight_source: 'manual' }); // a typed weight always wins over Hevy
      toast(`Saved ${kg} kg`);
      await reload();
    }
  });
}
