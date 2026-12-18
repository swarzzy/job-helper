// A stand-in for the Tempo Cloud v4 and Jira Cloud v3 endpoints this app uses.
// Follows the published OpenAPI specs: same paths, same shapes, strict about
// unknown or missing fields. All data is made up and lives in memory.
//
// Put one of these words in a description to see how the app behaves:
//   "fail" -> 400, as if the period were closed
//   "slow" -> the request takes 8 seconds

import { calendarFile, FAKE_CALENDAR, FAKE_GITHUB_TOKEN, githubAnswer, jiraActivity } from './fake-services.js';

export const FAKE_JIRA_TOKEN = 'fake-jira';
export const FAKE_TEMPO_TOKEN = 'fake-tempo';
export const FAKE_EMAIL = 'sam@example.com';
const ME = 'fake-account-1';

const JOB_TYPES = ['Architecture', 'Code Optimization', 'Coding', 'Project Management',
  'Validation & Verification', 'Design', 'DevOps'];

const ISSUES = [
  [1001, 'DEMO-101', 'Checkout: keep the basket after signing in', 'In Progress', true],
  [1002, 'DEMO-102', 'Spike: compare map rendering libraries', 'In Progress', true],
  [1003, 'DEMO-103', 'Invoice PDF cuts off long product names on the second page', 'In Review', true],
  [1004, 'DEMO-104', 'Upgrade the build pipeline to the new runner image', 'To Do', true],
  [1005, 'DEMO-105', 'Search results flicker when filters change', 'Done', false],
  [1006, 'OPS-12', 'Team meetings', 'Open', false],
  [1007, 'OPS-31', 'Code review and mentoring', 'Open', false],
  [1008, 'INFRA-7', 'Rotate the backup keys', 'Open', false],
];

