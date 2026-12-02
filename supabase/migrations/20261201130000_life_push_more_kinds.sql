-- More scheduled notifications from life-push: meal prep, pay day, events and races, weigh-in. Each is sent at most once a day per device,
-- so each needs its own "last sent" date next to last_morning_on / last_evening_on.
alter table life.push_subscriptions
  add column last_prep_on date,
  add column last_payday_on date,
  add column last_events_on date,
  add column last_weigh_on date;

-- Read-only access for the notification function (service_role): the cut plan's end rule (the morning brief says when the weekly average
-- reaches the target) and which meal-prep meals are ticked (so the prep reminder stops once they are done). Nothing private.
grant select on fitness.nutrition_plans to service_role;
grant select on fitness.week_list_ticks to service_role;
