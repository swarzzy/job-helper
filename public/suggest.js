// Suggested jobs, under the day on the dashboard. On request, what the cards show
// goes to Claude, which suggests entries for the time not logged yet. Each one opens
// the usual Log time window; nothing is logged without it. The last suggestions of
// each day are kept in this browser.

import { h, request, spinner, keyLabel, projectIcon } from './dom.js';
import { keeper, recall } from './saved.js';
import { formatDuration, formatDate } from './time.js';
import { jobTypeIcon } from './icons.js';

// ---------------------------------------------------------------- The log of a run

const money = (usd) => (usd == null ? null : usd === 0 ? 'None' : usd < 0.01 ? 'Under $0.01' : `$${usd.toFixed(2)}`);
const VIA = { 'claude-code': 'Claude Code on this computer', api: 'Anthropic API', sample: 'Sample data' };
let logDialog = null;

// What was sent to Claude for one run, and what came back, in a window of its own.
async function showLog(id) {
  if (!logDialog) {
    logDialog = h('dialog', { className: 'log-dialog', 'aria-labelledby': 'log-title' });
    logDialog.closedBy = 'any';
    document.body.append(logDialog);
  }
  const close = h('button', { type: 'button', textContent: 'Close', onclick: () => logDialog.close() });
  const frame = (...content) => logDialog.replaceChildren(h('h2', { id: 'log-title', textContent: 'Suggestion run' }), ...content.filter(Boolean), h('footer', {}, h('span', { className: 'spacer' }), close));
  frame(h('div', { className: 'log-busy', role: 'status' }, ...spinner('Loading the log')));
  if (!logDialog.open) logDialog.showModal();
  close.focus();
  let log;
  try { log = await request('GET', `suggest-log?id=${encodeURIComponent(id)}`); } catch (e) {
    frame(h('p', { className: 'suggest-error', role: 'alert', textContent: e.message }));
    return;
  }
  const pre = (value) => h('pre', { className: 'log-text', textContent: typeof value === 'string' ? value : JSON.stringify(value, null, 2) });
  const part = (title, value, open = false) => h('details', { className: 'log-part', open }, h('summary', { textContent: title }), pre(value));
  const kept = new Set((log.kept?.suggestions ?? []).map((s) => `${s.key} ${s.jobType}`));
  const dropped = (log.answer?.suggestions ?? []).filter((s) => !kept.has(`${s.key} ${s.jobType}`));
  const facts = [
    ['When', new Date(log.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' })],
    ['For', formatDate(log.date, { weekday: 'long', day: 'numeric', month: 'long' })],
    ['Through', VIA[log.via] ?? log.via ?? 'Not reached'],
    ['Model', log.model],
    ['Took', log.ms != null ? `${(log.ms / 1000).toFixed(1)} s` : null],
    ['Tokens', log.inputTokens != null ? `${log.inputTokens.toLocaleString('en-GB')} in, ${(log.outputTokens ?? 0).toLocaleString('en-GB')} out` : null],
    ['Cost', money(log.costUsd)],
    ['Saved in', log.file],
  ].filter(([, v]) => v);
  frame(
    h('dl', { className: 'log-facts' }, ...facts.flatMap(([k, v]) => [h('dt', { textContent: k }), h('dd', { textContent: v })])),
    log.error ? h('p', { className: 'suggest-error', role: 'alert', textContent: log.error }) : null,
    dropped.length ? h('p', { className: 'hint', textContent: `${dropped.length} of the suggestions Claude made ${dropped.length === 1 ? 'was' : 'were'} left out by the checks: a task not in the data, a duplicate, under 15 minutes or past the required hours.` }) : null,
    h('h3', { textContent: 'Sent to Claude' }),
    part('The day, as the dashboard shows it', log.sent.day, true),
    part('Instructions', log.sent.system),
    part('Answer format', log.sent.schema),
    h('h3', { textContent: 'Came back' }),
    log.answer ? part('The answer from Claude', log.answer, true) : null,
    log.output ? part('What it printed', log.output, true) : null,
    log.kept ? part('Shown after the checks', log.kept) : null,
    !log.answer && !log.output ? h('p', { className: 'hint', textContent: 'Nothing came back.' }) : null);
}

const clock = (iso) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const localDate = (iso) => { const d = new Date(iso); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

// The day as the dashboard shows it -> what is sent, and the tasks it mentions by key.
export function describeDay(date, { contents, logged, required, jobTypes }) {
  const issues = new Map();
  const keyOf = (issue) => { if (!issue?.key) return null; if (!issues.has(issue.key)) issues.set(issue.key, issue); return issue.key; };
  const { tasks, notices, activity, commits, calendar } = contents;
  const day = {
    date,
    weekday: formatDate(date, { weekday: 'long' }),
    now: date === localDate(new Date().toISOString()) ? clock(new Date().toISOString()) : null, // today is still going
    requiredMinutes: Math.round(required / 60),
    jobTypes,
    logged: logged.map((e) => ({ key: keyOf(e.issue), summary: e.issue.summary, start: e.start, minutes: Math.round(e.seconds / 60), jobType: e.jobType ?? '', description: e.description })),
    jiraTasks: (tasks?.issues ?? []).map((i) => ({ key: keyOf(i), summary: i.summary, status: i.status ?? '', how: i.how ?? '' })),
    // Today's card also shows yesterday's evening: only the day's own count.
    notifications: (notices?.items ?? []).filter((n) => localDate(n.at) === date)
      .map((n) => ({ key: keyOf(n.issue), summary: n.issue.summary, who: n.who, kind: n.kind, at: clock(n.at), text: n.text ?? '' })),
    githubActivity: (activity?.items ?? []).map((i) => ({ key: keyOf(i.issue), repo: i.name, kind: i.kind, state: i.state, mine: !!i.mine, did: i.did, title: i.title })),
    commits: (commits?.commits ?? []).map((c) => ({ key: keyOf(c.issue), repo: c.repo, branches: c.branches, at: clock(c.at), title: c.title })),
    calendar: (calendar?.events ?? []).map((e) => ({ key: keyOf(e.issue), title: e.title, start: e.allDay ? null : clock(e.start), end: e.allDay ? null : clock(e.end), allDay: !!e.allDay })),
  };
  return { day, issues };
}

// `gather(date)` gives what describeDay needs; `logTime(preset)` opens the window;
// `loggedOn(issue)` is the time the task has that day; `settings()` opens Settings at the key.
export function createSuggestions({ gather, logTime, loggedOn, settings }) {
  let date = null;
  let logging = false;
  let run = 0;
  let shown = null; // { at, suggestions, note } of the open day
  const body = h('div', { className: 'suggest-body' });
  const again = h('button', { type: 'button', className: 'suggest-run', textContent: 'Suggest jobs', onclick: () => suggest() });
  const element = h('section', { className: 'suggest', 'aria-label': 'Suggested jobs' },
    h('div', { className: 'suggest-head' }, h('h3', { textContent: 'Suggested jobs' }), again), body);

  const path = () => `suggest?date=${date}`;
  const quiet = (text) => h('p', { className: 'suggest-note', textContent: text });

  function row(s) {
    const issue = s.issue;
    const done = loggedOn(issue);
    const log = h('button', {
      type: 'button', className: 'log', textContent: '+ Log', disabled: !logging,
      title: `Log ${formatDuration(s.minutes * 60)} on ${issue.key}`, 'aria-label': `Log ${formatDuration(s.minutes * 60)} on ${issue.key}`,
      onclick: () => logTime({ issue, seconds: s.minutes * 60, description: s.description, jobType: s.jobType }),
    });
    return h('div', { className: 'suggestion' },
      h('div', { className: 'suggestion-top' }, projectIcon(issue), keyLabel(issue), h('b', { textContent: formatDuration(s.minutes * 60) }),
        s.jobType ? h('span', { className: 'job', title: s.jobType, role: 'img', 'aria-label': s.jobType }, jobTypeIcon(s.jobType)) : null,
        h('span', { className: 'spacer' }), log),
      h('div', { className: 'suggestion-text', textContent: s.description, title: issue.summary }),
      h('div', { className: 'suggestion-why', textContent: s.reason }),
      done ? h('div', { className: 'suggestion-done', textContent: `${formatDuration(done)} logged on ${issue.key} this day` }) : null);
  }

  function draw() {
    again.textContent = shown ? 'Suggest again' : 'Suggest jobs';
    if (!shown) {
      body.replaceChildren(quiet('Claude reads the cards on this page and suggests entries for the time not logged yet. Nothing is logged until you save it.'));
      return;
    }
    const at = new Date(shown.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    body.replaceChildren(
      ...(shown.suggestions.length ? shown.suggestions.map(row) : [quiet('Nothing to suggest: the cards show no more work to log.')]),
      shown.note ? quiet(shown.note) : null,
      h('p', { className: 'suggest-foot' }, `Suggested ${at}. Check each one before saving. `, shown.log ? details(shown.log.id) : null));
  }

  const details = (id, text = 'Details') => h('button', { type: 'button', className: 'link', textContent: text, onclick: () => showLog(id) });

  function fail(e) {
    const open = /Settings/.test(e.message) ? h('button', { type: 'button', textContent: 'Open Settings', onclick: () => settings() }) : null;
    body.replaceChildren(h('p', { className: 'suggest-error', role: 'alert', textContent: e.message }), open,
      e.logId || shown ? h('p', { className: 'suggest-foot' }, shown ? 'The last suggestions are kept. ' : '', e.logId ? details(e.logId, 'What happened') : null) : null);
  }

  async function suggest() {
    const mine = ++run;
    const forDay = date;
    again.disabled = true;
    body.replaceChildren(h('div', { className: 'suggest-busy', role: 'status' }, ...spinner('Reading the day')));
    try {
      const { day, issues } = describeDay(forDay, await gather(forDay));
      const keep = keeper(`suggest?date=${forDay}`);
      const answer = await request('POST', 'suggest', day);
      const result = { at: Date.now(), note: answer.note, log: answer.log ?? null, suggestions: answer.suggestions.filter((s) => issues.has(s.key)).map((s) => ({ ...s, issue: issues.get(s.key) })) };
      keep(result);
      if (mine !== run || forDay !== date) return;
      shown = result;
      draw();
    } catch (e) {
      if (mine === run && forDay === date) fail(e);
    } finally {
      if (mine === run) again.disabled = false;
    }
  }

  return {
    element,
    show(day) {
      if (day === date) return;
      date = day;
      run++;
      again.disabled = false;
      shown = recall(path())?.data ?? null;
      draw();
    },
    draw() { if (date) draw(); },
    allowLogging(on) {
      logging = on;
      for (const b of element.querySelectorAll('.log')) b.disabled = !on;
    },
  };
}
