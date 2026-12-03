// Feeds the training, food and weigh-in records (the `fitness` schema) into the weekly commitments and
// goals, so nothing has to be ticked twice:
//   - "Training sessions done"       planned (or picked) days vs days with a session ticked
//   - "Days with every meal eaten"   days where every meal of that day's type is ticked
//   - "Morning weigh-ins"            days with a weight logged
// plus up to three from Garmin, each switched on in Settings (garmin.js):
//   - "Nights of N+ hours sleep", "Days of N+ steps", "Kilometres run" (the plan's
//     weekly distance when the week is in the plan, otherwise your own target)
// Each is stored as one life.commitments row per week (source = fit_*), refreshed
// whenever Today or Week loads, so past weeks keep their final score.
import { db } from './db.js';
import { finishedSince } from '../books.js';
import { loadNutrition, inNutritionPlan, planFor } from './nutrition.js';
import { todayStr, addDays, startOfWeek } from './utils.js';
import * as store from '../store.js';
import { endInBreak } from '../away.js';
import { garminPrefs, garminCommitments } from './garmin.js';
import { planWeeks } from './week.js';

// A goal fed from the Books tab (auto_source 'books_finished', a numeric goal such as "Read or listen to 12 books") takes its
// current value from the number of books finished since the goal started. Audiobooks count the same. Never throws.
export async function syncBookGoals(goalRows = []){
  const mine = goalRows.filter((g) => g.auto_source === 'books_finished' && g.status === 'active');
  if (!mine.length) return;
  try {
    const books = await store.books.list((q) => q.eq('status', 'read'));
    const today = todayStr();
    await Promise.all(mine.map((g) => {
      const n = finishedSince(books, g.start_date);
      if (Number(g.current_value) === n) return null;
      const moved = n > Number(g.current_value || 0);
      g.current_value = n;
      return store.goals.set(g.id, moved ? { current_value: n, last_progress_on: today } : { current_value: n });
    }));
  } catch (err) { console.warn('Books goal not updated:', err && err.message); }
}

// Today, Week and Goals each run this on load, so moving between them used to repeat the whole sync. A sync of
// the same week within a few seconds shares the one already done (or still running); `force` (a tick on the
// day card) always runs a fresh one.
let lastSync = null;
export function syncFit(weekStart, goalRows = [], { force = false } = {}){
  if (!force && lastSync && lastSync.weekStart === weekStart && Date.now() - lastSync.at < 8000) return lastSync.p;
  const p = runSyncFit(weekStart, goalRows);
  lastSync = { weekStart, at: Date.now(), p };
  return p;
}

