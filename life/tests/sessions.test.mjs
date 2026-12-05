import test from 'node:test';
import assert from 'node:assert/strict';
import { trainingCounts, stairTypeOk, stairMatch, slotOfTick, STAIR_TICK } from '../js/sessions.js';

const day = (date, type, extra = {}) => ({ date, type, optional: false, ...extra });
const tick = (date, id, on = true) => ({ log_date: date, item_id: id, is_checked: on });

// Week 4 (21-27 Dec) as the plan now has it: Wednesday holds the lift and the stair session.
const week4 = [
  day('2026-12-21', 'lift'), day('2026-12-22', 'run'),
  day('2026-12-23', 'lift'), day('2026-12-23', 'stair', { optional: true, duration_min: 15 }),
  day('2026-12-24', 'run'), day('2026-12-25', 'lift'), day('2026-12-26', 'run'),
  day('2026-12-27', 'walk', { optional: true })
];

test('a stair session is its own planned slot, counted even though it is optional', () => {
  const c = trainingCounts(week4, []);
  assert.equal(c.planned, 7);           // 6 main sessions + stairs (was 6 when stairs were a finisher)
  assert.equal(c.target, 7);
  assert.equal(c.done, 0);
});

test('lift and stairs on the same Wednesday are ticked and counted separately', () => {
  const lift = trainingCounts(week4, [tick('2026-12-23', 'session:lift')]);
  assert.equal(lift.done, 1);
  const both = trainingCounts(week4, [tick('2026-12-23', 'session:lift'), tick('2026-12-23', STAIR_TICK)]);
  assert.equal(both.done, 2);
  assert.deepEqual([...both.trainedDates], ['2026-12-23']);
});

test('main ticks still count once per date; rest and unticked never count', () => {
  const c = trainingCounts(week4, [
    tick('2026-12-22', 'session:run'), tick('2026-12-22', 'session:lift'),
    tick('2026-12-27', 'session:rest'), tick('2026-12-21', 'session:lift', false)
  ]);
  assert.equal(c.done, 1);
  assert.equal(c.target, 7);
});

test('a pick or a session on an unplanned day adds to the target, as before', () => {
  const c = trainingCounts(week4, [tick('2026-12-27', 'pick:cardio'), tick('2026-12-27', 'session:run')]);
  assert.equal(c.target, 8);
  assert.equal(c.done, 1);
  assert.equal(slotOfTick('session:run'), 'main');
  assert.equal(slotOfTick(STAIR_TICK), 'stair');
});

test('stair activities: stepper, indoor cardio, elliptical; walking only for the hotel variant; never strength', () => {
  assert.equal(stairTypeOk('stair_climbing'), true);
  assert.equal(stairTypeOk('indoor_cardio'), true);
  assert.equal(stairTypeOk('elliptical'), true);
  assert.equal(stairTypeOk('strength_training'), false);
  assert.equal(stairTypeOk('walking'), false);
  assert.equal(stairTypeOk('walking', 'hotel'), true);
  assert.equal(stairTypeOk('running'), false);
  assert.equal(stairTypeOk(null), false);
});

test('a stair activity matches when it lasts 60% of the planned minutes', () => {
  const a = (type, min) => ({ type_key: type, duration_s: min * 60 });
  assert.equal(stairMatch([a('stair_climbing', 9)], { duration_min: 15 }).duration_s, 540);
  assert.equal(stairMatch([a('stair_climbing', 8)], { duration_min: 15 }), null);
  assert.equal(stairMatch([a('strength_training', 60)], { duration_min: 15 }), null);
  assert.equal(stairMatch([a('indoor_cardio', 12), a('stair_climbing', 20)], { duration_min: 20 }).type_key, 'stair_climbing');
  assert.equal(stairMatch([a('walking', 20)], { duration_min: 20, venue_hint: 'hotel' }).type_key, 'walking');
  assert.equal(stairMatch([a('stair_climbing', 6)], {}).type_key, 'stair_climbing'); // no duration: 5 min floor
});
