// Health -> Diet: the whole meal plan in one place, for planning and meal prep. A tab per day type (lift day, run day,
// long run day, rest day ...) showing every meal and its foods scaled to your current weight, the day's totals, which
// weekday is which type, and the plan's own rules. Read-only: ticking meals eaten is on Today and Health -> Day.
import { esc, wire, empty } from '../ui.js';
import { todayStr, formatDateShort, addDays } from '../fit/utils.js';
import { loadNutrition, inNutritionPlan, buildDay, effectiveWeight, describeScaling, adjustEnabled, dayTotalsLine, planFor, keyFor, cutStatus, checkpointFor } from '../fit/nutrition.js';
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

const money = (n) => Math.round(Number(n));

// The cut phase's own rules, from the plan row (rules jsonb): what it is, ends, food rules, the guardrails that add carbs back, the
// fixed rules and the weekly-average weight checkpoints. Text comes straight from the plan.
function cutRulesHtml(plan, weekly){
  const r = plan.rules || {}, g = r.guardrails || {};
  const group = (title, body) => `<details class="drop" data-k="cut-${esc(title)}"><summary>${esc(title)}</summary>${body}</details>`;
  const cps = Object.entries(r.weight_checkpoints || {});
  return `<section class="panel"><h2>Cut phase rules</h2>
    <p class="hint">${esc(r.ends || '')}</p>
    ${group('Food rules', list(r.food_rules))}
    ${group('Weekly average weight checkpoints (Mondays)', `<ul class="plan-rule-list">${cps.map(([d, w]) => `<li><b>${esc(d)}</b>: ${esc(w)}${typeof w === 'number' ? ' kg' : ''}</li>`).join('')}</ul><p class="hint">Weigh-ins: morning, before food, after toilet.</p>`)}
    ${group('Guardrails: when to add carbs back', `<p><b>${esc(g.action || '')}</b> if any of these happen:</p>${list(g.triggers)}`)}
    ${group('Fixed rules', list(r.fixed_rules))}
    ${r.changes_log ? group('Changes', list(r.changes_log)) : ''}
    ${r.note ? `<p class="hint">${esc(r.note)}</p>` : ''}
    <p class="hint">Weekly average ${weekly} kcal a day. Protein aim ${esc((r.protein_target_g || {}).aim || '')} g.</p>
  </section>`;
}

