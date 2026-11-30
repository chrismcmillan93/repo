-- A Hevy workout whose title matches the day's planned (or picked) lift session ticks that session once.
-- The row stays if the tick is later removed by hand, which is what stops the next sync ticking it again.
-- Written only by the `hevy-sync` Edge Function (service role); the browser reads its own rows.
create table fitness.hevy_autoticks (
  user_id         uuid        not null references auth.users(id) on delete cascade,
  log_date        date        not null,
  item_id         text        not null,
  hevy_workout_id text        not null,
  created_at      timestamptz not null default now(),
  primary key (user_id, log_date)
);
alter table fitness.hevy_autoticks enable row level security;
create policy "own rows read" on fitness.hevy_autoticks for select to authenticated using (user_id = (select auth.uid()));
grant select on fitness.hevy_autoticks to authenticated;
grant select, insert, update, delete on fitness.hevy_autoticks to service_role;
