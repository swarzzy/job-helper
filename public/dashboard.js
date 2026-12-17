// The four cards of the dashboard. Each loads on its own, behind its own cover,
// and shows its own errors. None of them changes size.

import { learnColors } from '/colors.js';
import { $, h, request, spinner, projectIcon, keyLabel, setBusy, isBusy, say } from '/dom.js';
import { sign } from '/icons.js';
import { addDays, formatDate, formatDuration, today } from '/time.js';

const SERVICES = {
  github: {
    name: 'GitHub', label: 'GitHub token', about: 'See the pull requests and issues you worked on each day.',
    hint: ['Create one at github.com, under Settings, Developer settings, Personal access tokens. A fine-grained token needs read-only access to pull requests, issues and contents.',
      'For private work repositories, your company may have to approve the token first.',
      'It is saved as plain text in config.json in this app’s folder, and is sent only to GitHub.'],
  },
  calendar: {
    name: 'Google Calendar', label: 'Secret address in iCal format', about: 'See your events next to your work.',
    hint: ['In Google Calendar on the web, open the settings of your calendar and look under “Integrate calendar”. Copy the secret address, not the public one.',
      'If it is missing, your company has turned it off.',
      'Anyone with this address can read your calendar. It is saved as plain text in config.json in this app’s folder, and is sent only to Google.'],
  },
};

const clock = (iso) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const dateOf = (iso) => { const d = new Date(iso); return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())).toISOString().slice(0, 10); };
const link = (props, ...children) => h('a', { target: '_blank', rel: 'noopener noreferrer', ...props }, ...children);

// Notifications are new if they came after the latest one of the previous visit.
const SEEN = 'notifications-seen';
let seenBefore = null;
function markSeen(items) {
  try {
    seenBefore = localStorage.getItem(SEEN);
    const newest = items[0]?.at ?? new Date().toISOString();
    if (!seenBefore || newest > seenBefore) localStorage.setItem(SEEN, newest);
  } catch { seenBefore = null; }
}

