// Today: nudges, top three, everything due, habits, training and food, the
// week so far, what's coming up, and the evening close.
import * as store from '../store.js';
import { esc, bar, pill, wire, formData, empty } from '../ui.js';
import { todayStr, addDays, startOfWeek, isoDow, toast, formatDateShort } from '../fit/utils.js';
import { goalPct, goalExpected, goalState, daysBetween, setTaskDone, carryOver, keptPct, weekCommitments, paceInfo, quietDays } from '../lib.js';
import { activeBreak } from '../away.js';
import { syncFit } from '../fit/feed.js';
import { mountDay } from '../fit/day.js';
import { db as fitDb } from '../fit/db.js';
import { garmin, loadRecovery, recoveryHtml, syncSummary, syncError, garminPrefs } from '../fit/garmin.js';
import { taskRow, towardsSelect, towardsFields, commitRow, commitActs } from './shared.js';
import { loadCountdowns, countdownRow } from './events.js';
import { dueReviews, periodLabel } from './review.js';
import { streakInfo } from '../streaks.js';
import { privateBlocked } from '../lock.js';
import { loadTrips } from '../trip.js';
import { niggleNudges } from '../niggle.js';
import { loadSpike } from '../loadspike.js';
import { picsStatus } from '../progressPics.js';
import { loadMoneySummary, moneyNudges } from './money.js';
import { LIFE_START } from '../start.js';
import { nowOn, stageLabel } from '../books.js';
import { prepNudge } from './mealprep.js';
import { renderPastDay } from './pastday.js';
import { loadNutrition, effectiveWeight, cutStatus } from '../fit/nutrition.js';
import { raceCountdown, countdownText } from '../training.js';

