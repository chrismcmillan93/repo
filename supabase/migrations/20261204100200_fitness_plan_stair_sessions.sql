-- The stair climber is its own Wednesday PM session (lifting V2, since 2 Dec 2026), not a
-- finisher on the Full Body #2 lift. Plan data only: logged ticks, logs and swaps are not touched
-- (every finisher is dated 16 Dec 2026 or later; 9 Dec is added on request and is also future).
--
-- For every v2 Wednesday lift with a stair finisher, a new row on the same date:
--   day_id '<lift day_id>-pm', type 'stair', session 'Stair climber', time_of_day 'PM',
--   min_gap_hours 6, hevy_routine 'V2 Stair', optional, time_cap_min 20 (capped at 20 min),
--   session_order 2, and from the old finisher text:
--     "Stair climber N min after the lift, RPE 4-5" (N = 10, 15 or 20) -> N min, 'RPE 4-5', Low
--     "Stair climber 20 min: 4 x 3 min at RPE 6-7, 2 min easy between (replaces hill reps)"
--        -> 20 min, the interval text as effort, Moderate
--     "Optional hotel stair climber or incline walk 20 min, RPE 4-5" (USA weeks)
--        -> 20 min, 'RPE 4-5 (stair climber or incline walk)', venue_hint 'hotel', Low
-- plus week 2 (Wed 9 Dec 2026, which had no finisher): 15 min, 'RPE 4-5', Low.
-- The lift rows get time_of_day 'AM' and finisher null. Backup: fitness_archive.plan_days_20261204.
do $$
declare
  n_finishers int;
  n_inserted int;
  n_updated int;
begin
  select count(*) into n_finishers from fitness.plan_days
    where plan_version = 'v2' and dow = 'Wed' and type = 'lift' and finisher ~* 'stair climber';
  if n_finishers <> 32 then raise exception 'expected 32 stair finishers, found %', n_finishers; end if;

  insert into fitness.plan_days (plan_version, week_number, day_id, date, dow, type, session,
      effort, duration_min, time_cap_min, venue_hint, optional, load_label,
      time_of_day, min_gap_hours, hevy_routine, session_order)
  select plan_version, week_number, day_id || '-pm', date, 'Wed', 'stair', 'Stair climber',
    case when finisher ~* '4 x 3 min' then '4 x 3 min at RPE 6-7, 2 min easy between (replaces hill reps)'
         when finisher ~* 'hotel' then 'RPE 4-5 (stair climber or incline walk)'
         else 'RPE 4-5' end,
    (regexp_match(finisher, '(\d+) min'))[1]::int,
    20,
    case when finisher ~* 'hotel' then 'hotel' end,
    true,
    case when finisher ~* '4 x 3 min' then 'Moderate' else 'Low' end,
    'PM', 6, 'V2 Stair', 2
  from fitness.plan_days
  where plan_version = 'v2' and dow = 'Wed' and type = 'lift' and finisher ~* 'stair climber';
  get diagnostics n_inserted = row_count;

  -- Week 2: Wed 9 Dec 2026 (no finisher in the plan; added on request).
  insert into fitness.plan_days (plan_version, week_number, day_id, date, dow, type, session,
      effort, duration_min, time_cap_min, optional, load_label,
      time_of_day, min_gap_hours, hevy_routine, session_order)
  select plan_version, week_number, 'w02-wed-pm', date, 'Wed', 'stair', 'Stair climber',
    'RPE 4-5', 15, 20, true, 'Low', 'PM', 6, 'V2 Stair', 2
  from fitness.plan_days where plan_version = 'v2' and day_id = 'w02-wed' and type = 'lift';
  get diagnostics n_updated = row_count;
  n_inserted := n_inserted + n_updated;
  if n_inserted <> 33 then raise exception 'expected 33 stair sessions, inserted %', n_inserted; end if;

  update fitness.plan_days set time_of_day = 'AM', finisher = null
    where plan_version = 'v2' and type = 'lift'
      and day_id in (select replace(day_id, '-pm', '') from fitness.plan_days where plan_version = 'v2' and type = 'stair');
  get diagnostics n_updated = row_count;
  if n_updated <> 33 then raise exception 'expected 33 lift rows updated, updated %', n_updated; end if;

  if exists (select 1 from fitness.plan_days where plan_version = 'v2' and finisher is not null) then
    raise exception 'a finisher is still set';
  end if;
end $$;
