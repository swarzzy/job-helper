import test from 'node:test';
import assert from 'node:assert/strict';

// Just enough of the browser's storage, with room for a limited number of characters.
let room = Infinity;
class Storage {
  getItem(k) { return Object.hasOwn(this, k) ? this[k] : null; }
  setItem(k, v) {
    const used = Object.keys(this).reduce((n, x) => n + (x === k ? 0 : this[x].length), 0);
    if (used + v.length > room) throw new Error('QuotaExceededError');
    this[k] = String(v);
  }
  removeItem(k) { delete this[k]; }
}
Object.defineProperty(globalThis, 'localStorage', { value: new Storage(), configurable: true });
const { forget, keeper, keepFor, recall } = await import('../public/saved.js');
const cards = () => Object.keys(localStorage).filter((k) => k.startsWith('card:'));

test('saved lists come back, for one account only', () => {
  keepFor('a');
  keeper('github?date=2026-12-17')({ items: [1] });
  assert.deepEqual(recall('github?date=2026-12-17').data, { items: [1] });
  assert.equal(recall('github?date=2026-12-16'), null);
  keepFor('a');
  assert.ok(recall('github?date=2026-12-17'));
  keepFor('b');
  assert.equal(recall('github?date=2026-12-17'), null);
});

test('an answer that arrives after disconnecting is not saved', () => {
  keeper('calendar?date=2026-12-17')({ events: [] });
  const late = keeper('github?date=2026-12-17');
  forget('github?');
  late({ items: [1] });
  assert.equal(recall('github?date=2026-12-17'), null);
  assert.ok(recall('calendar?date=2026-12-17'), 'other cards keep theirs');
});

test('the oldest lists make room for new ones, and nothing else is removed', (t) => {
  forget();
  localStorage.setItem('theme', 'dark');
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  for (let i = 0; i < 300; i++) { t.mock.timers.tick(1000); keeper(`github?date=${i}`)({ i }); }
  assert.ok(cards().length <= 240);
  assert.ok(recall('github?date=299'));
  assert.equal(recall('github?date=0'), null);

  room = Object.keys(localStorage).reduce((n, k) => n + localStorage[k].length, 0);
  t.mock.timers.tick(1000);
  keeper('github?date=full')({ text: 'x'.repeat(200) });
  room = Infinity;
  assert.ok(recall('github?date=full'));
  assert.equal(localStorage.getItem('theme'), 'dark');
});