export async function renderDiet(body){
  const today = todayStr();
  const nut = await loadNutrition();
  if (!nut) { body.innerHTML = `<section class="panel">${empty('The meal plan is not loaded.')}</section>`; return; }
  const refDate = inNutritionPlan(nut, today) ? today : nut.plan.start_date;
  const weightInfo = await effectiveWeight(userId(), refDate);
  const status = cutStatus(nut, today, weightInfo.weight);
  // Two plans to look at: the cut phase (fixed quantities) and the base v4 plan (scaled to your weight). Open on the cut once it is
  // within a week of starting or running; otherwise on v4.
  const soon = nut.cut && status.state !== 'ended' && status.state !== 'none' && today >= addDays(status.startsOn, -7);
  const plans = [['v5', 'Cut phase'], ['v4', 'Base plan (v4)']].filter(([id]) => id === 'v4' || nut.cut);
  let which = soon ? 'v5' : 'v4';
  let active = null;

  const build = (id) => {
    const date = id === 'v5' ? nut.cut.plan.start_date : refDate;
    const ctx = planFor(nut, date, id);
    const days = Object.fromEntries(ctx.dayTypeList.map((t) => [t.key, buildDay(nut, { date, plan: id, weight: weightInfo.weight, enabled: adjustEnabled(), key: t.key })]));
    return { ctx, days };
  };
  const built = Object.fromEntries(plans.map(([id]) => [id, build(id)]));
  const todayKey = (id) => { const ctx = planFor(nut, today); return ctx.version === id && inNutritionPlan(nut, today) ? keyFor(nut, today) : null; };

  // This week's checkpoint (weekly average, Mondays) against your weekly average so far.
  const checkpointLine = () => {
    const { current, next } = checkpointFor((nut.cut.plan.rules || {}).weight_checkpoints, today);
    if (!current) return '';
    const avgNow = weightInfo.weight;
    const gap = avgNow == null ? null : Math.round((avgNow - current.kg) * 10) / 10;
    const verdict = gap == null ? 'No weigh-ins this week yet.' : gap <= 0 ? `You are ${Math.abs(gap)} kg under it.` : `You are ${gap} kg above it.`;
    return `<p class="hint"><b>Checkpoint from ${formatDateShort(current.date)}: ${current.approx ? 'about ' : ''}${current.kg} kg</b> (weekly average). ${avgNow != null ? `Your weekly average is ${avgNow} kg. ` : ''}${verdict}${next ? ` Next: ${next.approx ? 'about ' : ''}${next.kg} kg from ${formatDateShort(next.date)}.` : ''}</p>`;
  };

  const statusLine = () => {
    if (!nut.cut) return '';
    const fmt = formatDateShort;
    const avg = weightInfo.weight != null ? ` Your weekly average is ${weightInfo.weight} kg.` : '';
    if (status.state === 'before') return `<p class="hint"><b>The cut starts ${fmt(status.startsOn)}.</b> Until then the base plan (v4) applies.${avg} It runs until the weekly average reaches ${status.targetKg} kg or ${fmt(status.endsOn)}, whichever comes first.</p>`;
    if (status.state === 'active') return `<p class="hint"><b>The cut is on</b> (since ${fmt(status.startsOn)}, until ${status.targetKg} kg or ${fmt(status.endsOn)}).${avg}</p>${checkpointLine()}`;
    if (status.state === 'reached') return `<p class="hint"><b>You are at or under ${status.targetKg} kg.</b> Time to go back to the base plan (v4).${avg}</p>`;
    return `<p class="hint">The cut phase has ended (${fmt(status.endsOn)}). The base plan (v4) applies.</p>`;
  };

  const draw = () => {
    const { ctx, days } = built[which];
    if (!active || !days[active]) active = todayKey(which) && days[todayKey(which)] ? todayKey(which) : ctx.dayTypeList[0].key;
    const day = days[active], tk = todayKey(which);
    const weekly = which === 'v5' ? money(ctx.plan.planned_avg_kcal) : money(nut.plan.planned_avg_kcal);
    body.innerHTML = `<section class="panel"><h2>Your diet <small>${esc(ctx.plan.title || 'Nutrition plan')}</small></h2>
        ${plans.length > 1 ? `<div class="seg">${plans.map(([id, label]) => `<button type="button" class="${id === which ? 'on' : ''}" data-act="dietplan" data-id="${id}">${esc(label)}</button>`).join('')}</div>` : ''}
        ${statusLine()}
        <div class="seg">${ctx.dayTypeList.map((t) => `<button type="button" class="${t.key === active ? 'on' : ''}" data-act="dietday" data-id="${esc(t.key)}">${esc(t.label)}${t.key === tk ? ' · today' : ''}</button>`).join('')}</div>
        <p class="hint">${esc(describeScaling(day, weightInfo))}${day.appliesTo ? ` Applies to: ${esc(day.appliesTo)}.` : ''}</p>
        ${day.meals.map((m, i) => mealHtml(m, `${which}-${day.key}`, i)).join('')}
        <div class="btns"><button type="button" class="btn sm" data-act="dietopen">Open all meals</button><button type="button" class="btn sm" data-act="dietclose">Close all</button></div>
        <div class="row"><span class="rt"><span class="rtitle"><b>Day total</b></span><span class="rmeta"><span>${esc(dayTotalsLine(day.totals))}</span></span></span></div>
        ${day.key === 'long_run_day' && which === 'v4' ? '<p class="hint">Long run days also move with that week\'s long run distance; Today and Week apply it.</p>' : ''}</section>
      <section class="panel"><h2>Which day is which</h2>${DOW.map((d) => { const k = ctx.plan.week_map[d], t = ctx.dayTypes[k]; return t ? `<div class="row"><span class="rt"><span class="rtitle">${FULL[d]}</span></span><span class="right">${esc(t.label)}</span></div>` : ''; }).join('')}
        <p class="hint">Weights or Both picked on Today gives lift-day meals, Cardio gives run-day meals. ${which === 'v5' ? `The cut runs from ${formatDateShort(ctx.plan.start_date)} to ${formatDateShort(ctx.plan.end_date)}, with the base plan on Fri 8, Sat 9 and Sun 10 Jan for the half marathon.` : `Plan from ${formatDateShort(nut.plan.start_date)} to ${formatDateShort(nut.plan.end_date)}.`}</p></section>
      ${which === 'v5' ? cutRulesHtml(ctx.plan, weekly) : rulesHtml(nut.plan)}`;
  };
  draw();
  const keepOpen = (fn) => { const open = new Set(Array.from(body.querySelectorAll('details[open]')).map((d) => d.dataset.k)); fn(); body.querySelectorAll('details').forEach((d) => { if (open.has(d.dataset.k)) d.open = true; }); };
  wire(body, {
    dietopen(){ body.querySelectorAll('.meal details').forEach((d) => { d.open = true; }); },
    dietclose(){ body.querySelectorAll('.meal details').forEach((d) => { d.open = false; }); },
    dietplan(n){ which = n.dataset.id; active = null; draw(); },
    dietday(n){ keepOpen(() => { active = n.dataset.id; draw(); }); }
  });
}
