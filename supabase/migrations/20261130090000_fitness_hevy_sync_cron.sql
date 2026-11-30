-- Every half hour, ask hevy-sync to pull new workouts and Hevy body weight, so the app never needs
-- opening to sync. Same pattern as garmin-sync-tick: the job proves itself with the key only the
-- database and the functions can read (fitness.garmin_config.cron_key).
select cron.schedule(
  'hevy-sync-tick',
  '20,50 * * * *',
  $cron$
  select net.http_post(
    url := 'https://bcrmbuiuekklpocpllpw.supabase.co/functions/v1/hevy-sync',
    headers := jsonb_build_object('content-type', 'application/json', 'x-cron-key', (select cron_key from fitness.garmin_config where id = 1)),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000
  );
  $cron$
);
