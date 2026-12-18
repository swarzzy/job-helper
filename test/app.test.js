import test from 'node:test';
import http from 'node:http';
import assert from 'node:assert/strict';
import { createFakeApi, FAKE_EMAIL, FAKE_JIRA_TOKEN, FAKE_TEMPO_TOKEN } from '../fake/fake-api.js';
import { createApp } from '../lib/app.js';
import { parseDuration, formatDuration, mondayOf, addDays, isDate, nextStart } from '../public/time.js';
import { pickColor, mainHue } from '../public/colors.js';

const SETTINGS = { jiraUrl: 'https://sample.atlassian.net', email: FAKE_EMAIL, region: 'global', jiraToken: FAKE_JIRA_TOKEN, tempoToken: FAKE_TEMPO_TOKEN };
const ENTRY = { issueId: 1001, date: '2026-03-04', start: '09:00', seconds: 1800, description: 'Test', attributes: { _JobType_: 'jt-2' } };

async function setup(t, { config = SETTINGS, apiOptions, kept = null, fake = createFakeApi({ seed: false }) } = {}) {
  const base = fake.state.base ?? await fake.start();
  const keptNow = { value: kept };
  const saved = [];
  const app = await createApp({
    fixedBases: { jira: base, tempo: base, github: base, calendar: base }, apiOptions,
    store: { load: async () => config, save: async (c) => saved.push(c), loadKept: async () => kept, saveKept: async (k) => { keptNow.value = structuredClone(k); } },
  });
  const url = await app.start(0);
  t.after(async () => { await app.stop(); await fake.stop(); });
  const call = async (method, path, body, headers = {}) => {
    const res = await fetch(`${url}/api/${path}`, {
      method, headers: { ...(method === 'GET' ? {} : { 'content-type': 'application/json' }), ...headers },
      body: body && JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };
  return { fake, call, saved, url, keptNow };
}

test('durations', () => {
  const ok = { '1h 30m': 90, '90m': 90, '1.5h': 90, '1,5': 90, '1:30': 90, 2: 120, '1h30': 90, '1h': 60, '15m': 15, '.5h': 30, '24h': 1440 };
  for (const [text, minutes] of Object.entries(ok)) assert.equal(parseDuration(text), minutes * 60, text);
  for (const text of ['', '0', '0m', '45', '25h', 'abc', '1h 30x', '-1h', '30s']) assert.equal(parseDuration(text), null, text);
  assert.equal(formatDuration(5400), '1h 30m');
  assert.equal(formatDuration(0), '0h');
});

test('project colours', () => {
  const fill = (...rgba) => Array.from({ length: 100 }, () => rgba).flat();
  const apart = (a, b) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));
  for (const grey of [[0, 0, 0, 255], [255, 255, 255, 255], [60, 62, 66, 255], [255, 0, 0, 0]]) assert.equal(mainHue(fill(...grey)), null);
  // A coloured icon gives a close colour; a mostly black one with a colourful mark does too.
  const orange = mainHue(fill(217, 98, 43, 255));
  assert.equal(pickColor(orange, []), 'orange');
  assert.ok(apart(mainHue([...fill(0, 0, 0, 255), ...fill(0, 90, 255, 255).slice(0, 80)]), mainHue(fill(0, 90, 255, 255))) < 1);
  assert.equal(pickColor(orange, ['orange']), 'red'); // close, but not taken
  // Black icons: the clearest colours first, skipping those in use.
  const used = ['green'];
  for (let i = 0; i < 9; i++) used.push(pickColor(null, used));
  assert.deepEqual(used.slice(0, 4), ['green', 'blue', 'amber', 'violet']);
  assert.equal(new Set(used).size, 10);
  assert.equal(pickColor(null, used), 'blue'); // all are taken: start again
});

test('weeks and start times', () => {
  assert.equal(mondayOf('2026-12-20'), '2026-12-14');
  assert.equal(mondayOf('2026-12-14'), '2026-12-14');
  assert.equal(addDays('2026-12-28', 7), '2027-01-04');
  assert.deepEqual(['2026-02-28', '2028-02-29', '2026-02-31', '2026-13-01', 'soon', null, undefined].map(isDate), [true, true, false, false, false, false, false]);
  assert.equal(nextStart([]), '08:00');
  assert.equal(nextStart([{ start: '08:00', seconds: 5400 }]), '09:30');
  assert.equal(nextStart([{ start: '23:00', seconds: 7200 }]), '23:59');
});

