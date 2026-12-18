import test from 'node:test';
import assert from 'node:assert/strict';
import { createFakeApi, FAKE_EMAIL, FAKE_JIRA_TOKEN, FAKE_TEMPO_TOKEN } from '../fake/fake-api.js';
import { FAKE_CALENDAR, FAKE_GITHUB_TOKEN } from '../fake/fake-services.js';
import { createApp } from '../lib/app.js';
import { calendarAddress, eventsBetween } from '../lib/calendar.js';
import { addDays, today } from '../public/time.js';

const YESTERDAY = addDays(today(), -1);
const SETTINGS = { jiraUrl: 'https://sample.atlassian.net', email: FAKE_EMAIL, region: 'global', jiraToken: FAKE_JIRA_TOKEN, tempoToken: FAKE_TEMPO_TOKEN };

async function setup(t, config = SETTINGS) {
  const fake = createFakeApi();
  const base = await fake.start();
  const saved = [];
  const app = await createApp({
    fixedBases: { jira: base, tempo: base, github: base, calendar: base },
    store: { load: async () => config, save: async (c) => saved.push(structuredClone(c)) },
  });
  const url = await app.start(0);
  t.after(async () => { await app.stop(); await fake.stop(); });
  const call = async (method, path, body) => {
    const res = await fetch(`${url}/api/${path}`, { method, headers: method === 'GET' ? {} : { 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  return { fake, call, saved, url };
}

test('notifications: what others did on my issues, newest first', async (t) => {
  const { call } = await setup(t);
  const { items } = (await call('GET', `notifications?from=${YESTERDAY}&to=${today()}`)).body;
  assert.deepEqual(items.map((i) => `${i.who} ${i.kind} ${i.issue.key}`).sort(),
    ['Alex mentioned DEMO-101', 'Kim assigned DEMO-104', 'Robin commented DEMO-103', 'Robin status DEMO-103']);
  assert.ok(items.every((x, i) => !i || items[i - 1].at >= x.at));
  assert.equal(items.find((i) => i.kind === 'mentioned').text, '@Sam Sample can you check whether the basket also survives signing out?');
  const { from, to } = items.find((i) => i.kind === 'status');
  assert.deepEqual([from, to], ['In Progress', 'In Review']);

  const before = (await call('GET', `notifications?from=${YESTERDAY}&to=${YESTERDAY}`)).body.items;
  assert.deepEqual(before.map((i) => i.who), ['Robin', 'Robin']);
  assert.equal((await call('GET', 'notifications?from=x&to=y')).status, 400);
});

test('notifications: nothing is missed when Jira cuts a busy issue short', async (t) => {
  const { call, fake } = await setup(t);
  const now = new Date().toISOString();
  const kim = { accountId: 'kim', displayName: 'Kim' };
  const body = { type: 'doc', content: [{ type: 'text', text: 'Hi' }] };
  fake.state.activity = { 1001: {
    comments: Array.from({ length: 125 }, (_, i) => ({ id: `c${i}`, author: kim, created: now, body })),
    histories: Array.from({ length: 60 }, (_, i) => ({ id: `h${i}`, author: kim, created: now, items: [{ field: i ? 'timespent' : 'status', fromString: 'To Do', toString: 'Done' }] })),
  } };
  const { items } = (await call('GET', `notifications?from=${today()}&to=${today()}`)).body;
  assert.equal(items.filter((i) => i.kind === 'commented').length, 125);
  assert.equal(items.filter((i) => i.kind === 'status').length, 1);
});

test('GitHub: only what I did that day, with the Jira task it names', async (t) => {
  const { call } = await setup(t, { ...SETTINGS, githubToken: FAKE_GITHUB_TOKEN });
  const { items, partial } = (await call('GET', `github?date=${today()}`)).body;
  assert.equal(partial, false);
  const brief = Object.fromEntries(items.map((i) => [i.name, [i.kind, i.state, i.did.join(), i.issue?.key ?? null]]));
  assert.deepEqual(brief, {
    'sample/web#412': ['pull', 'open', 'opened,pushed', 'DEMO-105'],
    'sample/web#409': ['pull', 'merged', 'reviewed', null],
    'sample/tools#57': ['issue', 'open', 'commented', null],
  });
  assert.deepEqual(items.filter((i) => i.mine).map((i) => i.name), ['sample/web#412']);
  const before = (await call('GET', `github?date=${YESTERDAY}`)).body.items;
  assert.deepEqual(before.map((i) => [i.name, i.did.join(), i.issue.key]), [['sample/web#388', 'merged', 'DEMO-104']]);
});

test('calendar events come with the Jira task they name', async (t) => {
  const { call } = await setup(t, { ...SETTINGS, calendarAddress: FAKE_CALENDAR });
  const { events } = (await call('GET', `calendar?date=${today()}`)).body;
  const named = Object.fromEntries(events.map((e) => [e.title, e.issue?.key ?? null]));
  assert.deepEqual(named, {
    'Robin is away': null, 'Daily sync': null, 'DEMO-101: basket walkthrough': 'DEMO-101', 'Map libraries: first results': 'DEMO-102', 'One-to-one': null,
  });
  assert.ok(events.every((e) => !('taskText' in e)));
});

test('calendar: a description counts only when it names one task', () => {
  const at = ['DTSTART:20260610T080000Z', 'DTEND:20260610T090000Z'];
  const text = file(['UID:a', 'SUMMARY:ab-1 wins', 'DESCRIPTION:CD-2', ...at], ['UID:b', 'SUMMARY:Same key twice', 'DESCRIPTION:CD-2 https://x/browse/CD-2', ...at],
    ['UID:c', 'SUMMARY:Agenda', 'DESCRIPTION:CD-2\\, CD-3', ...at], ['UID:d', 'SUMMARY:Room', 'DESCRIPTION:room-5', ...at]);
  const from = Date.parse('2026-06-10T00:00:00Z');
  assert.deepEqual(eventsBetween(text, from, from + 864e5).map((e) => [e.title, e.taskText]), [['ab-1 wins', 'ab-1 wins'], ['Agenda', ''], ['Room', ''], ['Same key twice', 'CD-2']]);
});

test('tasks come with their assignee, whose photo loads on its own', async (t) => {
  const { call, fake, url } = await setup(t);
  fake.state.views.push([1001, '2026-03-04'], [1005, '2026-03-04'], [1006, '2026-03-04']);
  const { issues } = (await call('GET', 'interacted?date=2026-03-04')).body;
  assert.deepEqual(issues.map((i) => [i.key, i.assignee?.name ?? null]).sort(), [['DEMO-101', 'Sam Sample'], ['DEMO-105', 'Alex Example'], ['OPS-12', null]]);
  const photo = (key) => fetch(url + "/" + issues.find((i) => i.key === key).assignee.photo);
  assert.equal((await photo('DEMO-101')).headers.get('content-type'), 'image/svg+xml');
  assert.equal((await photo('DEMO-105')).status, 404);
  const { items } = (await call('GET', `notifications?from=${YESTERDAY}&to=${today()}`)).body;
  assert.ok(items.every((i) => i.issue.assignee.name === 'Sam Sample'));
});

test('GitHub commits: mine of that day, on every branch, each once', async (t) => {
  const { call } = await setup(t, { ...SETTINGS, githubToken: FAKE_GITHUB_TOKEN });
  const { commits, partial } = (await call('GET', `github?date=${today()}&show=commits`)).body;
  assert.equal(partial, false);
  assert.deepEqual(commits.map((c) => [c.id, c.repo, [...c.branches].sort()]), [
    ['c1', 'sample/web', ['DEMO-105-search-flicker', 'main']],
    ['c2', 'sample/web', ['DEMO-105-search-flicker']],
    ['c4', 'sample/tools', ['fix-windows-paths']],
  ]);
  assert.equal(commits[0].issue.key, 'DEMO-105'); // from the message
  assert.equal(commits[1].issue.key, 'DEMO-105'); // from the branch
  assert.equal(commits[2].issue, null);
  assert.match(commits[0].url, /^https:\/\/github\.com\/sample\/web\/commit\/c1$/);
  // Times from other zones are read as times: c1 is written as tomorrow in +09:00, c2 in -05:00
  assert.ok(commits.every((c) => c.at.endsWith('Z'))); // and given in UTC
  const { looked } = (await call('GET', `github?date=${today()}&show=commits`)).body;
  assert.deepEqual(looked, { repos: 2, branches: 3, others: 1, unlinked: [{ email: 'sam@laptop.local', count: 1 }] });
  const before = (await call('GET', `github?date=${YESTERDAY}&show=commits`)).body.commits;
  assert.deepEqual(before.map((c) => c.id), ['c6']);
});

test('GitHub commits: emails from Settings count as mine', async (t) => {
  const { call, saved } = await setup(t, { ...SETTINGS, githubToken: FAKE_GITHUB_TOKEN });
  const save = (more) => call('POST', 'settings', { ...SETTINGS, ...more });
  assert.match((await save({ commitEmails: 'sam@laptop.local, not-an-email' })).body.error, /"not-an-email" is not an email/);
  assert.equal((await save({ commitEmails: ' Sam@Laptop.local;sam@laptop.local ' })).status, 200);
  assert.deepEqual(saved.at(-1).commitEmails, ['sam@laptop.local']);
  assert.deepEqual((await call('GET', 'status')).body.commitEmails, ['sam@laptop.local']);
  const { commits, looked } = (await call('GET', `github?date=${today()}&show=commits`)).body;
  assert.deepEqual(commits.map((c) => c.id).sort(), ['c1', 'c2', 'c4', 'c7']);
  assert.deepEqual(looked.unlinked, []);
  await save({}); // missing keeps them
  assert.deepEqual(saved.at(-1).commitEmails, ['sam@laptop.local']);
  await save({ commitEmails: '' }); // empty clears them
  assert.equal(saved.at(-1).commitEmails, undefined);
});

test('GitHub and the calendar are saved with the other keys, checked first, and can be removed', async (t) => {
  const { call, saved } = await setup(t);
  const save = (more) => call('POST', 'settings', { ...SETTINGS, ...more });
  assert.equal((await call('GET', `github?date=${today()}`)).status, 409);
  assert.equal((await save({ githubToken: 'nope' })).status, 401);
  assert.match((await save({ calendarAddress: 'https://evil.example/calendar/ical/a/b/basic.ics' })).body.error, /not a calendar address/);
  assert.match((await save({ calendarAddress: FAKE_CALENDAR.replace('private-fake', 'private-old') })).body.error, /does not accept/);
  // A bad optional key keeps the good ones from being saved too.
  assert.equal((await save({ githubToken: FAKE_GITHUB_TOKEN, calendarAddress: FAKE_CALENDAR.replace('private-fake', 'private-old') })).body.error.includes('does not accept'), true);
  assert.equal(saved.length, 0);

  assert.equal((await save({ githubToken: FAKE_GITHUB_TOKEN, calendarAddress: FAKE_CALENDAR })).status, 200);
  const status = (await call('GET', 'status')).body;
  assert.deepEqual([status.github, status.calendar], [true, true]);
  assert.ok(!JSON.stringify(status).includes(FAKE_GITHUB_TOKEN) && !JSON.stringify(status).includes('private-'));
  assert.ok((await call('GET', `calendar?date=${today()}`)).body.events.length >= 4);
  assert.equal((await call('GET', `github?date=${today()}`)).status, 200);

  await save({ githubToken: '', calendarAddress: '' }); // empty keeps them
  assert.deepEqual([saved.at(-1).githubToken, saved.at(-1).calendarAddress], [FAKE_GITHUB_TOKEN, FAKE_CALENDAR]);
  await save({ githubToken: null }); // null removes one
  assert.deepEqual([saved.at(-1).githubToken, saved.at(-1).calendarAddress], [undefined, FAKE_CALENDAR]);
  assert.equal((await call('GET', `github?date=${today()}`)).status, 409);
});

// ---------------------------------------------------------------- Calendar file

const file = (...events) => ['BEGIN:VCALENDAR', 'X-WR-TIMEZONE:Europe/Berlin', ...events.flatMap((e) => ['BEGIN:VEVENT', ...e, 'END:VEVENT']), 'END:VCALENDAR'].join('\r\n');
// Titles and start times on one day in Berlin.
const onDay = (text, date, owner) => {
  const at = (d) => { const u = Date.parse(`${d}T00:00:00Z`); return u - (Number(new Date(u).toLocaleString('en-US', { timeZone: 'Europe/Berlin', hour: 'numeric', hourCycle: 'h23' })) * 36e5); };
  const next = new Date(Date.parse(date) + 864e5).toISOString().slice(0, 10);
  return eventsBetween(text, at(date), at(next), owner).map((e) => `${e.title} ${e.start.slice(11, 16)}`);
};
const berlin = (name, value) => `${name};TZID=Europe/Berlin:${value}`;

test('calendar: a weekly meeting keeps its local time when the clocks change', () => {
  const text = file(['UID:a', 'SUMMARY:Sync', berlin('DTSTART', '20260302T100000'), berlin('DTEND', '20260302T103000'), 'RRULE:FREQ=WEEKLY;BYDAY=MO,WE']);
  assert.deepEqual(onDay(text, '2026-03-25'), ['Sync 09:00']);
  assert.deepEqual(onDay(text, '2026-03-30'), ['Sync 08:00']);
  assert.deepEqual(onDay(text, '2026-03-31'), []);
  assert.deepEqual(onDay(text, '2026-02-23'), []);
});

test('calendar: skipped, moved, cancelled and ended occurrences', () => {
  const text = file(
    ['UID:a', 'SUMMARY:Sync', berlin('DTSTART', '20260601T100000'), berlin('DTEND', '20260601T103000'), 'RRULE:FREQ=DAILY;UNTIL=20260605T080000Z', berlin('EXDATE', '20260602T100000')],
    ['UID:a', 'SUMMARY:Sync moved', berlin('RECURRENCE-ID', '20260603T100000'), berlin('DTSTART', '20260603T150000'), berlin('DTEND', '20260603T153000')],
    ['UID:a', 'SUMMARY:Sync', 'STATUS:CANCELLED', berlin('RECURRENCE-ID', '20260604T100000'), berlin('DTSTART', '20260604T100000'), berlin('DTEND', '20260604T103000')],
  );
  assert.deepEqual(['01', '02', '03', '04', '05', '06'].map((d) => onDay(text, `2026-06-${d}`)), [['Sync 08:00'], [], ['Sync moved 13:00'], [], ['Sync 08:00'], []]);
});

test('calendar: other ways to repeat', () => {
  const repeat = (start, rule) => file(['UID:a', 'SUMMARY:X', berlin('DTSTART', `${start}T120000`), 'DURATION:PT1H', `RRULE:${rule}`]);
  const on = (text, ...dates) => dates.map((d) => onDay(text, d).length);
  assert.deepEqual(on(repeat('20260105', 'FREQ=WEEKLY;INTERVAL=2;COUNT=3'), '2026-01-05', '2026-01-12', '2026-01-19', '2026-02-02', '2026-02-16'), [1, 0, 1, 1, 0]);
  assert.deepEqual(on(repeat('20260113', 'FREQ=MONTHLY;BYDAY=2TU'), '2026-02-10', '2026-02-17', '2026-12-08'), [1, 0, 1]);
  assert.deepEqual(on(repeat('20260130', 'FREQ=MONTHLY;BYDAY=-1FR'), '2026-02-27', '2026-03-20', '2026-03-27'), [1, 0, 1]);
  assert.deepEqual(on(repeat('20260131', 'FREQ=MONTHLY'), '2026-02-28', '2026-03-31', '2026-04-30'), [0, 1, 0]);
  assert.deepEqual(on(repeat('20240229', 'FREQ=YEARLY'), '2026-02-28', '2028-02-29'), [0, 1]);
  assert.deepEqual(on(repeat('20200101', 'FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1'), '2026-05-29', '2026-05-28'), [1, 0]);
});

test('calendar: declined, all-day and overnight events, long lines and links', () => {
  const text = file(
    ['UID:a', 'SUMMARY:Declined', 'DTSTART:20260610T080000Z', 'DTEND:20260610T090000Z', 'ATTENDEE;CN="Sample: Sam";PARTSTAT=DECLINED;X-NUM=0:mailto:', ' sam@example.com'],
    ['UID:b', 'SUMMARY:Night\\, shift', 'DTSTART:20260609T200000Z', 'DTEND:20260610T040000Z', 'DESCRIPTION:Join:\\nhttps://meet.google.com/abc', 'BEGIN:VALARM', 'DESCRIPTION:Reminder', 'END:VALARM'],
    ['UID:c', 'SUMMARY:Bad link', 'DTSTART:20260610T100000Z', 'DTEND:20260610T110000Z', 'X-GOOGLE-CONFERENCE:javascript:alert(1)'],
  );
  assert.deepEqual(onDay(text, '2026-06-10', 'Sam@example.com'), ['Night, shift 20:00', 'Bad link 10:00']);
  const from = Date.parse('2026-06-10T00:00:00Z');
  assert.deepEqual(eventsBetween(text, from, from + 864e5).map((e) => e.join), ['https://meet.google.com/abc', null, null]);

  const day = (d) => new Date(2026, 5, d).getTime();
  const away = file(['UID:d', 'SUMMARY:Away', 'DTSTART;VALUE=DATE:20260609', 'DTEND;VALUE=DATE:20260611']);
  assert.deepEqual([8, 9, 10, 11].map((d) => eventsBetween(away, day(d), day(d + 1)).length), [0, 1, 1, 0]);
});

test('calendar: only Google addresses are accepted', () => {
  assert.equal(calendarAddress(`${FAKE_CALENDAR}?x=1`), FAKE_CALENDAR);
  for (const bad of ['', 'nope', FAKE_CALENDAR.replace('https', 'http'), 'https://calendar.google.com@evil.example/calendar/ical/a/b/basic.ics', 'https://calendar.google.com/other']) assert.throws(() => calendarAddress(bad), /not a calendar address/);
});

test('a task that was moved to another project is found by its old key, and asked for once', async (t) => {
  const { fake, call } = await setup(t, { ...SETTINGS, calendarAddress: FAKE_CALENDAR });
  fake.state.moved = { 'OLD-7': 1005 };
  const day = today().replaceAll('-', '');
  fake.state.calendar = () => ['BEGIN:VCALENDAR', ...['OLD-7: flicker', 'DEMO-101: basket', 'ISO-27001 audit'].flatMap((title, i) => ['BEGIN:VEVENT', `UID:${i}`, `SUMMARY:${title}`, `DTSTART:${day}T1${i}0000`, `DTEND:${day}T1${i}3000`, 'END:VEVENT']), 'END:VCALENDAR'].join('\r\n');
  const keys = async () => (await call('GET', `calendar?date=${today()}`)).body.events.map((e) => e.issue?.key ?? null);
  assert.deepEqual(await keys(), ['DEMO-105', 'DEMO-101', null]);
  fake.state.log.length = 0;
  assert.deepEqual(await keys(), ['DEMO-105', 'DEMO-101', null]);
  assert.ok(!fake.state.log.some((r) => r.body?.issueIdsOrKeys?.includes('OLD-7')));
});

test('join links from a formatted description are usable', () => {
  const from = Date.UTC(2026, 2, 4);
  const text = file(['UID:1', 'DTSTART:20260304T090000Z', 'DTEND:20260304T100000Z', 'SUMMARY:Call', 'DESCRIPTION:<a href="https://example.zoom.us/j/1?from=addon&amp;pwd=abc">Join</a>']);
  assert.equal(eventsBetween(text, from, from + 864e5)[0].join, 'https://example.zoom.us/j/1?from=addon&pwd=abc');
});
