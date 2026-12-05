-- garmin_autoticks: one row per day per tick, not per day (2026-12-04). A Wednesday can now be
-- ticked twice from Garmin: the stair climber (session:stair) as well as a run (session:run) if a
-- swap puts one there. Existing rows (all session:run) are unchanged. garmin-sync is redeployed with
-- onConflict 'user_id,log_date,item_id' straight after this.
alter table fitness.garmin_autoticks drop constraint garmin_autoticks_pkey;
alter table fitness.garmin_autoticks add primary key (user_id, log_date, item_id);
