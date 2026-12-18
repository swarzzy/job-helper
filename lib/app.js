// The local web server: serves the page and a small JSON API for it.

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { createApi, ApiError } from './api.js';
import { createCalendar, calendarAddress } from './calendar.js';
import { createGithub } from './github.js';
import { isDate } from '../public/time.js';

const PUBLIC = new URL('../public/', import.meta.url);
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', woff2: 'font/woff2' };
export const TEMPO_BASES = { global: 'https://api.tempo.io', eu: 'https://api.eu.tempo.io', us: 'https://api.us.tempo.io' };

const bad = (message) => new ApiError(400, message);

function readDay(b) {
  if (!isDate(b.date)) throw bad('Pick a date.');
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(b.start ?? '')) throw bad('Enter a start time.');
  return { date: b.date, start: b.start };
}

function readEntry(b) {
  const day = readDay(b);
  if (!Number.isInteger(b.seconds) || b.seconds < 60 || b.seconds > 86400) throw bad('Time spent must be between 1 minute and 24 hours.');
  if (typeof b.description !== 'string' || !b.description.trim()) throw bad('Enter a description.');
  if (!Number.isInteger(b.issueId)) throw bad('Choose a work item.');
  return { ...day, issueId: b.issueId, seconds: b.seconds, description: b.description.trim(), attributes: b.attributes ?? {} };
}

