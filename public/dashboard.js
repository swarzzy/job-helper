// The four cards of the dashboard. Each loads on its own, says so in its header,
// and shows its own errors. A day that was opened before shows its last lists at
// once, while fresh ones are fetched. None of the cards changes size.

import { learnColors } from './colors.js';
import { $, h, request, projectIcon, assigneePhoto, keyLabel } from './dom.js';
import { sign } from './icons.js';
import { forget, keeper, keepFor, recall } from './saved.js';
import { addDays, formatDate, formatDuration, today } from './time.js';

const SERVICES = {
  github: {
    name: 'GitHub', about: 'See the pull requests and issues you worked on each day.',
  },
  calendar: {
    name: 'Google Calendar', about: 'See your events next to your work.',
  },
};

const remembered = (key, allowed) => { try { const v = localStorage.getItem(key); return allowed.includes(v) ? v : allowed[0]; } catch { return allowed[0]; } };
const FRESH = 2 * 60e3; // how long a list fetched in the background is used as it is
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const clock = (iso) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const dateOf = (iso) => { const d = new Date(iso); return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())).toISOString().slice(0, 10); };
const link = (props, ...children) => h('a', { target: '_blank', rel: 'noopener noreferrer', ...props }, ...children);

// Notifications are new if they came after the latest one of the previous visit.
// A visit starts when today's list is asked for, so a saved list has no new ones.
const SEEN = 'notifications-seen';
let seenBefore = null;
function startVisit() {
  try { seenBefore = localStorage.getItem(SEEN); } catch { seenBefore = null; }
}
function markSeen(items) {
  const newest = items[0]?.at ?? new Date().toISOString();
  try { if (!seenBefore || newest > seenBefore) localStorage.setItem(SEEN, newest); } catch { /* nothing will be marked as new */ }
}

