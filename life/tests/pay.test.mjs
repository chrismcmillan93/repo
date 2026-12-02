import test from 'node:test';
import assert from 'node:assert/strict';
import { takeHome, parseTaxCode, incomeTax, nationalInsurance } from '../js/pay.js';

test('tax codes', () => {
  assert.deepEqual(parseTaxCode('1257L'), { allowance: 12570, scottish: false, standard: true });
  assert.equal(parseTaxCode('s1257l').scottish, true);
  assert.equal(parseTaxCode('BR').flat, 0.2); assert.equal(parseTaxCode('D0').flat, 0.4); assert.equal(parseTaxCode('NT').none, true);
  assert.equal(parseTaxCode('0T').allowance, 0);
  assert.equal(parseTaxCode('K475').allowance, -4750);
  assert.equal(parseTaxCode('1100M').allowance, 11000);
  assert.equal(parseTaxCode('ABC'), null);
  assert.equal(parseTaxCode('').allowance, 12570); // blank = the standard code
});
test('take-home: £30,000 on 1257L', () => {
  const t = takeHome({ salary: 30000, taxCode: '1257L' });
  assert.equal(t.annual.tax, 3486); assert.equal(t.annual.ni, 1394.4); assert.equal(t.annual.net, 25119.6); assert.equal(t.monthly.net, 2093.3);
});
test('take-home: £50,000 and £60,000 (higher rate starts)', () => {
  const a = takeHome({ salary: 50000, taxCode: '1257L' });
  assert.equal(a.annual.tax, 7486); assert.equal(a.annual.ni, 2994.4); assert.equal(a.monthly.net, 3293.3);
  const b = takeHome({ salary: 60000, taxCode: '1257L' });
  assert.equal(b.annual.tax, 11432); assert.equal(b.annual.ni, 3210.6); assert.equal(b.annual.net, 45357.4);
});
test('above £100,000 the allowance tapers; above £125,140 the 45% rate applies', () => {
  const t = takeHome({ salary: 130000, taxCode: '1257L' });
  assert.equal(t.annual.tax, 44703); assert.equal(t.annual.ni, 4610.6);
  assert.ok(incomeTax(110000, parseTaxCode('1257L')) > incomeTax(100000, parseTaxCode('1257L')) + 10000 * 0.4);
});
test('flat and special codes, and NI thresholds', () => {
  assert.equal(takeHome({ salary: 20000, taxCode: 'BR' }).annual.tax, 4000);
  assert.equal(takeHome({ salary: 20000, taxCode: 'NT' }).annual.tax, 0);
  assert.equal(takeHome({ salary: 10000, taxCode: '1257L' }).annual.tax, 0);
  assert.equal(nationalInsurance(12000), 0);
  assert.equal(nationalInsurance(50270), 3016);
  assert.equal(takeHome({ salary: 0 }), null); assert.equal(takeHome({ salary: 40000, taxCode: 'nonsense' }), null);
  assert.ok(takeHome({ salary: 40000, taxCode: 'S1257L' }).notes[0].includes('Scottish'));
});
