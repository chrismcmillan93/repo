# Life app (`/life`)

One app for goals, to-dos, lists, career, health, giving things up and events, served at
`app.chris-mcmillan.co.uk/life/`. Same architecture as the other apps here: plain HTML/CSS/JS ES modules, `@supabase/supabase-js@2` from a CDN `<script>`,
no build step, no framework.

## Data: two schemas, one sign-in

- **`life` schema** (migration `life_schema`): `goals`, `goal_steps`, `commitments`,
  `tasks`, `habits`, `habit_checks`, `journal`, `list_items`, `career_items`, `events`,
  `settings`, plus (second build) `reviews`, `review_goals`, `notes`, `playbook_progress`,
  `push_subscriptions` and the server-only `push_config`. Every table has RLS on with one policy, `user_id = auth.uid()` for all
  operations, granted to `authenticated` only (anon has nothing). No policy queries another
  table, so there is no recursion risk. `js/store.js` also scopes every query by `user_id`.
  Migrations only, same rules as the other schemas. The goal status for a dropped goal is
  `'stopped'`, not "dropped": the Supabase MCP hangs on SQL containing the word "drop".
- **`fitness` schema, read and written directly.** Health, Today's training-and-food card,
  the generated shopping list and the races in Events all use the `fitness` schema's tables (the training and food backend)
  (`daily_checks`, `daily_logs`, `pick_sessions`, `plan_days`, `plan_weeks`, nutrition
  tables, `week_list_ticks`, `hevy_*`, `races`) and its `get_day_bundle()` RPC, with the same
  tick ids (`session:lift|run|rest|stair`, `pick:weights|cardio`, `meal:<day type>:<slot>`,
  `shop:<food>`). **Changing those ids or the bundle shape breaks this app.**
- **Sign-in** is a magic-link / email-code session stored under the key `cm-apps-auth` (the name is
  kept so existing sessions survive; renaming it would sign everyone out).

**One-time manual steps (not doable via MCP):** add `life` to Project Settings → Data API
→ "Exposed schemas"; add `https://app.chris-mcmillan.co.uk/life/` to Authentication → URL
Configuration → Redirect URLs (needed to sign in at `/life`). Until the first is done every screen
shows the setup hint.

## `js/fit/`: the training, food and Garmin modules

`db.js`, `utils.js`, `nutrition.js`, `state.js`, `sessionChoices.js`, `weekLists.js` and
`analysis.js` are this app's own modules for the `fitness` schema (nutrition scaling especially:
change it here and test it). `fit/supabaseClient.js` is a shim that
gives them a `fitness`-schema view of this app's single client.
Written for this app: `fit/day.js` (one day: session, picker, lift exercises, meals and
foods, weigh-in; used by Today and Health), `fit/week.js` (one week, day swaps applied),
`fit/feed.js` (below).

## How the pieces connect

- **Goal breakdown.** A goal has steps at three levels (year, quarter, month), this week's
  commitments, and today's tasks. Progress is numeric (start/current/target) or the share
  of steps done; "expected" is elapsed time between start and target date. States
  (`lib.js goalState`): stalled = no progress for 14 days; behind = 8+ points under pace.
  `last_progress_on` is stamped when a linked task is ticked, a commitment goes up, a step
  is ticked or the value changes.
- **Commitments** are per week (`week_start` = Monday) with a target count. A task can
  "count towards" a commitment: ticking it adds one.
- **Fitness feed (`fit/feed.js syncFit`).** Whenever Today, Goals or Week loads, three
  commitments for that week are created or refreshed from Fitness data (`source` =
  `fit_training`, `fit_meals`, `fit_weigh`; unique per user/week/source): sessions ticked
  against days planned or picked, days with every meal ticked, and weigh-ins. A goal with
  `auto_source = 'fitness_weight'` takes its current value from the latest weigh-in and
  owns the meals/weigh-in commitments; `'fitness_training'` owns the training one.
