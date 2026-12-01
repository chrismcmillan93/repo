// Workout history: Hevy workouts and Garmin activities as one list, with totals for a period. Pure (no network, no DOM), so it
// can be tested on its own (tests/history.test.mjs). A lift recorded in both (Hevy for the sets, the watch for heart rate and
// time) shows once, from both sources. Hevy is device data and is never floored to the fresh start, same as Garmin.
const TZ = 'Europe/London';
const dateFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
const timeFmt = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false });
export const londonDate = (iso) => dateFmt.format(new Date(iso));
const minutesOfDay = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };

export const addDays = (s, n) => { const d = new Date(`${s}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const mondayOf = (s) => addDays(s, -((new Date(`${s}T12:00:00Z`).getUTCDay() + 6) % 7));

export function kindOf(typeKey){
  const k = String(typeKey || '');
  return /strength/.test(k) ? 'lift' : /run/.test(k) ? 'run' : /hik/.test(k) ? 'hike' : /walk/.test(k) ? 'walk' : 'other';
}

// The `days` days ending on `end` (shifted back `offset` whole periods), and the same length before it.
export function periodBounds(today, days, offset = 0){
  const to = addDays(today, -days * offset), from = addDays(to, -(days - 1));
  return { from, to, prevFrom: addDays(from, -days), prevTo: addDays(from, -1) };
}

// hevy: [{ hevy_id, title, start_time, end_time }], sets: [{ hevy_workout_id, exercise_index, exercise_title, set_type, weight_kg, reps }],
// garmin: [{ activity_id, name, type_key, local_date, start_local, distance_m, duration_s, moving_s, elevation_gain_m, avg_hr, max_hr, calories, training_load, te_label }]
// -> items, newest first: { id, date, kind, title, typeKey, sources: ['hevy'|'garmin'], durationS, distanceM, elevM, avgHr, maxHr, load, sets, volumeKg, exercises, garmin }
export function buildItems({ hevy = [], sets = [], garmin = [] }){
  const bySet = new Map();
  sets.forEach((s) => { const k = s.hevy_workout_id; bySet.set(k, [...(bySet.get(k) || []), s]); });
  const hevyItems = hevy.map((w) => {
    const mine = (bySet.get(w.hevy_id) || []).filter((s) => s.set_type !== 'warmup');
    const ex = new Map();
    mine.forEach((s) => { const k = `${s.exercise_index}|${s.exercise_title}`; ex.set(k, { title: s.exercise_title, sets: [...((ex.get(k) || {}).sets || []), { w: s.weight_kg == null ? null : Number(s.weight_kg), r: s.reps }] }); });
    const volumeKg = mine.reduce((t, s) => t + (Number(s.weight_kg) || 0) * (Number(s.reps) || 0), 0);
    const dur = w.end_time ? Math.max(0, (Date.parse(w.end_time) - Date.parse(w.start_time)) / 1000) : null;
    return { id: `h:${w.hevy_id}`, date: londonDate(w.start_time), minute: minutesOfDay(timeFmt.format(new Date(w.start_time))), kind: 'lift', title: w.title || 'Workout', typeKey: 'strength_training', sources: ['hevy'],
      durationS: dur, distanceM: null, elevM: null, avgHr: null, maxHr: null, load: null, sets: mine.length, volumeKg: Math.round(volumeKg), exercises: [...ex.values()], garmin: null };
  });
  const gItems = garmin.map((a) => ({ id: `g:${a.activity_id}`, date: a.local_date, minute: minutesOfDay(String(a.start_local).slice(11, 16)), kind: kindOf(a.type_key), title: a.name || '', typeKey: a.type_key, sources: ['garmin'],
    durationS: Number(a.duration_s) || null, distanceM: Number(a.distance_m) >= 200 ? Number(a.distance_m) : null, elevM: Number(a.elevation_gain_m) >= 5 ? Number(a.elevation_gain_m) : null,
    avgHr: a.avg_hr || null, maxHr: a.max_hr || null, load: a.training_load ? Math.round(a.training_load) : null, sets: 0, volumeKg: 0, exercises: [], garmin: a }));

  // One lift in both sources: pair each day's Hevy lifts with its Garmin strength sessions, closest start times first.
  const used = new Set(), merged = [];
  const days = new Set(hevyItems.map((h) => h.date));
  days.forEach((date) => {
    const hs = hevyItems.filter((h) => h.date === date), gs = gItems.filter((g) => g.date === date && g.kind === 'lift');
    const pairs = [];
    hs.forEach((h) => gs.forEach((g) => pairs.push([Math.abs(h.minute - g.minute), h, g])));
    pairs.sort((a, b) => a[0] - b[0]).forEach(([, h, g]) => {
      if (used.has(h.id) || used.has(g.id)) return;
      used.add(h.id); used.add(g.id);
      merged.push({ ...h, id: `${h.id}+${g.id}`, sources: ['hevy', 'garmin'], durationS: g.durationS || h.durationS, avgHr: g.avgHr, maxHr: g.maxHr, load: g.load, garmin: g.garmin });
    });
  });
  const all = [...merged, ...hevyItems.filter((h) => !used.has(h.id)), ...gItems.filter((g) => !used.has(g.id))];
  return all.sort((a, b) => b.date.localeCompare(a.date) || b.minute - a.minute);
}

export const inRange = (items, from, to) => items.filter((i) => i.date >= from && i.date <= to);

// Totals for a list of items.
export function summarise(items){
  const lifts = items.filter((i) => i.kind === 'lift'), runs = items.filter((i) => i.kind === 'run'), trails = items.filter((i) => i.kind === 'walk' || i.kind === 'hike');
  const sum = (list, k) => list.reduce((t, i) => t + (Number(i[k]) || 0), 0);
  return {
    sessions: items.length, timeS: sum(items, 'durationS'),
    lifts: lifts.length, sets: sum(lifts, 'sets'), volumeKg: sum(lifts, 'volumeKg'),
    runs: runs.length, runM: sum(runs, 'distanceM'), runTimeS: sum(runs, 'durationS'),
    trails: trails.length, trailM: sum(trails, 'distanceM'),
    climbM: sum(items.filter((i) => i.kind !== 'lift'), 'elevM'),
    days: new Set(items.map((i) => i.date)).size
  };
}

// Monday-to-Sunday weeks across [from, to], oldest first: how much each held. Weeks are cut to the period at the ends.
export function weekly(items, from, to){
  const out = [];
  for (let ws = mondayOf(from); ws <= to; ws = addDays(ws, 7)) {
    const mine = inRange(items, ws < from ? from : ws, addDays(ws, 6) > to ? to : addDays(ws, 6));
    const s = summarise(mine);
    out.push({ start: ws, sessions: s.sessions, timeS: s.timeS, lifts: s.lifts, runM: s.runM, trailM: s.trailM });
  }
  return out;
}

// A change against the period before, as "+3" / "-1" / "same", or '' when there was nothing to compare with.
export function changeText(now, before, unit = ''){
  if (!before) return '';
  const d = Math.round((now - before) * 10) / 10;
  return d === 0 ? 'same as before' : `${d > 0 ? '+' : ''}${d}${unit} vs before`;
}
