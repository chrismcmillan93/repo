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
import { buildPrepTasks } from '../fit/weekLists.js';

export async function mountMealPrep(host, today){
  const thisWeek = startOfWeek(today);
  const weeks = [{ ws: thisWeek, label: 'This week' }];
  if (isoDow(today) >= 5) weeks.push({ ws: addDays(thisWeek, 7), label: 'Next week' });
  let data = [];

  async function load(){
    data = await Promise.all(weeks.map(async (w) => {
      try {
        const [wk, t] = await Promise.all([loadWeek(w.ws), db.weekListTicks.listForWeek(store.userId(), w.ws)]);
        const batches = buildPrepTasks(wk.days.map((d) => ({ date: d.date, day: d.day })));
        const ticks = Object.fromEntries(t.filter((x) => x.list === 'prep').map((x) => [x.item_key, x.is_checked]));
        return { ...w, batches, ticks };
      } catch (_) { return { ...w, batches: [], ticks: {} }; }
    }));
  }

  function draw(){
    const shown = data.filter((w) => w.batches.length);
    host.hidden = !shown.length;
    host.innerHTML = shown.map((w) => `<section class="panel"><h2>Meal prep <small>${esc(w.label)}, week of ${formatDateShort(w.ws)}</small></h2>
      ${w.batches.map((b, bi) => { const done = b.tasks.filter((t) => w.ticks[t.key]).length;
        return `<p class="sub">${esc(b.label)} <span class="hint">prep ${esc(b.when.toLowerCase())}</span> ${done === b.tasks.length ? '<span class="pill good">Done</span>' : `<span class="hint">${done} of ${b.tasks.length}</span>`}</p>
          ${bar(100 * done / b.tasks.length, null, done === b.tasks.length ? 'good' : '')}
          ${b.tasks.map((t) => `<label class="row ${w.ticks[t.key] ? 'done' : ''}"><input type="checkbox" data-act="preptick" data-week="${w.ws}" data-id="${esc(t.key)}" ${w.ticks[t.key] ? 'checked' : ''}><span class="rt"><span class="rtitle">${esc(t.title)}</span><span class="rmeta">${esc(t.description)}</span></span></label>`).join('')}
          <div class="btns"><button class="btn sm" data-act="prepall" data-week="${w.ws}" data-batch="${bi}">${done === b.tasks.length ? 'Untick this session' : 'Tick the whole session'}</button></div>`; }).join('')}
      <p class="hint">Quantities are this week's meals added up and scaled to your weight. The full plan is in Health, Diet.</p></section>`).join('');
  }

  const set = async (w, key, on) => { w.ticks[key] = on; await db.weekListTicks.upsert(store.userId(), w.ws, 'prep', key, on); };
  wire(host, {
    async preptick(n){ const w = data.find((x) => x.ws === n.dataset.week); if (!w) return; w.ticks[n.dataset.id] = n.checked; draw(); await db.weekListTicks.upsert(store.userId(), w.ws, 'prep', n.dataset.id, n.checked); },
    async prepall(n){
      const w = data.find((x) => x.ws === n.dataset.week), b = w && w.batches[Number(n.dataset.batch)];
      if (!b) return;
      const on = !b.tasks.every((t) => w.ticks[t.key]);
      b.tasks.forEach((t) => { w.ticks[t.key] = on; });
      draw();
      await Promise.all(b.tasks.map((t) => set(w, t.key, on)));
    }
  });
  await load();
  draw();
}
