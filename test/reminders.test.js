import test from 'node:test';
import assert from 'node:assert/strict';
import { createFakeApi, FAKE_EMAIL, FAKE_JIRA_TOKEN, FAKE_TEMPO_TOKEN } from '../fake/fake-api.js';
import { createApp } from '../lib/app.js';
import { readReminders, due, createScheduler } from '../lib/reminders.js';

const SETTINGS = { jiraUrl: 'https://sample.atlassian.net', email: FAKE_EMAIL, region: 'global', jiraToken: FAKE_JIRA_TOKEN, tempoToken: FAKE_TEMPO_TOKEN };
// Monday 21 December 2026, in this computer's time zone.
const monday = (h, m, s = 0) => new Date(2026, 11, 21, h, m, s);

test('reminders are checked and tidied', () => {
  const { list } = readReminders([
    { id: 'b', time: '17:30', days: [5, 1, 1, 9], message: '  Bill it  ' },
    { time: '09:00' },
  ]);
  assert.deepEqual(list[1], { id: 'b', time: '17:30', days: [1, 5], message: 'Bill it', on: true });
  assert.equal(list[0].time, '09:00'); // sorted by time
  assert.deepEqual(list[0].days, [1, 2, 3, 4, 5]); // weekdays unless told
  assert.match(list[0].id, /^\w+$/);
  assert.equal(readReminders([{ time: '25:00' }]).error, 'Each reminder needs a time.');
  assert.match(readReminders([{ time: '10:00', days: [] }]).error, /no days/);
  assert.match(readReminders(Array(21).fill({ time: '10:00' })).error, /At most/);
  assert.ok(readReminders('x').error);
});

test('a reminder comes once, on its days, and a little late at most', () => {
  const r = [{ id: 'a', time: '17:30', days: [1], message: '', on: true }];
  const shown = new Set();
  assert.deepEqual(due(r, monday(17, 29, 59), shown), []);
  assert.equal(due(r, monday(17, 30, 5), shown).length, 1);
  assert.deepEqual(due(r, monday(17, 31), shown), []); // already shown
  assert.equal(due(r, monday(17, 39), new Set()).length, 1); // woke up late
  assert.deepEqual(due(r, monday(17, 41), new Set()), []); // too late
  assert.deepEqual(due(r, new Date(2026, 11, 22, 17, 30), new Set()), []); // Tuesday is not its day
  assert.deepEqual(due([{ ...r[0], on: false }], monday(17, 30), new Set()), []);
});

test('the scheduler skips what passed before it started or before a reminder was added', async (t) => {
  let now = monday(12, 0);
  let list = [{ id: 'a', time: '11:55', days: [1], message: '', on: true }, { id: 'b', time: '12:00', days: [1], message: '', on: true }];
  const fired = [];
  const s = createScheduler({ list: () => list, fire: (r) => fired.push(r.id), every: 5, clock: () => now });
  t.after(s.stop);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(fired, []); // both had passed when it started

  now = monday(12, 4);
  list = [...list, { id: 'c', time: '12:03', days: [1], message: '', on: true }, { id: 'd', time: '12:10', days: [1], message: '', on: true }];
  s.changed();
  now = monday(12, 10);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(fired, ['d']);
});

async function setup(t, notify) {
  const fake = createFakeApi({ seed: false });
  const base = await fake.start();
  const saved = [];
  const app = await createApp({
    notify, fixedBases: { jira: base, tempo: base, github: base, calendar: base },
    store: { load: async () => SETTINGS, save: async (c) => saved.push(c) },
  });
  const url = await app.start(0);
  t.after(async () => { await app.stop(); await fake.stop(); });
  const call = async (method, path, body) => {
    const res = await fetch(`${url}/api/${path}`, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  return { call, saved };
}

test('reminders are saved with the settings and sent to the tray', async (t) => {
  const shown = [];
  const { call, saved } = await setup(t, (n) => shown.push(n));
  const put = await call('PUT', 'reminders', { reminders: [{ id: 'x', time: '17:30', days: [1, 2], message: 'Log it' }] });
  assert.equal(put.status, 200);
  assert.equal(saved.at(-1).reminders[0].time, '17:30');
  assert.equal(saved.at(-1).jiraToken, FAKE_JIRA_TOKEN); // the keys stay
  assert.deepEqual((await call('GET', 'status')).body.reminders.map((r) => r.id), ['x']);
  assert.equal((await call('PUT', 'reminders', { reminders: [{ time: 'soon' }] })).status, 400);

  assert.equal((await call('POST', 'reminders/test', { message: 'Bill it' })).status, 200);
  assert.equal(shown[0].title, 'Bill it');
  assert.match(shown[0].text, /^Logged 0h( of \S+)? today\.$/);

  // Settings saved later keep the reminders.
  await call('POST', 'settings', { ...SETTINGS, jiraUrl: 'sample.atlassian.net' });
  assert.equal(saved.at(-1).reminders.length, 1);
  await call('PUT', 'reminders', { reminders: [] });
  assert.equal(saved.at(-1).reminders, undefined);
});

test('without the tray there is nowhere to show them', async (t) => {
  const { call } = await setup(t, null);
  assert.equal((await call('GET', 'status')).body.notifies, false);
  assert.equal((await call('POST', 'reminders/test', {})).status, 409);
});
