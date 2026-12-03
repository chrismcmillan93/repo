// Small rendering and event helpers shared by every view.
import { escapeHtml, toast } from './fit/utils.js';

export const esc = escapeHtml;

// pct fill, optional "where you should be" marker, optional colour class.
export function bar(pct, exp, cls){
  const p = Math.max(0, Math.min(100, Number(pct) || 0));
  return `<div class="bar ${cls || ''}"><span style="width:${p}%"></span>${exp != null ? `<i style="left:${Math.max(0, Math.min(100, exp))}%" title="Where you should be by today"></i>` : ''}</div>`;
}

export function pill(text, cls){
  return `<span class="pill ${cls || ''}">${esc(text)}</span>`;
}

// Copy text to the clipboard; falls back to a hidden textarea where the async API is unavailable (some PWAs, older iOS).
export async function copyText(text){
  try { await navigator.clipboard.writeText(text); return true; } catch (_) { /* try the fallback */ }
  try {
    const t = document.createElement('textarea');
    t.value = text; t.setAttribute('readonly', ''); t.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
    document.body.appendChild(t); t.select(); t.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    t.remove();
    return ok;
  } catch (_) { return false; }
}

export function empty(text){
  return `<p class="hint">${esc(text)}</p>`;
}

export function options(list, selected, blank){
  return (blank != null ? `<option value="">${esc(blank)}</option>` : '')
    + list.map(([v, label]) => `<option value="${esc(v)}" ${String(selected ?? '') === String(v) ? 'selected' : ''}>${esc(label)}</option>`).join('');
}

// One delegated listener set per view root. Buttons/links fire on click,
// inputs/selects on change, forms on submit; handler = acts[data-act].
export function wire(el, acts){
  async function run(node, e){
    const fn = acts[node.dataset.act];
    if (!fn) return;
    // A button or form already saving ignores a second tap (on a slow connection a double tap on "Add" used to save twice).
    // Checkboxes, selects and text fields are left alone: dropping their second change would leave the screen out of step.
    const guard = !node.matches('input, select, textarea');
    if (guard && node.dataset.busy) return;
    if (guard) node.dataset.busy = '1';
    try { await fn(node, e); } catch (err) { console.error(err); toast(String(err.message || 'Something went wrong').replace(/^(Type)?Error:\s*/, '')); }
    finally { if (guard) delete node.dataset.busy; }
  }
  el.addEventListener('click', (e) => {
    const n = e.target.closest('[data-act]');
    if (n && !n.matches('input, select, textarea, form')) run(n, e);
  });
  el.addEventListener('change', (e) => {
    const n = e.target.closest('input[data-act], select[data-act], textarea[data-act]');
    if (n) run(n, e);
  });
  el.addEventListener('submit', (e) => {
    const f = e.target.closest('form[data-act]');
    if (f) { e.preventDefault(); run(f, e); }
  });
}

export function formData(form){
  return Object.fromEntries(new FormData(form).entries());
}

export function money(n){
  return '£' + Number(n || 0).toLocaleString('en-GB', { maximumFractionDigits: 2 });
}
