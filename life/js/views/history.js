// Health -> History: your past workouts from Hevy and Garmin in one place, for the past week, month or quarter (and earlier
// periods, one step back at a time). Totals for the period against the one before, week by week for the longer periods, and
// every workout newest first with its facts; a lift opens to show its exercises. A lift recorded in both shows once.
// Rules and totals are in history.js (pure, tested).
import { esc, wire, empty, bar, pill } from '../ui.js';
import { todayStr, formatDateShort } from '../fit/utils.js';
import { db } from '../fit/db.js';
import { garmin, clock, distance, pace, typeLabel } from '../fit/garmin.js';
import { userId } from '../store.js';
import { buildItems, inRange, summarise, weekly, periodBounds, changeText } from '../history.js';

const PERIODS = [[7, 'Past week'], [30, 'Past month'], [91, 'Past quarter']];
const FILTERS = [['all', 'All'], ['lift', 'Lifts'], ['run', 'Runs'], ['trail', 'Walks and hikes'], ['other', 'Other']];
const state = { days: 7, offset: 0, filter: 'all' };

const hours = (s) => { const m = Math.round(s / 60); return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`; };
const km = (m) => `${(m / 1000).toFixed(1)} km`;
const tonnes = (kg) => (kg >= 1000 ? `${(kg / 1000).toFixed(1)} t` : `${Math.round(kg)} kg`);
const dayLabel = (iso) => formatDateShort(iso);
const dm = (iso) => formatDateShort(iso).replace(/^\w{3} /, '');

function factsOf(i){
  const f = [];
  if (i.durationS) f.push(clock(i.durationS));
  if (i.kind === 'lift') { if (i.sets) f.push(`${i.sets} sets`); if (i.volumeKg) f.push(`${tonnes(i.volumeKg)} lifted`); }
  if (i.distanceM) f.push(i.kind === 'run' || i.kind === 'walk' || i.kind === 'hike' ? distance(i.distanceM) : km(i.distanceM));
  if (i.garmin && i.distanceM && (i.kind === 'run' || i.kind === 'walk' || i.kind === 'hike')) { const p = pace(i.garmin); if (p) f.push(p); }
  if (i.avgHr) f.push(`${i.avgHr} bpm avg${i.maxHr ? `, ${i.maxHr} max` : ''}`);
  if (i.elevM) f.push(`${Math.round(i.elevM)} m climbed`);
  return f;
}

function exercisesHtml(i){
  if (!i.exercises.length) return '';
  return `<details class="drop" data-k="${esc(i.id)}"><summary>Exercises (${i.exercises.length})</summary><ul class="foods">${i.exercises.map((e) => `<li><span><b>${esc(e.title)}</b><em>${e.sets.map((s) => `${s.w == null ? '' : `${s.w}kg `}${s.r != null ? `x ${s.r}` : ''}`.trim()).filter(Boolean).join(' · ')}</em></span><span class="qty">${e.sets.length} set${e.sets.length === 1 ? '' : 's'}</span></li>`).join('')}</ul></details>`;
}

function rowHtml(i){
  const title = i.title || typeLabel(i.typeKey);
  const src = i.sources.map((s) => pill(s === 'hevy' ? 'Hevy' : 'Garmin', s === 'hevy' ? 'goal' : '')).join('');
  return `<div class="stack"><div class="row"><span class="rt"><span class="rtitle">${esc(title)}${title === typeLabel(i.typeKey) ? '' : ` <span class="hint">${esc(typeLabel(i.typeKey))}</span>`}</span>
      <span class="rmeta">${factsOf(i).map((x) => `<span>${esc(x)}</span>`).join('')}</span></span><span class="right">${src}</span></div>${exercisesHtml(i)}</div>`;
}

export async function renderHistory(body){
  body.innerHTML = '<section class="panel"><p class="hint">Loading your workouts…</p></section>';
  const today = todayStr();
  let all = [], from, to, prevFrom, prevTo, err = null;

  async function load(){
    ({ from, to, prevFrom, prevTo } = periodBounds(today, state.days, state.offset));
    const sinceIso = new Date(`${prevFrom}T00:00:00Z`).toISOString(), setsSince = new Date(`${from}T00:00:00Z`).toISOString();
    try {
      const [acts, workouts, sets] = await Promise.all([garmin.activities(prevFrom, to).catch(() => []), db.hevy.listWorkouts(userId(), sinceIso).catch(() => []), db.hevy.listSets(userId(), setsSince).catch(() => [])]);
      all = buildItems({ hevy: workouts, sets, garmin: acts });
      err = null;
    } catch (e) { err = e.message; }
  }

  function draw(){
    if (err) { body.innerHTML = `<section class="panel">${empty(`Couldn't load your workouts: ${esc(err)}`)}</section>`; return; }
    const mine = inRange(all, from, to), before = summarise(inRange(all, prevFrom, prevTo)), s = summarise(mine);
    const keep = (i) => state.filter === 'all' || (state.filter === 'trail' ? i.kind === 'walk' || i.kind === 'hike' : state.filter === 'other' ? i.kind === 'other' : i.kind === state.filter);
    const shown = mine.filter(keep);
    const tile = (big, label, sub) => `<div><b class="big">${big}</b><span>${label}</span>${sub ? `<span class="hint">${esc(sub)}</span>` : ''}</div>`;
    const weeks = state.days > 7 ? weekly(all, from, to) : [];
    const maxT = Math.max(1, ...weeks.map((w) => w.timeS));
    const groups = [];
    shown.forEach((i) => { const g = groups[groups.length - 1]; if (g && g.date === i.date) g.items.push(i); else groups.push({ date: i.date, items: [i] }); });
    body.innerHTML = `<section class="panel"><h2>Training history <small>${dayLabel(from)} to ${dayLabel(to)}</small></h2>
        <div class="seg">${PERIODS.map(([d, l]) => `<button type="button" class="${state.days === d ? 'on' : ''}" data-act="hperiod" data-id="${d}">${l}</button>`).join('')}</div>
        <div class="weeknav"><button class="btn sm" data-act="hback" aria-label="Earlier period">‹ Earlier</button><span class="hint">${state.offset ? `${state.offset} period${state.offset === 1 ? '' : 's'} back` : 'Up to today'}</span><button class="btn sm" data-act="hfwd" ${state.offset ? '' : 'disabled'} aria-label="Later period">Later ›</button></div>
        ${mine.length ? `<div class="stats hist">
          ${tile(s.sessions, 'sessions', changeText(s.sessions, before.sessions))}
          ${tile(hours(s.timeS), 'active time', changeText(Math.round(s.timeS / 360) / 10, Math.round(before.timeS / 360) / 10, ' h'))}
          ${tile(s.lifts, 'lifts', s.sets ? `${s.sets} sets, ${tonnes(s.volumeKg)}` : '')}
          ${tile(km(s.runM), `${s.runs} run${s.runs === 1 ? '' : 's'}`, before.runM ? changeText(Math.round(s.runM / 100) / 10, Math.round(before.runM / 100) / 10, ' km') : '')}
          ${tile(km(s.trailM), `${s.trails} walk${s.trails === 1 ? '' : 's'} / hike${s.trails === 1 ? '' : 's'}`, '')}
          ${tile(`${Math.round(s.climbM)} m`, 'climbed', '')}
        </div><p class="hint">${s.days} active day${s.days === 1 ? '' : 's'} of ${state.days}. The change is against the ${state.days} days before.</p>` : empty('No workouts in this period.')}</section>
      ${weeks.length ? `<section class="panel"><h2>Week by week</h2>${weeks.map((w) => `<div class="stack"><div class="row"><span class="rt"><span class="rtitle">Week of ${dm(w.start)}</span><span class="rmeta"><span>${w.sessions} session${w.sessions === 1 ? '' : 's'}</span><span>${w.timeS ? hours(w.timeS) : 'none'}</span>${w.lifts ? `<span>${w.lifts} lift${w.lifts === 1 ? '' : 's'}</span>` : ''}${w.runM ? `<span>${km(w.runM)} run</span>` : ''}${w.trailM ? `<span>${km(w.trailM)} walk/hike</span>` : ''}</span></span></div>${bar(100 * w.timeS / maxT)}</div>`).join('')}</section>` : ''}
      <section class="panel"><h2>Workouts <small>${shown.length}</small></h2>
        <div class="seg sm">${FILTERS.map(([k, l]) => `<button type="button" class="${state.filter === k ? 'on' : ''}" data-act="hfilter" data-id="${k}">${l}</button>`).join('')}</div>
        ${groups.length ? groups.map((g) => `<p class="sub">${dayLabel(g.date)}</p>${g.items.map(rowHtml).join('')}`).join('') : empty('Nothing here for this filter.')}
        <p class="hint">Hevy gives the sets and weights; Garmin gives time, heart rate, distance and climb. A lift in both shows once with both.</p></section>`;
  }

  const redo = async () => { await load(); draw(); };
  wire(body, {
    hperiod(n){ state.days = Number(n.dataset.id); state.offset = 0; return redo(); },
    hback(){ state.offset += 1; return redo(); },
    hfwd(){ if (state.offset) { state.offset -= 1; return redo(); } },
    hfilter(n){ state.filter = n.dataset.id; draw(); }
  });
  await redo();
}
