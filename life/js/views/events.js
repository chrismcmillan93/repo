// Trips, events, renewals, birthdays and races, with countdowns. Two tabs: Upcoming (everything ahead, add a race, log a
// result for a race that has happened) and Race results (finished races with their times, newest first).
// Races are `fitness.races`: your training plan's races (read-only) plus any you add (yours to delete). Booked is a per-race
// flag you set (`race_booked`); a result is free text (`race_results.finish_time_text`). See races.js for the rules.
import * as store from '../store.js';
import { esc, pill, wire, formData, empty, options } from '../ui.js';
import { todayStr, daysUntil, formatDateShort, parseLocalDate, toDateInputValue, toast } from '../fit/utils.js';
import { db } from '../fit/db.js';
import { cleanRace, cleanResult, raceState, resultText, MAX_NAME, MAX_DISTANCE, MAX_NOTE, MAX_TIME, MAX_RESULT_NOTE } from '../races.js';
import { rollDue } from '../money.js';
import { privateBlocked } from '../lock.js';
import { loadUfc, upcoming as ufcUpcoming, weeksAhead, cardGroups, mainEvent, ukDay, ukDate, ukTime } from '../ufc.js';

const KIND = { trip: 'Trip', event: 'Event', renewal: 'Renewal', birthday: 'Birthday', race: 'Race' };

function nextYearly(date, today){
  const d = parseLocalDate(date), t = parseLocalDate(today);
  let next = new Date(t.getFullYear(), d.getMonth(), d.getDate());
  if (toDateInputValue(next) < today) next = new Date(t.getFullYear() + 1, d.getMonth(), d.getDate());
  return toDateInputValue(next);
}

// Races, your booked flags and your results, each soft-failing so a problem with one never blanks the screen.
async function loadRaceData(){
  const uid = store.userId();
  const [races, booked, results] = await Promise.all([db.races.list('v2').catch(() => []), db.raceBooked.list(uid).catch(() => []), db.raceResults.list(uid).catch(() => [])]);
  return { races, bookedBy: Object.fromEntries(booked.map((b) => [b.race_id, b.booked])), resultBy: Object.fromEntries(results.map((r) => [r.race_id, r])) };
}

// Everything still ahead (or happening now), soonest first. A race that already has a result is no longer "coming up".
export async function loadCountdowns(raceData){
  const today = todayStr();
  // Yearly and one-off payments (MOT, car tax, passport) count down here as renewals: title and date only, never the amount.
  // Read alongside the events and races, not after them.
  const payments = privateBlocked() ? Promise.resolve([]) : store.moneyPayments.list((q) => q.eq('active', true)).catch(() => []);
  const [own, { races, bookedBy, resultBy }, payRows] = await Promise.all([store.events.list(), raceData || loadRaceData(), payments]);
  const pays = payRows.filter((p) => p.cadence === 'yearly' || p.cadence === 'one_off');
  const rows = own.map((e) => {
    const date = e.repeats_yearly ? nextYearly(e.start_date, today) : e.start_date;
    return { id: e.id, own: true, title: e.title, kind: e.kind, date, end: e.repeats_yearly ? null : e.end_date, note: e.note, yearly: e.repeats_yearly };
  }).concat(pays.map((p) => ({ id: p.id, own: false, title: p.title, kind: 'renewal', date: rollDue(p.next_due, p.cadence, today), end: null, note: 'Payment' }))).concat(races.filter((r) => !resultBy[r.id]).map((r) => ({ id: r.id, own: false, mine: !!r.user_id, title: r.name, kind: 'race', date: r.race_date, end: null, note: r.distance_label || r.role || '', booked: raceState(r, bookedBy, resultBy, today).booked })));
  return rows.filter((e) => (e.end || e.date) >= today).map((e) => ({ ...e, days: daysUntil(e.date) })).sort((a, b) => (a.date < b.date ? -1 : 1));
}

export function countdownRow(e, tools = ''){
  const now = e.days <= 0;
  const range = e.end && e.end !== e.date ? `${formatDateShort(e.date)} to ${formatDateShort(e.end)}` : formatDateShort(e.date);
  const booked = e.kind === 'race' ? pill(e.booked ? 'Booked' : 'Planned', e.booked ? 'good' : '') : '';
  return `<div class="row"><span class="rt"><span class="rtitle">${esc(e.title)}</span><span class="rmeta">${pill(KIND[e.kind] || e.kind, e.kind === 'trip' ? 'goal' : '')}${booked}<span>${range}</span>${e.yearly ? '<span>every year</span>' : ''}${e.note ? `<span>${esc(e.note)}</span>` : ''}</span></span>
    <span class="right count ${e.days <= 14 && !now ? 'soon' : ''}">${now ? (e.end && e.end > todayStr() ? '<b>On now</b>' : '<b>Today</b>') : `<b>${e.days}</b> day${e.days === 1 ? '' : 's'}`}</span>${tools}</div>`;
}

