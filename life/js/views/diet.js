// Health -> Diet: the whole meal plan in one place, for planning and meal prep. A tab per day type (lift day, run day,
// long run day, rest day ...) showing every meal and its foods scaled to your current weight, the day's totals, which
// weekday is which type, and the plan's own rules. Read-only: ticking meals eaten is on Today and Health -> Day.
import { esc, wire, empty } from '../ui.js';
import { todayStr, formatDateShort } from '../fit/utils.js';
import { loadNutrition, inNutritionPlan, buildDay, effectiveWeight, describeScaling, adjustEnabled, dayTotalsLine } from '../fit/nutrition.js';
import { userId } from '../store.js';

const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const FULL = { Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday', Sat: 'Saturday', Sun: 'Sunday' };
const list = (items) => `<ul class="plan-rule-list">${(items || []).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;

function qty(f){
  if (f.quantity == null) return '';
  return f.unit === 'g' ? `${f.quantity} g` : f.unit === 'whole' ? `${f.quantity}` : `${f.quantity} ${f.unit || ''}`.trim();
}

const food = (f) => `<li class="${f.is_swap_option ? 'swap' : ''}"><span><b>${esc(f.name)}</b><em>${f.kcal ?? 0} kcal · ${f.protein_g ?? 0}g protein · ${f.carbs_g ?? 0}g carbs · ${f.fat_g ?? 0}g fat</em></span><span class="qty">${esc(qty(f))}</span></li>`;

// One meal as a dropdown (the same look as Today's meals, without the eaten tick): name, time, kcal and protein on the
// line, foods inside.
function mealHtml(m, dayKey, i){
  const main = m.foods.filter((f) => !f.is_swap_option), swaps = m.foods.filter((f) => f.is_swap_option);
  return `<div class="meal"><details class="drop" data-k="diet-${esc(dayKey)}-${i}"><summary><span class="rtitle">${esc(m.name)}</span> <span class="hint">${esc(m.time_label || '')}</span>
      <span class="mm">${m.kcal} kcal · ${m.protein_g}g protein</span></summary>
      <ul class="foods">${main.map(food).join('')}</ul>
      ${swaps.length ? `<p class="sub">Or swap the protein for</p><ul class="foods">${swaps.map(food).join('')}</ul>` : ''}
    </details></div>`;
}

function rulesHtml(plan){
  const r = plan.rules || {}, dinner = r.dinner_rule || {}, lr = r.long_run_scaling || {}, inRun = lr.in_run_carbs_g_per_hour || {};
  const group = (title, body) => `<details class="drop" data-k="rule-${esc(title)}"><summary>${esc(title)}</summary>${body}</details>`;
  return `<section class="panel"><h2>Nutrition rules</h2>
    ${r.food_rules ? group('Food rules', list(r.food_rules)) : ''}
    ${dinner.default ? group('Dinner and the chicken swap', `<p>${esc(dinner.default)}</p><p>${esc(dinner.chicken_swap || '')}</p><p class="hint">${esc(dinner.note || '')}</p>`) : ''}
    ${r.treat_slot ? group('Treat slot', `<p>${esc((r.treat_slot.days || []).join(' and '))}: ${esc(r.treat_slot.rule)}</p>`) : ''}
    ${lr.reference ? group('Long runs and gels', `<p>${esc(lr.reference)}</p><p>${esc(lr.how || '')}</p><p>${esc(lr.gel_note || '')}</p>${list(Object.entries(inRun).map(([k, v]) => `${k.replace(/_/g, ' ')}: ${v} g/h`))}`) : ''}
    ${(r.phase_rules || []).length ? group('Phases', `<ul class="plan-rule-list">${r.phase_rules.map((p) => `<li><b>${esc(p.weeks)}</b>: ${esc(p.rule)}</li>`).join('')}</ul>`) : ''}
    ${(r.adjust_rules || []).length ? group('If the scale stalls or drops too fast', list(r.adjust_rules)) : ''}
  </section>`;
}

export async function renderDiet(body){
  const today = todayStr();
  const nut = await loadNutrition();
  if (!nut) { body.innerHTML = `<section class="panel">${empty('The meal plan is not loaded.')}</section>`; return; }
  const refDate = inNutritionPlan(nut, today) ? today : nut.plan.start_date;
  const weightInfo = await effectiveWeight(userId(), refDate);
  const days = Object.fromEntries(nut.dayTypeList.map((t) => [t.key, buildDay(nut, { date: refDate, weight: weightInfo.weight, enabled: adjustEnabled(), key: t.key })]));
  const todayKey = inNutritionPlan(nut, today) ? nut.plan.week_map[DOW[(new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7]] : null;
  let active = todayKey && days[todayKey] ? todayKey : nut.dayTypeList[0].key;

  const draw = () => {
    const day = days[active];
    body.innerHTML = `<section class="panel"><h2>Your diet <small>${esc(nut.plan.title || 'Nutrition plan')}</small></h2>
        <div class="seg">${nut.dayTypeList.map((t) => `<button type="button" class="${t.key === active ? 'on' : ''}" data-act="dietday" data-id="${esc(t.key)}">${esc(t.label)}${t.key === todayKey ? ' · today' : ''}</button>`).join('')}</div>
        <p class="hint">${esc(describeScaling(day, weightInfo))}${day.appliesTo ? ` Applies to: ${esc(day.appliesTo)}.` : ''}</p>
        ${day.meals.map((m, i) => mealHtml(m, day.key, i)).join('')}
        <div class="btns"><button type="button" class="btn sm" data-act="dietopen">Open all meals</button><button type="button" class="btn sm" data-act="dietclose">Close all</button></div>
        <div class="row"><span class="rt"><span class="rtitle"><b>Day total</b></span><span class="rmeta"><span>${esc(dayTotalsLine(day.totals))}</span></span></span></div>
        ${day.key === 'long_run_day' ? '<p class="hint">Long run days also move with that week\'s long run distance; Today and Week apply it.</p>' : ''}</section>
      <section class="panel"><h2>Which day is which</h2>${DOW.map((d) => { const k = nut.plan.week_map[d], t = nut.dayTypes[k]; return t ? `<div class="row"><span class="rt"><span class="rtitle">${FULL[d]}</span></span><span class="right">${esc(t.label)}</span></div>` : ''; }).join('')}
        <p class="hint">Weights or Both picked on Today gives lift-day meals, Cardio gives run-day meals. Plan from ${formatDateShort(nut.plan.start_date)} to ${formatDateShort(nut.plan.end_date)}.</p></section>
      ${rulesHtml(nut.plan)}`;
  };
  draw();
  wire(body, {
    dietopen(){ body.querySelectorAll('.meal details').forEach((d) => { d.open = true; }); },
    dietclose(){ body.querySelectorAll('.meal details').forEach((d) => { d.open = false; }); },
    dietday(n){ const open = new Set(Array.from(body.querySelectorAll('details[open]')).map((d) => d.dataset.k)); active = n.dataset.id; draw(); body.querySelectorAll('details').forEach((d) => { if (open.has(d.dataset.k)) d.open = true; }); } });
}