// `services` gives the current status, `logTime` opens the entry window,
// `changed` runs after a service was connected or disconnected.
export function createDashboard({ ready, services, logged, logTime, changed }) {
  let logging = false;
  let day = null;
  const when = () => (day === today() ? 'today' : `on ${formatDate(day, { weekday: 'long', day: 'numeric', month: 'long' })}`);

  const issueUrl = (issue, comment) => `${services().jiraUrl}/browse/${encodeURIComponent(issue.key)}${comment ? `?focusedCommentId=${encodeURIComponent(comment)}` : ''}`;
  const logButton = (what, preset) => h('button', {
    className: 'log', textContent: '+ Log', disabled: !logging, title: `Log time for ${what}`, 'aria-label': `Log time for ${what}`, onclick: () => logTime(preset),
  });
  const side = (...content) => h('span', { className: 'side' }, ...content);

  function taskRow(issue) {
    const seconds = logged(issue);
    return h('div', { className: 'item' },
      h('span', { className: 'item-text' },
        h('span', { className: 'item-top' }, projectIcon(issue), keyLabel(issue), h('span', { className: 'rest', textContent: [issue.how === 'changed' ? 'Changed' : 'Opened', issue.status].filter(Boolean).join(', ') })),
        link({ className: 'name', href: issueUrl(issue), textContent: issue.summary, title: issue.summary })),
      side(seconds ? `${formatDuration(seconds)} logged` : logButton(issue.key, { issue })));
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
      side(dateOf(n.at) === day ? clock(n.at) : 'Yesterday'));
  }

  function githubRow(i) {
    const [icon, tone] = i.kind === 'issue' ? ['issue', i.state === 'open' ? 'green' : 'violet']
      : i.state === 'merged' ? ['merged', 'violet'] : ['pull', { open: 'green', closed: 'red' }[i.state] ?? 'gray'];
    const mark = sign(icon);
    mark.dataset.tone = tone;
    return h('div', { className: 'item' }, mark,
      h('span', { className: 'item-text' },
        h('span', { className: 'item-top' }, i.issue ? keyLabel(i.issue) : null, h('span', { className: 'rest', textContent: `${i.name}, you ${i.did.join(' and ')}`, title: `${i.name}, ${i.state}` })),
        link({ className: 'name', href: i.url, textContent: i.title, title: i.title })),
      side(logButton(i.title, { issue: i.issue, description: i.title })));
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
    const action = () => {
      if (e.allDay) return '';
      if (state !== 'over' && e.join) return link({ href: e.join, textContent: 'Join', 'aria-label': `Join ${e.title}` });
      return state === 'over' || state === 'now' ? logButton(e.title, { seconds: Math.min(seconds, 86400), description: e.title }) : '';
    };
    return h('div', { className: `item ${{ over: 'over', now: 'soon', next: 'soon' }[state] ?? ''}` },
      h('span', { className: 'when', textContent: e.allDay ? 'All day' : clock(e.start) }),
      h('span', { className: 'item-text' },
        h('span', { className: 'name', textContent: e.title, title: e.title }),
        e.allDay ? null : h('span', { className: 'item-top', textContent: [formatDuration(seconds), note].filter(Boolean).join(', ') })),
      side(action()));
  }

  const cards = {
    tasks: {
      title: 'Jira tasks', icon: 'tasks', path: () => `interacted?date=${day}`, future: { issues: [] }, wait: 'Asking Jira', empty: () => `Nothing opened or changed in Jira ${when()}.`,
      rows: (d) => d.issues.map(taskRow), issues: (d) => d.issues,
    },
    notices: {
      title: 'Notifications', icon: 'bell', wait: 'Asking Jira', future: { items: [] },
      // Today also shows yesterday, for what came in after work.
      path: () => `notifications?from=${day === today() ? addDays(day, -1) : day}&to=${day}`,
      empty: () => (day === today() ? 'Nothing since yesterday.' : `Nothing from others ${when()}.`),
      rows: (d) => d.items.map(noticeRow), issues: (d) => d.items.map((n) => n.issue), arrived: (d) => { if (day === today()) markSeen(d.items); },
      count: (d) => { const n = d.items.filter(isNew).length; return n ? `${n} new` : String(d.items.length); },
    },
    github: {
      title: 'GitHub', icon: 'branch', path: () => `github?date=${day}`, future: { items: [] }, service: 'github', wait: 'Asking GitHub', empty: () => `No work on pull requests or issues ${when()}.`,
      rows: (d) => [...d.items.map(githubRow), d.partial ? h('p', { className: 'foot', textContent: 'GitHub left something out. The token may lack access to some repositories.' }) : null].filter(Boolean),
      issues: (d) => d.items.map((i) => i.issue).filter(Boolean), count: (d) => String(d.items.length),
    },
    calendar: {
      title: 'Calendar', icon: 'calendar', path: () => `calendar?date=${day}`, service: 'calendar', wait: 'Asking Google Calendar', empty: () => `No events ${when()}.`,
      rows: (d) => { const states = eventStates(d.events); return d.events.map((e, i) => eventRow(e, states[i])); }, issues: () => [],
    },
  };
  const connected = (c) => !c.service || services()[c.service];

  for (const c of Object.values(cards)) {
    c.run = 0;
    c.data = null;
    c.number = h('span', { className: 'count' });
    c.list = h('div', { className: 'panel-list' });
    c.busy = h('div', { className: 'busy', hidden: true }, h('div', { className: 'busy-box', role: 'status' }));
    $('today-column').before(h('section', { className: 'panel', 'aria-label': c.title },
      h('div', { className: 'panel-head' }, sign(c.icon), h('h3', { textContent: c.title }), c.number),
      h('div', { className: 'panel-body' }, c.list, c.busy)));
  }

  const note = (...content) => h('div', { className: 'note' }, ...content);
  function cover(c, ...content) {
    c.busy.firstElementChild.replaceChildren(...content);
    c.busy.hidden = !content.length;
    c.list.inert = !!content.length;
  }

  function draw(c) {
    if (!connected(c)) {
      const { name, about } = SERVICES[c.service];
      c.number.textContent = '';
      c.list.replaceChildren(note(about, h('button', { textContent: `Connect ${name}`, onclick: () => connect(c.service) })));
      return;
    }
    if (!c.data) return;
    const top = c.list.scrollTop;
    const rows = c.rows(c.data);
    c.number.textContent = c.count ? c.count(c.data) : String(rows.length);
    c.list.replaceChildren(...(rows.length ? rows : [note(c.empty())]));
    c.list.scrollTop = top;
  }

  async function load(c) {
    const run = ++c.run;
    if (c.day !== day) { // never show one day's list under another day's name
      c.day = day;
      c.data = null;
      c.number.textContent = '';
      c.list.replaceChildren();
    }
    if (!connected(c)) {
      c.data = null;
      cover(c);
      return draw(c);
    }
    if (c.future && day > today()) {
      c.data = c.future;
      cover(c);
      return draw(c);
    }
    cover(c, ...spinner(c.wait));
    try {
      const data = await request('GET', c.path());
      await ready();
      await learnColors(c.issues(data));
      if (run !== c.run) return;
      c.data = data;
      c.arrived?.(data);
      draw(c);
      c.list.scrollTop = 0;
      cover(c);
    } catch (e) {
      if (run !== c.run) return;
      const change = c.service && h('button', { textContent: 'Change connection', onclick: () => connect(c.service) });
      cover(c, h('div', { textContent: e.message, role: 'alert' }),
        h('div', { className: 'choices' }, ...[change, h('button', { textContent: 'Try again', onclick: () => load(c) })].filter(Boolean)));
    }
  }

  // ---------------------------------------------------------------- Connecting

  let connecting = null;
  function connect(service) {
    connecting = service;
    const { name, label, hint } = SERVICES[service];
    const already = services()[service];
    $('connect-title').textContent = already ? `${name} connection` : `Connect ${name}`;
    $('connect-label').textContent = label;
    $('connect-value').value = '';
    $('connect-value').placeholder = already ? 'Saved. Paste a new one to replace it.' : '';
    $('connect-hint').replaceChildren(...hint.map((t) => h('p', { textContent: t })));
    $('connect-remove').hidden = !already;
    say('connect-message', '');
    $('connect').showModal();
    $('connect-value').focus();
  }

  async function change(value, text) {
    if (isBusy($('connect'))) return;
    say('connect-message', '');
    setBusy($('connect'), text);
    try {
      await request('POST', 'connect', { service: connecting, value });
      await changed();
      setBusy($('connect'), '');
      $('connect').close();
      if (day) load(cards[connecting]);
    } catch (e) {
      setBusy($('connect'), '');
      say('connect-message', e.message);
      $('connect-value').focus();
    }
  }
  $('connect').querySelector('form').addEventListener('submit', (e) => {
    e.preventDefault();
    const value = $('connect-value').value.trim();
    if (value) return change(value, `Checking with ${SERVICES[connecting].name}`);
    say('connect-message', `Paste the ${connecting === 'github' ? 'token' : 'address'} first.`);
    $('connect-value').focus();
  });
  $('connect-cancel').onclick = () => $('connect').close();
  $('connect-remove').onclick = () => change('', 'Disconnecting');

  let shownStates = '';
  return {
    connect,
    load(date) { day = date; for (const c of Object.values(cards)) load(c); },
    // Draws again what is there, such as after logging time.
    draw() { for (const c of Object.values(cards)) draw(c); },
    allowLogging(on) {
      logging = on;
      for (const b of $('dashboard').querySelectorAll('.log')) b.disabled = !on;
    },
    // Moves the mark of the current event as time passes. Rows keep their size.
    tick() {
      const { calendar } = cards;
      if (!calendar.data || !calendar.busy.hidden) return;
      const states = eventStates(calendar.data.events).join();
      if (states !== shownStates) draw(calendar);
      shownStates = states;
    },
  };
}
