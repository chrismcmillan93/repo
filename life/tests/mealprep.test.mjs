import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPrepMeals, foodText } from '../js/fit/weekLists.js';

const f = (name, quantity, unit, kcal = 100, extra = {}) => ({ name, quantity, unit, kcal, ...extra });
const meal = (slot, name, foods) => ({ slot_order: slot, name, foods });
const dayOf = (date, meals) => ({ date, day: { meals } });
const week = ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'].map((d) => dayOf(d, [
  meal(1, 'Pre-training', [f('Banana', 1, 'whole')]),
  meal(2, 'Post-training breakfast', [f('Eggs (scrambled/fried)', 5, 'whole'), f('Porridge oats, dry weight', 60, 'g'), f('Cooked peppers/veg', 100, 'g')]),
  meal(3, 'Lunch', [f('5% beef mince (cooked)', 120, 'g'), f('White rice (cooked)', 340, 'g'), f('Cooked veg', 150, 'g'), f('Black coffee', 1, 'cup', 0)]),
  meal(4, 'Dinner + fruit', [f('5% beef mince (cooked)', 160, 'g'), f('Sweet potato (baked)', 300, 'g'), f('Chicken breast, swap for the mince', 140, 'g', 205, { is_swap_option: true })])
]));

test('foodText: grams, whole items and other units', () => {
  assert.equal(foodText(f('White rice (cooked)', 340, 'g')), '340 g White rice (cooked)');
  assert.equal(foodText(f('Eggs', 5, 'whole')), '5 Eggs');
  assert.equal(foodText(f('Cooking oil', 1, 'tsp')), '1 tsp Cooking oil');
});
test('buildPrepMeals: two sessions, only meals with something to cook, swap and zero-calorie extras left out', () => {
  const out = buildPrepMeals(week);
  assert.deepEqual(out.map((b) => b.label), ['Monday to Wednesday', 'Thursday to Sunday']);
  assert.equal(out[0].meals.length, 6); // lunch and dinner on Mon, Tue, Wed
  assert.equal(out[1].meals.length, 8);
  const mon = out[0].meals[0];
  assert.equal(mon.title, 'Monday lunch');
  assert.equal(mon.key, 'meal:2026-11-30:3');
  assert.deepEqual(mon.foods, ['120 g 5% beef mince (cooked)', '340 g White rice (cooked)', '150 g Cooked veg']);
  assert.equal(out[0].meals[1].title, 'Monday dinner');
  assert.ok(!out[0].meals[1].foods.some((x) => /swap/i.test(x)));
});
test('buildPrepMeals: days outside the plan are skipped', () => {
  const partial = week.map((d, i) => (i < 3 ? { date: d.date, day: null } : d));
  assert.deepEqual(buildPrepMeals(partial).map((b) => b.label), ['Thursday to Sunday']);
});

import { prepDue } from '../js/fit/weekLists.js';
test('prepDue: Sunday and Monday for Mon-Wed, Wednesday and Thursday for Thu-Sun, nothing else', () => {
  assert.deepEqual(prepDue(7), { week: 'next', batch: 0 });
  assert.deepEqual(prepDue(1), { week: 'this', batch: 0 });
  assert.deepEqual(prepDue(3), { week: 'this', batch: 1 });
  assert.deepEqual(prepDue(4), { week: 'this', batch: 1 });
  for (const d of [2, 5, 6]) assert.equal(prepDue(d), null);
});
