// Which nutrition plan applies on a date, and where the cut phase stands. Pure (no network, no DOM), so it can be tested on its own
// (tests/nutplan.test.mjs); fit/nutrition.js loads the plans and uses these.
//
// There are two plans in the database. v4 is the base (Edale 50km, weight-scaled). v5 is the aggressive-cut phase: it applies from its
// start_date to its end_date with FIXED quantities (not scaled to weight), except on the days listed in its rules.overrides, which use a
// v4 day type instead (the half marathon and the two days before it). Before the cut starts, and after it ends, v4 applies.
const DOW_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const dowName = (date) => DOW_NAMES[(new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7];

// nut: { plan, dayTypes, dayTypeList, phases, cut: { plan, dayTypes, dayTypeList, phases } | null }
// -> { plan, dayTypes, dayTypeList, phases, fixed, version, overrideKey, why }
// `force` ('v4' | 'v5') shows one plan regardless of the date (the Diet tab lets you look at either).
export function planFor(nut, date, force){
  const base = { plan: nut.plan, dayTypes: nut.dayTypes, dayTypeList: nut.dayTypeList, phases: nut.phases, fixed: false, version: 'v4', overrideKey: null, why: null };
  const cut = nut.cut;
  if (force === 'v4') return base;
  if (force === 'v5' && cut) return { plan: cut.plan, dayTypes: cut.dayTypes, dayTypeList: cut.dayTypeList, phases: cut.phases, fixed: true, version: 'v5', overrideKey: null, why: null };
  if (!cut || date < cut.plan.start_date || date > cut.plan.end_date) return base;
  const o = ((cut.plan.rules || {}).overrides || []).find((x) => x.date === date);
  if (o) return { ...base, overrideKey: o.day_type, why: o.why || null };
  return { plan: cut.plan, dayTypes: cut.dayTypes, dayTypeList: cut.dayTypeList, phases: cut.phases, fixed: true, version: 'v5', overrideKey: null, why: null };
}

// The day-type key for a date: an override first, then the plan's own weekday map.
export function keyFor(nut, date){
  const ctx = planFor(nut, date);
  return ctx.overrideKey || ctx.plan.week_map[dowName(date)];
}

// Where the cut stands today: before it starts, running, or over (by date or because the weekly average reached the target).
// avgKg is the current weekly-average weight (or null). Returns { state: 'none'|'before'|'active'|'reached'|'ended', startsOn, endsOn, targetKg }.
export function cutStatus(nut, today, avgKg){
  const cut = nut && nut.cut;
  if (!cut) return { state: 'none' };
  const rules = cut.plan.rules || {}, targetKg = Number(rules.ends_when_weekly_avg_kg_at_or_below) || null;
  const out = { startsOn: cut.plan.start_date, endsOn: cut.plan.end_date, targetKg };
  if (today < cut.plan.start_date) return { ...out, state: 'before' };
  if (today > cut.plan.end_date) return { ...out, state: 'ended' };
  if (targetKg && avgKg != null && Number(avgKg) <= targetKg) return { ...out, state: 'reached' };
  return { ...out, state: 'active' };
}

// The cut's weekly-average Monday checkpoints (rules.weight_checkpoints): keys are 'YYYY-MM-DD' or 'YYYY-MM-DD to YYYY-MM-DD', values a number or
// text such as "about 99.3 (baseline after water drop)". -> { current, next } where each is { date, kg, approx } (current = the latest checkpoint
// on or before `today`, next = the first after it); either can be null.
export function checkpoints(cp){
  return Object.entries(cp || {}).map(([k, v]) => {
    const date = String(k).slice(0, 10), m = String(v).match(/\d+(?:\.\d+)?/);
    return m ? { date, kg: Number(m[0]), approx: typeof v === 'string' && /about|approx/i.test(v) } : null;
  }).filter(Boolean).sort((a, b) => a.date.localeCompare(b.date));
}
export function checkpointFor(cp, today){
  const list = checkpoints(cp);
  const past = list.filter((c) => c.date <= today);
  return { current: past.length ? past[past.length - 1] : null, next: list.find((c) => c.date > today) || null };
}
