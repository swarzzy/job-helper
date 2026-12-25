// The JSON API the page talks to, in plain JavaScript: the local server (app.js) runs it,
// and so does the demo page, in the browser.

import { createApi, ApiError } from './api.js';
import { createCalendar, calendarAddress } from './calendar.js';
import { createGithub } from './github.js';
import { isDate, formatDuration } from '../public/time.js';
import { readReminders, createScheduler, localDate } from './reminders.js';
import { readDay as readSuggestDay, buildRequest as buildSuggestRequest, VIAS, DEFAULT_PROMPT, MAX_PROMPT } from './suggest.js';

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
// `notify({ title, text })` shows a billing reminder; without it, reminders are kept but never shown.
// `createSuggester({ via, apiKey })` makes what suggests jobs with AI (lib/claude.js); without it there are no suggestions.
export async function createHandler({ store, fixedBases = null, apiOptions, notify = null, createSuggester = null }) {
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

  // Billing reminders: the text says how much of today is logged, when Tempo answers in time.
  async function remind(r) {
    let text = 'Time to log your work in Tempo.';
    if (api) {
      const date = localDate(new Date());
      const timeout = new Promise((resolve) => { setTimeout(resolve, 15000).unref?.(); });
      const week = await Promise.race([api.week(date, date).catch(() => null), timeout]);
      if (week) {
        const logged = week.entries.filter((e) => e.date === date).reduce((n, e) => n + e.seconds, 0);
        const required = week.required?.[date];
        text = required ? `Logged ${formatDuration(logged)} of ${formatDuration(required)} today.` : `Logged ${formatDuration(logged)} today.`;
      }
    }
    notify({ title: r.message || 'Billing reminder', text });
  }
  // The last runs are kept here too, for where nothing is saved (sample mode, the demo).
  const recentLogs = new Map();
  async function keepLog(log) {
    recentLogs.set(log.id, log);
    if (recentLogs.size > 20) recentLogs.delete(recentLogs.keys().next().value);
    await store.saveLog?.(log);
  }
  const viaOf = (c) => (VIAS.includes(c?.aiVia) ? c.aiVia : VIAS[0]);
  const suggester = createSuggester?.({ via: () => viaOf(config), apiKey: () => config?.anthropicKey });

  const scheduler = notify ? createScheduler({ list: () => config?.reminders ?? [], fire: remind }) : null;

  const routes = {
    'GET /api/status': async () => ({
      configured: !!api, sample: !!fixedBases, jiraUrl: config?.jiraUrl ?? '', email: config?.email ?? '', region: config?.region ?? 'global',
      github: !!config?.githubToken, calendar: !!config?.calendarAddress, commitEmails: config?.commitEmails ?? [],
      reminders: config?.reminders ?? [], notifies: !!notify,
      ai: !!suggester, aiVia: viaOf(config), anthropic: !!config?.anthropicKey,
    }),
    // Claude reads the day as the dashboard shows it and suggests entries. It logs no time.
    // Each run, failed ones too, is written down: what was sent and what came back.
    'POST /api/suggest': async (_, b) => {
      if (!suggester) throw new ApiError(409, 'Suggestions are not available here.');
      const day = readSuggestDay(b);
      const at = new Date();
      const id = at.toISOString().replace(/[:.]/g, '-').replace('Z', '');
      const system = config?.suggestPrompt || DEFAULT_PROMPT;
      const request = buildSuggestRequest(day, system);
      const record = (run, more) => ({ id, at: at.toISOString(), date: day.date, ...run, sent: { system: request.system, day, schema: request.output_config.format.schema }, ...more });
      try {
        const { run, ...result } = await suggester.suggest(day, { system });
        await keepLog(record(run, { kept: result }));
        return { ...result, log: { id, via: run?.via, model: run?.model ?? null, ms: run?.ms ?? null, costUsd: run?.costUsd ?? null } };
      } catch (e) {
        await keepLog(record(e.run, { error: e.message }));
        if (e instanceof ApiError) e.logId = id; // so the page can show what happened
        throw e;
      }
    },
    // The instructions for Claude: the edited ones, if any, and the default.
    'GET /api/suggest-prompt': async () => ({ prompt: config?.suggestPrompt || DEFAULT_PROMPT, edited: !!config?.suggestPrompt, default: DEFAULT_PROMPT }),
    // Saved at once, like the reminders. Empty, or the same as the default, goes back to the default.
    'PUT /api/suggest-prompt': async (_, b) => {
      if (typeof b.prompt !== 'string') throw bad('Send the instructions as text.');
      const prompt = b.prompt.replace(/\r\n/g, '\n').trim();
      if (prompt.length > MAX_PROMPT) throw bad(`The instructions can be at most ${MAX_PROMPT.toLocaleString('en-GB')} characters.`);
      const edited = prompt && prompt !== DEFAULT_PROMPT.trim() ? prompt : undefined;
      const next = { ...config, suggestPrompt: edited };
      await store.save(next);
      config = next;
      return { prompt: edited ?? DEFAULT_PROMPT, edited: !!edited, default: DEFAULT_PROMPT };
    },
    'GET /api/suggest-log': async (q) => {
      const id = q.get('id') ?? '';
      if (!/^[\dT-]{10,30}$/.test(id)) throw bad('Bad log id.');
      const log = recentLogs.get(id) ?? await store.loadLog?.(id);
      if (!log) throw new ApiError(404, 'That log is gone.');
      return { ...log, file: store.logFile?.(id) ?? null };
    },
    // Saved at once, like the display options: nothing here needs checking with a service.
    'PUT /api/reminders': async (_, b) => {
      const { list, error } = readReminders(b.reminders);
      if (error) throw bad(error);
      const next = { ...config, reminders: list.length ? list : undefined };
      await store.save(next);
      config = next;
      scheduler?.changed();
      return { reminders: list };
    },
    'POST /api/reminders/test': async (_, b) => {
      if (!notify) throw new ApiError(409, 'Notifications show only when the app runs from Jobs.exe in the tray.');
      await remind({ message: typeof b.message === 'string' ? b.message.trim().slice(0, 200) : '' });
      return {};
    },
    'POST /api/settings': async (_, b) => {
      const next = {
        jiraUrl: jiraAddress(String(b.jiraUrl ?? '').trim()),
        email: String(b.email ?? '').trim(),
        region: b.region in TEMPO_BASES ? b.region : 'global',
        jiraToken: String(b.jiraToken ?? '').trim(),
        tempoToken: String(b.tempoToken ?? '').trim(),
        githubToken: config?.githubToken, calendarAddress: config?.calendarAddress, anthropicKey: config?.anthropicKey,
        aiVia: VIAS.includes(b.aiVia) ? b.aiVia : config?.aiVia, suggestPrompt: config?.suggestPrompt,
        commitEmails: typeof b.commitEmails === 'string' ? commitEmails(b.commitEmails) : config?.commitEmails,
        reminders: config?.reminders,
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
      if (b.anthropicKey === null) next.anthropicKey = undefined;
      else if (given(b.anthropicKey)) next.anthropicKey = given(b.anthropicKey);
      if (b.calendarAddress === null) next.calendarAddress = undefined;
      else if (given(b.calendarAddress)) next.calendarAddress = calendarAddress(given(b.calendarAddress));
      // Every new key is checked before anything is saved.
      const candidate = connect(next);
      const [user] = await Promise.all([
        candidate.check(),
        given(b.githubToken) && made.check(),
        given(b.calendarAddress) && calendar(next.calendarAddress).check(),
        // A new key, or a switch to another way of reaching Claude, is checked too.
        (given(b.anthropicKey) || (b.aiVia && viaOf(next) !== viaOf(config))) && createSuggester?.({ via: () => viaOf(next), apiKey: () => next.anthropicKey }).check(),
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

  const json = (status, data) => ({ status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }, body: JSON.stringify(data) });

  // One request: `path` with its query, and the body as text. Returns { status, headers, body }.
  return async function handle({ method, path, contentType = '', text = '' }) {
    try {
      const url = new URL(path, 'http://localhost');
      const iconId = url.pathname.match(/^\/icon\/([0-9a-f]{16})$/)?.[1];
      if (method === 'GET' && iconId) {
        const icon = await api?.icon(iconId);
        if (!icon) return json(404, { error: 'No icon.' });
        return {
          status: 200, body: icon.bytes,
          headers: {
            'content-type': icon.type, 'cache-control': 'private, max-age=604800', // a changed icon gets another address
            // An icon may be an SVG: it must not run anything if opened on its own.
            'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
            'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin',
          },
        };
      }

      const id = url.pathname.match(/^\/api\/entries\/(\d+)$/)?.[1];
      const route = routes[`${method} ${id ? '/api/entries/:id' : url.pathname}`];
      if (!route) return json(404, { error: 'Not found.' });
      if (method !== 'GET' && contentType !== 'application/json') return json(415, { error: 'JSON only.' });
      if (!api && !['/api/status', '/api/settings'].includes(url.pathname)) return json(409, { error: 'Add your tokens in Settings first.' });
      if (text.length > 100000) throw bad('Request too large.');
      let body = {};
      try { body = text ? JSON.parse(text) : {}; } catch { throw bad('Invalid JSON.'); }
      return json(200, await route(url.searchParams, body, id));
    } catch (e) {
      if (!(e instanceof ApiError)) console.error(e);
      return json(e.status ?? 500, { error: e instanceof ApiError ? e.message : 'Something broke in the local server. See its terminal window.', uncertain: !!e.uncertain, halfDone: !!e.halfDone, ...(e.logId ? { logId: e.logId } : {}) });
    }
  };
}