const iso = (d) => d.toISOString().slice(0, 10);
const addDays = (s, n) => { const d = new Date(`${s}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
const localToday = () => { const d = new Date(); return iso(new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()))); };
const monday = (s) => addDays(s, -((new Date(`${s}T00:00:00Z`).getUTCDay() + 6) % 7));

const CREATE = {
  required: ['authorAccountId', 'issueId', 'startDate', 'timeSpentSeconds'],
  allowed: ['authorAccountId', 'issueId', 'startDate', 'startTime', 'timeSpentSeconds', 'billableSeconds',
    'description', 'attributes', 'remainingEstimateSeconds', 'bypassPeriodClosuresAndApprovals'],
};
const UPDATE = {
  required: ['authorAccountId', 'startDate', 'timeSpentSeconds'],
  allowed: CREATE.allowed.filter((k) => k !== 'issueId' && k !== 'bypassPeriodClosuresAndApprovals'),
};

export function createFakeApi({ delayMs = 0, seed = true } = {}) {
  const state = { delayMs, failNext: null, log: [], worklogs: new Map(), nextId: 5000, moved: {}, views: [], changes: [], // moved: { old key: issue id }, views and changes: [issue id, date]
    github: githubAnswer, calendar: calendarFile, activity: seed ? jiraActivity(ME) : {} };
  if (seed) {
    const day = localToday();
    state.views.push([1005, day], [1002, day], [1003, addDays(day, -1)]);
    state.changes.push([1002, day], [1004, addDays(day, -1)]);
  }

  function store(id, body, issueId, createdAt) {
    const now = new Date().toISOString();
    const row = {
      tempoWorklogId: id, issueId,
      startDate: body.startDate, startTime: body.startTime ?? '08:00:00',
      timeSpentSeconds: body.timeSpentSeconds, billableSeconds: body.billableSeconds ?? body.timeSpentSeconds,
      description: body.description ?? '', attributes: body.attributes ?? [],
      createdAt: createdAt ?? now, updatedAt: now,
    };
    state.worklogs.set(id, row);
    return row;
  }

  const view = (w) => ({
    self: `fake:/4/worklogs/${w.tempoWorklogId}`, tempoWorklogId: w.tempoWorklogId,
    issue: { self: `fake:/issue/${w.issueId}`, id: w.issueId },
    timeSpentSeconds: w.timeSpentSeconds, billableSeconds: w.billableSeconds,
    startDate: w.startDate, startTime: w.startTime, startDateTimeUtc: `${w.startDate}T${w.startTime}Z`,
    description: w.description, createdAt: w.createdAt, updatedAt: w.updatedAt,
    author: { self: 'fake:/user', accountId: ME },
    attributes: { self: 'fake:/attrs', values: w.attributes },
  });

  if (seed) {
    const week = monday(localToday());
    const add = (offset, time, minutes, issueId, type, description) =>
      store(state.nextId++, {
        startDate: addDays(week, offset), startTime: `${time}:00`, timeSpentSeconds: minutes * 60, description,
        attributes: [{ key: '_JobType_', value: `jt-${JOB_TYPES.indexOf(type)}` }],
      }, issueId);
    for (const w of [-7, 0]) {
      add(w, '08:00', 30, 1006, 'Project Management', 'Planning');
      add(w, '08:30', 210, 1001, 'Coding', 'Store the basket against the session');
      add(w, '12:00', 240, 1001, 'Coding', 'Merge guest and signed-in baskets');
      add(w + 1, '08:00', 120, 1002, 'Architecture', 'Compare licences and bundle size');
      add(w + 1, '10:00', 90, 1002, 'Coding', 'Prototype with 10k markers');
      add(w + 1, '11:30', 150, 1002, 'Code Optimization', 'Measure frame times on older laptops, write up the numbers and share them with the team');
      add(w + 1, '14:00', 120, 1007, 'Validation & Verification', 'Review open pull requests');
    }
    add(2, '08:00', 20, 1006, 'Project Management', 'Daily sync');
    add(2, '08:20', 160, 1003, 'Coding', 'Reproduce with a 90-character product name');
    add(2, '11:00', 60, 1008, 'DevOps', 'Rotate and test a restore');
    for (const d of [-5, -4, -3]) add(d, '08:00', 480, 1003, 'Coding', 'Page layout rework');
  }

  function checkBody(body, rules) {
    for (const k of rules.required) if (body[k] === undefined || body[k] === null) return `'${k}' is required`;
    for (const k of Object.keys(body)) if (!rules.allowed.includes(k)) return `Unrecognized field '${k}'`;
    if (body.authorAccountId !== ME) return 'You do not have permission to log work for this user';
    if (!/^\d{4}-\d\d-\d\d$/.test(body.startDate)) return "'startDate' must be valid on the format: 'yyyy-MM-dd'";
    if (body.startTime !== undefined && !/^([0-1]?[0-9]|2[0-3])(:[0-5][0-9])(:[0-5][0-9])$/.test(body.startTime)) return "'startTime' is not valid";
    if (!Number.isInteger(body.timeSpentSeconds) || body.timeSpentSeconds < 1) return "'timeSpentSeconds' must be at least 1";
    const type = (body.attributes ?? []).find((a) => a.key === '_JobType_')?.value;
    if (!type) return "Work attribute 'Job Type' is required";
    if (!JOB_TYPES[Number(type.replace('jt-', ''))]) return "Work attribute 'Job Type' has an unknown value";
    if (/\bfail\b/i.test(body.description ?? '')) return 'The period for this date is closed. (Simulated failure)';
    return null;
  }

  const project = (key) => ({
    key, name: { OPS: 'Operations', INFRA: 'Infrastructure' }[key] ?? 'Demo Shop',
    avatarUrls: { '48x48': `${state.base}/rest/api/3/universal_avatar/view/type/project/avatar/${key}` },
  });
  const issueView = ([id, key, summary, status]) => ({
    id: String(id), key,
    fields: { summary, status: { name: status }, project: project(key.split('-')[0]) },
  });

  // Alex's photo does not load, to show the initials.
  const person = (id, displayName) => ({ accountId: id, displayName, avatarUrls: { '48x48': `${state.base}/photos/${id}/avatar/48` } });
  const ALEX = person('fake-Alex', 'Alex Example');
  const assigneeOf = (row) => (row[4] ? person(ME, 'Sam Sample') : row[0] === 1005 ? ALEX : null);

  // The latest 20 comments and 40 changes, as in Jira.
  const withActivity = (row) => {
    const issue = issueView(row);
    const { comments = [], histories = [] } = state.activity[row[0]] ?? {};
    Object.assign(issue.fields, {
      assignee: assigneeOf(row), reporter: null, watches: { isWatching: false },
      comment: { comments: comments.slice(-20), total: comments.length, maxResults: 20 },
    });
    issue.changelog = { histories: histories.slice(-40).reverse(), total: histories.length, maxResults: 40 };
    return issue;
  };

  function searchJql(jql, fields = []) {
    if (jql.includes('watcher = currentUser()')) {
      return ISSUES.filter((r) => r[4] || JSON.stringify(state.activity[r[0]] ?? '').includes(ME)).map(withActivity);
    }
    let rows = ISSUES;
    if (/assignee = currentUser\(\)/.test(jql)) rows = rows.filter((r) => r[4]);
    const viewed = jql.match(/lastViewed >= "([\d-]+)" AND lastViewed < "([\d-]+)"/);
    if (viewed) rows = rows.filter((r) => state.views.some(([id, d]) => id === r[0] && d >= viewed[1] && d < viewed[2]));
    const changed = jql.match(/issuekey IN updatedBy\("([^"]+)", "([\d/]+)", "([\d/]+)"\)/);
    if (changed) rows = rows.filter((r) => changed[1] === ME && state.changes.some(([id, d]) => id === r[0] && d.replaceAll('-', '/') >= changed[2] && d.replaceAll('-', '/') <= changed[3]));
    const project = jql.match(/project = "(\w+)"/);
    if (project) rows = rows.filter((r) => r[1].startsWith(`${project[1]}-`));
    const text = jql.match(/summary ~ "([^"]*)"/);
    if (text) {
      const words = text[1].toLowerCase().split(/\s+/).map((w) => w.replace(/\*$/, '')).filter(Boolean);
      rows = rows.filter((r) => words.every((w) => r[2].toLowerCase().split(/\W+/).some((t) => t.startsWith(w))));
    }
    return rows.map((r) => { const i = issueView(r); if (fields.includes('assignee')) i.fields.assignee = assigneeOf(r); return i; });
  }

  // Returns [status, body, contentType?]
  function handle(method, url, headers, body) {
    const p = url.pathname;
    const q = url.searchParams;
    const tempoError = (status, message) => [status, { errors: [{ message }] }];

    if (p.startsWith('/4/')) {
      if (headers.authorization !== `Bearer ${FAKE_TEMPO_TOKEN}`) return [401, '<html>Unauthorized</html>', 'text/html'];

      if (method === 'GET' && p === '/4/work-attributes') {
        const values = JOB_TYPES.map((_, i) => `jt-${i}`);
        return [200, {
          self: 'fake:', metadata: { count: 1, offset: 0, limit: 50 },
          results: [{
            self: 'fake:', key: '_JobType_', name: 'Job Type', type: 'STATIC_LIST', required: true,
            values, names: Object.fromEntries(JOB_TYPES.map((n, i) => [`jt-${i}`, n])),
          }],
        }];
      }
      if (method === 'GET' && p === '/4/user-schedule') {
        const results = [];
        for (let d = q.get('from'); d <= q.get('to'); d = addDays(d, 1)) {
          const weekend = [0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay());
          results.push({ date: d, requiredSeconds: weekend ? 0 : 28800, type: weekend ? 'NON_WORKING_DAY' : 'WORKING_DAY' });
        }
        return [200, { self: 'fake:', metadata: { count: results.length }, results }];
      }
      if (method === 'GET' && p === `/4/worklogs/user/${ME}`) {
        const all = [...state.worklogs.values()]
          .filter((w) => w.startDate >= q.get('from') && w.startDate <= q.get('to'))
          .sort((a, b) => (a.startDate + a.startTime).localeCompare(b.startDate + b.startTime) || a.tempoWorklogId - b.tempoWorklogId);
        const offset = Number(q.get('offset') ?? 0);
        const limit = Number(q.get('limit') ?? 50);
        const results = all.slice(offset, offset + limit).map(view);
        const metadata = { count: results.length, offset, limit };
        if (offset + limit < all.length) metadata.next = 'fake:/next';
        return [200, { self: 'fake:', metadata, results }];
      }
      if (method === 'POST' && p === '/4/worklogs') {
        const error = checkBody(body, CREATE);
        if (error) return tempoError(400, error);
        if (!ISSUES.some((r) => r[0] === body.issueId)) return tempoError(400, 'Issue not found');
        return [200, view(store(state.nextId++, body, body.issueId))];
      }
      const one = p.match(/^\/4\/worklogs\/(\d+)$/);
      if (one) {
        const old = state.worklogs.get(Number(one[1]));
        if (!old) return tempoError(404, 'Worklog not found');
        if (method === 'GET') return [200, view(old)];
        if (method === 'DELETE') { state.worklogs.delete(old.tempoWorklogId); return [204]; }
        if (method === 'PUT') {
          const error = checkBody(body, UPDATE);
          if (error) return tempoError(400, error);
          return [200, view(store(old.tempoWorklogId, body, old.issueId, old.createdAt))];
        }
      }
    }

    if (method === 'POST' && p === '/graphql') {
      return headers.authorization === `Bearer ${FAKE_GITHUB_TOKEN}` ? [200, state.github(body)] : [401, { message: 'Bad credentials' }];
    }
    if (method === 'GET' && p.startsWith('/calendar/')) {
      return p === new URL(FAKE_CALENDAR).pathname ? [200, state.calendar(), 'text/calendar'] : [404, 'Not found', 'text/html'];
    }

    if (method === 'GET' && p === `/photos/${ME}/avatar/48`) {
      return [200, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect width="48" height="48" fill="#5b7fd1"/><circle cx="24" cy="19" r="9" fill="#fff"/><path d="M6 48a18 18 0 0 1 36 0z" fill="#fff"/></svg>', 'image/svg+xml'];
    }

    if (p.startsWith('/rest/api/3/')) {
      const expected = `Basic ${btoa(`${FAKE_EMAIL}:${FAKE_JIRA_TOKEN}`)}`;
      if (headers.authorization !== expected) return [401, 'Client must be authenticated to access this resource.', 'text/plain'];
      if (method === 'GET' && p === '/rest/api/3/myself') return [200, { accountId: ME, displayName: 'Sam Sample', emailAddress: FAKE_EMAIL }];
      if (method === 'GET' && p.startsWith('/rest/api/3/universal_avatar/view/type/project/avatar/')) {
        // OPS has no working icon, to show the fallback.
        if (p.endsWith('/OPS')) return [404, 'Not found', 'text/plain'];
        // INFRA is black, like many real ones.
        if (p.endsWith('/INFRA')) return [200, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect width="48" height="48" fill="#111"/><path d="M12 16h24M12 24h24M12 32h24" stroke="#fff" stroke-width="4"/></svg>', 'image/svg+xml'];
        return [200, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect width="48" height="48" fill="#d9622b"/><path d="M12 18h24l-3 16H15zM18 18a6 6 0 0 1 12 0" fill="none" stroke="#fff" stroke-width="3"/></svg>', 'image/svg+xml'];
      }
      const commented = p.match(/^\/rest\/api\/3\/issue\/(\d+)\/comment$/);
      if (method === 'GET' && commented) {
        const { comments = [] } = state.activity[commented[1]] ?? {};
        const from = Number(q.get('startAt'));
        return [200, { comments: [...comments].reverse().slice(from, from + Number(q.get('maxResults'))), total: comments.length }];
      }
      if (method === 'POST' && p === '/rest/api/3/changelog/bulkfetch') {
        return [200, { issueChangeLogs: body.issueIdsOrKeys.map((id) => ({ issueId: id, changeHistories: (state.activity[id]?.histories ?? [])
          .map((x) => ({ ...x, created: Date.parse(x.created), items: x.items.filter((i) => body.fieldIds.includes(i.field)) })).filter((x) => x.items.length) })) }];
      }
      if (method === 'POST' && p === '/rest/api/3/issue/bulkfetch') {
        const wanted = body.issueIdsOrKeys.map((x) => String(x).toUpperCase());
        const found = ISSUES.filter((r) => wanted.includes(String(r[0])) || wanted.includes(r[1]) || wanted.some((w) => state.moved[w] === r[0]));
        return [200, { issues: found.map(issueView), issueErrors: [] }];
      }
      if (method === 'POST' && p === '/rest/api/3/search/jql') return [200, { issues: searchJql(body.jql, body.fields), isLast: true }];
    }
    return [404, { errorMessages: [`No such endpoint: ${method} ${p}`], errors: {} }];
  }

  // One request, with the delays and planned failures. Returns { status, out, type }, or { drop: true }
  // for a connection that breaks. The local server and the demo page both answer with it.
  async function respond(method, url, headers, body) {
    state.log.push({ method, path: url.pathname, body });
    const wait = /\bslow\b/i.test(body?.description ?? '') ? 8000
      : url.pathname.includes('/avatar/') ? state.delayMs * 3 : state.delayMs; // icons arrive visibly later
    if (wait) await new Promise((r) => setTimeout(r, wait));

    // failNext: one planned failure, or a list of them; each is used once.
    const planned = [state.failNext ?? []].flat();
    const failure = planned.find((f) => url.pathname.startsWith(f.path ?? '/') && method === (f.method ?? method));
    if (!failure) {
      const [status, out, type] = handle(method, url, headers, body);
      return { status, out, type };
    }
    state.failNext = planned.filter((f) => f !== failure);
    if (failure.afterSaving) handle(method, url, headers, body);
    return failure.status === 'drop' ? { drop: true } : { status: failure.status, out: failure.body };
  }

  let server;
  return {
    state,
    respond,
    async start(port = 0) {
      const http = await import('node:http'); // only here, so the demo page can load this file
      server = http.createServer(async (req, res) => {
        const chunks = [];
        for await (const c of req) chunks.push(c);
        const text = Buffer.concat(chunks).toString();
        const { status, out, type, drop } = await respond(req.method, new URL(req.url, 'http://fake'), req.headers, text ? JSON.parse(text) : null);
        if (drop) return res.destroy();
        res.writeHead(status, { 'content-type': type ?? 'application/json' });
        res.end(out === undefined ? undefined : typeof out === 'string' ? out : JSON.stringify(out));
      });
      await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
      state.base = `http://127.0.0.1:${server.address().port}`;
      return state.base;
    },
    stop: () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }),
  };
}
