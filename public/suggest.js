// Suggested jobs, under the day on the dashboard. On request, what the cards show
// goes to Claude, which suggests entries for the time not logged yet. Each one opens
// the usual Log time window; nothing is logged without it. The last suggestions of
// each day are kept in this browser.

import { h, request, spinner, keyLabel, projectIcon } from './dom.js';
import { keeper, recall } from './saved.js';
import { formatDuration, formatDate } from './time.js';
import { jobTypeIcon } from './icons.js';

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
      h('p', { className: 'suggest-foot', textContent: `Suggested ${at}. Check each one before saving.` }));
  }

  function fail(e) {
    const open = /Settings/.test(e.message) ? h('button', { type: 'button', textContent: 'Open Settings', onclick: () => settings() }) : null;
    body.replaceChildren(h('p', { className: 'suggest-error', role: 'alert', textContent: e.message }), open, shown ? h('p', { className: 'suggest-foot', textContent: 'The last suggestions are kept.' }) : null);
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
      const result = { at: Date.now(), note: answer.note, suggestions: answer.suggestions.filter((s) => issues.has(s.key)).map((s) => ({ ...s, issue: issues.get(s.key) })) };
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
