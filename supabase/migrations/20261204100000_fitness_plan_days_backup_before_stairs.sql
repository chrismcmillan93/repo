-- Snapshot before the stair climber becomes its own Wednesday session (2026-12-04).
-- A private copy of every v2 plan_days row and the current get_day_bundle() definition,
-- so the change can be compared or rolled back. Same pattern as life_archive: RLS on,
-- no policies, no grants, schema not exposed (readable only with the owner's rights).
create schema if not exists fitness_archive;
revoke all on schema fitness_archive from public, anon, authenticated, service_role;

create table fitness_archive.plan_days_20261204 as
  select * from fitness.plan_days where plan_version = 'v2';
alter table fitness_archive.plan_days_20261204 enable row level security;
revoke all on fitness_archive.plan_days_20261204 from public, anon, authenticated, service_role;
comment on table fitness_archive.plan_days_20261204 is 'fitness.plan_days (v2) as it was before the stair sessions migration, 2026-12-04.';

create table fitness_archive.functions_20261204 as
  select 'fitness.get_day_bundle(date)'::text as name,
         pg_get_functiondef('fitness.get_day_bundle(date)'::regprocedure) as definition;
alter table fitness_archive.functions_20261204 enable row level security;
revoke all on fitness_archive.functions_20261204 from public, anon, authenticated, service_role;
comment on table fitness_archive.functions_20261204 is 'Function definitions as they were before the stair sessions migration, 2026-12-04.';
