// Today -> a past day: go back and tick off what you missed. Opened from Today ("Yesterday" or the date picker) at
// #/today/<date>. Shows that day's tasks (the ones due on it, including any since carried over to a later day, and the ones
// done on it), its habits, mood and energy, and its training and food (sessions, meals, weigh-in) so they can be ticked as if
// on the day. A task ticked here counts as done on THAT day. Nothing before the start date (30 Nov 2026) and never a future day.
import * as store from '../store.js';
import { esc, pill, wire, empty } from '../ui.js';
import { todayStr, addDays, formatDateFull, formatDateShort, toast } from '../fit/utils.js';
import { LIFE_START } from '../start.js';
import { setTaskDone } from '../lib.js';
import { tasksForDay } from '../taskday.js';
import { mountDay } from '../fit/day.js';

export async function renderPastDay(root, date){
  const today = todayStr();
  if (date >= today) { location.hash = '#/today'; return; }
  if (date < LIFE_START) { location.hash = `#/today/${LIFE_START}`; return; }
  let tasks = [], habits = [], checks = [], mood = null;
  const prev = addDays(date, -1), next = addDays(date, 1);

  async function load(){
    const [t, h, c, m] = await Promise.all([
      store.tasks.list((q) => q.or(`done_on.eq.${date},due_date.eq.${date},due_first.eq.${date},top_date.eq.${date}`).order('created_at')),
      store.habits.list((q) => q.eq('archived', false).order('sort_order').order('created_at')),
      store.habitChecks.listSince(date).catch(() => []),
      store.moods.list((q) => q.eq('mood_date', date)).catch(() => [])
    ]);
    tasks = t; habits = h; checks = c.filter((x) => x.check_date === date); mood = m[0] || null;
  }

  function draw(){
    const { open, done } = tasksForDay(tasks, date);
    const row = (t) => `<div class="row ${t.status === 'done' ? 'done' : ''}"><input type="checkbox" data-act="ptask" data-id="${t.id}" ${t.status === 'done' ? 'checked' : ''} aria-label="Done on ${esc(formatDateShort(date))}">
      <span class="rt"><span class="rtitle">${esc(t.title)}</span><span class="rmeta">${t.status !== 'done' && t.due_date && t.due_date > date ? pill(`Now due ${formatDateShort(t.due_date)}`, 'warn') : ''}${t.carried_count ? pill(`Carried over ${t.carried_count} time${t.carried_count === 1 ? '' : 's'}`) : ''}</span></span></div>`;
    const m = mood || {};
    const scale = (k, label) => `<div class="moodrow"><span class="moodlab">${label}</span><div class="seg sm" role="group" aria-label="${label}, 1 low to 5 high">${[1, 2, 3, 4, 5].map((v) => `<button type="button" class="${m[k] === v ? 'on' : ''}" data-act="pmood" data-k="${k}" data-v="${v}" aria-pressed="${m[k] === v}">${v}</button>`).join('')}</div></div>`;
    const on = new Set(checks.map((c) => c.habit_id));
    root.innerHTML = `<div class="weeknav"><a class="btn sm" href="#/today/${prev}" ${prev < LIFE_START ? 'aria-disabled="true" tabindex="-1"' : ''} aria-label="Previous day">‹</a>
        <b>${esc(formatDateFull(date))}</b>
        <a class="btn sm" href="${next >= today ? '#/today' : `#/today/${next}`}" aria-label="Next day">›</a></div>
      <div class="nudge"><p>You are looking at a past day. What you tick here counts for <b>${esc(formatDateShort(date))}</b>, not today.</p><div class="btns"><a class="btn sm" href="#/today">Back to today</a>
        <label class="lab inline">Jump to<input class="field" type="date" data-act="pjump" min="${LIFE_START}" max="${addDays(today, -1)}" value="${date}"></label></div></div>
      <div class="cols"><div class="stack">
        <section class="panel"><h2>Tasks <small>${done.length} done, ${open.length} still open</small></h2>
          ${[...open, ...done].length ? [...open, ...done].map(row).join('') : empty('Nothing was due or done on this day.')}</section>
        <section class="panel"><h2>Habits</h2>${habits.length ? habits.map((h) => `<label class="row ${on.has(h.id) ? 'done' : ''}"><input type="checkbox" data-act="phabit" data-id="${h.id}" ${on.has(h.id) ? 'checked' : ''}><span class="rt"><span class="rtitle">${esc(h.title)}</span></span></label>`).join('') : empty('No habits yet.')}</section>
        <section class="panel"><h2>How were you feeling? <small>1 low, 5 high. Tap again to clear</small></h2>${scale('energy', 'Energy')}${scale('mood', 'Mood')}</section>
      </div><div class="stack"><section class="panel"><h2>Training and food <small>${esc(formatDateShort(date))}</small></h2><div id="fit"></div></section></div></div>`;
    mountDay(root.querySelector('#fit'), date, { compact: true });
  }

  wire(root, {
    pjump(n){ if (n.value && n.value < today && n.value >= LIFE_START) location.hash = `#/today/${n.value}`; },
    async ptask(n){
      const t = tasks.find((x) => x.id === n.dataset.id);
      if (!t) return;
      await setTaskDone(t, n.checked, date);
      toast(n.checked ? `Ticked for ${formatDateShort(date)}` : 'Unticked');
      await load(); draw();
    },
    async phabit(n){ await store.habitChecks.set(n.dataset.id, date, n.checked); await load(); draw(); },
    async pmood(n){
      const k = n.dataset.k, v = Number(n.dataset.v), cur = mood || {};
      const row = { mood_date: date, energy: cur.energy ?? null, mood: cur.mood ?? null, [k]: cur[k] === v ? null : v, updated_at: new Date().toISOString() };
      mood = await store.upsertOn('daily_mood', row, 'user_id,mood_date');
      draw();
    }
  });
  await load();
  draw();
}
