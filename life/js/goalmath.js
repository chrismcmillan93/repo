// Goal percentages and the pace marker. Pure (no store, no DOM) so the tests can import it; lib.js re-exports these.
import { todayStr, parseLocalDate } from './fit/utils.js';

const DAY = 86400000;
export function daysBetween(a, b){
  return Math.round((parseLocalDate(b).getTime() - parseLocalDate(a).getTime()) / DAY);
}
const clamp = (n) => Math.max(0, Math.min(100, Math.round(n)));

// Percent complete: numeric goals from start/current/target, otherwise the share of steps done.
export function goalPct(g, steps){
  if (g.measure === 'numeric' && g.start_value != null && g.target_value != null && Number(g.target_value) !== Number(g.start_value)) {
    const cur = g.current_value != null ? Number(g.current_value) : Number(g.start_value);
    return clamp(100 * (cur - Number(g.start_value)) / (Number(g.target_value) - Number(g.start_value)));
  }
  const mine = steps.filter((s) => s.goal_id === g.id);
  if (g.status === 'achieved') return 100;
  // Ticking off every step is not the goal being finished (it may have repeating commitments, or more steps to come),
  // so a steps goal tops out at 99% until you mark it achieved yourself.
  return mine.length ? Math.min(99, clamp(100 * mine.filter((s) => s.done_on).length / mine.length)) : 0;
}

// Where a steady pace would have you today; null with no target date.
export function goalExpected(g, today = todayStr()){
  if (!g.target_date) return null;
  const span = daysBetween(g.start_date, g.target_date);
  return span <= 0 ? 100 : clamp(100 * daysBetween(g.start_date, today) / span);
}

// The same position without rounding to a whole percent, for the marker on the bar: a long goal moves a fraction of a
// percent a day, so the rounded figure sat still for days and the line looked stuck at the start.
export function goalExpectedExact(g, today = todayStr()){
  if (!g.target_date) return null;
  const span = daysBetween(g.start_date, g.target_date);
  return span <= 0 ? 100 : Math.max(0, Math.min(100, 100 * daysBetween(g.start_date, today) / span));
}