test('log, read, edit and delete an entry', async (t) => {
  const { call } = await setup(t);
  const made = await call('POST', 'entries', ENTRY);
  assert.equal(made.status, 200);
  assert.equal(made.body.issue.key, 'DEMO-101');

  let week = (await call('GET', 'week?from=2026-03-02&to=2026-03-08')).body;
  assert.equal(week.entries.length, 1);
  assert.equal(week.entries[0].attributes._JobType_, 'jt-2');
  assert.equal(week.required['2026-03-04'], 28800);
  assert.equal(week.required['2026-03-08'], 0);

  const edited = await call('PUT', `entries/${made.body.id}`, { ...ENTRY, seconds: 3600, description: 'Changed' });
  assert.equal(edited.body.seconds, 3600);
  assert.equal((await call('DELETE', `entries/${made.body.id}`)).status, 200);
  week = (await call('GET', 'week?from=2026-03-02&to=2026-03-08')).body;
  assert.equal(week.entries.length, 0);
});

test('a description survives arriving in pieces', async (t) => {
  const { url } = await setup(t);
  const bytes = Buffer.from(JSON.stringify({ ...ENTRY, description: 'Привет' }));
  const middle = bytes.indexOf(Buffer.from('р')) + 1; // inside a letter
  const answer = await new Promise((resolve, reject) => {
    const req = http.request(`${url}/api/entries`, { method: 'POST', headers: { 'content-type': 'application/json' } }, async (res) => {
      let text = '';
      for await (const c of res.setEncoding('utf8')) text += c;
      resolve(JSON.parse(text));
    }).on('error', reject);
    req.setNoDelay(true);
    req.write(bytes.subarray(0, middle));
    setTimeout(() => req.end(bytes.subarray(middle)), 50);
  });
  assert.equal(answer.description, 'Привет');
});

test('editing keeps hidden attributes and a custom billable amount', async (t) => {
  const { call, fake } = await setup(t);
  const { body } = await call('POST', 'entries', ENTRY);
  const stored = () => fake.state.worklogs.get(body.id);
  await call('PUT', `entries/${body.id}`, { ...ENTRY, seconds: 3600 });
  assert.equal(stored().billableSeconds, 3600);

  stored().billableSeconds = 600;
  stored().attributes.push({ key: '_Hidden_', value: 'keep me' });
  await call('PUT', `entries/${body.id}`, { ...ENTRY, seconds: 7200 });
  assert.equal(stored().billableSeconds, 600);
  assert.ok(stored().attributes.some((a) => a.key === '_Hidden_' && a.value === 'keep me'));
});

test('moving to another day changes nothing else, even what the page has not seen', async (t) => {
  const { call, fake } = await setup(t);
  const { body: made } = await call('POST', 'entries', ENTRY);
  const row = fake.state.worklogs.get(made.id);
  row.description = ''; // changed elsewhere since the page loaded
  row.billableSeconds = 60;
  const before = structuredClone(row);
  const { status, body } = await call('PATCH', `entries/${made.id}`, { date: '2026-03-05', start: '10:15' });
  assert.equal(status, 200);
  assert.deepEqual([body.id, body.date, body.start, body.seconds], [made.id, '2026-03-05', '10:15', made.seconds]);
  const { updatedAt, ...after } = fake.state.worklogs.get(made.id);
  const { updatedAt: _, ...kept } = before;
  assert.deepEqual(after, { ...kept, startDate: '2026-03-05', startTime: '10:15:00' });
  assert.equal((await call('PATCH', `entries/${made.id}`, { date: 'soon', start: '10:15' })).status, 400);
});

test('changing the work item moves the entry and keeps the rest', async (t) => {
  const { call, fake } = await setup(t);
  const { body } = await call('POST', 'entries', ENTRY);
  const old = fake.state.worklogs.get(body.id);
  old.billableSeconds = 600;
  old.attributes.push({ key: '_Hidden_', value: 'keep me' });
  fake.state.log.length = 0;

  const moved = await call('PUT', `entries/${body.id}`, { ...ENTRY, issueId: 1006, description: 'Moved' });
  assert.equal(moved.status, 200);
  assert.equal(moved.body.issue.key, 'OPS-12');
  const all = [...fake.state.worklogs.values()];
  assert.equal(all.length, 1);
  assert.equal(all[0].description, 'Moved');
  assert.equal(all[0].startTime, '09:00:00');
  assert.equal(all[0].billableSeconds, 600);
  assert.ok(all[0].attributes.some((a) => a.key === '_Hidden_'));
  // The original may only be deleted after the new one exists.
  const writes = fake.state.log.filter((r) => r.path.startsWith('/4/') && r.method !== 'GET').map((r) => r.method);
  assert.deepEqual(writes, ['POST', 'DELETE']);
});

