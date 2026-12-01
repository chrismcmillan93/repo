-- The day a task was first due, kept when an unfinished task is carried over to a later day, so a past day can still list (and tick) what was due on it.
alter table life.tasks add column due_first date;
update life.tasks set due_first = due_date where due_first is null and due_date is not null;
