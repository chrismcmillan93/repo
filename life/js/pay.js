// Take-home pay from a gross salary and a tax code: income tax and employee National Insurance for 2026/27 (England, Wales and
// Northern Ireland rates), worked out as a full year and shared over 12 months. An ESTIMATE: it ignores pension, student loan,
// salary sacrifice, benefits in kind and month-by-month cumulative tax, so a payslip can differ by a little. Pure (no network, no
// DOM), so it can be tested on its own (tests/pay.test.mjs).
export const TAX_YEAR = '2026/27';
const PERSONAL_ALLOWANCE = 12570, BASIC_BAND = 37700, ADDITIONAL_FROM = 125140, TAPER_FROM = 100000;
const NI_PT = 12570, NI_UEL = 50270, NI_MAIN = 0.08, NI_UPPER = 0.02;
const r2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

// '1257L' -> { allowance: 12570 } (the code number times ten), 'BR' -> { flat: 0.2 }, 'K475' -> { allowance: -4750 }, '0T' -> { allowance: 0 }, 'NT' -> { none: true }.
// A leading S (Scotland) or C (Wales) is accepted; Scottish rates are different and are not used (see the note in the result). null if unreadable.
export function parseTaxCode(code){
  const c = String(code || '1257L').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const m = c.match(/^([SC])?(.*)$/), scottish = m[1] === 'S', rest = m[2];
  if (rest === 'NT') return { none: true, scottish, standard: false };
  if (rest === 'BR') return { flat: 0.2, scottish, standard: false };
  if (rest === 'D0') return { flat: 0.4, scottish, standard: false };
  if (rest === 'D1') return { flat: 0.45, scottish, standard: false };
  if (rest === '0T') return { allowance: 0, scottish, standard: false };
  let k = rest.match(/^K(\d{1,4})(?:W1|M1|X)?$/);
  if (k) return { allowance: -(Number(k[1]) * 10), scottish, standard: false };
  k = rest.match(/^(\d{1,4})[LMNPTVY](?:W1|M1|X)?$/);
  if (k) return { allowance: Number(k[1]) * 10, scottish, standard: rest.endsWith('L') || /L(W1|M1|X)$/.test(rest) };
  return null;
}

export function incomeTax(gross, tc){
  if (tc.none) return 0;
  if (tc.flat != null) return gross * tc.flat;
  let allowance = tc.allowance;
  // Above £100,000 the allowance shrinks by £1 for every £2; HMRC does this through the tax code, so apply it to a standard code.
  if (tc.standard && gross > TAPER_FROM) allowance = Math.max(0, allowance - (gross - TAPER_FROM) / 2);
  const taxable = Math.max(0, gross - allowance);
  const basic = Math.min(taxable, BASIC_BAND), higher = Math.max(0, Math.min(taxable, ADDITIONAL_FROM) - BASIC_BAND), additional = Math.max(0, taxable - ADDITIONAL_FROM);
  return basic * 0.2 + higher * 0.4 + additional * 0.45;
}

export function nationalInsurance(gross){
  return Math.max(0, Math.min(gross, NI_UEL) - NI_PT) * NI_MAIN + Math.max(0, gross - NI_UEL) * NI_UPPER;
}

// -> null when there is no salary or the code can't be read; otherwise { annual: {gross, tax, ni, net}, monthly: {...}, notes }.
export function takeHome({ salary, taxCode } = {}){
  const gross = Number(salary);
  if (!(gross > 0)) return null;
  const tc = parseTaxCode(taxCode || '1257L');
  if (!tc) return null;
  const tax = incomeTax(gross, tc), ni = nationalInsurance(gross), net = gross - tax - ni;
  const notes = [];
  if (tc.scottish) notes.push('Scottish income tax bands are different; this used the England, Wales and Northern Ireland rates, so it is only roughly right.');
  notes.push(`Estimate for ${TAX_YEAR}: income tax and National Insurance only. No pension, student loan or salary sacrifice, and tax spread evenly over the year.`);
  const m = (v) => r2(v / 12);
  return { annual: { gross: r2(gross), tax: r2(tax), ni: r2(ni), net: r2(net) }, monthly: { gross: m(gross), tax: m(tax), ni: m(ni), net: m(net) }, notes };
}