test('a move that fails never loses the entry', async (t) => {
  const { call, fake } = await setup(t);
  const { body } = await call('POST', 'entries', ENTRY);
  const move = (extra) => call('PUT', `entries/${body.id}`, { ...ENTRY, issueId: 1006, ...extra });
  const refuse = { method: 'DELETE', status: 400, body: { errors: [{ message: 'Period is closed' }] } };
  const ids = () => [...fake.state.worklogs.keys()];

  // Adding is refused: the original is untouched.
  assert.equal((await move({ description: 'please fail' })).status, 400);
  assert.deepEqual(ids(), [body.id]);

  // Deleting the original is refused: the new one is taken back.
  fake.state.failNext = refuse;
  const undone = await move();
  assert.match(undone.body.error, /nothing was changed.*Period is closed/);
  assert.equal(undone.body.halfDone, false);
  assert.deepEqual(ids(), [body.id]);

  // Taking it back fails too: say plainly that there are two.
  fake.state.failNext = [refuse, { ...refuse }];
  const both = await move();
  assert.equal(both.body.halfDone, true);
  assert.match(both.body.error, /logged twice/);
  assert.equal(ids().length, 2);
});

test('a move succeeds when only the answer to the delete is lost', async (t) => {
  const { call, fake } = await setup(t);
  const { body } = await call('POST', 'entries', ENTRY);
  fake.state.failNext = { method: 'DELETE', status: 'drop', afterSaving: true };
  const moved = await call('PUT', `entries/${body.id}`, { ...ENTRY, issueId: 1006 });
  assert.equal(moved.status, 200);
  assert.deepEqual([...fake.state.worklogs.values()].map((w) => w.issueId), [1006]);
});

test('a saved entry is not reported as failed when Jira cannot name its issue', async (t) => {
  const { call, fake } = await setup(t);
  fake.state.failNext = { path: '/rest/api/3/issue/bulkfetch', status: 500, body: {} };
  const made = await call('POST', 'entries', ENTRY);
  assert.equal(made.status, 200);
  assert.equal(made.body.issue.key, '#1001');
});

test('reads every page of a busy period', async (t) => {
  const { call, fake } = await setup(t);
  const { body } = await call('POST', 'entries', ENTRY);
  for (let i = 0; i < 449; i++) fake.state.worklogs.set(9000 + i, { ...fake.state.worklogs.get(body.id), tempoWorklogId: 9000 + i });
  const week = await call('GET', 'week?from=2026-03-02&to=2026-03-08');
  assert.equal(new Set(week.body.entries.map((e) => e.id)).size, 450);
});

test('passes on the reason Tempo gives for refusing', async (t) => {
  const { call } = await setup(t);
  const res = await call('POST', 'entries', { ...ENTRY, description: 'please fail' });
  assert.equal(res.status, 400);
  assert.match(res.body.error, /period for this date is closed/);
  assert.equal(res.body.uncertain, false);
});

test('warns when a save may have gone through', async (t) => {
  const { call, fake } = await setup(t, { apiOptions: { timeoutMs: 300 } });
  fake.state.failNext = { method: 'POST', path: '/4/worklogs', status: 'drop', afterSaving: true };
  const dropped = await call('POST', 'entries', ENTRY);
  assert.equal(dropped.body.uncertain, true);
  assert.equal(fake.state.worklogs.size, 1);

  fake.state.delayMs = 1000;
  const slow = await call('GET', 'week?from=2026-03-02&to=2026-03-08');
  assert.equal(slow.status, 504);
  assert.match(slow.body.error, /did not answer/);
  assert.equal(slow.body.uncertain, false);
});

test('works without schedule access', async (t) => {
  const { call, fake } = await setup(t);
  fake.state.failNext = { path: '/4/user-schedule', status: 403, body: {} };
  const week = await call('GET', 'week?from=2026-03-02&to=2026-03-08');
  assert.equal(week.status, 200);
  assert.equal(week.body.required, null);
});

