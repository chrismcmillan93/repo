import test from 'node:test';
import assert from 'node:assert/strict';
import { parseEvents, upcoming, cardGroups, mainEvent, weeksAhead, mondayOf, ukDate, ukTime } from '../js/ufc.js';

const comp = (date, weight, a, b, state = 'pre') => ({ date, type: { abbreviation: weight }, competitors: [{ order: 2, athlete: { displayName: a }, records: [{ type: 'total', summary: '10-1-0' }] }, { order: 1, athlete: { displayName: b } }], status: { type: { state } } });
const feed = { events: [
  { id: '2', name: 'UFC 335', date: '2026-12-12T22:00Z', venues: [{ fullName: 'Arena', address: { city: 'Las Vegas', country: 'USA' } }], competitions: [comp('2026-12-12T20:00Z', 'Flyweight', 'A', 'B'), comp('2026-12-12T22:00Z', 'Lightweight', 'C', 'D')] },
  { id: '1', name: 'Fight Night', date: '2026-12-05T15:00Z', competitions: [comp('2026-12-05T15:00Z', 'Middleweight', 'E', 'F'), comp('2026-12-05T18:00Z', 'Middleweight', 'G', 'H'), comp('2026-12-05T21:00Z', 'Heavyweight', 'I', 'J')] }
] };

test('parseEvents: sorted by date, fighters by order, venue and records', () => {
  const ev = parseEvents(feed);
  assert.deepEqual(ev.map((e) => e.id), ['1', '2']);
  assert.equal(ev[1].place, 'Las Vegas, USA');
  assert.deepEqual([ev[1].bouts[1].a, ev[1].bouts[1].b], ['D', 'C']); // order 1 first
  assert.equal(ev[1].bouts[1].bRec, '10-1-0');
  assert.deepEqual(parseEvents(null), []);
});
test('UK time and date (winter = UTC, summer = +1)', () => {
  assert.equal(ukTime('2026-12-12T22:00Z'), '22:00');
  assert.equal(ukTime('2027-06-12T22:00Z'), '23:00');
  assert.equal(ukDate('2026-12-12T23:30Z'), '2026-12-12');
  assert.equal(ukDate('2027-06-12T23:30Z'), '2027-06-13'); // past midnight in the UK
});
test('upcoming drops finished events and past days', () => {
  const ev = parseEvents(feed);
  assert.equal(upcoming(ev, '2026-12-06').length, 1);
  ev[1].bouts.forEach((b) => { b.state = 'post'; });
  assert.equal(upcoming(ev, '2026-12-06').length, 0);
});
test('cardGroups: main card first, main bout first inside a group', () => {
  const ev = parseEvents(feed);
  const g3 = cardGroups(ev[0]);
  assert.deepEqual(g3.map((g) => g.label), ['Main card', 'Prelims', 'Early prelims']);
  assert.equal(g3[0].bouts[0].a, 'J');
  assert.deepEqual(cardGroups(ev[1]).map((g) => g.label), ['Main card', 'Prelims']);
  assert.equal(mainEvent(ev[0]).a, 'J');
  assert.deepEqual(cardGroups({ bouts: [comp('x', 'W', 'A', 'B')].map((c) => ({ date: c.date, weight: 'W', a: 'A', b: 'B', state: 'pre' })) }).map((g) => g.label), ['Fight card']);
});
test('weeksAhead: Monday weeks, empty weeks kept', () => {
  assert.equal(mondayOf('2026-12-03'), '2026-11-30');
  const w = weeksAhead(parseEvents(feed), '2026-12-03', 3);
  assert.deepEqual(w.map((x) => x.start), ['2026-11-30', '2026-12-07', '2026-12-14']);
  assert.deepEqual(w.map((x) => x.events.length), [1, 1, 0]); // Sat 5 Dec is in the week of 30 Nov
});