async function runSyncFit(weekStart, goalRows){
  const books = syncBookGoals(goalRows); // runs alongside the rest instead of before it
  const today = todayStr();
  if (weekStart > today || endInBreak(addDays(weekStart, 6))) { await books; return; } // a week that ended during a break is left empty, not scored
  try {
    const uid = store.userId();
    const weekEnd = addDays(weekStart, 6);
    const [planDays, checks, logs, nut, existing, cfg, weeks] = await Promise.all([
      db.planDays.listRange('v2', weekStart, weekEnd),
      db.dailyChecks.listRange(uid, weekStart, weekEnd),
      db.dailyLogs.listRange(uid, weekStart, weekEnd),
      loadNutrition(),
      store.commitments.list((q) => q.eq('week_start', weekStart).not('source', 'is', null)),
      store.settings.get().catch(() => null),
      planWeeks()
    ]);
    const on = checks.filter((c) => c.is_checked);
    const trained = new Set(on.filter((c) => /^session:(?!rest)/.test(c.item_id)).map((c) => c.log_date));
    const picked = new Set(on.filter((c) => c.item_id.startsWith('pick:')).map((c) => c.log_date));
    const planned = new Set(planDays.filter((d) => ['lift', 'run', 'race', 'hike_or_run'].includes(d.type) && !d.optional).map((d) => d.date));
    const trainTarget = new Set([...planned, ...picked, ...trained]).size;

    let mealDays = 0;
    const inPlan = inNutritionPlan(nut, weekStart) || inNutritionPlan(nut, weekEnd);
    if (inPlan) {
      const byDate = {};
      on.filter((c) => c.item_id.startsWith('meal:')).forEach((c) => {
        const key = c.item_id.split(':')[1];
        byDate[c.log_date] = byDate[c.log_date] || {};
        byDate[c.log_date][key] = (byDate[c.log_date][key] || 0) + 1;
      });
      mealDays = Object.entries(byDate).filter(([date, keys]) => { const dts = planFor(nut, date).dayTypes; return Object.entries(keys).some(([k, n]) => dts[k] && n >= dts[k].meals.length); }).length;
    }
    const weighed = logs.filter((l) => l.weight_kg != null).length;

    const goalFor = (src) => (goalRows.find((g) => g.auto_source === src && g.status === 'active') || {}).id || null;
    const rows = [
      ['fit_training', 'Training sessions done', trainTarget, trained.size, goalFor('fitness_training')],
      ['fit_meals', 'Days with every meal eaten', inPlan ? 7 : 0, mealDays, goalFor('fitness_weight')],
      ['fit_weigh', 'Morning weigh-ins', 7, weighed, goalFor('fitness_weight')]
    ].filter((r) => r[2] > 0);
    // Garmin: never let a problem here (not connected, offline) stop the three above.
    const garminSources = ['garmin_sleep', 'garmin_steps', 'garmin_km'];
    let garminOk = false;
    try {
      if (!cfg) throw new Error('settings not available');
      const pw = weeks.find((w) => w.start_date === weekStart);
      const extra = await garminCommitments(garminPrefs(cfg), weekStart, pw && pw.run_km != null ? Number(pw.run_km) : null);
      extra.forEach(([source, title, target, done]) => rows.push([source, title, target, done, null]));
      garminOk = true;
    } catch (err) { console.warn('Garmin feed unavailable:', err && err.message); }
    await Promise.all(rows.map(([source, title, target, done, goalId]) => {
      const cur = existing.find((e) => e.source === source);
      if (!cur) return store.commitments.add({ week_start: weekStart, source, title, target_count: target, done_count: done, goal_id: goalId });
      if (cur.target_count !== target || cur.done_count !== done || cur.goal_id !== goalId || cur.title !== title) return store.commitments.set(cur.id, { title, target_count: target, done_count: done, goal_id: goalId });
      return null;
    }));
    // Switched off in Settings: it leaves this week, and earlier weeks keep their score.
    if (garminOk && weekStart === startOfWeek(today)) {
      await Promise.all(existing.filter((e) => garminSources.includes(e.source) && !rows.some((r) => r[0] === e.source)).map((e) => store.commitments.del(e.id)));
    }

    // Weight goals follow the latest weigh-in.
    const latest = logs.filter((l) => l.weight_kg != null).sort((a, b) => (a.log_date < b.log_date ? 1 : -1))[0];
    if (latest) {
      await Promise.all(goalRows.filter((g) => g.auto_source === 'fitness_weight' && Number(g.current_value) !== Number(latest.weight_kg)).map((g) => {
        g.current_value = Number(latest.weight_kg);
        g.last_progress_on = today;
        return store.goals.set(g.id, { current_value: g.current_value, last_progress_on: today });
      }));
    }
    // Training goals count as moving whenever a session was done this week.
    if (trained.size) {
      await Promise.all(goalRows.filter((g) => g.auto_source === 'fitness_training' && g.last_progress_on !== today && trained.has(today)).map((g) => {
        g.last_progress_on = today;
        return store.goals.set(g.id, { last_progress_on: today });
      }));
    }
  } catch (err) {
    console.warn('Fitness feed unavailable:', err && err.message);
  }
  await books;
}