function jiraAddress(input) {
  let url;
  try { url = new URL(/^https?:\/\//i.test(input) ? input : `https://${input}`); } catch { throw bad('That Jira address is not valid.'); }
  if (!/^[a-z0-9-]+\.atlassian\.net$/i.test(url.hostname)) throw bad('The Jira address should look like your-company.atlassian.net.');
  return `https://${url.hostname.toLowerCase()}`;
}

// `store` loads and saves settings, and optionally what the API remembers. `fixedBases` points the app at the fake API.
export async function createApp({ store, fixedBases = null, apiOptions }) {
  let config = await store.load();
  let api = null;
  const who = (c) => `${c.jiraUrl} ${c.email}`;
  const connect = (c, kept = null) => {
    const made = createApi({
      ...c, jiraBase: fixedBases?.jira ?? c.jiraUrl, tempoBase: fixedBases?.tempo ?? TEMPO_BASES[c.region],
    }, { ...apiOptions, kept, keep: (what) => { if (api === made) store.saveKept?.({ who: who(c), ...what }); } });
    return made;
  };
  if (config?.jiraToken && config.tempoToken) { // without them, as when they could not be decrypted, it asks again
    const kept = await store.loadKept?.();
    api = connect(config, kept?.who === who(config) ? kept : null);
  }

  // Both are optional, and only the dashboard uses them.
  const github = (token) => createGithub(token, { base: fixedBases?.github, ...apiOptions });
  let hub = config?.githubToken ? github(config.githubToken) : null;
  const calendar = (address) => createCalendar(address, { base: fixedBases?.calendar, ...apiOptions });
  // Midnight on this computer, which is also the one showing the page.
  const midnight = (date, days = 0) => { const [y, m, d] = date.split('-').map(Number); return new Date(y, m - 1, d + days); };
  const readDate = (q) => { if (!isDate(q.get('date'))) throw bad('Bad date.'); return q.get('date'); };

  // "a@b.com, c@d.local" -> ['a@b.com', 'c@d.local']: emails whose commits count as the user's.
  function commitEmails(text) {
    const list = [...new Set(text.split(/[\s,;]+/).filter(Boolean).map((e) => e.toLowerCase()))];
    const wrong = list.find((e) => !/^[^@\s]+@[^@\s]+$/.test(e));
    if (wrong) throw bad(`"${wrong}" is not an email.`);
    if (list.length > 20) throw bad('At most 20 commit emails.');
    return list;
  }

  const routes = {
    'GET /api/status': async () => ({
      configured: !!api, sample: !!fixedBases, jiraUrl: config?.jiraUrl ?? '', email: config?.email ?? '', region: config?.region ?? 'global',
      github: !!config?.githubToken, calendar: !!config?.calendarAddress, commitEmails: config?.commitEmails ?? [],
    }),
    'POST /api/settings': async (_, b) => {
      const next = {
        jiraUrl: jiraAddress(String(b.jiraUrl ?? '').trim()),
        email: String(b.email ?? '').trim(),
        region: b.region in TEMPO_BASES ? b.region : 'global',
        jiraToken: String(b.jiraToken ?? '').trim(),
        tempoToken: String(b.tempoToken ?? '').trim(),
        githubToken: config?.githubToken, calendarAddress: config?.calendarAddress,
        commitEmails: typeof b.commitEmails === 'string' ? commitEmails(b.commitEmails) : config?.commitEmails,
      };
      if (!next.commitEmails?.length) delete next.commitEmails;
      // A blank token keeps the stored one, but only for the same Jira site and account.
      const same = config && config.jiraUrl === next.jiraUrl && config.email === next.email;
      next.jiraToken ||= same ? config.jiraToken : '';
      next.tempoToken ||= same ? config.tempoToken : '';
      if (!next.email || !next.jiraToken || !next.tempoToken) throw bad('Fill in the email and both tokens.');
      // GitHub and the calendar are optional: a value replaces the saved one, null removes it,
      // and an empty or missing one keeps it.
      const given = (v) => (typeof v === 'string' ? v.trim() : '');
      let made = hub;
      if (b.githubToken === null) { next.githubToken = undefined; made = null; }
      else if (given(b.githubToken)) { next.githubToken = given(b.githubToken); made = github(next.githubToken); }
      if (b.calendarAddress === null) next.calendarAddress = undefined;
      else if (given(b.calendarAddress)) next.calendarAddress = calendarAddress(given(b.calendarAddress));
      // Every new key is checked before anything is saved.
      const candidate = connect(next);
      const [user] = await Promise.all([
        candidate.check(),
        given(b.githubToken) && made.check(),
        given(b.calendarAddress) && calendar(next.calendarAddress).check(),
      ]);
      await store.save(next);
      config = next;
      api = candidate;
      hub = made;
      return { user };
    },
    'GET /api/week': async (q) => {
      if (!isDate(q.get('from')) || !isDate(q.get('to'))) throw bad('Bad date range.');
      return api.week(q.get('from'), q.get('to'));
    },
    'GET /api/titles': async (q) => {
      if (!isDate(q.get('from')) || !isDate(q.get('to'))) throw bad('Bad date range.');
      await api.titles(q.get('from'), q.get('to'));
      return {};
    },
    'GET /api/suggestions': async (q) => {
      if (!isDate(q.get('from')) || !isDate(q.get('to'))) throw bad('Bad date range.');
      return api.suggestions(q.get('from'), q.get('to'));
    },
    'GET /api/interacted': async (q) => ({ issues: await api.interacted(readDate(q)) }),
    'GET /api/notifications': async (q) => {
      const { from, to } = { from: q.get('from'), to: q.get('to') };
      if (!isDate(from) || !isDate(to)) throw bad('Bad date range.');
      return { items: await api.notifications(midnight(from).getTime(), midnight(to, 1).getTime()) };
    },
    'GET /api/github': async (q) => {
      const date = readDate(q);
      if (!hub) throw new ApiError(409, 'GitHub is not connected.');
      if (q.get('show') === 'commits') {
        const { commits, partial, looked } = await hub.commits(midnight(date), midnight(date, 1), { emails: config.commitEmails ?? [] });
        const issues = await api.named(commits.map((c) => `${c.title} ${c.branches.join(' ')}`)).catch(() => []);
        return { partial, looked, commits: commits.map((c, n) => ({ ...c, issue: issues[n] ?? null })) };
      }
      const { items, partial } = await hub.between(midnight(date), midnight(date, 1));
      // Without Jira the list is still worth showing, only with no task chosen.
      const issues = await api.named(items.map((i) => `${i.title} ${i.branch}`)).catch(() => []);
      return { partial, items: items.map((i, n) => ({ ...i, issue: issues[n] ?? null })) };
    },
    'GET /api/calendar': async (q) => {
      const date = readDate(q);
      if (!config.calendarAddress) throw new ApiError(409, 'The calendar is not connected.');
      const events = await calendar(config.calendarAddress).between(midnight(date).getTime(), midnight(date, 1).getTime());
      const issues = await api.named(events.map((e) => e.taskText)).catch(() => []); // as above
      return { events: events.map(({ taskText, ...e }, n) => ({ ...e, issue: issues[n] ?? null })) };
    },
    'GET /api/search': async (q) => {
      const project = q.get('project') ?? '';
      if (!/^\w*$/.test(project)) throw bad('Bad project.');
      return { issues: await api.search(q.get('q') ?? '', project) };
    },
    'POST /api/entries': async (_, b) => api.create(readEntry(b)),
    'PUT /api/entries/:id': async (_, b, id) => api.update(id, readEntry(b)),
    'PATCH /api/entries/:id': async (_, b, id) => api.update(id, readDay(b)), // another day, nothing else
    'DELETE /api/entries/:id': async (_, __, id) => { await api.remove(id); return {}; },
  };

  const server = http.createServer(async (req, res) => {
    const send = (status, data) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(data));
    };
    try {
      // Other websites open in the same browser must not be able to use this server.
      const { port } = server.address();
      const hosts = [`localhost:${port}`, `127.0.0.1:${port}`];
      const { host, origin } = req.headers;
      if (!hosts.includes(host) || (origin && !hosts.some((h) => origin === `http://${h}`))) {
        return send(403, { error: 'Open this app at localhost.' });
      }

      const url = new URL(req.url, `http://${host}`);
      // Plain names only, so nothing outside the public folder can be asked for.
      const file = url.pathname === '/' ? 'index.html' : url.pathname.match(/^\/([a-z]+\.(?:js|css)|fonts\/[a-z-]+\.woff2)$/)?.[1];
      if (req.method === 'GET' && file) {
        const content = await readFile(new URL(file, PUBLIC)).catch(() => null);
        if (!content) return send(404, { error: 'Not found.' });
        res.writeHead(200, {
          'content-type': TYPES[file.split('.')[1]], 'cache-control': 'no-cache',
          'content-security-policy': "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'",
        });
        return res.end(content);
      }

      const iconId = url.pathname.match(/^\/icon\/([0-9a-f]{16})$/)?.[1];
      if (req.method === 'GET' && iconId) {
        const icon = await api?.icon(iconId);
        if (!icon) return send(404, { error: 'No icon.' });
        res.writeHead(200, {
          'content-type': icon.type, 'cache-control': 'private, max-age=604800', // a changed icon gets another address
          // An icon may be an SVG: it must not run anything if opened on its own.
          'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
          'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin',
        });
        return res.end(icon.bytes);
      }

      const id = url.pathname.match(/^\/api\/entries\/(\d+)$/)?.[1];
      const route = routes[`${req.method} ${id ? '/api/entries/:id' : url.pathname}`];
      if (!route) return send(404, { error: 'Not found.' });
      if (req.method !== 'GET' && req.headers['content-type'] !== 'application/json') return send(415, { error: 'JSON only.' });
      if (!api && !['/api/status', '/api/settings'].includes(url.pathname)) return send(409, { error: 'Add your tokens in Settings first.' });

      let text = '';
      req.setEncoding('utf8'); // or a letter split between two chunks would be lost
      for await (const chunk of req) {
        text += chunk;
        if (text.length > 100000) throw bad('Request too large.');
      }
      let body = {};
      try { body = text ? JSON.parse(text) : {}; } catch { throw bad('Invalid JSON.'); }
      send(200, await route(url.searchParams, body, id));
    } catch (e) {
      if (!(e instanceof ApiError)) console.error(e);
      send(e.status ?? 500, { error: e instanceof ApiError ? e.message : 'Something broke in the local server. See its terminal window.', uncertain: !!e.uncertain, halfDone: !!e.halfDone });
    }
  });

  return {
    start: async (port) => {
      await new Promise((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve));
      return `http://localhost:${server.address().port}`;
    },
    stop: () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }),
  };
}
