import test from 'node:test';
import assert from 'node:assert/strict';
import { planFor, keyFor, cutStatus, dowName } from '../js/nutplan.js';

const dts = (keys) => Object.fromEntries(keys.map((k) => [k, { key: k, meals: [] }]));
const v4 = { plan: { week_map: { Mon: 'lift_day', Tue: 'run_day', Wed: 'lift_day', Thu: 'run_day', Fri: 'lift_day', Sat: 'long_run_day', Sun: 'sunday' } }, dayTypes: dts(['lift_day', 'run_day', 'long_run_day', 'sunday']), dayTypeList: [], phases: [] };
const cut = { plan: { start_date: '2026-12-07', end_date: '2027-02-21', week_map: { Mon: 'lift_day', Tue: 'run_day', Wed: 'lift_day', Thu: 'run_day', Fri: 'lift_day', Sat: 'long_run_day', Sun: 'rest_day' },
  rules: { ends_when_weekly_avg_kg_at_or_below: 94, overrides: [{ date: '2027-01-08', day_type: 'run_day', why: 'Half' }, { date: '2027-01-10', day_type: 'long_run_day', why: 'Race' }] } },
  dayTypes: dts(['lift_day', 'run_day', 'long_run_day', 'rest_day']), dayTypeList: [], phases: [] };
const nut = { ...v4, cut };

test('week 1 and after the cut are v4; the cut days are v5 with fixed quantities', () => {
  assert.equal(planFor(nut, '2026-12-06').version, 'v4');
  assert.equal(planFor(nut, '2026-12-07').version, 'v5');
  assert.equal(planFor(nut, '2026-12-07').fixed, true);
  assert.equal(planFor(nut, '2027-02-21').version, 'v5');
  assert.equal(planFor(nut, '2027-02-22').version, 'v4');
  assert.equal(planFor({ ...v4, cut: null }, '2026-12-14').version, 'v4');
});
test('keyFor: Sunday is a rest day in the cut and the v4 Sunday outside it; overrides use the v4 day type', () => {
  assert.equal(keyFor(nut, '2026-12-06'), 'sunday');
  assert.equal(keyFor(nut, '2026-12-13'), 'rest_day');
  assert.equal(keyFor(nut, '2026-12-14'), 'lift_day');
  const o = planFor(nut, '2027-01-08');
  assert.deepEqual([o.version, o.fixed, o.overrideKey], ['v4', false, 'run_day']);
  assert.equal(keyFor(nut, '2027-01-08'), 'run_day'); // would be lift_day (a Friday) without the override
  assert.equal(keyFor(nut, '2027-01-10'), 'long_run_day'); // a Sunday: rest_day without it
  assert.equal(keyFor(nut, '2027-01-11'), 'lift_day');
});
test('force shows one plan regardless of the date', () => {
  assert.equal(planFor(nut, '2026-11-30', 'v5').version, 'v5');
  assert.equal(planFor(nut, '2026-12-14', 'v4').version, 'v4');
});
test('cutStatus: before, active, reached at 94 kg, ended', () => {
  assert.equal(cutStatus(nut, '2026-12-01', 100.7).state, 'before');
  assert.equal(cutStatus(nut, '2026-12-14', 98.5).state, 'active');
  assert.equal(cutStatus(nut, '2026-12-14', null).state, 'active');
  assert.equal(cutStatus(nut, '2027-01-25', 94.0).state, 'reached');
  assert.equal(cutStatus(nut, '2027-01-25', 94.1).state, 'active');
  assert.equal(cutStatus(nut, '2027-02-22', 96).state, 'ended');
  assert.equal(cutStatus(v4, '2026-12-14', 96).state, 'none');
  assert.equal(dowName('2026-12-13'), 'Sun');
});

import { checkpoints, checkpointFor } from '../js/nutplan.js';
const CP = { '2026-12-07': 'about 99.3 (baseline after water drop)', '2026-12-14': 98.5, '2026-12-21': 97.7, '2027-01-18': 94.5, '2027-01-25 to 2027-02-01': 'about 94' };
test('checkpoints: numbers, "about" text and date ranges are read; the current and next one are found', () => {
  assert.deepEqual(checkpoints(CP)[0], { date: '2026-12-07', kg: 99.3, approx: true });
  assert.deepEqual(checkpoints(CP)[1], { date: '2026-12-14', kg: 98.5, approx: false });
  assert.equal(checkpoints(CP).at(-1).date, '2027-01-25');
  const a = checkpointFor(CP, '2026-12-16');
  assert.deepEqual([a.current.date, a.current.kg, a.next.date], ['2026-12-14', 98.5, '2026-12-21']);
  const b = checkpointFor(CP, '2026-12-01');
  assert.equal(b.current, null); assert.equal(b.next.date, '2026-12-07');
  const c = checkpointFor(CP, '2027-02-10');
  assert.equal(c.current.kg, 94); assert.equal(c.next, null);
  assert.deepEqual(checkpoints(null), []);
});
