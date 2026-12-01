import test from 'node:test';
import assert from 'node:assert/strict';
import { buildItems, summarise, weekly, periodBounds, kindOf, changeText, inRange, mondayOf } from '../js/history.js';

const hevy = [
  { hevy_id: 'a', title: 'Full Body #1', start_time: '2026-11-30T06:33:48Z', end_time: '2026-11-30T07:40:48Z' },
  { hevy_id: 'b', title: 'Afternoon workout', start_time: '2026-11-28T12:54:12Z', end_time: '2026-11-28T13:30:00Z' }
];
const sets = [
  { hevy_workout_id: 'a', exercise_index: 0, exercise_title: 'Bench Press', set_type: 'warmup', weight_kg: 20, reps: 10 },
  { hevy_workout_id: 'a', exercise_index: 0, exercise_title: 'Bench Press', set_type: 'normal', weight_kg: 80, reps: 8 },
  { hevy_workout_id: 'a', exercise_index: 0, exercise_title: 'Bench Press', set_type: 'normal', weight_kg: 80, reps: 6 },
  { hevy_workout_id: 'b', exercise_index: 0, exercise_title: 'Curl', set_type: 'normal', weight_kg: 20, reps: 10 }
];
const garmin = [
  { activity_id: 1, name: 'Strength', type_key: 'strength_training', local_date: '2026-11-30', start_local: '2026-11-30 06:33:52', duration_s: 4020, avg_hr: 124, max_hr: 160 },
  { activity_id: 2, name: 'Morning run', type_key: 'running', local_date: '2026-11-29', start_local: '2026-11-29 08:00:00', duration_s: 3000, distance_m: 8000, elevation_gain_m: 90, avg_hr: 150 },
  { activity_id: 3, name: 'Walk', type_key: 'walking', local_date: '2026-11-29', start_local: '2026-11-29 17:00:00', duration_s: 1800, distance_m: 2500 },
  { activity_id: 4, name: 'Strength', type_key: 'strength_training', local_date: '2026-11-21', start_local: '2026-11-21 08:12:54', duration_s: 2100 } // Garmin only
];

test('kindOf', () => {
  assert.deepEqual(['strength_training', 'treadmill_running', 'hiking', 'walking', 'stair_climbing'].map(kindOf), ['lift', 'run', 'hike', 'walk', 'other']);
});
test('a lift in both sources shows once, with Hevy sets and Garmin time and heart rate', () => {
  const items = buildItems({ hevy, sets, garmin });
  const lift = items.find((i) => i.title === 'Full Body #1');
  assert.deepEqual(lift.sources, ['hevy', 'garmin']);
  assert.equal(lift.durationS, 4020); // the watch's time wins
  assert.equal(lift.avgHr, 124);
  assert.equal(lift.sets, 2); // the warm-up set is not counted
  assert.equal(lift.volumeKg, 80 * 8 + 80 * 6);
  assert.equal(items.filter((i) => i.date === '2026-11-30').length, 1);
  assert.equal(items.length, 5); // 2 Hevy + 4 Garmin, one pair merged
});
test('unmatched items stay single-source; newest first', () => {
  const items = buildItems({ hevy, sets, garmin });
  assert.deepEqual(items.map((i) => i.date), ['2026-11-30', '2026-11-29', '2026-11-29', '2026-11-28', '2026-11-21']);
  assert.deepEqual(items.find((i) => i.title === 'Afternoon workout').sources, ['hevy']);
  assert.deepEqual(items.find((i) => i.date === '2026-11-21').sources, ['garmin']);
  assert.equal(items.find((i) => i.title === 'Morning run').distanceM, 8000);
});
test('summarise and weekly', () => {
  const items = buildItems({ hevy, sets, garmin });
  const s = summarise(items);
  assert.equal(s.sessions, 5);
  assert.equal(s.lifts, 3); // Full Body #1, Afternoon workout, the 21 Nov Garmin-only strength
  assert.equal(s.runs, 1); assert.equal(s.runM, 8000); assert.equal(s.trailM, 2500); assert.equal(s.climbM, 90);
  const w = weekly(items, '2026-11-16', '2026-11-30');
  assert.deepEqual(w.map((x) => x.start), ['2026-11-16', '2026-11-23', '2026-11-30']);
  assert.deepEqual(w.map((x) => x.sessions), [1, 3, 1]);
});
test('periodBounds steps back by whole periods', () => {
  assert.deepEqual(periodBounds('2026-12-14', 7, 0), { from: '2026-12-08', to: '2026-12-14', prevFrom: '2026-12-01', prevTo: '2026-12-07' });
  assert.equal(periodBounds('2026-12-14', 7, 1).to, '2026-12-07');
  assert.equal(periodBounds('2026-12-14', 30, 0).from, '2026-11-15');
  assert.equal(mondayOf('2026-12-06'), '2026-11-30');
  assert.equal(inRange(buildItems({ hevy, sets, garmin }), '2026-11-29', '2026-11-30').length, 3);
});
test('changeText', () => {
  assert.equal(changeText(5, 3), '+2 vs before'); assert.equal(changeText(2, 3), '-1 vs before');
  assert.equal(changeText(3, 3), 'same as before'); assert.equal(changeText(3, 0), '');
});
