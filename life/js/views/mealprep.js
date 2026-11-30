// Meal prep: the cooking sessions for the week with a tick box for each (typically Sunday for Monday to Wednesday, and
// Wednesday or Thursday for Thursday to Sunday). The tasks and quantities come from the meal plan (fit/weekLists.js
// buildPrepTasks: the week's own scaled meals), so they can never disagree with what Today and Health -> Diet show.
// Ticks are saved per week in fitness.week_list_ticks (list 'prep'). From Friday the coming week's list shows as well,
// because Sunday's session is cooking for it.
import * as store from '../store.js';
import { esc, wire, bar } from '../ui.js';
import { addDays, startOfWeek, isoDow, formatDateShort } from '../fit/utils.js';
import { db } from '../fit/db.js';
import { loadWeek } from '../fit/week.js';
import { buildPrepTasks, buildPrepMeals, prepDue } from '../fit/weekLists.js';

// Today's nudge: on a prep day, the session that is due and not fully ticked, as a sentence (or null). It reads the same
// ticks as the Week panel. Never throws: no plan or no connection simply means no nudge.
export async function prepNudge(today){
  const due = prepDue(isoDow(today));
  if (!due) return null;
  try {
    const ws = due.week === 'next' ? addDays(startOfWeek(today), 7) : startOfWeek(today);
    const [wk, t] = await Promise.all([loadWeek(ws), db.weekListTicks.listForWeek(store.userId(), ws)]);
    const b = buildPrepMeals(wk.days.map((d) => ({ date: d.date, day: d.day })))[due.batch];
    if (!b) return null;
    const ticked = new Set(t.filter((x) => x.list === 'prep' && x.is_checked).map((x) => x.item_key));
    const left = b.meals.filter((m) => !ticked.has(m.key)).length;
    if (!left) return null;
    return `Meal prep day: ${b.label}${due.week === 'next' ? ' (next week)' : ''} has ${left} meal${left === 1 ? '' : 's'} still to prep. ${b.when} is the time. Tick them off on Week.`;
  } catch (_) { return null; }
}

export async function mountMealPrep(host, today){
  const thisWeek = startOfWeek(today);
  const weeks = [{ ws: thisWeek, label: 'This week' }];
  if (isoDow(today) >= 5) weeks.push({ ws: addDays(thisWeek, 7), label: 'Next week' });
  let data = [];

  async function load(){
    data = await Promise.all(weeks.map(async (w) => {
      try {
        const [wk, t] = await Promise.all([loadWeek(w.ws), db.weekListTicks.listForWeek(store.userId(), w.ws)]);
        const days = wk.days.map((d) => ({ date: d.date, day: d.day }));
        const batches = buildPrepMeals(days), totals = buildPrepTasks(days);
        const ticks = Object.fromEntries(t.filter((x) => x.list === 'prep').map((x) => [x.item_key, x.is_checked]));
        return { ...w, batches, totals, ticks };
      } catch (_) { return { ...w, batches: [], totals: [], ticks: {} }; }
    }));
  }

  function draw(){
    const shown = data.filter((w) => w.batches.length);
    host.hidden = !shown.length;
    const open = new Set(Array.from(host.querySelectorAll('details[open]')).map((d) => d.dataset.k));
    host.innerHTML = shown.map((w) => `<section class="panel"><h2>Meal prep <small>${esc(w.label)}, week of ${formatDateShort(w.ws)}</small></h2>
      ${w.batches.map((b, bi) => { const done = b.meals.filter((m) => w.ticks[m.key]).length, tot = (w.totals.find((t) => t.label === b.label) || { tasks: [] }).tasks;
        return `<p class="sub">${esc(b.label)} <span class="hint">prep ${esc(b.when.toLowerCase())}</span> ${done === b.meals.length ? '<span class="pill good">Done</span>' : `<span class="hint">${done} of ${b.meals.length} meals</span>`}</p>
          ${bar(100 * done / b.meals.length, null, done === b.meals.length ? 'good' : '')}
          ${b.meals.map((m) => `<label class="row ${w.ticks[m.key] ? 'done' : ''}"><input type="checkbox" data-act="preptick" data-week="${w.ws}" data-id="${esc(m.key)}" ${w.ticks[m.key] ? 'checked' : ''}><span class="rt"><span class="rtitle">${esc(m.title)}</span><span class="rmeta">${esc(m.foods.join(', '))}</span></span></label>`).join('')}
          <div class="btns"><button class="btn sm" data-act="prepall" data-week="${w.ws}" data-batch="${bi}">${done === b.meals.length ? 'Untick this session' : 'Tick the whole session'}</button></div>
          ${tot.length ? `<details class="drop" data-k="prepcook-${w.ws}-${bi}"><summary>Cook in bulk: totals for this session</summary>${tot.map((t) => `<div class="row"><span class="rt"><span class="rtitle">${esc(t.title)}</span><span class="rmeta">${esc(t.description)}</span></span></div>`).join('')}</details>` : ''}`; }).join('')}
      <p class="hint">Each meal lists its foods as the plan has them, scaled to your weight (meat and rice are cooked weights). The full plan is in Health, Diet.</p></section>`).join('');
    host.querySelectorAll('details').forEach((d) => { if (open.has(d.dataset.k)) d.open = true; });
  }

  const set = async (w, key, on) => { w.ticks[key] = on; await db.weekListTicks.upsert(store.userId(), w.ws, 'prep', key, on); };
  wire(host, {
    async preptick(n){ const w = data.find((x) => x.ws === n.dataset.week); if (!w) return; w.ticks[n.dataset.id] = n.checked; draw(); await db.weekListTicks.upsert(store.userId(), w.ws, 'prep', n.dataset.id, n.checked); },
    async prepall(n){
      const w = data.find((x) => x.ws === n.dataset.week), b = w && w.batches[Number(n.dataset.batch)];
      if (!b) return;
      const on = !b.meals.every((m) => w.ticks[m.key]);
      b.meals.forEach((m) => { w.ticks[m.key] = on; });
      draw();
      await Promise.all(b.meals.map((m) => set(w, m.key, on)));
    }
  });
  await load();
  draw();
}