- **Accountability is nudges, never blocks** (Chris's choice): stalled goals, goals with no
  commitment this week, and tasks carried over 3+ times show at the top of Today. Open
  tasks past their date move to today and count a carry-over. The evening "Close the day"
  asks one line per miss (saved to `journal` as `miss`) and moves them to tomorrow.
- **Session picker decides the food.** Same rule as Fitness: Weights or Both gives lift-day
  meals, Cardio gives run-day meals (long-run day when the session is "Long run").
- **Events** are `life.events` (trip, event, renewal, birthday; birthdays repeat yearly)
  merged with Fitness `races`, soonest first. Races have their own add form, a Planned/Booked toggle and a Race results
  tab (see "Races" below).
- **Routes** are `#/<tab>/<...>`: e.g. `#/health/day/2026-12-02`, `#/health/week/<monday>`,
  `#/health/plan`, `#/health/lifts`, `#/lists/packing`, `#/goals/<id>`. Each view exports
  `render(root, params)` and gets a fresh root element, so `ui.js wire()` listeners never
  stack.
- **Theme:** colour variables only; `js/theme.js` cycles device / light / dark
  (`localStorage` `life-theme`), applied before first paint by an inline script.

## Second build (2026-11-13)

- **Review** (`views/review.js`, tables `reviews`, `review_goals`): guided week / month /
  quarter reviews. "Look back" totals for the period (commitments kept, tasks done, days
  closed, wins, every miss with its reason), then each active goal worst-first with a 1-5
  rating, a decision and a note, then reflection. Drafts save on every change; **Complete**
  applies decisions (pause → `paused`, complete → `achieved`, drop → `stopped`; adjust
  opens the goal) and journals the next focus as a `decision`. Today nudges for any
  finished week/month/quarter not yet reviewed (`dueReviews()`).
- **Playbook** (`playbookContent.js` holds the pillars and books;
  never change a book `key` or reorder directives, progress is keyed on them). Progress in
  `playbook_progress` (keyed by `directive_key`). A habit-type directive can be added to
  Today's habits (`habit_id` remembers it).
- **Notes pages** (`notes`) under Journal → Notes pages.
- **Health**: Progress (weight dots + 7-day average, day-by-day food/training grid,
  streaks, adherence by week), Check-in (`fitness.plan_checkins`, one per plan week),
  "How did today go?" on every day (`fitness.daily_logs` statuses, pics, reading, notes;
  the streaks read these), swap-days (`fit/daySwap.js`), and the
  @cmfitnesslog post maker in Lifts (`fit/posters.js`; its fonts are
  loaded only when the post panel opens).
- **Install + offline** (`manifest.webmanifest`, `icons/`, `sw.js`, `js/pwa.js`). The
  service worker is cache-first for the app's own files (precached per `VERSION`, since 2026-12-03, see "Speed" below) and network-first **for Supabase reads**
  (GET `/rest/v1/` and the `get_day_bundle` RPC, keyed by its body), keeping the last
  answer so every screen opened before still shows offline. Writes are never cached:
  `supabaseClient.js guardedFetch` refuses any non-read while `navigator.onLine` is false
  with a plain message, and an "Offline" bar shows under the tabs. Cached data
  (`life-data` cache) is deleted on sign-out. This differs on purpose from usa/fitness,
  whose workers never touch Supabase. Bump `VERSION` in `sw.js` when adding or removing a
  shell file, and add the file to `FILES`.
- **Notifications** (Settings; Edge Function `life-push`, `supabase/functions/life-push/`):
  a morning brief (today's session, top three, tasks due, next event; Monday adds "set
  your commitments") and an evening reminder only if the day isn't closed (Sunday adds the
  weekly review); more kinds were added later (see "More notifications" below). Times per user in `settings.data.notify` (UK time, defaults 07:00 /
  21:00), sent once a day each, from the chosen time up to 3 hours after.
  - `pg_cron` job `life-push-tick` posts to the function every 15 minutes with header
    `x-cron-key` = `life.push_config.cron_key` (random, generated in the migration, never
    in the repo). `push_config` is server-only: RLS on, no policies, no grants (the
    advisor's "RLS enabled, no policy" INFO for it is expected).
  - The VAPID key pair is generated by the function on first use and stored in
    `push_config.vapid`; nothing was typed in as a secret. `webpush.js` implements VAPID
    and aes128gcm with WebCrypto only (no npm), verified against the `http_ece` reference
    implementation.
  - Deployed with `verify_jwt` off: the function checks the cron key itself, or the
    caller's Supabase session (`action: 'key'` / `'test'`). Expired subscriptions (404/410)
    are deleted. The function runs as `service_role`, which was granted the `life` tables
    and `select` on `fitness.plan_days`, `pick_sessions`, `races` only.
  - iPhone: push only works in the installed Home Screen app (iOS 16.4+).

## Recurring commitments with a cadence (2026-11-13)

A commitment has a **cadence**: daily, weekly or monthly (`life.commitments.cadence`), and
can **repeat** via a rule in `life.commitment_rules` (title, goal, cadence, `per_period`,
`start_date`). Migration `life_recurring_commitments`.

- **Weekly**: N times a week, resets each Monday (`week_start` = that Monday).
- **Daily**: N a day, stored as one weekly row with `target_count = N x 7`, so "1 chapter a
  day" shows as 7 for the week and a missed day can be made up later (cap is the weekly
  total). `paceInfo()` says how far behind: only days *before* today count, so nothing is
  "behind" at 7am; "do N today" = what earlier days were short by plus today's share. Today
  nudges when 2+ behind.
- **Monthly**: N a month, **`week_start` holds the first day of the month**. It shows on
  Week, Goals and Today for every week that touches the month, with days left (amber in
  the last 7). It is **left out of the weekly kept %** (`keptPct()` ignores monthly) and
  counted separately ("1 of 2 monthly done"). Reviews list them under "Monthly commitments".
- **How repeating works**: `lib.js ensureRecurring()` creates the row for the current period
  and any missed since the rule began (up to 8 weeks / 5 months back, so a gap is a real 0,
  not a hole in the history). It runs from `weekCommitments(ws)` (used by Today, Goals,
  Week, To-dos), is remembered for 30 s, and inserts with `ignoreDuplicates` against the
  unique index `(user_id, rule_id, week_start)`, so two screens loading together can't double
  up. Always read a week's commitments through `weekCommitments()`, never `eq('week_start')`
  directly, or monthly rows and not-yet-created repeats are missed.
- **UI** (`views/shared.js`): `commitRow()`, `commitFormHtml()` (how many, every day/week/
  month, "Repeat automatically", goal) and `commitActs()` (inc/dec/delete/repeat/add), used by
  Week (the form, plus a "Repeating" panel to change the number or Stop), a goal's own page
  (goal fixed), and Today (read and tick only). Existing one-off commitments get a "Repeat"
  button. **Changing the number** applies to this period onwards (`setRuleCount`), past
  periods keep what they had. **Stopping** deletes the rule only; everything done stays
  (`commitments.rule_id` is `on delete set null`).
- Health-fed commitments (`source = fit_*`) are unchanged: weekly, one per week, no stepper.

## Garmin (2026-11-13)

Chris's own Garmin Connect data, mirrored into the `fitness` schema and read by this app.
Same shape as Hevy: Garmin stays the source, an Edge Function fills read-only tables.

- **API:** Garmin's *Personal API* (`personal.connectapi.garmin.com`): one self-made key,
  26 read-only GET endpoints, pull only (no webhooks), personal use only. The spec is at
  developer.garmin.com/gc-developer-program/personal/swagger-docs/. Not available from it:
  training readiness/status, race predictions, personal records, gear; VO2 max comes back
  empty. **Learned live, not in Garmin's docs:** the token request must not send
  `Accept: application/json` (it answers 406); weights arrive in **grams** although the
  spec says kilograms; and about 100 requests in a burst gets a 429.
- **Tables** (migration `fitness_garmin_tables`; browser can only `select` its own rows):
  `garmin_activities`, `garmin_days` (steps, resting HR, stress, Body Battery),
  `garmin_sleep` (one row per night keyed by the morning it ended; sleep and HRV are
  written separately, each touching only its own columns), `garmin_weights`,
  `garmin_autoticks`, `garmin_sync_state`. Each data table keeps Garmin's whole answer in
  `raw`, so a new field can be surfaced without fetching history again; **never
  `select('*')` these from the browser** (`fit/garmin.js` names its columns).
  `garmin_config` is server-only like `push_config` (RLS on, no policies, no grants): the
  cron key, the owner's user id, and the cached 24-hour access token. The advisor's
  "RLS enabled, no policy" INFO for it is expected.
- **Edge Function `garmin-sync`** (`supabase/functions/garmin-sync/`, `verify_jwt` off, does
  its own auth: the cron key, or the owner's session). Secret `GARMIN_API_KEY`. Each run:
  re-reads the last 4 days (Garmin revises recent days; activities deleted in Garmin are
  removed here), ticks runs, fills weigh-ins, then walks history backwards 28 days at a
  time (at most 12 chunks a run, place saved after each) until a whole chunk older than
  the first activity comes back empty. `pg_cron` job `garmin-sync-tick` runs it at :05 and
  :35 (migration `fitness_garmin_sync_cron`). One endpoint failing doesn't stop the others;
  the reason lands in `garmin_sync_state.last_message`.
- **Auto-tick.** A run on a day whose session is a run (plan types `run`, `race`,
  `hike_or_run`, `walk`, or a Cardio pick; hikes/walks/stairs count where the session is
  that kind) upserts `daily_checks` `session:run`, the same tick the apps write. Only from
  `garmin_sync_state.autotick_from` (the first sync date) onwards, and once per day:
  `garmin_autoticks` remembers the day, so unticking by hand sticks.
- **Weigh-ins.** The day's first Garmin reading is copied into `daily_logs.weight_kg` only
  where none was typed (`garmin_weights.filled_log` marks which were). A typed value is
  never overwritten.
- **In the app** (`js/fit/garmin.js`, written for this app, not a Fitness copy): Today's
  **Recovery** panel (sleep, HRV against Garmin's balanced range, resting HR against the
  7-day average, Body Battery high; hidden until the first sync); the **From Garmin** block
  on Health → Day and Today (each activity, and planned vs run distance); **trends** at the
  bottom of Health → Progress (`#/health/progress/84|182|365`); and three optional weekly
  commitments fed in `fit/feed.js` (`source` = `garmin_sleep`, `garmin_steps`, `garmin_km`;
  targets in `settings.data.garmin`; the km target is the plan week's `run_km` when the
  week is in the plan). Switching one off removes it from the current week only.
  Settings has the status card, Sync now, the targets, and the key's expiry date
  (`settings.data.garmin.key_expires`, typed in by hand because Garmin's API doesn't
  report it): Today nudges from 14 days before. `life-push` adds last night's sleep, HRV
  and resting HR to the morning brief when the watch has synced by then.
- **When the key lapses** (they last at most a year): create a new one in Garmin Connect
  web → Settings → Personal API Key, replace the `GARMIN_API_KEY` secret, update the date
  in Settings. Nothing else needs touching.
- **Tested:** the sync ran live against the real account (activities, days, nights, HRV
  and weights all landed and were checked against `raw`). The screens were only driven
  with stand-in data in Playwright, and auto-tick has not yet fired on a real planned run
  (the plan starts 2026-11-30).

## Breaks and trips (2026-11-18)

Dates you're away. **While you're in one, nothing counts against you and nothing nags.**
Add them in Settings → Breaks and trips: a name, the day you leave, the day you're back,
and optionally a countdown in Events. `js/away.js` holds all of it; `loadAway()` runs at
sign-in before the first screen. Nothing logged is ever deleted except empty generated
repeats (below).

- **Storage:** `settings.data.breaks = [{ id, name, from, until, started, settled, event_id? }]`.
  `from` = first day away (`null` = already away); `until` = the day you're back, so you're
  away on every day before it. Overlapping or back-to-back breaks are joined into one stretch
  for every check. The old single `settings.data.away = { until, applied }` (used for the
  Nov 2026 trip, written straight to the row) is migrated into the list on the next open
  (as a break named "Away" with `from: null`, which forgives everything before the return
  date) and the `away` key is removed. `life-push` understands both shapes.
- **Countdown:** with "Show a countdown in Events" ticked, a `life.events` row (`kind`
  `trip`, last day away as `end_date`) is created, kept in step when the break is edited, and
  deleted when it's removed (`event_id` links them).
- **No nudges:** Today shows one banner (with the break's name) instead of every nudge
  (stalled goals, no commitment, carried-over tasks, daily behind / monthly running out,
  review due, Garmin key expiry). `paceInfo()` returns nothing, so no "N behind" or "days
  left" pills.
- **No reviews due:** `dueReviews()` skips any week, month or quarter whose last day falls
  inside a break (`endInBreak()`; the return day counts). The Review tab says so; you can
  still start one by hand.
- **No carry-over:** `carryOver()` does nothing while away, so overdue tasks wait and
  `carried_count` doesn't climb.
- **Goals can't go stalled:** `quietDays(goal)` is the days since the last progress **minus
  the days inside breaks**, so the 14-day "stalled" rule only counts days you could have
  acted. **Target dates are never moved** (the Goals-app rule that dates don't shift silently
  still holds), so a dated goal can show "Behind" pace on return; that is the real picture.
- **No missed periods:** `ensureRecurring()` doesn't create a repeat's week or month that
  ended inside a break (`periodOver()`), and `syncFit()` doesn't create or score Health's
  automatic weekly commitments for such weeks, so the scorecard and the 8-week average don't
  fill with zeros.
- **Tidy-up, once at each end** (`resetForBreak()`; per-break flags `started` / `settled`,
  run by `reconcile()` at load and whenever the list changes): when a break is underway
  (or already over) its open tasks due before the return date move to the return date (or
  to today if that has passed), with the top-three flag and carry-over count cleared, and
  repeat-generated commitments with **nothing done** whose period ended inside that break
  are deleted (they would show as 0% weeks). Anything with progress, one-offs and Health's
  rows are left alone. A break that hasn't started yet changes nothing until it does.
- **Push notifications:** `life-push` (`awayNow()`) skips a user on any day inside a break
  (London date): no morning brief, evening reminder or Sunday review prompt. Garmin sync is
  a separate job and keeps running, so the data is there on return.
- **Removing** a break (or the whole list) brings everything back immediately from the real
  dates. `sw.js` `VERSION` is `v3` (the `js/away.js` file was added to the shell list).

## Giving up (2026-11-21)

A private tracker for things being given up (alcohol, porn, drugs, gambling, anything):
days since, best run, and a log of slips. Tab **Giving up** (`views/quit.js`), plus a small
panel on Today. Tables `life.quits` and `life.quit_slips` (migration `life_quit_tracker`).

- **Counting** is all in `js/streaks.js` (pure functions, unit-tested on their own in
  scratch, not checked in): a slip on a date restarts the current run from that date;
  the **best run**, slip count and **clean days in the last 30** are kept, so one slip never
  erases the run before it. A quit date of today shows 0 days ("day zero"). Slips before
  the quit date or in the future are ignored; several slips on one day count once for the run
  and separately as slips. Milestones are 1, 3, 7, 14, 30, 60, 90, 180, 365, 730 days; an
  optional goal in days replaces them as the progress target. The slip log has an optional
  trigger (Stress, Boredom, Tired, ...) and note; the most common trigger is shown from
  2 slips on.
- **Tone: blunt, by request** (Chris prefers harsh and to the point). Each card has a
  motivation line (`pushLine()` in `streaks.js`, bold, picked by where the current run is:
  day zero, under 7, under 30, 30+; steady for the day, changes day to day) and logging a
  slip says it straight ("10 days, thrown away. Your best run stands, so beat it. Day zero
  starts now. Do not make it two."). The slip form asks "What set it off, and what will you
  do differently?". It is harsh about the *next decision*, never about who he is: keep it
  that way. The collapsed "If it gets hard" has only a short craving tip. **No helpline
  numbers and no medical/withdrawal note**: both were added and then removed at Chris's
  request, so don't add them back.
- **Privacy (deliberate, keep it):**
  - RLS own-rows for signed-in users, anon and **service_role have no access**, so the
    notification and sync Edge Functions can't read these tables. `life-push` never mentions
    them (a test greps its source), so no push ever names a quit.
  - Each quit can be **hidden from Today** (`show_today`) or shown there under another word
    (`alias`, e.g. "Habit A"). Today never shows the real name when an alias is set.
  - `sw.js` **never caches** the `quits` / `quit_slips` requests, so nothing about them is
    kept offline on the device (the rest of the app is). Offline, the Giving up screen and
    Today's panel simply don't load.
  - Not in Journal, reviews, exports, Events or the morning brief.
- **Future start date:** the Start date can be tomorrow or later (no schema change, `started_on`
  is just a date). `streakInfo` returns `upcoming` (days until it starts) and zeros while the date
  is in the future; the card shows "Starts tomorrow / in N days" with no craving or slip buttons
  (nothing to slip against), and Today shows "Starts tomorrow" under the alias. On the start date it
  becomes day zero and counts normally. Slips are still limited to start date through today.
- **Breaks and trips don't pause it:** the counter just keeps counting real days; it has no
  nudges to pause.
- **Stop tracking** archives (kept, restorable); **Delete** needs a second confirming click
  and removes the quit and all its slips (`quit_slips.quit_id` cascades).
- `sw.js` `VERSION` is `v4` (added `js/views/quit.js` and `js/streaks.js`).

## Giving up, part two and other additions (2026-11-21)

- **Sunday verdict** (`js/verdict.js`, shown on Week and at the top of a week's review):
  `weekVerdict()` grades the share of commitments kept (A 90, B 75, C 60, D 40, else F;
  monthly commitments ignored), names the weakest commitment and the goal losing most
  ground, and gives one "Fix this" line. Final once the week is over or on Sunday,
  otherwise "So far". Away weeks show a plain away panel, empty weeks say so.
- **Craving timer + if-then plans** (`views/quit.js`): 20-minute timer; only `{id, at,
  trigger}` is kept in localStorage (`life-craving`) so it survives a reload. "I held" /
  "I slipped" write `life.quit_cravings`; slipped opens the slip form with the trigger
  filled in. If-then plans live in `quits.plans` (jsonb, one line per trigger) and show
  when that trigger is picked. Slips also record `slip_part` (time of day).
- **Slip patterns** (`streaks.js` `slipPatterns`): weekday and time-of-day bars (need 3+
  slips, a standout needs a single winner with 2+), plus Garmin sleep/HRV on slip days vs
  other days (3+ slip days, 7+ other days).
- **App lock** (`js/lock.js`): PIN hashed with PBKDF2-SHA256 (150k) in localStorage on
  this device only (`life-lock*`). Scope is the whole app or just Giving up; an
  away-minutes setting; escalating delay after 5 wrong PINs; sign-out clears it, and
  "Forgot PIN" signs out and clears offline data. **A screen lock, not encryption.**
  With the private scope Today doesn't even fetch quits while locked.
- **Biometric unlock** (`lock.js`, Settings → App lock): optional on top of the PIN, per device.
  WebAuthn platform authenticator (`userVerification: 'required'`, `rpId` = hostname); only the
  credential id is stored in the `life-lock` config (`bio`). The device does the face/finger
  match and the app only learns it succeeded, so it is still a screen lock, not encryption.
  The PIN always works; turning the lock off or signing out removes it. Tested with Chromium's
  virtual authenticator (`WebAuthn.addVirtualAuthenticator`); needs a secure context.
- **Today on a trip** (`js/trip.js`, pure `js/tripmatch.js`): shows your USA trip plan for today
  (stay, flights, items) via the signed-in session. **Thailand is deliberately not read** — that
  trip is isolated from this app (removed 2026-11-21); don't reconnect it. Panels never throw.
- **Training depth**: Edale countdown (`js/training.js`, from the plan's end date), weekly
  running miles vs plan (Garmin `garmin_activities`), plan weight targets on the Progress
  chart, and a **Niggles** tab (`life.niggles`, severity 1-5, history log, resolve, "back
  again"; `js/niggle.js` gives stop/book/watch advice and Today nudges).
- **Backup** (`js/backup.js`, Settings): downloads/shares one JSON of every life table and
  the fitness tables the app owns. Excludes push subscriptions and Hevy/Garmin mirrors.
  Giving-up tables only if "Include Giving up" is ticked. Today nudges after 30 days
  (`settings.last_backup`, falling back to `backup_started`).
- Migration `20261121150000_life_craving_niggles.sql`: `quits.plans`,
  `quit_slips.slip_part`, `quit_cravings`, `niggles`; own-row RLS, authenticated only.
  `sw.js` never caches `quit_cravings` either. `sw.js` `VERSION` is `v11`. **Updates:** there is no "update bar" in this app (that is the Thailand app's). Files are cache-first per `VERSION` (since 2026-12-03): a release reaches phones when the browser sees the changed `sw.js`, the new worker precaches every file and takes over, and `pwa.js` reloads once on `controllerchange`, and Settings → App version shows `BUILD` with a "Get the latest version" button (`refreshApp()`: compares `BUILD` with the server's `js/pwa.js`; if newer, asks the worker to update, re-fetches every file in `sw.js` `FILES` with `cache: 'reload'`, then reloads; if already latest it just says so. **Never unregister the worker there**: without it the reload is served from the browser's HTTP/memory cache (GitHub Pages: `max-age=600`) and comes back on the old version, which is exactly how the button "did nothing" before 2026-11-27). Bump `BUILD` in `pwa.js` and `VERSION` in `sw.js` together each release.

## Readiness, body patterns and habits vs sleep (2026-11-27)

- **Readiness** (`js/readiness.js`, pure): Today's Recovery panel opens with a score (0-100) and a
  verdict, Push / Normal / Easy. Last night's sleep, overnight HRV, resting heart rate and yesterday's
  average stress are each compared with the 28 days before (z-score against your own mean, spread
  floored so a steady baseline doesn't exaggerate; stress and resting HR count the other way). A metric
  needs 7+ baseline days, the verdict needs 2+ metrics, otherwise nothing shows. Push is average z >= 0.5,
  Easy <= -0.75. `loadRecovery(date, sessions)` now reads 28 days (the "7-day average" figures still use
  the last week only). With a hard planned session (`isHardSession`: lift, run, race, hike_or_run, not
  optional) on an Easy day the advice points at "Swap with another day" on Today. **Our own estimate,
  not Garmin's** (its readiness isn't in the Personal API), the panel says so. Thresholds are untuned guesses
  from synthetic data: tweak `readiness()` once there are real weeks to compare against.
- **Slip patterns** (`streaks.js slipPatterns(..., days)`): alongside sleep/HRV it now compares stress
  on the day before slips and resting HR on slip days with other days (`garmin_days`, read in
  `views/quit.js`; same 3+ slip days / 7+ other days rule, small-sample warning).
- **Habits and sleep** (`js/insights.js`, Health -> Progress): per habit, % done after a night at or above
  your median vs below it. Needs 14+ nights of sleep and 6+ in each half. Describes, never explains.
- Not tested against a real account, only synthetic data in Node; screens untested in a browser.
  `sw.js` `VERSION` is `v13`, `BUILD` `2026-11-27c`.

## Wrapped (2026-11-27)

`#/wrapped` (Life menu): the year as swipeable cards (CSS scroll-snap, dots, light/dark via the theme
tokens). `js/wrappedStats.js` is pure (rows in, cards out; a card only exists when there is something to
say, so a thin year is a short Wrapped), `js/views/wrapped.js` loads and draws. Year switcher: this year
and last.

- **Looks back over the whole year.** It reads `garmin_activities`, `garmin_days`, `garmin_sleep`, `hevy_workouts` and
  `hevy_sets` from 1 January through its own paged queries. It was written before device data stopped being floored (see
  "Fresh start": the floor is for plans, reviews and old plan logs, never Garmin or Hevy), so it could now use the shared
  helpers; it still works as it is.
- **Only device mirrors.** No tasks, goals, habits, journal or Giving up, with one exception: an opt-in
  checkbox on the screen (off by default, remembered in `localStorage` `life-wrapped-quit`) adds a single
  anonymous card, the longest current run in days across live quits, never a name. It is skipped while the
  private lock is on (`privateBlocked()`).
- Cards: activities and hours, climbing (if 100 m+), busiest month/weekday and longest active streak,
  miles run, longest run (and quickest 5 km+), Hevy sessions and favourite lift, tonnes lifted (1 t+) and
  heaviest set, average sleep and best night (needs 14+ nights), steps (14+ days), resting HR first vs last
  30 days (60+ days).
- Tested: `wrappedStats` with a synthetic year in Node (rows from the previous year are excluded), the card
  layout in Chromium at 390 px in light and dark. **Not tested:** loading real rows, or the screen inside
  the app. `sw.js` `VERSION` is `v16`, `BUILD` `2026-11-27f`. The card strip is `.wstrip`, **not** `.wrap`: `.top .wrap` is the header's container and the menu dropdown is positioned inside it, so a global `.wrap` rule with `overflow-x: auto` clipped the menu (fixed 2026-11-27).

## Load spikes, readiness history, mood, tests (2026-11-27)

- **Running-load warning** (`js/loadspike.js`, pure): the last 7 days of running km against the average of up
  to four earlier 7-day blocks. +30% warns, +50% is the amber "high" nudge on Today (under the niggle
  nudges). A block counts only if all of it is on or after the fresh-start floor (`since` = `LIFE_START`), it
  needs 2+ full blocks and a baseline of 8+ km a week. It uses your full running history for the baseline (device data is never floored), so it
  works from day one. Runs only. It is a nudge: the text says the plan may have asked for it.
- **Readiness history** (`readinessHistory()` in `readiness.js`, panel from `insights.js`, Health -> Progress): the
  score for every day in the span, computed on the fly from Garmin (**nothing is stored**), as a dot chart with a
  7-day line, Push / Normal / Easy counts, and how often you trained on each kind of day. It needs 7+ scored days.
- **Mood and energy** (`life.daily_mood`, migration `20261127120000_life_daily_mood.sql`, applied; one row per user
  per day, own-row RLS, authenticated only): two 1-5 tap rows on Today, tap again to clear, saved with
  `store.upsertOn('daily_mood', ..., 'user_id,mood_date')`. "Mood and sleep" on Progress compares them after
  nights at or above your median vs below (`moodLinks()` in `insightsStats.js`; 14+ days, 6+ per half).
  Included in the backup (`LIFE_TABLES`). Not private-by-design like Giving up: it is cached offline like the
  rest.
- **`insightsStats.js`** now holds the pure calculations for the habits-vs-sleep and mood-vs-sleep panels;
  `insights.js` only loads rows and draws.
- **Tests** (`life/tests/*.test.mjs`, Node's built-in runner, no package.json): `node --test "life/tests/*.test.mjs"`
  from the repo root (quote the glob; Node 22 treats a bare directory as a file). They cover the pure modules only
  (readiness, loadspike, insightsStats, streaks incl. slip patterns, wrappedStats, verdict, niggle, start).
  Anything that imports Supabase or touches the DOM can't run there. **When you add logic, put it in a pure module and
  add a test**; two bugs this month (a unit slip in the habits panel, a clashing CSS class) lived in untested code.
  The tests were mutation-checked (breaking a threshold, a unit and a verdict boundary fails them).
- `sw.js` `VERSION` is `v17`, `BUILD` `2026-11-27g`.

## Menu (2026-11-21)

Thirteen sections no longer fit a scrolling tab strip, so navigation is a **☰ menu** in the header
(`#menuBtn` opens `#tabs`, a dropdown of collapsible groups (`<details>`): Daily / Goals and growth / Life open to show their sections, the group holding the current section starts open; Giving up and Settings are single-item groups so they are plain links; the
current section's name sits next to "Life" as `#here`). `MENU` in `main.js` defines the groups; the
routing list `TABS` is unchanged. Closes on a choice, Escape or a tap outside. Tests must wait for
`#tabs a` with `state: 'attached'` because the menu is hidden until opened.

## Fresh start: Life begins 30 Nov 2026 (set 2026-11-27)

Life is a new plan that begins on **Monday 30 November 2026** (the same day the Edale plan starts; it was briefly 28 Nov and was moved back), with no reference to anything earlier.

- **One constant:** `LIFE_START` in `js/start.js` (and the same date in
  `supabase/functions/life-push`). Change both together.
- **Before the start: setup mode (not a holding screen).** The app is open, but `todayStr()` in
  `fit/utils.js` is clamped to `LIFE_START` (the real date is `realTodayStr()`; `setupMode()` is true
  until the start), so everything behaves as if it were 30 Nov: Today and Week show the first week as
  the current one, and ticks and logs made early are dated 30 Nov. A banner (`#setup`, `main.js`) says so.
  Nothing earlier is created, read, shown or prompted. `life-push` still sends nothing before the start
  (the cron call returns `before the start date`; redeployed 2026-11-27 as v8 with the new date). The old
  holding-screen code in `main.js` was unreachable (`beforeStart(todayStr())` is never true) and was removed on 2026-12-03, together with the setup-mode banner (`#setup`), which could only show before the start. `setupMode()` and `beforeStart()` stay in `fit/utils.js` / `start.js` (tested, harmless).
- **What the floor applies to (Chris, 2026-11-27: "the clean slate was about reviews and old plans, not my data").** The floor is for
  **plans, reviews and the old plan's logs**, never for device data:
  - **Floored** (`floorDate`, `FIRST_WEEK`, `LIFE_START` filters): goals, tasks, commitments and their repeats, habit checks, journal and reviews
    (`dueReviews()`, the Review screen's "in progress" buttons and past-reviews list, and the Sunday evening push ignore any period starting before
    the start, so there is no November, Q4 or pre-start-week review or prompt), the old plan's day-by-day food and training records
    (`fitness.daily_logs` statuses and `daily_checks`, so Progress's day-by-day grid and streaks start on 30 Nov), weekly check-ins (by `created_at`),
    Health's day/week pages and Week (can't step back before the week containing the start), and goal and Giving up start dates.
  - **Never floored** (the whole history is readable): **Garmin** (`fit/garmin.js`: activities, days, sleep, weigh-ins; so sleep, HRV, resting HR,
    steps, runs, the Progress charts, readiness, the load-spike baseline, and the notification function's readiness baseline all use everything
    synced), **Hevy** (`db.hevy.*`: the Lifts tab, PRs, 1RMs and progression), the **Progress weight chart** (weigh-ins come from Garmin and your
    own entries: `db.dailyLogs.listRange(..., { allHistory: true })`, while the same screen's food/training grid stays floored), and the
    **Wrapped** screen.
- **Existing data was archived, not deleted:** migration `20261127120000_life_fresh_start.sql`
  copied every user-data row into the private schema **`life_archive`** (RLS on, no policies, no
  grants, not exposed; readable only with the database owner's rights), then emptied the `life`
  tables. Settings keep Garmin and device prefs; `breaks`, `away`, `backup_started` and
  `last_backup` were removed. To look at the old rows: `select * from life_archive.goals` in
  the SQL editor. To delete them for good, drop the schema (ask first; it is irreversible).
- **Goals restored (2026-11-27, on request):** the 7 goals that were still active were copied back from
  `life_archive.goals` (migration `20261127140000_life_restore_active_goals.sql`, same ids), with start dates
  moved to 30 Nov, target dates in the past cleared (later ones kept) and last-progress dates cleared. The achieved
  goal and the one step completed before the start stay in the archive. Everything else (commitments, lists, notes)
  stays archived.
- **Old plan logs before the start** (food and training day statuses) are still in `fitness.*`, just
  never shown (Garmin and Hevy data are shown in full, see above). The Edale plan starts on 30 Nov, so Health shows no plan days for the first two.
- **Old apps:** `/goals/` and `/fitness/` are only redirect pages to Life (the second also keeps a
  manifest, icons and a worker that unregisters itself, so an installed home-screen icon lands in Life).
  Nothing in Life reads or writes the old `goals` schema; leave it alone. The `fitness` schema, the
  Garmin/Hevy Edge Functions and their cron stay: they are Life's backend (notes in
  `docs/fitness-backend.md`, plan seed data in `supabase/seed/fitness/`).
- **Testing:** browser suites that need a populated app can run against a copy of `life/` whose
  `start.js` says 2000-01-01; setup mode and the floors are tested against the real file with a fixed clock
  (Playwright `page.clock.install`, Supabase stubbed through the CDN script).

## Setup mode, progress pictures, Copy for Claude (2026-11-27)

- **Progress pictures** (`life.progress_pics`, migration `20261127130000_life_progress_pics.sql`, applied; own-row RLS): only a date and a
  short note per set, **never the pictures** (they stay on the phone and go to Claude by hand). Health -> Check-in has a "Progress
  pictures" panel (log a set, last six, delete, "Last taken N days ago"); Today nudges (`picsStatus()` in `progressPics.js`, pure) when a set
  is 14 days old, or when none has been logged by the end of the first week. The old daily "Progress pictures taken" Yes/No on "How did
  today go?" was removed so there is one source of truth (the `daily_logs.progress_pics` column stays in the database, unused).
- **Copy for Claude** (button on Health -> Check-in, `checkinText.js`, pure): puts the week's check-in on the clipboard as plain text (weight against
  the plan target, earlier weeks, leaks, win, hard thing, food and training day tallies, Garmin week via `garminWeek()`, average energy and mood,
  pictures logged, and a closing ask for honest comparison feedback). It reads the form as it is now, so unsaved edits are included. Missing things
  say "not recorded", never 0. `ui.js copyText()` falls back to a textarea for browsers without the async clipboard.
  The feedback itself is deliberately done in Chris's Claude fitness project, not in this app (no photo storage, no API key, nothing sensitive
  in the database).
- Both tables are in the backup (`LIFE_TABLES`). `sw.js` `VERSION` is `v19`, `BUILD` `2026-11-27i`.
- **Verified in a browser** (Chromium, Supabase stubbed, fake clock): on 27 Nov the app opens with the setup banner, the date reads Monday 30 November,
  Review offers only the week of 30 Nov, Check-in shows the pictures panel, Copy writes the expected text; on 1 Dec the banner is gone.

## Goal actions: one-offs and repeating (2026-11-27)

A goal's page (`views/goals.js`) now has two clearly separate things to do towards it, below the year / quarter / month steps:
- **Actions** (one-offs): a title and an optional due date, saved as a task linked to the goal (`life.tasks.goal_id`, no schema
  change). Listed overdue first, then due today, then later by date, then undated (`goalActions()` in `goalactions.js`, pure,
  tested); ticking one is the same `setTaskDone()` as anywhere, so it counts as progress on the goal; × deletes it; the five most
  recent done ones sit under a collapsed "Done". Dated ones appear on Today when due (and are carried over like any task),
  undated ones wait on the goal page and in To-dos. The page loads open tasks plus anything done in the last 14 days. The old
  "Today" box only showed actions due today, so anything dated later vanished from the goal.
- **Repeating**: the existing commitment form (how many, every day / week / month, "Repeat automatically"), unchanged underneath
  (`commitments` + `commitment_rules`, see "Recurring commitments"); only its heading changed ("Repeating", "Add a repeating action").
- Verified in Chromium with Supabase stubbed: the list order, the due labels, and the saved rows (`due_date` set or null, `goal_id`).
- **Notifications for due dates (2026-11-27):** the 7am morning brief (`supabase/functions/life-push`) now names goal actions that are
  **overdue, due today and due tomorrow**, each with its goal (`goalbrief.js`, plain JS with no Deno APIs so `life/tests/goalbrief.test.mjs`
  can test it): e.g. "Overdue: Pack the rucksack (Hike 1x per month)", "Goal actions today: ...", "Tomorrow: ...", three lines at most, three names
  per line then "+N more". Only open actions on **active** goals count (paused or dropped goals are silent). It is part of the existing morning
  brief, so it follows the same switch and time in Settings, stays silent before 30 Nov and on breaks, and the "N tasks due today" count is
  unchanged. There is no separate push at the moment a date arrives: dates have no time of day, so the brief is the right moment.
- **Evening line:** the evening reminder adds "Goal actions still open: ..." (overdue and due today, overdue first, same naming and caps,
  `goalActionsOpenTonight()`), **inside the existing "day isn't closed yet" condition**, so a closed day (which moves unfinished tasks to tomorrow)
  stays quiet. Redeployed as v10 (files: `index.ts`, `goalbrief.js`, `webpush.js`); the "Send test" button in Settings sends a real *morning* brief,
  which is the quickest live check (the evening one has no test button).
- **Readiness in the morning brief:** after the sleep line, e.g. "Readiness 31, Easy. Weakest: HRV 41 ms against 62 usual. Go easy on today's
  session, or swap it." (Push: "Readiness 82, Push. Good day to hit it."; Normal: just "Readiness 56, Normal."). Only when last night has synced
  (a score without sleep would mislead) and there is enough history (7+ baseline days, which your synced Garmin history already provides, so it works from day one). The
  function reads the same Garmin rows as the app (28 days, no floor). **`supabase/functions/life-push/readiness.js` is an exact copy of
  `life/js/readiness.js`** (a function bundle cannot import from the app folder); `life/tests/readinessline.test.mjs` fails if they differ, so
  change the app file, `cp` it over the function's copy, and redeploy. The line is built by `readinessline.js` (pure, tested). Redeployed as v11
  (files: `index.ts`, `goalbrief.js`, `readiness.js`, `readinessline.js`, `webpush.js`).
  `sw.js` `VERSION` is `v23`, `BUILD` `2026-11-27m`.

## Giving up: reasons and quotes (2026-11-27)

Each thing you give up can have any number of **reasons** (your own words) and **quotes** (with an optional "who said it"), in the new panel
"Reasons and quotes" on its card (also on a card whose start date is still in the future, so you can prepare). The original single "Why it
matters to you" from the Edit form stays and counts as the first, undeletable item ("change it in Edit"). Table `life.quit_reasons`
(migration `20261127150000_life_quit_reasons.sql`, applied): `kind` reason|quote, `body` 1-280 characters, `source` up to 80, own-row RLS,
authenticated only, **no grant to service_role** (checked), cascades with the quit.
- **Where they show:** the card shows **one a day** (`pickToday()` in `quitReasons.js`: steady within a day, moves on the next, offset per quit so two
  things are not in lockstep); the **craving timer shows up to six at once**. `cleanReason()` trims, caps, and drops the author on a plain reason.
- **Privacy, same as the rest of Giving up:** `sw.js` never caches `quit_reasons` (the no-cache regex is `quit(s|_slips|_cravings|_reasons)`),
  `backup.js` includes it only under "Include Giving up" (`PRIVATE_TABLES`), it is not in notifications, and `life-push` cannot read it.
  Today still shows only the alias/name and a day count, never a reason.
- Verified in Chromium with Supabase stubbed: the card pick, the panel list, saving a quote (with author) and a reason (author dropped), and the
  craving panel listing all of them. 6 new unit tests (`quitreasons.test.mjs`). `sw.js` `VERSION` is `v27`, `BUILD` `2026-11-27q`.

## Races: add, planned or booked, free-text results (2026-11-27)

Events (`views/events.js`) has two tabs, **Upcoming** and **Race results** (`#/events`, `#/events/results`). Data is in the `fitness` schema:
`races` (your training plan's races, `user_id` null and read-only, plus any you add, which are yours and can be deleted), `race_booked`
(your per-race booked flag) and `race_results`.
- **Add a race:** name, date, distance (free text, e.g. "10K"), Planned or Booked, optional note (`cleanRace()` in `races.js`, saved with
  `plan_version 'v2'` so it appears with the plan's races). Booked is stored in `race_booked`; the toggle button on every race row ("Booked ✓" /
  "Mark booked") sets it, plan races included. **Effective booked = your flag if you set one, else the plan's `status = 'entered'`**
  (`raceState()`), so Edale starts booked and an explicit "not booked" beats that. A Planned/Booked pill also shows on Today's "Coming up".
- **Results:** a race dated today or earlier with no result appears in **Races to log** at the top of Upcoming with an inline form: a plain text
  box (`type=text inputmode=text`, so the normal keyboard, not a number pad) for the time and an optional note. Saving **moves the race to Race
  results** (newest first, with an Edit and a remove ×; removing sends it back to Races to log). Races with a result also drop out of "Coming up".
- **The time is free text** (`race_results.finish_time_text`, up to 40 characters, kept exactly as typed: "49:30 chip", "1h 52m", "DNF at 8k").
  `finish_time_seconds` was the old required column; migration `20261127160000_fitness_race_results_free_text_time.sql` (applied) made it optional,
  added the text column, and a check that a result has one or the other. Seconds are filled in only when the text is clearly a time (`parseTime()`:
  "52:14" is minutes:seconds, write "1:52:00" for hours; anything else is null) and nothing depends on them. Older results (seconds only, like the
  Windmill 10k) display via `resultText()` as "50:41" / "1:52:14".
- `db.raceResults.upsert(userId, raceId, row)` now takes a `cleanResult()` row. Race results are in the backup (`FITNESS_TABLES`).
- Verified in Chromium (Supabase stubbed, clock set to 10 Dec) with the real races: Santa Dash under Races to log, saving "49:30 chip" (text kept, seconds
  null), adding a race as Booked (insert plus `race_booked`), toggling a plan race, and the Race results tab. 7 unit tests (`races.test.mjs`).
  `sw.js` `VERSION` is `v28`, `BUILD` `2026-11-27r`.

## Books (read or listen) (2026-11-27)

A **Books** tab inside Lists (`views/booksTab.js`, mounted by `views/lists.js`; pure logic in `js/books.js`, tests in `tests/books.test.mjs`).
Table `life.books` (own-row RLS, authenticated only): title, author, `format` (`book`|`audio`), `status` (`to_read`|`reading`|`read`),
rating 1-5, optional `goal_id`, `playbook_key`, started/finished dates. Labels follow the format: To read / Reading / Read for a book,
To listen / Listening / Listened for an audiobook. Finishing asks for a rating, sets the finished date, ticks a linked goal via `touchGoal`
and offers "Also mark the goal achieved". Playbook books not yet added get "+ Book" / "+ Audio". `backup.js` includes the table (`LIFE_TABLES`).

## Money (2026-11-27)

Menu item under Life (`views/money.js`; pure maths in `js/money.js`, tests in `tests/money.test.mjs`). **No expense tracking and no bank link**:
it holds only regular payments, savings goals and bill pots. Tabs: Overview, Pots, Payments.

- **Tables** (`life` schema, own-row RLS): `money_pots` (name, `kind` saving|bill, target, target_date, optional `monthly_amount`, optional `goal_id`),
  `money_deposits` (pot_id, amount, negative = money out, deposited_on, note; a pot's balance is the sum), `money_payments` (title, amount,
  `cadence` weekly|monthly|yearly|one_off, `next_due`, optional `pot_id`, `active`). Optional income and pay day (1-28, default 1st) live in
  `settings.data.money = { income, payday }`.
- **Privacy:** same rules as Giving up. Authenticated only; the service worker never caches the money tables; backup only with "Include Giving up and Money";
  the private app lock covers `#/money`; Today and Events only fetch money when `!privateBlocked()`. **The one exception:** `service_role` has SELECT on
  `life.money_payments` only, so `life-push` can name payments in the morning brief. Pots and deposits are unreadable by any function.
- **Pot maths (`potPlan`):** `left` = pay days from today to the target date (today's counts), plus one when this month's pay day has passed and
  nothing has been moved yet (the "owed this month" rule, so a late month doesn't raise later months' shares). A bill pot with no set monthly
  amount is told what to put aside (needed / left, rounded up to the penny); a set amount is checked against the target and reports "short" by how much,
  with the monthly figure that would fix it. **Moved £X** adds a deposit and syncs a linked goal (`current_value` for numeric goals, `last_progress_on`).
- **Regular monthly** = monthly + weekly payments only; yearly and one-off payments are covered by pots (or flagged "Make a pot").
- **USA trip pot** is seeded (migration `..._life_money_seed_usa_pot`): £4,500 by 30 Apr 2027, £500 a month, £1,500 opening deposit. At £500 it shows
  "£500 short"; £600 a month reaches the target. The goal itself was deliberately not changed; that decision is the user's.
- **Reminders:** Today nudges on pay day until transfers are ticked and for payments due in 3 days (`moneyNudges`); Events lists yearly/one-off payments
  as renewals; the morning brief adds "Going out: ..." via `paymentLines`. **`supabase/functions/life-push/money.js` is an exact copy of `life/js/money.js`**
  (a test fails if they differ; copy after every edit). Deploy `life-push` with index.ts, goalbrief.js, money.js, readiness.js, readinessline.js, webpush.js
  (`verify_jwt` off); deployed as v13.
- `sw.js` `VERSION` is `v30`, `BUILD` `2026-11-27t`.

## Hevy weight and scheduled Hevy sync (2026-11-30)

`hevy-sync` (deployed v4, `verify_jwt` off, own auth) now also reads Hevy **body measurements** and copies each weight into
`fitness.daily_logs.weight_kg` for any day that has none typed or Garmin-filled (a typed or earlier value always wins; a later change
in Hevy does not overwrite it). It also runs by itself: `pg_cron` job `hevy-sync-tick` (`20,50 * * * *`, migration
`..._fitness_hevy_sync_cron`) posts with the same `x-cron-key` as `garmin-sync` (`fitness.garmin_config.cron_key`), for the user in
`hevy_sync_state`. So workouts, lifts and weigh-ins arrive without opening the app. 401 with no session, 403 with a wrong key.

## Hevy auto-tick of the day's lift (2026-11-30)

`hevy-sync` (deployed v5) ticks `session:lift` for a day when a Hevy workout **with logged sets** has a **title equal to the day's planned lift session**
(`plan_days.session` after any day swap; case-insensitive, trimmed: "Full Body #1" matches, "Full Body #1 (copy)" and "Afternoon workout" don't). A **Weights pick**
(`pick:weights`) matches the picked session name instead; a Cardio-only pick is skipped. Dates are London dates, from 30 Nov 2026, looking back 7 days.
`fitness.hevy_autoticks` (one row per day, like `garmin_autoticks`) remembers the day, so **unticking by hand sticks**. Never unticks anything. Runs on the half-hourly cron.
The app (`fit/day.js` `hevyHtml`) shows what Hevy has for the day: "Ticked from Hevy"; "ticks on the next sync"; a lift that doesn't match the plan (not ticked, tick it yourself);
or, on a day with no lift planned, "You lifted today ... use Swap with another day" (the swap section opens). Once swapped so the day matches, the next sync ticks it.
Runs are still ticked from Garmin (`session:run`). Tested live on 30 Nov (Full Body #1 ticked).

## Today books, stage menu, goal fixes (2026-11-30)

- **Today** has a **Books** panel (`#books`, hidden when empty) listing what you are reading or listening to (author, "since" date, stage pill, link to Lists -> Books); to read and finished are never shown (`nowOn()` in `books.js`).
- **Books stage** is now a menu on each row (To read / Reading / Read, or To listen / Listening / Listened), not a next-stage button: `moveTo()` sets any stage; choosing Read opens the rating panel (and "also mark the goal achieved") first.
- **No "no commitment" nudge for a goal that has not started** (`start_date > today`): Today skips it entirely, including the stalled check.
- **Goal pace marker** (the line on the progress bar) uses `goalExpectedExact()` (unrounded), so it moves a little every day; the whole-percent figure in the text is unchanged. The goal maths moved to `js/goalmath.js` (pure, tested; `lib.js` re-exports it).
- **A steps goal never reads 100% from ticking steps** (`goalPct` caps at 99) until you press Mark achieved (then 100), because repeating commitments or more steps may follow; the goal page says so when every step is ticked. Numeric goals are unchanged.
- **Blank page after a deploy (fixed 2026-11-30; superseded 2026-12-03 by cache-first, which can't mix versions at all):** the worker's network-first fetch used the browser's HTTP cache (GitHub Pages sends `max-age=600`), so right after a release a new module could load next to a stale cached one that lacked an export, the module graph failed and the app stayed blank. Same-origin requests in `networkFirst` now use `cache: 'no-cache'` (revalidate). Until a device has the new worker, a hard refresh (Ctrl+Shift+R) or waiting ten minutes clears it.
- **Blank page when signed out (fixed 2026-11-30):** `main.js` skipped the first session answer when it was "signed out" (`lastUser` started as `null`, the same as a signed-out answer), so neither the sign-in screen nor the app was ever shown; a session that had expired looked like a dead blank page. `lastUser` now starts `undefined`.
- `sw.js` `VERSION` is `v33`, `BUILD` `2026-11-30c`.
- **Giving up start dates can be in the past (2026-11-30, on request):** the Start date field has no minimum, so a run that began before 30 Nov counts from the real day (a personal streak, not part of the fresh-start plan). Slips still must fall between the start date and today. `sw.js` `VERSION` is `v34`, `BUILD` `2026-11-30d`.

## UFC schedule (2026-11-30)

Events -> **UFC** tab (`#/events/ufc`): the next 8 Monday-to-Sunday weeks (this week, next week, then "Week of ..."; empty weeks say "No UFC event"), each event with date, UK start times per group
(Early prelims / Prelims / Main card, with the day when the main card falls after midnight UK time), venue, the main event, and a collapsed **Full card** (every bout, main card first, weight class and records).
`js/ufc.js` is pure (parse, group, week split, UK time; `tests/ufc.test.mjs`) plus `loadUfc()`. **Data is ESPN's public keyless scoreboard feed**
(`site.api.espn.com/apis/site/v2/sports/mma/ufc/scoreboard?dates=YYYYMMDD-YYYYMMDD`, allows browser requests, no key, nothing about you is sent), fetched on opening the tab and kept in
`localStorage` `life-ufc` so the last answer shows offline (with a note). The service worker ignores it (cross-origin). It is an unofficial feed: if ESPN changes its shape or blocks it, the tab shows
"Couldn't load the schedule" with Try again, and the rest of Events is unaffected. A bout's start time is the card segment's time; ESPN often only lists the main card once a card is announced.
`sw.js` `VERSION` is `v35`, `BUILD` `2026-11-30e`.

## Diet tab and meal prep (2026-11-30)

Reviewed the old Fitness app first (see `git show cab0202^:fitness/js/views/week.js` and `plan.js`): its **Week** screen had *Prep tasks* and *Shopping list* (ticks in `fitness.week_list_ticks`), and its **Plan** screen had the **Nutrition** section (day-type tabs, scaled meals, rules). Life had kept only the shopping list (Lists -> Shopping); the prep tasks (`buildPrepTasks` in `fit/weekLists.js`) and the plan view were not shown. Now:
- **Health -> Diet** (`views/diet.js`): a tab per day type (lift, run, long run, sunday), every meal as a dropdown (name, time, kcal and protein on the line, foods inside, same look as Today's meals; "Open all meals" / "Close all"), scaled to your current weight (same `buildDay` as Today), the day total, which weekday is which type, and the plan's rules (collapsed). Opens on today's type. Read-only.
- **Meal prep** (`views/mealprep.js`, `buildPrepMeals()` in `fit/weekLists.js`, tests `tests/mealprep.test.mjs`), a panel under the Week page (`#/week`): the two cooking sessions (Monday to Wednesday, prepped Sunday evening or Monday morning; Thursday to Sunday, prepped Wednesday or Thursday). **Each meal to prep is a tick row** ("Monday lunch: 170 g 5% beef mince (cooked), 180 g White rice (cooked), 150 g Cooked veg"), with the plan's own quantities scaled to your weight. A meal is included when it uses a batch-cooked staple (mince, chicken, rice, sweet potato); breakfasts and shakes are not, and the chicken swap isn't listed. Progress bar, "Done" when all ticked, "Tick the whole session", and a collapsed "Cook in bulk: totals for this session" with the old per-ingredient totals (raw weights) for shopping and cooking. From **Friday** the coming week's list also shows. Ticks are `week_list_ticks` rows with `list = 'prep'`, key `meal:<date>:<slot>`, per week. Hidden outside the nutrition plan. The Week page's own content draws into `#weekmain` so ticking here never reloads it.
- **Today nudge on prep days** (`prepNudge()` in `mealprep.js`, `prepDue()` in `weekLists.js`, tested): a warn nudge "Meal prep day: Monday to Wednesday (next week) has 9 meals still to prep..." with an "Open meal prep" button. **Sunday**: next week's Monday-to-Wednesday session; **Monday**: this week's, if still not fully ticked; **Wednesday and Thursday**: Thursday to Sunday. It disappears once every meal in that session is ticked, and never shows on other days, outside the nutrition plan, or on a break (the break banner replaces all nudges).
- The shopping list is unchanged (Lists -> Shopping).
- `sw.js` `VERSION` is `v39`, `BUILD` `2026-11-30i`.

## Weigh-in source and the books goal (2026-11-30)

- **Weigh-ins come from Hevy or are typed, never Garmin** (this supersedes the older "Weigh-ins" notes in the Garmin and Hevy sections). `fitness.daily_logs.weight_source` = `manual` | `hevy` | `garmin` (migration `..._fitness_daily_logs_weight_source`). Typing a weight on Today / Health -> Day saves `manual`, which **always wins**. `hevy-sync` (v7) copies Hevy body weights as `hevy`, **and refreshes them when Hevy changes** (rounded to the column's 2 decimals), but never touches a `manual` one; a row with no source (typed before the column) counts as manual unless it equals Hevy's value. `garmin-sync` (v4) **no longer copies the scale into `daily_logs`** (`fillWeighIns` returns 0); readings still land in `garmin_weights`, unused. The 40 older Garmin-filled days stay `garmin` unless Hevy has that day (Hevy then replaces them). The day screen says where the weigh-in came from.
- **Reading goals are one goal, not one per book.** "Read The War of Art" and "Read Born to Run" were deleted; there is now **"Read or listen to 12 books"** (numeric 0 to 12, 30 Nov 2026 to 30 Nov 2027, `auto_source = 'books_finished'`, check constraint widened). `syncBookGoals()` in `fit/feed.js` (run by every `syncFit`, so Today, Week and Goals) sets its current value to the books finished (read **or** listened) since the goal's start (`finishedSince()` in `books.js`, tested). Its value field is read-only ("Counts the books you finish"). The daily "Read 1 chapter" commitment moved onto it. The Books tab's "For a goal" list leaves this goal out (it follows finished books by itself); linking a book to another goal still ticks that goal on finish. The 95 kg goal was deliberately left as it was (review after the first week back).
- `sw.js` `VERSION` is `v40`, `BUILD` `2026-11-30j`.

## Cut phase diet (plan_version `v5`, 2026-11-30)

A second nutrition plan, **`v5` "aggressive cut"** (source: `supabase/seed/fitness/data/edale-50km-nutrition-cut-plan-v5.json`, migration `..._fitness_nutrition_cut_plan_v5`), replaces v4's deficit from **Mon 7 Dec 2026** to **Sun 21 Feb 2027**, or until the weekly average weight reaches **94 kg**, whichever is first. Week 1 (30 Nov to 6 Dec) is v4 as written; **v4 itself is untouched and is what the app returns to.**
- **Four day types** (lift 1883, run 2072, long run 2946, rest 1763 kcal; weekly average 2072) with **fixed quantities**: `buildDay` never scales them to weight (`ctx.fixed`). Sunday is `rest_day` (4 meals, no pre-training). Protein floor 175 g (my choice; the doc only gave an aim of 180-190), aim 185.
- **Which plan applies is decided in `js/nutplan.js`** (pure, `tests/nutplan.test.mjs`): `planFor(nut, date, force?)`, `keyFor()`, `cutStatus()`. `loadNutrition()` loads v4 as `nut.plan/dayTypes/...` and v5 as `nut.cut`. Everything that builds a day goes through `buildDay`, so Today, Week, meal prep and the shopping list pick up the cut automatically; `feed.js` counts meals ticked against the right plan's day types; `day.js` reads `day.proteinFloor`.
- **Overrides** (`rules.overrides` on the v5 row): the **half marathon Sun 10 Jan** uses v4 food: Fri 8 and Sat 9 Jan = v4 `run_day`, Sun 10 Jan (race day) = v4 `long_run_day` (my reading of "fuel the race fully": it also scales to the race distance). Edit that list to change it.
- **Diet tab** (`views/diet.js`): a switch between **Cut phase** and **Base plan (v4)** (opens on the cut from a week before it starts), a status line, the cut's own rules (food rules, weekly-average weight checkpoints, guardrails that add 200 kcal of carbs, fixed rules, change log).
- **Today nudge when the target is reached** (`cutStatus` -> `reached`: weekly average at or under 94 kg): "Cut target reached... go back to v4, after applying the cut's swaps to it (no blueberries, banana post-training, 190 g dinner mince)". **Ending it is by hand**: set `nutrition_plans.end_date` for `v5` to the day before and apply those swaps to v4's day types; the app never switches silently. Do not apply them to v4 before then (week 1 is v4 as written).
- **Weight checkpoints** were also written to `fitness.plan_weeks.weight_target_kg_monday` (Progress chart targets): 30 Nov 100.8 (the starting weight, my addition), 7 Dec 99.3, 14 Dec 98.5, 21 Dec 97.7, 28 Dec 96.9, 4 Jan 96.1, 11 Jan 95.3, 18 Jan 94.5, 25 Jan and 1 Feb 94.0.
- **Not built:** the guardrail triggers (lift strength drop, knee, sleep, weight falling over 1.2 kg a week) are shown as text only; nothing checks them yet. The 7-day weight average used for the 94 kg check is `effectiveWeight()` (average of this week's weigh-ins).
- `sw.js` `VERSION` is `v41`, `BUILD` `2026-11-30k`.

## Training history (2026-12-01)

**Health -> History** (`#/health/history`, `views/history.js`; pure logic in `js/history.js`, tests in `tests/history.test.mjs`): past workouts from **Hevy and Garmin in one list**. Period switch **Past week / month / quarter** (7 / 30 / 91 days) with "Earlier" and "Later" to step back one whole period at a time. Tiles for the period (sessions, active time, lifts with sets and tonnes lifted, run km, walk and hike km, metres climbed) with the change against the same length before it; **week by week** bars (Monday to Sunday) for the month and quarter; then every workout newest first grouped by day, with filter chips (All / Lifts / Runs / Walks and hikes / Other). Rows show time, sets and volume (lifts), distance, pace, heart rate and climb, plus **Hevy / Garmin** source pills; a lift opens to its exercises and sets (warm-up sets are left out of counts and volume).
- **A lift in both sources shows once** (the watch records strength sessions too): per day, each Hevy workout is paired with a Garmin `strength_training` activity by closest start time; the merged row keeps Hevy's sets and volume and Garmin's time, heart rate and load. A Garmin-only strength session still lists (no exercises); a Hevy-only workout shows its own duration.
- Hevy sets are loaded for the displayed period only (so a quarter is a handful of pages); the previous period's totals use workouts and activities only (no volume comparison). Device data, never floored to the fresh start.
- `sw.js` `VERSION` is `v42`, `BUILD` `2026-12-01a`.

## Catch up on a past day, and the notification check (2026-12-01)

- **Past days** (`#/today/<date>`, `views/pastday.js`): Today has "‹ Yesterday" and a date picker at the top; a past day shows that day's tasks (done on it, or first due on it even if since carried over), habits, mood and energy, and its training and food (`mountDay`, so sessions, meals and the weigh-in tick as on the day). **A task ticked there counts as done on THAT day** (`setTaskDone(task, done, on)`; the commitment count and repeat still apply). Never a future day, nothing before 30 Nov 2026; "Back to today" and prev/next day arrows. `life.tasks.due_first` (migration `..._life_tasks_due_first`) keeps the original due date when `carryOver()` or "Close the day" moves an unfinished task forward, so yesterday's misses still show under yesterday. `taskday.js` (pure, tested) picks the tasks.
- **Notifications check** (Settings -> Notifications -> "Check why they might not arrive", `diagnosePush()` in `pwa.js`): ticks off browser support (iPhone needs the Home Screen app), permission, the background worker, the browser subscription, **the device row saved in `life.push_subscriptions`**, and the server answering. Found 2026-12-01: **no device had ever been saved** (`push_subscriptions` empty, and `life-push` had only ever been called by cron, never from the app). Settings used to say "On for this device" from the browser subscription alone; it now also needs the saved row (otherwise "Not working yet" + **Fix this device**, which re-saves it). Turning notifications on now sends a real test immediately and reports the result. Delivery to a real phone could not be tested from the build environment.
- **Backup fix (2026-12-01):** the backup failed with "daily_mood: column daily_mood.id does not exist" because `backup.js` pages every table ordered by `created_at, id` unless `ORDER` says otherwise, and `daily_mood` (primary key `user_id, mood_date`) has no `id`. `ORDER` now has `daily_mood: ['mood_date']`. **Any new table without an `id` column needs an `ORDER` entry**, or the backup breaks. Checked against the live columns of every backed-up table.
- `sw.js` `VERSION` is `v45`, `BUILD` `2026-12-01d`.

## More notifications, pay day options and salary (2026-12-02)

- **Six scheduled notifications** from `life-push` (deployed v14; the tick runs every 15 minutes and each kind is sent once a day per device, from its time up to 3 hours later, never on a break). Settings -> Notifications has a switch and a time for each (`settings.data.notify`, keys `<kind>_on` and `<kind>`; defaults all on): **morning** 07:00, **evening** 21:00 (as before; the Sunday review prompt is part of the evening one), **prep** 17:00 (meal prep: Sunday for next week's Monday to Wednesday, Wednesday and Thursday for Thursday to Sunday, saying how many of the three meals a day are still unticked in `week_list_ticks`), **payday** 08:00 (on the pay day, a plain "move this month's money into your pots", **no amounts**: the function can read only the pay day setting, never pots or deposits), **events** 18:00 ("Tomorrow: ..." for events and races, and "Race week: ..." for a race exactly 7 days away), **weigh** 08:30 (weekdays, only if no weight is logged yet today). The morning brief also says "Cut target reached" when the cut's weekly average (3+ weigh-ins in 7 days) is at or under the plan's target. New `last_prep_on`, `last_payday_on`, `last_events_on`, `last_weigh_on` columns on `life.push_subscriptions`; `service_role` got read-only `select` on `fitness.nutrition_plans` and `fitness.week_list_ticks` (migration `..._life_push_more_kinds`). Redeploy files: `index.ts`, `goalbrief.js`, `readiness.js`, `readinessline.js`, `money.js`, `webpush.js`.
- **Pay day options** (`money.js`): a day of the month (1 to 28) **or the last working day of the month** (`LWD = 'last_working_day'`), chosen in Money -> Overview -> "Pay day and take-home". "Last working day" skips weekends and **UK (England and Wales) bank holidays** (`ukBankHolidays()`: New Year, Good Friday, Easter Monday, early May, spring, summer, Christmas and Boxing Day with substitutes), so May 2027 pays on Fri 28 May. `payDayInMonth()` is used by `payDates`, `potPlan` (the "owed this month" rule), the transfers nudge on Today and the pay day notification.
- **Salary and tax code** (`js/pay.js`, pure, `tests/pay.test.mjs`): enter an annual gross salary and a tax code (blank = 1257L) and the app works out **take-home a month** for 2026/27 (income tax from the code's allowance, 20% / 40% over £37,700 taxable / 45% over £125,140, allowance taper over £100,000, plus employee NI 8% to £50,270 and 2% above) and uses it as the income in the Overview's "left" figure (an income typed by hand is used only when there is no salary). Handles L, M, N, T codes, K codes, BR, D0, D1, 0T and NT. **An estimate**: no pension, student loan or salary sacrifice, tax spread evenly (not cumulative), and Scottish codes use England/Wales/NI rates with a warning. Stored in `settings.data.money = { income, payday, salary, tax_code }`; the salary stays in the browser-side settings only (the function never reads it).
- `sw.js` `VERSION` is `v46`, `BUILD` `2026-12-02a`.

## Garmin runs: tick when they match, actual vs planned when they don't (2026-12-02)

`garmin-sync` (v5) ticks `session:run` only when the day's running **covers the plan**: on a planned run or race day the day's runs (5+ minutes each, added together, so a warm-up counts) must reach **at least 85% of the planned distance** (`plan_days.distance_km`; more is fine). A short run is **not ticked**. An optional "run or walk/hike" day (`hike_or_run`, `walk`) ticks on any 20 minutes of running, walking or hiking; a Cardio pick keeps the old rule (any matching activity of 5+ minutes). Still once per day (`garmin_autoticks`), so unticking by hand sticks, and a later run the same day can still tick it.
- **The app says which it is** (`garminFlagHtml()` in `fit/day.js`, the rule in `js/runmatch.js`, pure, `tests/runmatch.test.mjs`; the sync uses the same 85% rule, change both together): "Ticked from Garmin: 3.2 mi against 3 mi planned"; "Garmin has 3.2 mi ... It ticks the session on the next sync"; **short**: "Garmin has 1.6 mi of running today, against 3 mi planned (54%), so I haven't ticked it. Tick it yourself if it counts."; **off plan** (a run on a lift or rest day): "You ran today ... but today isn't a run day in the plan. Use Swap with another day", which opens the swap panel and ticks on the next sync once the day matches (the same pattern as the Hevy lift flag). The older "From Garmin" block with plan against ran for the day is unchanged.
- First live check: the 3.2 mile run on 1 Dec against the planned 3 mile easy run ticked. The new rule has not yet been seen turning a real short run away.
- `sw.js` `VERSION` is `v47`, `BUILD` `2026-12-02b`.

## Cut plan updated: mince 200 g (2026-12-03), and the checkpoint comparison

- The cut plan (v5) file was updated: **every 5% beef mince serving is 200 g cooked** (lunch and dinner, every day type). Day totals: lift 1949 kcal / 197.5 g protein, run 2138 / 203.0, long run 3095 / 215.6, rest 1829 / 188.8; weekly average about 2150. Source `supabase/seed/fitness/data/edale-50km-nutrition-cut-plan-v5.json` (replaced); data-only migration `20261203090000_fitness_nutrition_cut_plan_v5_mince_200g.sql` rewrites the existing v5 plan, four day types and phase (no table or column change; protein floor 180 and aim 190 from "180-190 minimum"; planned deficit 780 = 2930 - 2150). **Applied** (checked live 2026-12-04: the v5 row's status reads "Updated 3 Dec: all mince 200 g").
- **A fixed plan shows its stored totals exactly** (`buildDay`: meal and day totals come from the plan's own `totals`, never added up again; every other plan still adds up its items). They agree with the item sums for this file.
- **Weekly-average checkpoints against your weight** (`checkpointFor()` in `nutplan.js`, tested): the Diet tab's cut view says "Checkpoint from Mon 14 Dec: 98.5 kg (weekly average). Your weekly average is 99.0 kg. You are 0.5 kg above it. Next: 97.7 kg from Mon 21 Dec." `rules.weight_checkpoints` accepts numbers, "about 99.3 (...)" text and date ranges. `food_rules`, `guardrails`, `fixed_rules` and the change log are shown as reference notes in the same view (unchanged).
- Why a Hevy session wasn't ticked (2026-12-03): the Full Body #2 workout was **created in Hevy at 06:03 on 3 Dec** (back-dated to start on 2 Dec), so no earlier sync could have seen it; the 06:19 sync pulled it and ticked it (autotick row for 2 Dec). Late-logged workouts tick on the next half-hourly sync.
- `sw.js` `VERSION` is `v48`, `BUILD` `2026-12-03a`.

## Speed (2026-12-03)

Today took ~3 s to draw at phone latency (measured locally: Supabase stubbed with 150 ms a request) and every
tick re-read the whole screen. Now ~0.9 s, and adding a task is 8 requests instead of 37.

- **Service worker: cache-first for the app's own files.** Before, every open revalidated all ~80 modules
  with the server (network-first + `cache: 'no-cache'`), one import level at a time, so a weak signal meant a
  long blank screen. Now `FILES` is precached per `VERSION` and served from the cache (index.html included),
  so a repeat open fetches no code at all. **Consequence: an edit reaches phones only when `VERSION` in
  `sw.js` is bumped** (the rule was already "bump `VERSION` and `BUILD` together each release"; it is now
  load-bearing). **Every new JS file must be added to `FILES`** (`js/start.js` was missing: after an update,
  opening offline would have failed, because `main.js` imports it). A one-liner to check:
  `for f in $(find js -name '*.js'); do grep -q "'$f'" sw.js || echo MISSING $f; done`.
  "Get the latest version" still works: a script `fetch` with `cache: 'reload'` (destination `''`) bypasses
  the cache; a browser reload or pull-to-refresh doesn't (it would refetch everything). Supabase reads stay
  network-first; Giving up and Money stay uncached.
- **supabase-js pinned** to `@2.119.2` in `index.html` and `sw.js` `CDN` (keep the two in step), loaded with
  `defer`. `@2` was a moving target, so it could never be served from the cache safely. Google Fonts are
  kept in a `life-fonts` cache.
- **Today (`views/today.js`) reads everything side by side.** `loadCore()` (goals, tasks, habits, checks,
  close, commitments, steps) and `loadExtras()` (events, reviews, settings, quits, niggles, mood, Garmin
  activities, pics, money, books, meal prep, cut) run in one `Promise.all`; the day card, Recovery, trips and
  the race countdown start at the same moment instead of after. `syncFit` runs **after** the first draw and
  redraws the commitments when it finishes. A tick/add/delete calls `refresh()`, which re-reads `loadCore()`
  only. **When adding a panel to Today**, put its read in `loadExtras()` wrapped in `safe()`, never as
  another `await` after the others.
- **Shared reads:** `store.settings.get()` shares one read for 5 s (each caller gets its own copy; `save()`
  drops it); `loadNutrition()` shares one in-flight request and fetches v4 and v5 together;
  `db.getDayBundle()` shares a request only while one for the same date is in flight (never caches);
  `syncFit()` shares a sync of the same week for 8 s (Today → Week → Goals no longer repeat it); Week and
  Goals pass `{ force: true }` on a refresh after a change, as does Today's day card.
- **Fewer round trips:** `ensureRecurring()` reads rules and existing rows together; `loadCountdowns()`
  reads payments alongside events; `trip.js` uses `store.userId()` instead of `auth.getUser()` (a call to the
  auth server on every Today open); `main.js` loads breaks (`loadAway()`) alongside the view's code.
- **Double taps:** `ui.js wire()` ignores a second tap on a button or form that is still saving (inputs and
  checkboxes are not guarded, so their state can't drift from the screen).
- Database: the advisors show nothing for `life` (tables are small, policies already fine); the lag was
  round trips, not queries.
- `sw.js` `VERSION` is `v49`, `BUILD` `2026-12-03b`.
- 2026-12-04: a duplicate "Hike 1x per month" showed on Today because a monthly repeat made during setup mode (27 Nov) created a **November** row; the week of 30 Nov touches November and December, so both months' rows showed. The empty November row was deleted (`ensureRecurring()` never recreates a month before `LIFE_START`). Expect the same double only if a pre-start monthly row exists; none do now.
- Same day: the "Life starts on" holding screen and the setup-mode banner were removed (both unreachable after 30 Nov). Decided against showing saved data instantly while fresh data loads: Today waits for live data. `sw.js` `VERSION` is `v50`, `BUILD` `2026-12-03c`.

## Stair climber: its own Wednesday PM session (2026-12-04)

The Edale plan's stair climber used to be a `finisher` text on Wednesday's Full Body #2. Since lifting V2 it is **its own
session**: Wednesday evening, at least 6 h after the morning lift, capped at 20 min, **optional (the first thing to drop in a
busy week)**, Hevy routine "V2 Stair" (folder "50K Race Template V2"). Only the plan changed; no logged tick, log or swap was touched.

- **Backup first:** `fitness_archive.plan_days_20261204` (all 294 v2 rows as they were) and `fitness_archive.functions_20261204`
  (the old `get_day_bundle()`), migration `20261204100000_...backup_before_stairs`. Private schema like `life_archive` (RLS on, no
  policies, no grants); the advisor's "RLS enabled, no policy" INFO for both is expected.
- **More than one session per date** (migration `20261204100100_fitness_plan_days_multi_session`): `plan_days.type` allows `stair`;
  new columns `time_of_day` (AM/PM), `min_gap_hours`, `hevy_routine`, `session_order` (1 = the day's main session).
  `get_day_bundle()` returns **every** plan row for the date (after a swap) in `session_order`, stair rows as `session_type`
  `'stair'`, with those fields in `plan_day`. Verified identical to the old function for all 294 dates apart from the new keys.
- **Data** (migration `20261204100200_fitness_plan_stair_sessions`): each of the 32 Wednesday finishers became a row `day_id`
  `<wNN-wed>-pm`, `session` "Stair climber", PM, 6 h gap, `time_cap_min` 20, optional, `session_order` 2; duration and effort
  from the old text (15 or 20 min RPE 4-5, Low; 10 min in the deload weeks 30 Dec and 1 Sep; the three interval weeks 10 Mar to
  7 Apr: 20 min "4 x 3 min at RPE 6-7", Moderate; USA weeks 19 and 26 May: `venue_hint` `hotel`, "stair climber or incline
  walk"). Plus **Wed 9 Dec** (week 2 had no finisher; added on request): 15 min RPE 4-5. 33 in all; the lift rows got `time_of_day`
  'AM' and `finisher` null. Seed JSON (`supabase/seed/fitness/data/edale-50km-training-plan-v2.json`) updated to match.
- **App:** `fit/day.js` draws each session as its own card; the stair card is dashed, says "Optional · Drop this first in a busy
  week", shows PM, minutes, effort, the 6 h gap and the Hevy routine. **Ticks are per session**: `session:stair` is separate from
  `session:lift` (same `daily_checks`, new id). Swap labels join a date's sessions ("Full Body #2 + Stair climber");
  `loadSwap()`'s `planByDate` is now date -> array of rows.
- **Weekly count** (`js/sessions.js trainingCounts`, tested in `tests/sessions.test.mjs`): `fit_training` counts **sessions,
  not dates**: each date has a main slot and a stair slot. Stairs count as **planned even though optional** (Chris's choice), so
  each of the 33 stair weeks has one more planned session. Two main ticks on one date still count once, as before.
- **Garmin** (`garmin-sync` v6): on a date with a stair row, a `stair_climbing` / `indoor_cardio` / `elliptical` activity (plus
  walking for the hotel variant; **never** `strength_training`, which is how the watch logs the lift) lasting 60% of the planned
  minutes ticks `session:stair`. Same rule as `sessions.js stairTypeOk/stairMatch`; change both together. `garmin_autoticks` is
  now keyed `(user_id, log_date, item_id)` (migration `20261204100300_...autoticks_per_item`), so a day can hold a run and a stair
  autotick; still once per tick, so unticking by hand sticks. The stair card says "Ticked from Garmin" or "ticks on the next sync".
- **Not done (skipped on request):** pushing the stair session to the Garmin watch calendar. Hevy auto-tick is unchanged (lifts only).
- `sw.js` `VERSION` is `v51` (added `js/sessions.js`), `BUILD` `2026-12-04a`.

## Not built yet

(The day swap is on both Today and Health → Day: `fit/day.js` shows it in compact and full mode.)

A search over goals, and offline *writing* (offline is read-only by design).

## Testing

Pure logic has checked-in unit tests (`life/tests`, see above). For screens, no browser test files are checked in. Approach used: serve the repo with `python3 -m http.server`,
drive Chromium with Playwright, seed `localStorage` `cm-apps-auth` with a fake session,
and answer `*.supabase.co` requests from an in-memory PostgREST stand-in built from
`supabase/seed/fitness/data/*.json` (the CDN script is served from a local `npm` copy). Offline: register the service worker on localhost, set
`PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS=1` (or the worker's own fetches bypass the
mock), visit screens, then `context.setOffline(true)` and reload. Headless Chromium always
reports `Notification.permission` as `denied`; override it in an init script to test the
Settings flow. Installability: CDP `Page.getInstallabilityErrors` returned none. **The mock
does not enforce RLS or run the real `get_day_bundle()`**; `life-push` was exercised live
(cron key accepted, wrong key 403, no session 401) but no real device has subscribed yet.