export async function render(root, params = []){
  // #/today/<date>: a past day to catch up on (pastday.js)
  if (/^\d{4}-\d\d-\d\d$/.test(params[0] || '')) return renderPastDay(root, params[0]);
  const today = todayStr();
  const weekStart = startOfWeek(today);
  let d = {};
  let ready = false; // set once the first full read is drawn; until then a refresh only reads
  let closing = false;

  // Everything Today shows is read side by side: one wait, not the old chain of fifteen-odd requests one after
  // another. Split in two so a tick or an add re-reads only what it can change (core), not the whole screen.
  const safe = (p, fallback) => Promise.resolve().then(() => p).catch(() => fallback);
  async function loadCore(){
    const [goals, tasks, habits, checks, closed, commits, steps] = await Promise.all([
      store.goals.list((q) => q.eq('status', 'active').order('created_at')),
      store.tasks.list((q) => q.or(`status.eq.open,and(status.eq.done,done_on.eq.${today})`).order('created_at')),
      store.habits.list((q) => q.eq('archived', false).order('sort_order').order('created_at')),
      store.habitChecks.listSince(addDays(today, -90)),
      store.journal.list((q) => q.eq('entry_date', today).eq('kind', 'close')),
      weekCommitments(weekStart),
      store.steps.list()
    ]);
    await carryOver(tasks);
    Object.assign(d, { goals, tasks, habits, checks, closed: closed.length > 0, commits, steps, byId: Object.fromEntries(goals.map((g) => [g.id, g])) });
  }
  // The rest: read once when Today opens. None of it can block Today.
  async function loadExtras(){
    // Giving up: only the ones set to show here, under the name you chose. Locked: the panel stays empty and nothing is fetched.
    const quitsP = privateBlocked() ? Promise.resolve([]) : safe((async () => {
      const mine = await store.quits.list((q) => q.eq('archived', false).eq('show_today', true).order('created_at'));
      const slips = mine.length ? await store.quitSlips.list() : [];
      return mine.map((q) => ({ id: q.id, label: q.alias || q.name, days: streakInfo(q, slips.filter((s) => s.quit_id === q.id), today).current, upcoming: streakInfo(q, [], today).upcoming || 0 }));
    })(), []);
    // The cut phase ends when the weekly average reaches its target: a nudge (it is switched off by date or by hand, never silently).
    const cutP = safe((async () => {
      const [nut, w] = await Promise.all([loadNutrition(), effectiveWeight(store.userId(), today)]);
      if (!nut || !nut.cut) return null;
      const st = cutStatus(nut, today, w.weight);
      return st.state === 'reached' ? st : null;
    })(), null);
    const [coming, reviewsDue, cfg, quits, niggles, moodRows, acts, pics, money, books, prep, cutDone] = await Promise.all([
      safe(loadCountdowns(), []),
      safe(dueReviews(), []),
      safe(store.settings.get(), {}),
      quitsP,
      safe(store.niggles.list((q) => q.is('resolved_on', null)), []),
      // Today's one-tap mood and energy, and the running-load check (7 days against your recent weeks).
      safe(store.moods.list((q) => q.eq('mood_date', today)), []),
      safe(garmin.activities(addDays(today, -34), today), null),
      safe(store.progressPics.list(), []),
      // Money (private): only fetched while the app lock is open.
      privateBlocked() ? null : safe(loadMoneySummary(), null),
      safe(store.books.list((q) => q.eq('status', 'reading').order('created_at')), []),
      safe(prepNudge(today), null),
      cutP
    ]);
    if (cfg && !cfg.backup_started && !cfg.last_backup) { cfg.backup_started = today; store.settings.save({ ...cfg }).catch(() => {}); }
    let spike = null;
    try { spike = acts ? loadSpike(acts, today) : null; } catch (_) { spike = null; }
    Object.assign(d, { cutDone, prep, books: nowOn(books), money, pics, mood: moodRows[0] || null, spike, niggles, quits, cfg, coming, reviewsDue });
  }
  async function load(){
    await Promise.all([loadCore(), loadExtras()]);
  }

  const dueToday = () => d.tasks.filter((t) => t.due_date === today || t.top_date === today);
  const tops = () => dueToday().filter((t) => t.top_date === today);

  function nudges(){
    // On a break or trip: one calm banner instead of every nudge.
    const brk = activeBreak(today);
    if (brk) return `<div class="nudge away"><p>${brk.name && brk.name !== 'Away' ? `${esc(brk.name)}. ` : ''}<b>Away until ${formatDateShort(brk.until)}.</b> Reminders, review prompts and nudges are paused, and nothing counts as missed. Everything is back to normal that day.</p><div class="btns"><a class="btn sm" href="#/settings">Breaks</a></div></div>`;
    const out = [];
    // The Garmin key only lasts up to a year, and the sync stops dead when it lapses.
    const keyEnds = garminPrefs(d.cfg).key_expires;
    if (keyEnds && daysBetween(today, keyEnds) <= 14) {
      const left = daysBetween(today, keyEnds);
      out.push(`<div class="nudge warn"><p>Your Garmin API key ${left < 0 ? 'has expired' : left === 0 ? 'expires today' : `expires in ${left} day${left === 1 ? '' : 's'}`}. Create a new one in Garmin Connect and replace the GARMIN_API_KEY secret in Supabase.</p><div class="btns"><a class="btn sm" href="#/settings">Settings</a></div></div>`);
    }
    const wk = d.reviewsDue.find((r) => r.type === 'week');
    if (wk && isoDow(today) >= 1) out.push(`<div class="nudge warn"><p>${esc(periodLabel('week', wk.start))} hasn't been reviewed. It takes ten minutes and sets this week up.</p><div class="btns"><a class="btn sm" href="#/review">Review it</a></div></div>`);
    d.reviewsDue.filter((r) => r.type !== 'week').forEach((r) => out.push(`<div class="nudge warn"><p>${esc(periodLabel(r.type, r.start))} is over. Time for the ${r.type}ly review.</p><div class="btns"><a class="btn sm" href="#/review">Review it</a></div></div>`));
    d.goals.forEach((g) => {
      if (g.start_date > today) return; // not started yet: nothing to commit to or to have stalled
      const pct = goalPct(g, d.steps);
      if (goalState(g, pct, goalExpected(g)) === 'stalled') {
        out.push(`<div class="nudge"><p><b>${esc(g.title)}</b> has had no progress in ${quietDays(g, today)} days.</p><div class="btns"><a class="btn sm" href="#/goals/${g.id}">Open goal</a></div></div>`);
      } else if (!d.commits.some((c) => c.goal_id === g.id)) {
        out.push(`<div class="nudge warn"><p><b>${esc(g.title)}</b> has no commitment this week.</p><div class="btns"><a class="btn sm" href="#/week">Set one</a></div></div>`);
      }
    });
    d.tasks.filter((t) => t.status === 'open' && t.carried_count >= 3).forEach((t) => {
      out.push(`<div class="nudge warn"><p><b>${esc(t.title)}</b> has been carried over ${t.carried_count} times.</p><div class="btns">
        <button class="btn sm" data-act="top" data-id="${t.id}">Do it today</button><button class="btn sm" data-act="sched" data-id="${t.id}">Move to Saturday</button><button class="btn sm" data-act="deltask" data-id="${t.id}">Delete</button></div></div>`);
    });
    d.commits.forEach((c) => {
      const p = paceInfo(c);
      if (!p || c.done_count >= c.target_count) return;
      if (p.behind >= 2) out.push(`<div class="nudge warn"><p><b>${esc(c.title)}</b> is ${p.behind} behind. Do ${p.behind + p.perDay} today to get back on track.</p></div>`);
      if (p.left != null && p.left <= 7) out.push(`<div class="nudge warn"><p><b>${esc(c.title)}</b> is still open and the month ends in ${p.left} day${p.left === 1 ? '' : 's'}.</p></div>`);
    });
    // A backup nudge (up the list, so other nudges can't crowd it out): 30 days since the last one (or since the app first noticed there was none).
    const base = d.cfg && (d.cfg.last_backup || d.cfg.backup_started);
    if (base && daysBetween(base, today) >= 30) out.unshift(`<div class="nudge warn"><p>${d.cfg.last_backup ? `Your last backup was ${daysBetween(base, today)} days ago.` : `You have never backed this up (${daysBetween(base, today)} days of data).`} One tap in Settings.</p><div class="btns"><a class="btn sm" href="#/settings">Back up</a></div></div>`);
    // Running volume jumped well past your recent weeks: just under the aches in importance.
    if (d.spike && d.spike.level) out.unshift(`<div class="nudge ${d.spike.level === 'high' ? 'warn' : ''}"><p><b>Running load.</b> ${esc(d.spike.text)}</p><div class="btns"><a class="btn sm" href="#/health/niggles">Niggles</a></div></div>`);
    // Aches that have lasted or got worse: first in line, because they cost the most.
    niggleNudges(d.niggles || [], today).reverse().forEach((t) => out.unshift(`<div class="nudge"><p>${esc(t)}</p><div class="btns"><a class="btn sm" href="#/health/niggles">Niggles</a></div></div>`));
    const ps = picsStatus(d.pics || [], today, LIFE_START);
    if (d.cutDone) out.push(`<div class="nudge warn"><p><b>Cut target reached.</b> Your weekly average is at or under ${d.cutDone.targetKg} kg. Time to end the cut and go back to the base plan (v4), after applying the cut's swaps to it (no blueberries, banana post-training, 190 g dinner mince).</p><div class="btns"><a class="btn sm" href="#/health/diet">See the diet</a></div></div>`);
    if (d.prep) out.push(`<div class="nudge warn"><p>${esc(d.prep)}</p><div class="btns"><a class="btn sm" href="#/week">Open meal prep</a></div></div>`);
    if (d.money) moneyNudges(d.money, today).forEach((t) => out.push(`<div class="nudge warn"><p>${esc(t)}</p><div class="btns"><a class="btn sm" href="#/money">Money</a></div></div>`));
    if (ps.overdue) out.push(`<div class="nudge warn"><p>${esc(ps.nudge)}</p><div class="btns"><a class="btn sm" href="#/health/checkin">Check-in</a></div></div>`);
    return out.slice(0, 6).join('');
  }

  function streak(h){
    const days = new Set(d.checks.filter((c) => c.habit_id === h.id).map((c) => c.check_date));
    let n = 0;
    for (let day = days.has(today) ? today : addDays(today, -1); days.has(day); day = addDays(day, -1)) n += 1;
    return { n, on: days.has(today) };
  }

  function draw(){
    const due = dueToday(), top = tops(), rest = due.filter((t) => t.top_date !== today);
    const done = due.filter((t) => t.status === 'done').length;
    const wk = keptPct(d.commits), gone = Math.round(isoDow(today) / 7 * 100);
    const star = (t) => (top.length < 3 && t.status === 'open' ? `<button class="btn sm" data-act="top" data-id="${t.id}" title="Make this one of today's top three">Top 3</button>` : '');
    const untop = (t) => `<button class="btn sm ghost" data-act="untop" data-id="${t.id}" title="Remove from top three">×</button>`;
    const missed = due.filter((t) => t.status === 'open');

    root.querySelector('#nudges').innerHTML = nudges();
    root.querySelector('#left').innerHTML = `
      <section class="panel"><h2>Top three <small>${top.filter((t) => t.status === 'done').length} of ${top.length || 3} done</small></h2>
        ${top.length ? top.map((t) => taskRow(t, d.byId, untop(t))).join('') : empty('Pick up to three things that matter most today from the list below, or add them here.')}</section>
      <section class="panel"><h2>Also due today <small>${rest.filter((t) => t.status === 'done').length} of ${rest.length}</small></h2>
        ${rest.length ? rest.map((t) => taskRow(t, d.byId, star(t))).join('') : empty('Nothing else due today.')}
        <form class="add wrapf" data-act="addtask"><input class="field" name="title" placeholder="Add a task for today" aria-label="Add a task for today" required>${towardsSelect(d.commits, d.goals)}<button class="btn">Add</button></form></section>
      <section class="panel"><h2>Close the day <small>Evening</small></h2>
        ${d.closed ? `<p>${pill('Day closed', 'good')} ${done} of ${due.length} done. Reasons are in your journal.</p>`
        : closing ? `<p class="hint">${missed.length ? 'Give each miss one line. It goes in your journal and the task moves to tomorrow.' : 'Everything is done. Nothing to explain.'}</p>
          <form data-act="closeday" class="stack">${missed.map((t) => `<label class="lab">${esc(t.title)}<input class="field" name="why-${t.id}" placeholder="Why was this missed?"></label>`).join('')}
          <div class="btns"><button class="btn pri">Close the day</button><button type="button" class="btn" data-act="closecancel">Not yet</button></div></form>`
        : `<p class="hint">Mark what got done, give a one-line reason for anything missed, and move it to tomorrow.</p><div class="btns"><button class="btn pri" data-act="closeopen">Start evening review</button></div>`}
      </section>`;
    root.querySelector('#weekcard').innerHTML = `<h2>This week so far <small>Day ${isoDow(today)} of 7</small></h2>
      <div class="stats"><div><b class="big">${wk}%</b><span>of commitments kept</span></div><div><b class="big">${gone}%</b><span>of the week gone</span></div></div>
      ${bar(wk, gone, wk + 10 < gone ? 'warn' : 'good')}<div class="btns"><a class="btn sm" href="#/week">Open the week</a></div>`;
    const manual = d.commits.filter((c) => !c.source);
    root.querySelector('#commits').innerHTML = `<h2>Commitments <small><a href="#/week">Add or change</a></small></h2>${manual.length ? manual.map((c) => commitRow(c, { tools: false })).join('') : empty('Nothing set. Add one on the Week tab, e.g. 1 chapter a day.')}`;
    const qEl = root.querySelector('#quits');
    qEl.hidden = !d.quits.length;
    qEl.innerHTML = d.quits.length ? `<h2>Giving up <small><a href="#/quit">Open</a></small></h2>${d.quits.map((q) => `<div class="row"><span class="rt"><span class="rtitle">${esc(q.label)}</span></span>${q.upcoming ? `<span class="right">Starts ${q.upcoming === 1 ? 'tomorrow' : `in ${q.upcoming} days`}</span>` : `<span class="right"><b class="big sm">${q.days}</b> day${q.days === 1 ? '' : 's'}</span><a class="btn sm ghost" href="#/quit/${q.id}">I slipped</a>`}</div>`).join('')}` : '';
    const bEl = root.querySelector('#books');
    bEl.hidden = !d.books.length;
    bEl.innerHTML = d.books.length ? `<h2>Books <small><a href="#/lists/books">Open</a></small></h2>${d.books.map((b) => `<div class="row"><span class="rt"><span class="rtitle">${esc(b.title)}</span><span class="rmeta">${b.author ? `<span>${esc(b.author)}</span>` : ''}${b.started_on ? `<span>since ${formatDateShort(b.started_on)}</span>` : ''}</span></span>${pill(stageLabel(b.status, b.format), 'goal')}</div>`).join('')}` : '';
    const m = d.mood || {};
    const scale = (k, label) => `<div class="moodrow"><span class="moodlab">${label}</span><div class="seg sm" role="group" aria-label="${label}, 1 low to 5 high">${[1, 2, 3, 4, 5].map((v) => `<button type="button" class="${m[k] === v ? 'on' : ''}" data-act="mood" data-k="${k}" data-v="${v}" aria-pressed="${m[k] === v}">${v}</button>`).join('')}</div></div>`;
    root.querySelector('#mood').innerHTML = `<h2>How are you feeling? <small>1 low, 5 high. Tap again to clear</small></h2>${scale('energy', 'Energy')}${scale('mood', 'Mood')}`;
    root.querySelector('#habits').innerHTML = `<h2>Habits</h2>${d.habits.length ? d.habits.map((h) => { const s = streak(h);
      return `<label class="row ${s.on ? 'done' : ''}"><input type="checkbox" data-act="habit" data-id="${h.id}" ${s.on ? 'checked' : ''}><span class="rt"><span class="rtitle">${esc(h.title)}</span></span><span class="right">${s.n ? `${s.n} day streak` : 'No streak'}</span></label>`; }).join('') : empty('No habits yet.')}
      <form class="add" data-act="addhabit"><input class="field" name="title" placeholder="Add a daily habit" aria-label="Add a daily habit" required><button class="btn">Add</button></form>`;
    root.querySelector('#coming').innerHTML = `<h2>Coming up <small><a href="#/events">All events</a></small></h2>${d.coming.length ? d.coming.slice(0, 4).map((e) => countdownRow(e)).join('') : empty('No trips or events yet.')}`;
  }

  const yesterday = addDays(today, -1);
  root.innerHTML = `${yesterday >= LIFE_START ? `<div class="weeknav"><a class="btn sm" href="#/today/${yesterday}">‹ Yesterday</a><span class="hint">Missed ticking something? Go back and tick it off.</span><label class="lab inline">Go to<input class="field" type="date" data-act="gotoday" min="${LIFE_START}" max="${yesterday}" value="" aria-label="Go to an earlier day"></label></div>` : ''}<div id="nudges" class="stack"></div><div class="cols"><div class="stack" id="left"></div><div class="stack">
    <div id="trips" class="stack"></div>
    <section class="panel" id="recovery" hidden></section>
    <section class="panel" id="mood"></section>
    <section class="panel" id="weekcard"></section>
    <section class="panel" id="commits"></section>
    <section class="panel"><h2>Training and food <small><a href="#/health">Open Health</a></small></h2><p class="push" id="edale" hidden></p><div id="fit"></div></section>
    <section class="panel" id="habits"></section><section class="panel" id="books" hidden></section><section class="panel" id="quits" hidden></section><section class="panel" id="coming"></section></div></div>`;

  const refresh = async () => { await loadCore(); if (ready) draw(); };
  // A tick on the day card can change the training/meals/weigh-in commitments, so it re-syncs them (forced, never shared).
  const mountFit = () => mountDay(root.querySelector('#fit'), today, { compact: true, onChange: async () => { if (!ready) return; await syncFit(weekStart, d.goals, { force: true }); d.commits = await weekCommitments(weekStart); draw(); } });
  const find = (id) => d.tasks.find((t) => t.id === id);
  wire(root, {
    gotoday(n){ if (n.value && n.value < today && n.value >= LIFE_START) location.hash = `#/today/${n.value}`; },
    ...commitActs({ find: (id) => d.commits.find((c) => c.id === id), refresh, weekStart: () => weekStart }),
    async task(n){ await setTaskDone(find(n.dataset.id), n.checked); await refresh(); },
    async top(n){ await store.tasks.set(n.dataset.id, { top_date: today, due_date: today }); await refresh(); },
    async untop(n){ await store.tasks.set(n.dataset.id, { top_date: null }); await refresh(); },
    async sched(n){ const sat = addDays(weekStart, isoDow(today) >= 6 ? 12 : 5); await store.tasks.set(n.dataset.id, { due_date: sat, carried_count: 0, top_date: null }); toast('Moved to Saturday'); await refresh(); },
    async deltask(n){ await store.tasks.del(n.dataset.id); toast('Deleted'); await refresh(); },
    async addtask(f){
      const v = formData(f);
      await store.tasks.add({ title: v.title.trim(), status: 'open', due_date: today, top_date: tops().length < 3 ? today : null, ...towardsFields(v.towards, d.commits) });
      await refresh();
    },
    async mood(n){
      const k = n.dataset.k, v = Number(n.dataset.v), cur = d.mood || {};
      const row = { mood_date: today, energy: cur.energy ?? null, mood: cur.mood ?? null, [k]: cur[k] === v ? null : v, updated_at: new Date().toISOString() };
      d.mood = await store.upsertOn('daily_mood', row, 'user_id,mood_date');
      draw();
    },
    async habit(n){ await store.habitChecks.set(n.dataset.id, today, n.checked); await refresh(); },
    async addhabit(f){ await store.habits.add({ title: formData(f).title.trim(), sort_order: d.habits.length }); await refresh(); },
    async garminsync(n){
      n.disabled = true; n.textContent = 'Checking Garmin…';
      try { toast(syncSummary(await garmin.runSync())); } catch (err) { toast(syncError(err)); }
      await recovery();
      await refresh();
      mountFit();
    },
    closeopen(){ closing = true; draw(); },
    closecancel(){ closing = false; draw(); },
    async closeday(f){
      const v = formData(f), due = dueToday(), missed = due.filter((t) => t.status === 'open');
      await Promise.all(missed.map((t) => store.journal.add({ entry_date: today, kind: 'miss', body: `${t.title}: ${(v[`why-${t.id}`] || '').trim() || 'no reason given'}` })));
      await Promise.all(missed.map((t) => store.tasks.set(t.id, { due_date: addDays(today, 1), top_date: null, carried_count: t.carried_count + 1, due_first: t.due_first || t.due_date || today })));
      await store.journal.add({ entry_date: today, kind: 'close', body: `${due.length - missed.length} of ${due.length} done` });
      closing = false;
      toast('Day closed. Unfinished tasks moved to tomorrow.');
      await refresh();
    }
  });

  // Last night's sleep, HRV and resting heart rate from Garmin. Hidden until Garmin is connected.
  const recovery = async () => {
    const el = root.querySelector('#recovery');
    let sessions = [];
    try { sessions = (await fitDb.getDayBundle(today)).sessions || []; } catch (_) { /* readiness still shows, just without session advice */ }
    try { const html = recoveryHtml(await loadRecovery(today, sessions)); el.innerHTML = html; el.hidden = !html; } catch (_) { el.hidden = true; }
  };
  // What the trip apps say about today (USA), loaded after the screen is up.
  const trips = async () => {
    const el = root.querySelector('#trips');
    try {
      const list = await loadTrips(today);
      el.innerHTML = list.map((t) => `<section class="panel"><h2>${esc(t.title)} <small><a href="${t.link}">Open the app</a></small></h2>
        ${t.stay ? `<p><b>${esc(t.stay.name)}</b> · ${esc(t.stay.note)}${t.stay.address ? `<br><span class="hint">${esc(t.stay.address)}</span>` : ''}</p>` : ''}
        ${t.moves.map((m) => `<div class="row"><span class="rt"><span class="rtitle">${m.icon} ${esc(m.route)}</span><span class="rmeta">${esc(m.when)}${m.detail ? ` · ${esc(m.detail)}` : ''}</span></span></div>`).join('')}
        ${t.rows.map((r) => `<div class="row ${r.dim ? 'dim' : ''}"><span class="dow">${esc(r.time)}</span><span class="rt"><span class="rtitle">${esc(r.text)}</span>${r.tag ? `<span class="rmeta">${pill(r.tag, r.tag === 'FIXED' ? 'good' : r.tag === 'NEEDS BOOKING' ? 'warn' : '')}</span>` : ''}</span></div>`).join('')}</section>`).join('');
    } catch (_) { el.innerHTML = ''; }
  };
  // The panels with their own data (the day card, recovery, a trip, the race countdown) start straight away,
  // alongside the main read, instead of waiting for it.
  recovery();
  trips();
  mountFit();
  raceCountdown(today).then((c) => { const el = root.querySelector('#edale'); if (el && c) { el.textContent = countdownText(c); el.hidden = false; } });
  await load();
  ready = true;
  draw();
  // Health-fed commitments (training, meals, weigh-ins, Garmin) are refreshed after the screen is up, then redrawn.
  syncFit(weekStart, d.goals).then(async () => { d.commits = await weekCommitments(weekStart); if (root.isConnected) draw(); }).catch(() => {});
}
