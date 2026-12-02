import test from 'node:test';
import assert from 'node:assert/strict';
import { runCheck, RUN_MATCH_MIN } from '../js/runmatch.js';

const run = (m, s = 1800, type = 'running') => ({ type_key: type, distance_m: m, duration_s: s });
test('a run that covers the plan (85% or more) matches, and more is fine', () => {
  assert.equal(RUN_MATCH_MIN, 0.85);
  assert.equal(runCheck({ planType: 'run', plannedKm: 4.8, acts: [run(5150)] }).state, 'matched');   // 3.2 mi for 3 mi
  assert.equal(runCheck({ planType: 'run', plannedKm: 4.8, acts: [run(4100)] }).state, 'matched');   // 85.4%
  const big = runCheck({ planType: 'run', plannedKm: 4.8, acts: [run(8000)] });
  assert.deepEqual([big.state, big.over], ['matched', true]);
});
test('a short run is flagged with actual against planned', () => {
  const r = runCheck({ planType: 'run', plannedKm: 4.8, acts: [run(2500)] });
  assert.equal(r.state, 'short'); assert.equal(Math.round(r.ratio * 100), 52); assert.equal(r.actualM, 2500);
});
test('two runs in a day add up (a warm-up and the run); very short ones and non-runs do not count', () => {
  assert.equal(runCheck({ planType: 'run', plannedKm: 4.8, acts: [run(1000, 600), run(3500)] }).state, 'matched');
  assert.equal(runCheck({ planType: 'run', plannedKm: 4.8, acts: [run(5000, 200)] }), null);        // under 5 minutes
  assert.equal(runCheck({ planType: 'run', plannedKm: 4.8, acts: [run(5000, 2000, 'walking')] }), null);
  assert.equal(runCheck({ planType: 'run', plannedKm: null, acts: [run(3000)] }).state, 'matched'); // no distance to compare with
});
test('a run on a day with no run planned is off plan', () => {
  assert.equal(runCheck({ planType: 'lift', plannedKm: null, acts: [run(5000)] }).state, 'offplan');
  assert.equal(runCheck({ planType: null, plannedKm: null, acts: [run(5000)] }).state, 'offplan');
  assert.equal(runCheck({ planType: 'lift', plannedKm: null, acts: [run(5000, 100)] }), null);
});
test('an optional run or walk day counts with any 20 minutes of running, walking or hiking', () => {
  assert.equal(runCheck({ planType: 'hike_or_run', plannedKm: 4, acts: [run(2500, 1800, 'walking')] }).state, 'matched');
  assert.equal(runCheck({ planType: 'hike_or_run', plannedKm: 4, acts: [run(1000, 600, 'walking')] }), null);
});
