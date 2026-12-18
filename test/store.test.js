import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStore, dpapi } from '../lib/store.js';
import { createApp } from '../lib/app.js';

const CONFIG = {
  jiraUrl: 'https://sample.atlassian.net', email: 'sam@example.com', region: 'global',
  jiraToken: 'jira-secret-1', tempoToken: 'tempo-secret-2', githubToken: 'github_pat_3', calendarAddress: 'https://calendar.google.com/calendar/ical/x/private-4/basic.ics',
};
// Stands in for DPAPI: reversible, and leaves no secret readable.
const flip = { protect: async (b) => Buffer.from(b.map((x) => x ^ 0x5a)), unprotect: async (b) => Buffer.from(b.map((x) => x ^ 0x5a)) };

async function folder(t) {
  const dir = await mkdtemp(join(tmpdir(), 'jobs-store-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test('settings and keys go to separate files, and the keys are encrypted', async (t) => {
  const dir = await folder(t);
  const store = createStore({ folder: join(dir, 'jobs-tool'), crypt: flip });
  assert.equal(await store.load(), null);
  await store.save({ ...CONFIG, githubToken: undefined });
  assert.deepEqual((await readdir(store.folder)).sort(), ['keys.dat', 'settings.json']);
  const settings = await readFile(join(store.folder, 'settings.json'), 'utf8');
  assert.deepEqual(JSON.parse(settings), { jiraUrl: CONFIG.jiraUrl, email: CONFIG.email, region: 'global' });
  const keys = await readFile(join(store.folder, 'keys.dat'), 'latin1');
  for (const secret of ['jira-secret', 'tempo-secret', 'private-4']) assert.ok(!keys.includes(secret) && !settings.includes(secret), secret);
  const { githubToken, ...rest } = CONFIG;
  assert.deepEqual(await store.load(), rest);
});

test('keys that cannot be decrypted are asked for again', async (t) => {
  const dir = await folder(t);
  await createStore({ folder: dir, crypt: flip }).save(CONFIG);
  const warned = t.mock.method(console, 'warn', () => {});
  const other = createStore({ folder: dir, crypt: { ...flip, unprotect: async () => { throw new Error('Key not valid for use in specified state.'); } } });
  const loaded = await other.load();
  assert.deepEqual(loaded, { jiraUrl: CONFIG.jiraUrl, email: CONFIG.email, region: 'global' });
  assert.equal(warned.mock.callCount(), 1);

  // The app then shows the setup screen, with the address and email filled in.
  const app = await createApp({ store: { load: async () => loaded, save: async () => {} } });
  const url = await app.start(0);
  t.after(() => app.stop());
  const status = await (await fetch(`${url}/api/status`)).json();
  assert.deepEqual([status.configured, status.jiraUrl, status.email], [false, CONFIG.jiraUrl, CONFIG.email]);
});

test('without DPAPI, keys are plain JSON in their own file', async (t) => {
  const dir = await folder(t);
  const store = createStore({ folder: dir, crypt: null });
  await store.save(CONFIG);
  assert.equal(JSON.parse(await readFile(join(dir, 'keys.json'), 'utf8')).jiraToken, CONFIG.jiraToken);
  assert.deepEqual(await store.load(), CONFIG);
});

test('DPAPI round trip', { skip: process.platform !== 'win32' && 'Windows only' }, async () => {
  const plain = Buffer.from(JSON.stringify({ jiraToken: 'tëst-token' }));
  const sealed = await dpapi.protect(plain);
  assert.ok(sealed.length > plain.length && !sealed.includes(plain));
  assert.deepEqual(await dpapi.unprotect(sealed), plain);
});

test('removing GitHub and the calendar in Settings removes them from the saved keys', async (t) => {
  const { createFakeApi, FAKE_EMAIL, FAKE_JIRA_TOKEN, FAKE_TEMPO_TOKEN } = await import('../fake/fake-api.js');
  const { FAKE_CALENDAR, FAKE_GITHUB_TOKEN } = await import('../fake/fake-services.js');
  const fake = createFakeApi();
  const base = await fake.start();
  t.after(() => fake.stop());
  const dir = await folder(t);
  const start = async () => { // a new start each time, reading what was saved
    const app = await createApp({ fixedBases: { jira: base, tempo: base, github: base, calendar: base }, store: createStore({ folder: dir, crypt: flip }) });
    const url = await app.start(0);
    t.after(() => app.stop());
    return async (method, path, body) => (await fetch(`${url}/api/${path}`, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) })).json();
  };
  const settings = { jiraUrl: 'https://sample.atlassian.net', email: FAKE_EMAIL, region: 'global', jiraToken: FAKE_JIRA_TOKEN, tempoToken: FAKE_TEMPO_TOKEN };
  let call = await start();
  await call('POST', 'settings', { ...settings, githubToken: FAKE_GITHUB_TOKEN, calendarAddress: FAKE_CALENDAR });
  call = await start();
  assert.deepEqual(await call('GET', 'status').then((s) => [s.github, s.calendar]), [true, true]);
  await call('POST', 'settings', { ...settings, jiraToken: '', tempoToken: '', githubToken: null, calendarAddress: null });
  call = await start();
  const status = await call('GET', 'status');
  assert.deepEqual([status.configured, status.github, status.calendar], [true, false, false]);
  const keys = JSON.parse((await flip.unprotect(await readFile(join(dir, 'keys.dat')))).toString());
  assert.deepEqual(Object.keys(keys).sort(), ['jiraToken', 'tempoToken']);
});
