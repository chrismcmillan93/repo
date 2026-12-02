// Does the day's Garmin running match the planned run? Pure (no network, no DOM), so it can be tested on its own (tests/runmatch.test.mjs).
// The Garmin sync (supabase/functions/garmin-sync) ticks the run session by the same rule, so what this says always agrees with what got ticked:
// on a planned run (or race) day, the day's runs (5+ minutes each) must add up to at least 85% of the planned distance. More is fine.
// Days with no planned distance (an optional "run or walk/hike") count with any 20-minute run, walk or hike. Anything shorter, or a run on a day
// that isn't a run day, is not ticked and is shown as actual against planned instead.
export const RUN_MATCH_MIN = 0.85;
export const MIN_RUN_S = 300;

const isRunType = (k) => /run/.test(k || '');
const isEasyType = (k) => /run|hik|walk/.test(k || '');

// planType: the planned session's type ('run' | 'race' | 'hike_or_run' | 'walk' | 'lift' | 'rest' | ... | null when nothing is planned);
// plannedKm: its distance in km (or null); acts: the day's Garmin activities [{ type_key, distance_m, duration_s }].
// -> null when there is nothing to say, else { state: 'matched' | 'short' | 'offplan', actualM, plannedKm, ratio, over }.
export function runCheck({ planType, plannedKm, acts }){
  const runs = (acts || []).filter((a) => isRunType(a.type_key) && Number(a.duration_s || 0) >= MIN_RUN_S);
  const actualM = runs.reduce((t, a) => t + (Number(a.distance_m) || 0), 0);
  if (planType === 'run' || planType === 'race') {
    if (!runs.length) return null;
    if (plannedKm == null || !(Number(plannedKm) > 0)) return { state: 'matched', actualM, plannedKm: null, ratio: null, over: false };
    const ratio = actualM / (Number(plannedKm) * 1000);
    return { state: ratio >= RUN_MATCH_MIN ? 'matched' : 'short', actualM, plannedKm: Number(plannedKm), ratio, over: ratio > 1.3 };
  }
  if (planType === 'hike_or_run' || planType === 'walk') {
    const easy = (acts || []).filter((a) => isEasyType(a.type_key) && Number(a.duration_s || 0) >= 1200);
    return easy.length ? { state: 'matched', actualM: easy.reduce((t, a) => t + (Number(a.distance_m) || 0), 0), plannedKm: plannedKm == null ? null : Number(plannedKm), ratio: null, over: false } : null;
  }
  // No run planned: a run (a lift day, a rest day, nothing planned) is flagged so it can be swapped in.
  return runs.length ? { state: 'offplan', actualM, plannedKm: null, ratio: null, over: false } : null;
}