test('search by key, by words, and with characters that mean something in JQL', async (t) => {
  const { call } = await setup(t);
  const keys = async (q) => (await call('GET', `search?q=${encodeURIComponent(q)}`)).body.issues.map((i) => i.key);
  assert.deepEqual(await keys('ops-12'), ['OPS-12']);
  assert.deepEqual(await keys('NOPE-1'), []);
  assert.deepEqual(await keys('map lib'), ['DEMO-102']);
  assert.deepEqual(await keys('"map" OR \\ ('), []);
  assert.deepEqual(await keys('"'), []);
  // Limited to a project, except when a full key is typed.
  const within = async (q, project) => (await call('GET', `search?q=${q}&project=${project}`)).body.issues?.map((i) => i.key);
  assert.deepEqual(await within('re', 'OPS'), ['OPS-31']);
  assert.deepEqual(await within('map', 'OPS'), []);
  assert.deepEqual(await within('demo-102', 'OPS'), ['DEMO-102']);
  assert.equal((await call('GET', 'search?q=map&project=' + encodeURIComponent('OPS" OR "'))).status, 400);
});

test('what was learned is used after a restart, and renewed in the background', async (t) => {
  const apiOptions = { keepDelayMs: 1 };
  const pause = () => new Promise((r) => setTimeout(r, 60));
  const week = 'week?from=2026-03-02&to=2026-03-08';
  const first = await setup(t, { apiOptions });
  await first.call('POST', 'entries', ENTRY);
  await first.call('GET', week);
  await pause();
  const kept = first.keptNow.value;
  assert.ok(!JSON.stringify(kept).includes(FAKE_JIRA_TOKEN) && !JSON.stringify(kept).includes(FAKE_TEMPO_TOKEN));

  // Titles, account and job types are not asked for again, and icons still work.
  const { fake } = first;
  fake.state.log.length = 0;
  const second = await setup(t, { apiOptions, kept, fake });
  const { body } = await second.call('GET', week);
  assert.equal(body.entries[0].issue.key, 'DEMO-101');
  assert.deepEqual(fake.state.log.map((r) => r.path.split('/')[2]).sort(), ['user-schedule', 'worklogs']);
  assert.equal((await fetch(`${second.url}/${body.entries[0].issue.icon}`)).status, 200);

  // An old title is shown once, then replaced. The lists wait for the new one.
  const aged = structuredClone(kept);
  for (const [, x] of aged.issues) { x.at = Date.now() - 864e5; x.issue.summary = 'Old title'; }
  const third = await setup(t, { apiOptions, kept: aged, fake });
  const title = async () => (await third.call('GET', week)).body.entries[0].issue.summary;
  assert.equal(await title(), 'Old title');
  await pause();
  assert.match(await title(), /^Checkout/);
  const fourth = await setup(t, { apiOptions, kept: aged, fake });
  assert.match((await fourth.call('GET', 'suggestions?from=2026-03-01&to=2026-03-08')).body.recent[0].summary, /^Checkout/);

  // Another account starts from nothing.
  fake.state.log.length = 0;
  const other = await setup(t, { apiOptions, kept: { ...kept, who: 'someone else' }, fake });
  await other.call('GET', week);
  assert.ok(fake.state.log.some((r) => r.path.endsWith('/myself')));
});

test('titles of another week can be learned ahead of time', async (t) => {
  const { call, fake } = await setup(t);
  await call('POST', 'entries', ENTRY);
  const { call: later } = await setup(t, { fake });
  assert.deepEqual((await later('GET', 'titles?from=2026-03-02&to=2026-03-08')).body, {});
  fake.state.log.length = 0;
  assert.equal((await later('GET', 'week?from=2026-03-02&to=2026-03-08')).body.entries[0].issue.key, 'DEMO-101');
  assert.ok(!fake.state.log.some((r) => r.path.endsWith('/bulkfetch')));
});