// `services` gives the current status, `logTime` opens the entry window,
// `connect` opens Settings at the key of GitHub or the calendar.
export function createDashboard({ ready, services, logged, logTime, connect }) {
  let logging = false;
  let day = null;
  const when = () => (day === today() ? 'today' : `on ${formatDate(day, { weekday: 'long', day: 'numeric', month: 'long' })}`);

  const issueUrl = (issue, comment) => `${services().jiraUrl}/browse/${encodeURIComponent(issue.key)}${comment ? `?focusedCommentId=${encodeURIComponent(comment)}` : ''}`;
  const logButton = (what, preset) => h('button', {
    className: 'log', textContent: '+ Log', disabled: !logging, title: `Log time for ${what}`, 'aria-label': `Log time for ${what}`, onclick: () => logTime(preset),
  });
  const side = (...content) => h('span', { className: 'side' }, ...content);
  // The time the task already has on this day. It comes before the photo, so photos and buttons stay in line.
  const loggedTime = (issue) => { const seconds = issue ? logged(issue) : 0; return seconds ? h('span', { className: 'logged', title: 'Logged on this day' }, formatDuration(seconds), h('span', { textContent: ' logged' })) : null; };

  function taskRow(issue) {
    return h('div', { className: 'item' },
      h('span', { className: 'item-text' },
        h('span', { className: 'item-top' }, projectIcon(issue), keyLabel(issue), h('span', { className: 'rest', textContent: [issue.how === 'changed' ? 'Changed' : 'Opened', issue.status].filter(Boolean).join(', ') })),
        link({ className: 'name', href: issueUrl(issue), textContent: issue.summary, title: issue.summary })),
      loggedTime(issue),
      assigneePhoto(issue),
      side(logButton(issue.key, { issue })));
  }

  const isNew = (n) => day === today() && !!seenBefore && n.at > seenBefore;
  function noticeRow(n) {
    const what = { mentioned: 'mentioned you', commented: 'commented', assigned: 'assigned this to you', status: `moved it to ${n.to}` }[n.kind];
    return link({ className: `item${isNew(n) ? ' fresh' : ''}`, href: issueUrl(n.issue, n.comment), title: [n.issue.summary, n.text].filter(Boolean).join('\n\n') },
      h('span', { className: 'dot' }),
      h('span', { className: 'item-text' },
        h('span', { className: 'item-top' }, projectIcon(n.issue), keyLabel(n.issue), h('span', { className: 'rest', textContent: n.issue.summary })),
        h('span', { className: 'name', textContent: `${n.who} ${what}` }),
        n.text ? h('span', { className: 'excerpt', textContent: n.text }) : null),
      assigneePhoto(n.issue),
      side(dateOf(n.at) === day ? clock(n.at) : 'Yesterday'));
  }

  // On my own pull request I write code, even when I also answered a review there.
  const jobOf = (i) => (i.kind !== 'pull' ? null : i.mine ? 'Coding' : i.did.includes('reviewed') ? 'Validation' : null);

  function githubRow(i) {
    const [icon, tone] = i.kind === 'issue' ? ['issue', i.state === 'open' ? 'green' : 'violet']
      : i.state === 'merged' ? ['merged', 'violet'] : ['pull', { open: 'green', closed: 'red' }[i.state] ?? 'gray'];
    return h('div', { className: 'item' }, sign(icon, tone),
      h('span', { className: 'item-text' },
        h('span', { className: 'item-top' }, i.issue ? keyLabel(i.issue) : null, h('span', { className: 'rest', textContent: `${i.name}, you ${i.did.join(' and ')}`, title: `${i.name}, ${i.state}` })),
        link({ className: 'name', href: i.url, textContent: i.title, title: i.title })),
      loggedTime(i.issue),
      side(logButton(i.title, { issue: i.issue, jobType: jobOf(i), description: jobOf(i) === 'Validation' ? 'Code review' : undefined })));
  }

  // A commit of that day: on my own work, so time for it is coding.
  function commitRow(c) {
    const where = `${clock(c.at)}, ${c.repo}, ${c.branches.join(', ')}`;
    return h('div', { className: 'item' }, sign('commit', 'violet'),
      h('span', { className: 'item-text' },
        h('span', { className: 'item-top' }, c.issue ? keyLabel(c.issue) : null, h('span', { className: 'rest', textContent: where, title: where })),
        link({ className: 'name', href: c.url, textContent: c.title, title: c.title })),
      loggedTime(c.issue),
      side(logButton(c.title, { issue: c.issue, jobType: 'Coding' })));
  }

  // 'over', 'now', 'next' or 'later'
  function eventStates(events) {
    const now = Date.now();
    const next = day === today() && events.find((e) => !e.allDay && Date.parse(e.start) > now);
    return events.map((e) => (e.allDay ? 'later' : Date.parse(e.end) <= now ? 'over' : Date.parse(e.start) <= now ? 'now' : e === next ? 'next' : 'later'));
  }
  function eventRow(e, state) {
    const seconds = (Date.parse(e.end) - Date.parse(e.start)) / 1000;
    const note = { over: 'ended', now: 'now', next: 'next' }[state];
    const actions = e.allDay ? [] : [
      state !== 'over' && e.join ? link({ href: e.join, textContent: 'Join', 'aria-label': `Join ${e.title}` }) : null,
      logButton(e.title, { issue: e.issue, seconds: Math.min(seconds, 86400), description: e.title }),
    ];
    const about = e.allDay ? '' : [formatDuration(seconds), note].filter(Boolean).join(', ');
    return h('div', { className: `item ${{ over: 'over', now: 'soon', next: 'soon' }[state] ?? ''}` },
      h('span', { className: 'when', textContent: e.allDay ? 'All day' : clock(e.start) }),
      h('span', { className: 'item-text' },
        h('span', { className: 'name', textContent: e.title, title: e.title }),
        e.issue || about ? h('span', { className: 'item-top' }, e.issue ? keyLabel(e.issue) : null, h('span', { className: 'rest', textContent: about || e.issue.summary, title: e.issue?.summary ?? '' })) : null),
      side(...actions));
  }

  const cards = {
    tasks: {
      title: 'Jira tasks', icon: 'tasks', tone: 'blue', path: () => `interacted?date=${day}`, future: { issues: [] }, empty: () => `Nothing opened or changed in Jira ${when()}.`,
      rows: (d) => d.issues.map(taskRow), issues: (d) => d.issues,
    },
    notices: {
      title: 'Notifications', icon: 'bell', tone: 'amber', future: { items: [] },
      // Today also shows yesterday, for what came in after work.
      path: () => `notifications?from=${day === today() ? addDays(day, -1) : day}&to=${day}`,
      empty: () => (day === today() ? 'Nothing since yesterday.' : `Nothing from others ${when()}.`),
      rows: (d) => d.items.map(noticeRow), issues: (d) => d.items.map((n) => n.issue), asking: () => { if (day === today()) startVisit(); }, arrived: (d) => { if (day === today()) markSeen(d.items); },
    },
    github: {
      title: 'GitHub', icon: 'branch', tone: 'violet', service: 'github', future: { items: [], commits: [] },
      tabs: { activity: 'Activity', commits: 'Commits' }, tab: remembered('github-tab', ['activity', 'commits']),
      path: (tab = cards.github.tab) => (tab === 'commits' ? `github?date=${day}&show=commits` : `github?date=${day}`),
      empty: (d) => {
        if (cards.github.tab !== 'commits') return `No work on pull requests or issues ${when()}.`;
        const { repos = 0, branches = 0 } = d?.looked ?? {};
        if (!repos) return `No repository this token can read was pushed to ${day === today() ? 'today' : 'since then'}. The token may not include the repositories you work in.`;
        return `No commits of yours ${when()}, in ${plural(branches, 'branch', 'branches')} of ${plural(repos, 'repository', 'repositories')} pushed to ${day === today() ? 'today' : 'since then'}.`;
      },
      rows: (d) => {
        const commits = cards.github.tab === 'commits';
        const main = commits ? d.commits.map(commitRow) : d.items.map(githubRow);
        const unlinked = commits && !main.length ? d.looked?.unlinked ?? [] : []; // the usual reason for none, but noise beside your own
        const feet = [
          unlinked.length ? h('p', { className: 'foot', textContent: `${plural(unlinked.reduce((n, u) => n + u.count, 0), 'commit is', 'commits are')} by ${unlinked.map((u) => u.email).join(', ')}, which GitHub links to no account. If any is yours, add it to Other commit emails in Settings.` }) : null,
          d.partial ? h('p', { className: 'foot', textContent: 'GitHub left something out. The token may lack access to some repositories.' }) : null,
        ].filter(Boolean);
        return main.length ? [...main, ...feet] : feet.length ? [note(cards.github.empty(d)), ...feet] : [];
      },
      issues: (d) => (d.commits ?? d.items).map((i) => i.issue).filter(Boolean),
    },
    calendar: {
      title: 'Calendar', icon: 'calendar', tone: 'green', path: () => `calendar?date=${day}`, service: 'calendar', empty: () => `No events ${when()}.`,
      rows: (d) => { const states = eventStates(d.events); return d.events.map((e, i) => eventRow(e, states[i])); },
      issues: (d) => d.events.map((e) => e.issue).filter(Boolean),
    },
  };
  const connected = (c) => !c.service || services()[c.service];

  // Tabs in a card's head. Each tab is its own list, asked for and kept on its own.
  function tabsOf(c, card) {
    const buttons = Object.entries(c.tabs).map(([name, text]) => h('button', {
      type: 'button', textContent: text, 'aria-pressed': String(name === c.tab), data: { tab: name },
      onclick: () => {
        if (name === c.tab) return;
        c.tab = name;
        try { localStorage.setItem(`${card}-tab`, name); } catch { /* lasts until the page is closed */ }
        for (const b of buttons) b.setAttribute('aria-pressed', String(b.dataset.tab === name));
        c.data = null;
        c.list.replaceChildren();
        setState(c);
        if (day) load(c, { early: true });
      },
    }));
    return h('span', { className: 'tabs', role: 'group', 'aria-label': `${c.title} lists` }, ...buttons);
  }

  for (const [card, c] of Object.entries(cards)) {
    c.run = 0;
    c.fresh = new Map(); // path -> { answer, at }: asked for lately
    c.data = null;
    c.list = h('div', { className: 'panel-list' });
    c.fetching = h('span', { className: 'fetching', role: 'status', 'aria-label': 'Fetching', title: 'Fetching…', hidden: true }, h('span', { className: 'spinner' }));
    c.failed = h('span', { className: 'failed', hidden: true });
    c.problem = h('div', { className: 'busy', hidden: true }, h('div', { className: 'busy-box' }));
    $('today-column').before(h('section', { className: 'panel', 'aria-label': c.title },
      h('div', { className: 'panel-head' }, sign(c.icon, c.tone), h('h3', { textContent: c.title }), c.tabs ? tabsOf(c, card) : null, h('span', { className: 'panel-state' }, c.fetching, c.failed)),
      h('div', { className: 'panel-body' }, c.list, c.problem)));
  }

  const note = (...content) => h('div', { className: 'note' }, ...content);
  function setState(c, { fetching = false, error = null } = {}) {
    c.fetching.hidden = !fetching;
    c.failed.hidden = !error || !c.data;
    c.problem.hidden = !error || !!c.data;
    c.failed.replaceChildren();
    c.problem.firstElementChild.replaceChildren();
    if (!error) return;
    const again = h('button', { textContent: 'Try again', onclick: () => load(c) });
    if (c.data) { // the list stays usable, so the error goes next to it
      const from = new Date(c.savedAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
      c.failed.append(h('span', { textContent: `From ${from}. ${error.message}`, title: error.message, role: 'alert' }), again);
      return;
    }
    const change = c.service && h('button', { textContent: 'Change connection', onclick: () => connect(c.service) });
    c.problem.firstElementChild.append(h('div', { textContent: error.message, role: 'alert' }), h('div', { className: 'choices' }, ...[change, again].filter(Boolean)));
  }

  function draw(c) {
    if (!connected(c)) {
      const { name, about } = SERVICES[c.service];
      c.list.replaceChildren(note(about, h('button', { textContent: `Connect ${name}`, onclick: () => connect(c.service) })));
      return;
    }
    if (!c.data) return;
    const top = c.list.scrollTop;
    const rows = c.rows(c.data);
    c.list.replaceChildren(...(rows.length ? rows : [note(c.empty(c.data))]));
    c.list.scrollTop = top;
  }

  // Asks for a card's list, keeps it, and notes it as fresh.
  function ask(c, path) {
    const keep = keeper(path);
    const answer = request('GET', path).then(async (data) => {
      keep(data); // even if another day is open by now
      await learnColors(c.issues(data));
      return data;
    });
    const entry = { answer, at: Date.now() };
    c.fresh.set(path, entry);
    answer.catch(() => { if (c.fresh.get(path) === entry) c.fresh.delete(path); });
    return entry;
  }

  // `early`: a list asked for in the last minutes will do, such as one fetched in the
  // background for a tab not open. Opening a day or Reload always asks again.
  async function load(c, { early = false } = {}) {
    const run = ++c.run;
    if (c.day !== day) { // never show one day's list under another day's name
      c.day = day;
      c.data = null;
      c.list.replaceChildren();
    }
    if (!connected(c)) {
      c.data = null;
      setState(c);
      return draw(c);
    }
    if (c.future && day > today()) {
      c.data = c.future;
      setState(c);
      return draw(c);
    }
    const path = c.path();
    const recent = early && c.fresh.get(path);
    const { answer, at } = recent && Date.now() - recent.at < FRESH ? recent : ask(c, path);
    c.asking?.();
    setState(c, { fetching: true }); // not drawn if the answer is already here
    answer.catch(() => {}); // handled below
    try {
      await ready();
      if (run !== c.run) return;
      const saved = c.data ? null : recall(path);
      if (saved) {
        c.data = saved.data;
        c.savedAt = saved.at;
        draw(c);
      }
      const data = await answer;
      if (run !== c.run) return;
      const same = !!c.data && JSON.stringify(data) === JSON.stringify(c.data);
      c.data = data;
      c.savedAt = at;
      c.arrived?.(data);
      if (!same || c.asking) draw(c); // otherwise leave it alone
      setState(c);
      // Then the card's other tabs, one after another, so the open one goes first.
      // Opening a day or Reload renews them too; switching tabs only when old.
      for (const tab of Object.keys(c.tabs ?? {})) {
        if (tab === c.tab) continue;
        const other = c.path(tab);
        const known = c.fresh.get(other);
        if (!early || !known || Date.now() - known.at >= FRESH) await ask(c, other).answer.catch(() => {}); // tried again when opened
        if (run !== c.run) return;
      }
    } catch (e) {
      if (run === c.run) setState(c, { error: e });
    }
  }

  let shownOwner = null;
  let shownStates = '';
  return {
    // After its key changed: what it showed may belong to another account.
    reset(service) {
      if (!cards[service]) return;
      forget(`${service}?`);
      cards[service].fresh.clear();
      cards[service].data = null;
      cards[service].list.replaceChildren();
    },
    load(date) {
      day = date;
      const { jiraUrl, email } = services();
      const owner = `${jiraUrl} ${email}`;
      keepFor(owner);
      if (owner !== shownOwner) for (const c of Object.values(cards)) c.day = null; // so nothing of the other account stays
      shownOwner = owner;
      for (const c of Object.values(cards)) load(c);
    },
    // What the cards hold for the open day, for suggesting jobs: tasks, notices,
    // activity, commits and calendar, each null when not loaded or not connected.
    async contents() {
      const out = { tasks: null, notices: null, activity: null, commits: null, calendar: null };
      for (const [card, c] of Object.entries(cards)) {
        if (!connected(c) || c.day !== day) continue;
        for (const tab of Object.keys(c.tabs ?? { [card]: '' })) {
          const path = c.path(tab);
          const fresh = c.fresh.get(path);
          out[tab] = (fresh && await fresh.answer.catch(() => null)) ?? recall(path)?.data ?? (tab === c.tab ? c.data : null);
        }
      }
      return out;
    },
    // Draws again what is there, such as after logging time.
    draw() { for (const c of Object.values(cards)) draw(c); },
    allowLogging(on) {
      logging = on;
      for (const b of $('dashboard').querySelectorAll('.log')) b.disabled = !on;
    },
    // Moves the mark of the current event as time passes. Rows keep their size.
    tick() {
      const { calendar } = cards;
      if (!calendar.data) return;
      const states = eventStates(calendar.data.events).join();
      if (states !== shownStates) draw(calendar);
      shownStates = states;
    },
  };
}
