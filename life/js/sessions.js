// Planned sessions, counted per session rather than per date (2026-12-04), and the rule that
// matches a Garmin activity to a planned stair session. Pure: no Supabase, no DOM (tests in
// tests/sessions.test.mjs).
//
// A date can hold two sessions: the day's main one (lift, run, race, walk, ...) and, on
// Wednesdays, the stair climber (plan_days.type 'stair', tick id 'session:stair').
// Each counts as its own slot, so a stair week is one more planned session.

export const STAIR_TICK = 'session:stair';
const MAIN_TYPES = ['lift', 'run', 'race', 'hike_or_run'];

// The slot a plan row or a tick fills on its date.
export const slotOfType = (type) => (type === 'stair' ? 'stair' : 'main');
export const slotOfTick = (itemId) => (itemId === STAIR_TICK ? 'stair' : 'main');

// Planned vs done for a week, from plan_days rows and daily_checks rows.
// - planned: the main session of a non-optional lift/run/race/hike_or_run day, and every stair
//   session (optional, but counted as planned on purpose: Chris, 2026-12-04);
// - a pick (Weights/Cardio) on a date adds that date's main slot;
// - done: ticked session slots (session:lift/run/... fill the main slot, so two main ticks on one
//   date still count once, as before; session:stair fills the stair slot). Rest ticks never count.
// target is the union, so a session done on an unplanned slot still counts towards it.
export function trainingCounts(planDays = [], checks = []){
  const on = checks.filter((c) => c.is_checked);
  const key = (date, slot) => `${date}|${slot}`;
  const trained = new Set(on.filter((c) => /^session:(?!rest)/.test(c.item_id)).map((c) => key(c.log_date, slotOfTick(c.item_id))));
  const picked = new Set(on.filter((c) => c.item_id.startsWith('pick:')).map((c) => key(c.log_date, 'main')));
  const planned = new Set(planDays
    .filter((d) => d.type === 'stair' || (MAIN_TYPES.includes(d.type) && !d.optional))
    .map((d) => key(d.date, slotOfType(d.type))));
  return {
    planned: planned.size,
    target: new Set([...planned, ...picked, ...trained]).size,
    done: trained.size,
    trainedDates: new Set([...trained].map((k) => k.split('|')[0]))
  };
}

// Garmin activity types that count for a stair session: the stair stepper, indoor cardio, the
// elliptical, and (for the hotel variant, "stair climber or incline walk") walking. Never strength
// (the watch records the morning lift as strength_training). Same rule as garmin-sync's stair tick.
export function stairTypeOk(typeKey, venueHint = null){
  const t = String(typeKey || '');
  if (/strength/.test(t)) return false;
  if (/stair|indoor_cardio|elliptical/.test(t)) return true;
  return venueHint === 'hotel' && /walk/.test(t);
}

// The activity that completes a planned stair session on its date, or null: a matching type
// lasting at least 60% of the planned minutes (5 min if no duration is planned).
export function stairMatch(activities = [], plan = {}){
  const minS = plan.duration_min ? Math.round(plan.duration_min * 60 * 0.6) : 300;
  const hits = activities.filter((a) => stairTypeOk(a.type_key, plan.venue_hint) && Number(a.duration_s || 0) >= minS);
  return hits.length ? hits.reduce((best, a) => (Number(a.duration_s) > Number(best.duration_s) ? a : best), hits[0]) : null;
}