test('project icons load on their own, and a missing one is not an error', async (t) => {
  const { call, fake, url } = await setup(t);
  const asked = () => fake.state.log.filter((r) => r.path.includes('/avatar/')).length;
  const demo = (await call('POST', 'entries', ENTRY)).body.issue;
  const ops = (await call('POST', 'entries', { ...ENTRY, issueId: 1006 })).body.issue;
  assert.equal(demo.project, 'Demo Shop');
  assert.equal(asked(), 0); // nothing waited for them

  const [icon] = await Promise.all([fetch(`${url}/${demo.icon}`), fetch(`${url}/${demo.icon}`)]);
  assert.equal(icon.status, 200);
  assert.equal(icon.headers.get('content-type'), 'image/svg+xml');
  assert.match(icon.headers.get('cache-control'), /max-age=\d+/);
  assert.match(icon.headers.get('content-security-policy'), /default-src 'none'.*sandbox/);
  assert.match(await icon.text(), /^<svg/);
  assert.equal(asked(), 1); // once, however many ask

  const missing = await fetch(`${url}/${ops.icon}`);
  assert.deepEqual([missing.status, missing.headers.get('cache-control')], [404, 'no-store']);
  assert.equal((await fetch(url + '/icon/0123456789abcdef')).status, 404);
});

test('interacted lists what was changed or opened on that day only', async (t) => {
  const { call, fake } = await setup(t);
  fake.state.views.push([1001, '2026-03-04'], [1005, '2026-03-04'], [1006, '2026-03-05'], [1007, '2026-03-03']);
  fake.state.changes.push([1001, '2026-03-04'], [1003, '2026-03-05']);
  const on = async (date) => (await call('GET', `interacted?date=${date}`)).body.issues.map((i) => `${i.key} ${i.how}`);
  assert.deepEqual(await on('2026-03-04'), ['DEMO-101 changed', 'DEMO-105 opened']);
  assert.deepEqual(await on('2026-03-31'), []);
  assert.equal((await call('GET', 'interacted?date=today')).status, 400);
});

test('suggestions put the latest logged issue first', async (t) => {
  const { call } = await setup(t);
  await call('POST', 'entries', ENTRY);
  await call('POST', 'entries', { ...ENTRY, issueId: 1006, start: '10:00' });
  const { body } = await call('GET', 'suggestions?from=2026-03-01&to=2026-03-08');
  assert.deepEqual(body.recent.map((i) => i.key), ['OPS-12', 'DEMO-101']);
  assert.ok(body.assigned.length > 0);
});

test('settings are checked before they are saved', async (t) => {
  const { call, saved } = await setup(t, { config: null });
  assert.equal((await call('GET', 'week?from=2026-03-02&to=2026-03-08')).status, 409);

  const wrong = await call('POST', 'settings', { ...SETTINGS, tempoToken: 'nope' });
  assert.equal(wrong.status, 401);
  assert.match(wrong.body.error, /Tempo rejected the token/);
  assert.match((await call('POST', 'settings', { ...SETTINGS, jiraUrl: 'https://evil.example' })).body.error, /atlassian\.net/);
  assert.equal(saved.length, 0);

  assert.equal((await call('POST', 'settings', { ...SETTINGS, jiraUrl: 'sample.atlassian.net/jira/x' })).status, 200);
  assert.equal(saved[0].jiraUrl, 'https://sample.atlassian.net');
  assert.ok(!JSON.stringify((await call('GET', 'status')).body).includes(FAKE_TEMPO_TOKEN));

  // A blank token is only filled in for the same site and account.
  assert.equal((await call('POST', 'settings', { ...SETTINGS, jiraToken: '' })).status, 200);
  assert.equal((await call('POST', 'settings', { ...SETTINGS, jiraUrl: 'other.atlassian.net', jiraToken: '' })).status, 400);
});

test('serves the page files and nothing else', async (t) => {
  const { url } = await setup(t);
  const get = async (path) => { const r = await fetch(url + path); return [r.status, r.headers.get('content-type')]; };
  assert.deepEqual(await get('/'), [200, 'text/html; charset=utf-8']);
  assert.deepEqual(await get('/colors.js'), [200, 'text/javascript; charset=utf-8']);
  assert.deepEqual(await get('/style.css'), [200, 'text/css; charset=utf-8']);
  assert.deepEqual(await get('/fonts/inter-latin.woff2'), [200, 'font/woff2']);
  for (const path of ['/fonts/../config.json', '/fonts/nope.woff2', '/config.json', '/..%2fserver.js', '/../server.js', '/nope.js']) assert.equal((await get(path))[0], 404, path);
});

test('other websites cannot use the local server', async (t) => {
  const { call } = await setup(t);
  assert.equal((await call('GET', 'status', undefined, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await call('POST', 'entries', ENTRY, { 'content-type': 'text/plain' })).status, 415);
});