export async function render(root, params){
  const tab = params[0] === 'results' ? 'results' : params[0] === 'ufc' ? 'ufc' : 'upcoming';
  const today = todayStr();
  let rows = [], race = { races: [], bookedBy: {}, resultBy: {} }, editing = null, ufc = null; // ufc: null while loading, { events, at } or { error }

  // The result form: a plain text box (any keyboard), and an optional note. `r` is an existing result to edit, or null.
  const resultForm = (rc, r) => `<form class="add wrapf" data-act="resultsave" data-id="${rc.id}">
      <label class="lab" style="flex:1 1 200px">Result time<input class="field" type="text" inputmode="text" autocomplete="off" autocapitalize="off" spellcheck="false" name="time" required maxlength="${MAX_TIME}" placeholder="e.g. 52:14 or 1h 52m" value="${esc(resultText(r))}"></label>
      <label class="lab" style="flex:2 1 220px">Notes (optional)<input class="field" type="text" name="notes" maxlength="${MAX_RESULT_NOTE}" placeholder="Position, conditions, how it felt" value="${esc((r && r.notes) || '')}"></label>
      <button class="btn pri">Save result</button>${r ? '<button type="button" class="btn" data-act="resultcancel">Cancel</button>' : ''}</form>`;

  const tabs = () => `<div class="seg sm"><a class="${tab === 'upcoming' ? 'on' : ''}" href="#/events">Upcoming</a><a class="${tab === 'results' ? 'on' : ''}" href="#/events/results">Race results (${Object.keys(race.resultBy).length})</a><a class="${tab === 'ufc' ? 'on' : ''}" href="#/events/ufc">UFC</a></div>`;

  const upcoming = () => {
    const raceTools = (e) => `<button class="btn sm ${e.booked ? '' : 'ghost'}" data-act="booked" data-id="${e.id}" data-v="${e.booked ? '0' : '1'}" aria-pressed="${e.booked}" title="${e.booked ? 'Tap to mark as only planned' : 'Tap to mark as booked'}">${e.booked ? 'Booked ✓' : 'Mark booked'}</button>${e.mine ? `<button class="btn sm ghost" data-act="delrace" data-id="${e.id}" aria-label="Delete this race">×</button>` : ''}`;
    const tools = (e) => (e.kind === 'race' ? raceTools(e) : e.own ? `<button class="btn sm ghost" data-act="del" data-id="${e.id}" aria-label="Delete">×</button>` : '');
    // Races that have happened (or are today) and have no result yet: log it here and it moves to Race results.
    const toLog = race.races.filter((r) => raceState(r, race.bookedBy, race.resultBy, today).needsResult).sort((a, b) => (a.race_date < b.race_date ? 1 : -1));
    const logPanel = toLog.length ? `<section class="panel"><h2>Races to log <small>Add the result and it moves to Race results</small></h2>${toLog.map((r) => `<div class="stack"><div class="row"><span class="rt"><span class="rtitle">${esc(r.name)}</span><span class="rmeta"><span>${formatDateShort(r.race_date)}</span>${r.distance_label ? `<span>${esc(r.distance_label)}</span>` : ''}</span></span></div>${resultForm(r, null)}</div>`).join('')}</section>` : '';
    const sec = (title, kinds, hint) => { const list = rows.filter((e) => kinds.includes(e.kind) && !(e.kind === 'race' && e.date <= today));
      return `<section class="panel"><h2>${title}</h2>${list.length ? list.map((e) => countdownRow(e, tools(e))).join('') : empty(hint)}</section>`; };
    return `${logPanel}<section class="panel"><h2>Add a race</h2>
      <form class="add wrapf" data-act="addrace"><input class="field" style="flex:1 1 100%" name="name" placeholder="e.g. Manchester 10k" required maxlength="${MAX_NAME}" aria-label="Race name">
        <label class="lab">Date<input class="field" type="date" name="date" required></label>
        <input class="field" style="flex:1 1 160px" name="distance" placeholder="Distance, e.g. 10K or Half" maxlength="${MAX_DISTANCE}" aria-label="Distance">
        <select class="field" name="booked" aria-label="Planned or booked">${options([['0', 'Planned'], ['1', 'Booked']])}</select>
        <input class="field" style="flex:1 1 160px" name="note" placeholder="Note (optional)" maxlength="${MAX_NOTE}" aria-label="Note"><button class="btn pri">Add race</button></form>
      <p class="hint">Planned means you mean to enter; Booked means you have a place. Your training plan's races are listed below and you can mark those booked too. A race you add yourself can be deleted.</p></section>
      <section class="panel"><h2>Add a trip, event, renewal or birthday</h2>
      <form class="add wrapf" data-act="add"><input class="field" name="title" placeholder="e.g. USA trip" required aria-label="Title">
        <select class="field" name="kind" aria-label="Type">${options([['trip', 'Trip'], ['event', 'Event'], ['renewal', 'Renewal'], ['birthday', 'Birthday']])}</select>
        <label class="lab">Date<input class="field" type="date" name="start_date" required></label><label class="lab">Ends (optional)<input class="field" type="date" name="end_date"></label>
        <input class="field" name="note" placeholder="Note (optional)" aria-label="Note"><button class="btn pri">Add</button></form>
      <p class="hint">Birthdays repeat every year.</p></section>
      <div class="cols"><div class="stack">${sec('Trips, events and races', ['trip', 'event', 'race'], 'Nothing ahead yet.')}</div>
      <div class="stack">${sec('Renewals', ['renewal'], 'Add things like car insurance, MOT or passport expiry.')}${sec('Birthdays', ['birthday'], 'No birthdays added.')}</div></div>`;
  };

  const results = () => {
    const done = race.races.filter((r) => race.resultBy[r.id]).sort((a, b) => (a.race_date < b.race_date ? 1 : -1));
    const row = (r) => { const res = race.resultBy[r.id];
      return `<div class="stack"><div class="row"><span class="rt"><span class="rtitle">${esc(r.name)}</span><span class="rmeta"><span>${formatDateShort(r.race_date)}</span>${r.distance_label ? `<span>${esc(r.distance_label)}</span>` : ''}</span>${res.notes ? `<span class="hint">${esc(res.notes)}</span>` : ''}</span>
        <span class="right"><b class="big">${esc(resultText(res))}</b></span>
        <button class="btn sm ghost" data-act="resultedit" data-id="${r.id}">Edit</button><button class="btn sm ghost" data-act="resultdel" data-id="${r.id}" aria-label="Remove this result">×</button></div>${editing === r.id ? resultForm(r, res) : ''}</div>`; };
    return `<section class="panel"><h2>Race results <small>${done.length} race${done.length === 1 ? '' : 's'} completed</small></h2>
      ${done.length ? done.map(row).join('') : empty('No results yet. When a race is over it appears under Upcoming with a box for your time; save it and it moves here.')}
      <p class="hint">Times are kept exactly as you type them. Removing a result sends the race back to "Races to log".</p></section>`;
  };

  // UFC: the next 8 weeks (Monday to Sunday), each event with its full card. Times are UK time.
  const bout = (b, main) => `<div class="row"><span class="rt"><span class="rtitle">${main ? '<b>' : ''}${esc(b.a)} <span class="hint">vs</span> ${esc(b.b)}${main ? '</b>' : ''}</span><span class="rmeta"><span>${esc(b.weight)}</span>${b.aRec || b.bRec ? `<span>${esc(b.aRec || '?')} v ${esc(b.bRec || '?')}</span>` : ''}</span></span></div>`;
  const ufcEvent = (e) => { const main = mainEvent(e), groups = cardGroups(e);
    return `<div class="stack"><div class="row"><span class="rt"><span class="rtitle">${esc(e.name)}</span><span class="rmeta"><span>${ukDay(e.date)}</span><span>${groups.slice().reverse().map((g) => `${g.label === 'Fight card' ? 'Starts' : g.label} ${ukTime(g.time)}${ukDate(g.time) !== ukDate(e.date) ? ` (${ukDay(g.time)})` : ''}`).join(' · ')}</span>${e.place ? `<span>${esc(e.place)}</span>` : ''}</span></span></div>
      ${main ? `<p class="hint">Main event: <b>${esc(main.a)} v ${esc(main.b)}</b> (${esc(main.weight)})</p>` : ''}
      <details class="drop" data-k="ufc-${esc(e.id)}"><summary>Full card (${e.bouts.length} bout${e.bouts.length === 1 ? '' : 's'})</summary>${groups.map((g) => `<p class="sub">${g.label} · ${ukTime(g.time)}${ukDate(g.time) !== ukDate(e.date) ? ` ${ukDay(g.time)}` : ''}</p>${g.bouts.map((b) => bout(b, g === groups[0] && b === g.bouts[0])).join('')}`).join('')}</details></div>`; };
  const ufcView = () => {
    if (!ufc) return `<section class="panel"><p class="hint">Loading the UFC schedule…</p></section>`;
    if (ufc.error) return `<section class="panel"><h2>UFC</h2><p class="hint">Couldn't load the schedule (${esc(ufc.error)}). It needs a connection the first time.</p><div class="btns"><button class="btn" data-act="ufcreload">Try again</button></div></section>`;
    const weeks = weeksAhead(ufcUpcoming(ufc.events, today), today, 8);
    const dm = (d) => formatDateShort(d).replace(/^\w{3} /, '');
    const wlabel = (w, i) => (i === 0 ? 'This week' : i === 1 ? 'Next week' : `Week of ${dm(w.start)}`);
    return `<section class="panel"><h2>UFC schedule <small>Next 8 weeks, UK time</small></h2>${ufc.at ? '<p class="hint">Offline: showing the schedule saved earlier.</p>' : ''}
      ${weeks.map((w, i) => `<p class="sub">${wlabel(w, i)}${i < 2 ? ` <span class="hint">${dm(w.start)} to ${dm(w.end)}</span>` : ''}</p>${w.events.length ? w.events.map(ufcEvent).join('') : '<p class="hint">No UFC event.</p>'}`).join('')}
      <p class="hint">From ESPN's public schedule. Cards can change before fight night.</p></section>`;
  };
  const loadUfcData = async () => { try { ufc = await loadUfc(today, 8); } catch (err) { ufc = { error: err.message || 'no connection' }; } draw(); };

  const draw = () => {
    const open = new Set(Array.from(root.querySelectorAll('details[open]')).map((d) => d.dataset.k));
    root.innerHTML = `<section class="panel">${tabs()}</section>${tab === 'results' ? results() : tab === 'ufc' ? ufcView() : upcoming()}`;
    root.querySelectorAll('details').forEach((d) => { if (open.has(d.dataset.k)) d.open = true; });
  };
  const refresh = async () => { race = await loadRaceData(); rows = await loadCountdowns(race); draw(); };

  wire(root, {
    async ufcreload(){ ufc = null; draw(); await loadUfcData(); },
    async add(f){
      const v = formData(f);
      await store.events.add({ title: v.title.trim(), kind: v.kind, start_date: v.start_date, end_date: v.end_date || null, note: v.note.trim(), repeats_yearly: v.kind === 'birthday' });
      await refresh();
    },
    async del(n){ await store.events.del(n.dataset.id); await refresh(); },
    async addrace(f){
      const v = formData(f), row = cleanRace(v);
      if (!row) { toast('Give the race a name and a date.'); return; }
      const created = await db.races.create(store.userId(), row);
      if (v.booked === '1') await db.raceBooked.set(store.userId(), created.id, true);
      toast(v.booked === '1' ? 'Race added as booked.' : 'Race added as planned.');
      await refresh();
    },
    async delrace(n){ await db.races.remove(store.userId(), n.dataset.id); toast('Race deleted'); await refresh(); },
    async booked(n){ await db.raceBooked.set(store.userId(), n.dataset.id, n.dataset.v === '1'); await refresh(); },
    async resultsave(f){
      const row = cleanResult(formData(f));
      if (!row) { toast('Type your time first.'); return; }
      await db.raceResults.upsert(store.userId(), f.dataset.id, row);
      toast(editing ? 'Result updated.' : 'Result saved. It is now under Race results.');
      editing = null;
      await refresh();
    },
    resultedit(n){ editing = n.dataset.id; draw(); },
    resultcancel(){ editing = null; draw(); },
    async resultdel(n){ await db.raceResults.remove(store.userId(), n.dataset.id); toast('Result removed. The race is back under Races to log.'); editing = null; await refresh(); }
  });
  await refresh();
  if (tab === 'ufc') await loadUfcData();
}
