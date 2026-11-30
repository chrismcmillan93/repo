-- Where a weigh-in came from: 'manual' (typed in the app), 'hevy' (copied from Hevy body measurements) or 'garmin' (copied from the
-- Garmin scale before that was switched off). null = typed before this column existed, treated as manual unless it equals Hevy's value.
alter table fitness.daily_logs add column weight_source text check (weight_source in ('manual', 'hevy', 'garmin'));

update fitness.daily_logs d set weight_source = 'garmin'
where d.weight_kg is not null and exists (select 1 from fitness.garmin_weights g where g.user_id = d.user_id and g.day = d.log_date and g.filled_log);
