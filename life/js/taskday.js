// Which tasks belong to a given day, for the past-day catch-up view (views/pastday.js). Pure, so it can be tested on its own.
// A task belongs to a day when it was done on it, or (still open) first due or put in the top three on it. `due_first` keeps the
// original due date when an unfinished task is carried over to a later day, so yesterday's misses still show under yesterday.
export const dueOn = (t) => t.due_first || t.due_date;

export function tasksForDay(tasks, date){
  const done = tasks.filter((t) => t.status === 'done' && t.done_on === date);
  const open = tasks.filter((t) => t.status !== 'done' && (dueOn(t) === date || t.top_date === date));
  return { open, done };
}
