import { parseDuration, formatDuration, addDays, mondayOf, formatDate, today, nextStart } from '/time.js';
import { learnColors, projectHue, projectOf } from '/colors.js';
import { jobTypeIcon, jobTypeTone, dayIcon } from '/icons.js';

const $ = (id) => document.getElementById(id);

function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('aria-') || k === 'role') el.setAttribute(k, v);
    else if (k === 'data') Object.assign(el.dataset, v);
    else el[k] = v;
  }
  el.append(...children.filter((c) => c !== null && c !== undefined));
  return el;
}

class RequestError extends Error {
  constructor(message, { uncertain = false, halfDone = false } = {}) { super(message); Object.assign(this, { uncertain, halfDone }); }
}

async function request(method, path, body) {
  let res, data;
  try {
    res = await fetch(`/api/${path}`, {
      method,
      headers: method === 'GET' ? {} : { 'content-type': 'application/json' },
      body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
    });
    data = await res.json();
  } catch {
    throw new RequestError('The local server is not answering. Is it still running in its terminal window?', { uncertain: method !== 'GET' });
  }
  if (!res.ok) throw new RequestError(data.error, data);
  return data;
}

// Something asked for once, for everyone who turns out to need it. `now` is filled in when it is here.
function ask(path) {
  const asked = { at: Date.now(), now: null, failed: false };
  asked.promise = request('GET', path).then((r) => (asked.now = r));
  asked.promise.catch(() => { asked.failed = true; }); // whoever waits for it shows the error
  return asked;
}

const spinner = (text) => [h('div', { className: 'spinner' }), h('div', { textContent: text })];

// ---------------------------------------------------------------- Week

let status = null;
let week = mondayOf(today());
let data = null; // what is on screen: { user, attributes, required, entries }
let loading = false;

const weekDays = (monday) => Array.from({ length: 7 }, (_, i) => addDays(monday, i));
const weekName = (monday) => {
  const sunday = addDays(monday, 6);
  const sameMonth = monday.slice(0, 7) === sunday.slice(0, 7);
  return `${formatDate(monday, sameMonth ? { day: 'numeric' } : { day: 'numeric', month: 'short' })} – ${formatDate(sunday, { day: 'numeric', month: 'short', year: 'numeric' })}`;
};
const sum = (entries) => entries.reduce((n, e) => n + e.seconds, 0);
const onDay = (date) => (data?.entries ?? []).filter((e) => e.date === date).sort((a, b) => a.start.localeCompare(b.start) || a.id - b.id);

function setLoading(on) {
  loading = on;
  for (const id of ['prev', 'next', 'this-week', 'reload', 'new', 'open-settings']) $(id).disabled = on;
  $('board').inert = on;
  if (!on && !data) for (const id of ['new']) $(id).disabled = true;
}

// Loads a week and swaps it in all at once. Until then the old one stays, covered.
async function loadWeek(monday) {
  if (loading) return;
  setLoading(true);
  const box = $('board-busy').firstElementChild;
  box.replaceChildren(...spinner(`Loading ${weekName(monday)}`));
  $('board-busy').hidden = false;
  try {
    const loaded = await request('GET', `week?from=${monday}&to=${addDays(monday, 6)}`);
    await fonts; // so text never changes shape once it is shown
    await learnColors(loaded.entries.map((e) => e.issue));
    data = loaded;
    week = monday;
    renderWeek();
    $('board-busy').hidden = true;
    setLoading(false);
    prepare();
  } catch (e) {
    setLoading(false);
    $('board').inert = true;
    $('new').disabled = true;
    const retry = h('button', { className: 'primary', textContent: 'Try again', onclick: () => loadWeek(monday) });
    const back = data && h('button', { textContent: `Back to ${weekName(week)}`, onclick: () => {
      $('board-busy').hidden = true;
      $('board').inert = false;
      $('new').disabled = false;
    } });
    box.replaceChildren(h('div', { textContent: e.message, role: 'alert' }), h('div', { className: 'choices' }, ...[back, retry].filter(Boolean)));
    retry.focus();
  }
}

// Fetches what is likely to be wanted next, unnoticed: the lists of the entry
// window, then the titles of the weeks around this one.
const prepared = new Set(); // weeks
async function prepare() {
  const shown = week;
  try {
    await getLists().promise;
    for (const monday of [addDays(shown, -7), addDays(shown, 7)]) {
      if (week !== shown || prepared.has(monday)) continue;
      prepared.add(monday);
      await request('GET', `titles?from=${monday}&to=${addDays(monday, 6)}`);
    }
  } catch { /* it is asked for again when needed */ }
}

// Moves an entry to another day, with the week covered until Tempo has answered.
async function moveToDay(entry, date) {
  if (loading) return;
  setLoading(true);
  const box = $('board-busy').firstElementChild;
  box.replaceChildren(...spinner(`Moving ${entry.issue.key} to ${formatDate(date, { weekday: 'short', day: 'numeric', month: 'short' })}`));
  $('board-busy').hidden = false;
  try {
    const moved = await request('PATCH', `entries/${entry.id}`, { date, start: nextStart(onDay(date)) });
    data.entries = [...data.entries.filter((e) => e.id !== entry.id), moved];
    renderWeek();
    $('board-busy').hidden = true;
    setLoading(false);
    $('board').querySelector(`[data-id="${moved.id}"]`)?.focus({ preventScroll: true });
  } catch (e) {
    setLoading(false);
    $('board').inert = true;
    $('new').disabled = true;
    const button = h('button', { className: 'primary', textContent: e.uncertain ? 'Reload the week' : 'OK', onclick: () => {
      if (e.uncertain) return loadWeek(week);
      $('board-busy').hidden = true;
      $('board').inert = false;
      $('new').disabled = false;
    } });
    const text = e.uncertain ? `${e.message} The entry may have moved anyway.` : `The entry was not moved. ${e.message}`;
    box.replaceChildren(h('div', { textContent: text, role: 'alert' }), h('div', { className: 'choices' }, button));
    button.focus();
  }
}

let dragged = null; // the entry being dragged

// Lets entries from other days be dropped on this one.
function acceptDrops(section, date) {
  const fits = () => dragged && dragged.date !== date;
  // On entry too, or a quick flick that ends right there would be ignored.
  section.ondragenter = section.ondragover = (e) => {
    if (!fits()) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    section.classList.add('drop');
  };
  section.ondragleave = (e) => { if (!section.contains(e.relatedTarget)) section.classList.remove('drop'); };
  section.ondrop = (e) => {
    section.classList.remove('drop');
    if (!fits()) return;
    e.preventDefault();
    moveToDay(dragged, date);
  };
  return section;
}

function attributeSummary(entry) {
  return data.attributes.filter((a) => a.required && entry.attributes[a.key]).map((a) => {
    const name = a.options.find((o) => o.value === entry.attributes[a.key])?.name ?? entry.attributes[a.key];
    const listed = a.type === 'STATIC_LIST';
    return h('span', { className: 'type', data: { tone: listed ? jobTypeTone(name) : 'gray' } }, listed ? jobTypeIcon(name) : null, h('span', { textContent: name }));
  });
}

// The project's icon from Jira, or the first letter of its key. The icon may
// arrive later; its box has a fixed size, so nothing moves when it does.
const missingIcons = new Set();
function projectIcon(issue) {
  const letter = () => h('span', { className: 'project letter', textContent: issue.key[0], title: issue.project ?? '', 'aria-hidden': 'true' });
  if (!issue.icon || missingIcons.has(issue.icon)) return letter();
  const img = h('img', { className: 'project', alt: '', title: issue.project, src: issue.icon });
  if (!img.complete) {
    img.classList.add('coming');
    img.onload = () => img.classList.remove('coming');
  }
  img.onerror = () => { missingIcons.add(issue.icon); img.replaceWith(letter()); };
  return img;
}

function keyLabel(issue) {
  const el = h('span', { className: 'key', textContent: issue.key });
  const hue = projectHue(issue);
  if (hue !== null) el.style.setProperty('--hue', hue);
  el.classList.toggle('plain', hue === null);
  return el;
}

function card(entry) {
  return h('button', {
    className: 'card', title: `${entry.issue.key} ${entry.issue.summary}\n${entry.description}`,
    onclick: () => openEntry({ edit: entry }),
    data: { id: entry.id }, draggable: true,
    ondragstart: (e) => {
      dragged = entry;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', entry.issue.key);
      const el = e.currentTarget;
      requestAnimationFrame(() => el.classList.toggle('dragged', !!dragged)); // after the picture under the pointer is taken
    },
    ondragend: (e) => { dragged = null; e.currentTarget.classList.remove('dragged'); },
  },
  h('span', { className: 'issue' }, projectIcon(entry.issue), keyLabel(entry.issue), h('b', { textContent: formatDuration(entry.seconds) })),
  h('span', { className: 'title', textContent: entry.issue.summary }),
  h('span', { className: 'what', textContent: entry.description || 'No description' }),
  h('span', { className: 'types' }, ...attributeSummary(entry)));
}

function renderWeek() {
  $('title').textContent = weekName(week);
  const days = weekDays(week);
  $('board').replaceChildren(...days.map((date, i) => {
    const entries = onDay(date);
    const logged = sum(entries);
    const required = data.required?.[date] ?? 0;
    const state = !logged ? 'none' : logged >= required ? 'done' : 'part';
    const fill = h('i');
    fill.style.width = `${required ? Math.min(100, (logged / required) * 100) : 0}%`;
    return acceptDrops(h('section', { className: `day${required && state === 'done' ? ' done' : ''}${i > 4 ? ' weekend' : ''}${date === today() ? ' today' : ''}`, 'aria-label': formatDate(date, { weekday: 'long', day: 'numeric', month: 'long' }) },
      h('div', { className: 'band' },
        h('div', { className: 'day-head' },
          dayIcon(state),
          h('h3', { textContent: formatDate(date, { weekday: 'short', day: 'numeric' }) }),
          h('span', {}, h('b', { textContent: formatDuration(logged) }), required ? ` of ${formatDuration(required)}` : '')),
        h('div', { className: 'meter' }, fill)),
      h('button', { className: 'add', textContent: '+ Log time', onclick: () => openEntry({ date }) }),
      ...entries.map(card)), date);
  }));
  const required = data.required ? days.reduce((n, d) => n + (data.required[d] ?? 0), 0) : 0;
  $('total').replaceChildren(h('strong', { textContent: formatDuration(sum(data.entries)) }), required ? ` of ${formatDuration(required)}` : '');
}

// ---------------------------------------------------------------- Dialog helpers

function setBusy(dialog, text) {
  const busy = dialog.querySelector(':scope > .busy');
  busy.hidden = !text;
  dialog.closedBy = text ? 'none' : 'closerequest';
  dialog.querySelector('form').inert = !!text;
  if (text) busy.firstElementChild.replaceChildren(...spinner(text));
}
const isBusy = (dialog) => !dialog.querySelector(':scope > .busy').hidden;

function say(id, text, ok = false) {
  $(id).textContent = text;
  $(id).classList.toggle('ok', ok);
}

// Esc must not close a dialog in the middle of saving. Chrome lets a second Esc
// past a 'cancel' handler, so closedBy does the work; the key handler covers
// browsers without it. Focus is outside the dialog then, hence the document.
document.addEventListener('keydown', (e) => {
  const dialog = document.querySelector('dialog[open]');
  if (e.key === 'Escape' && dialog && (isBusy(dialog) || dialog.closedBy === 'none')) e.preventDefault();
}, true);

// ---------------------------------------------------------------- Entry dialog

let form = null; // { edit, issue, tab }
const LISTS_MS = 10 * 60 * 1000;
let lists = null; // asked: { recent, assigned }
function getLists() {
  if (!lists || lists.failed || Date.now() - lists.at > LISTS_MS) lists = ask(`suggestions?from=${addDays(today(), -21)}&to=${today()}`);
  return lists;
}
const interacted = new Map(); // date -> asked: { issues }; forgotten each time the dialog opens
function getInteracted(date) {
  if (!interacted.has(date) || interacted.get(date).failed) interacted.set(date, ask(`interacted?date=${date}`));
  return interacted.get(date);
}
const projects = new Map(); // key -> name, of every project seen in the lists
let project = ''; // key of the project the list is limited to; kept until the page is closed
let unsure = false; // a save may or may not have gone through
let searchRun = 0;
let searchTimer = 0;

function openEntry({ date = today(), edit = null, copy = null }) {
  const from = edit ?? copy;
  form = { edit, issue: from?.issue ?? null, tab: 'recent' };
  $('entry-title').textContent = edit ? 'Edit time' : 'Log time';
  $('save').disabled = false;
  $('delete').hidden = $('duplicate').hidden = !edit;
  $('save-another').hidden = !!edit;
  confirmDelete(false);
  $('date').value = from?.date ?? date;
  $('duration').value = from ? formatDuration(from.seconds) : '';
  $('description').value = from?.description ?? '';
  renderAttributes(from?.attributes ?? {});
  renderHint();
  say('entry-message', '');
  renderChosen();
  if (!$('entry').open) $('entry').showModal();
  interacted.clear();
  if (!edit) getInteracted($('date').value); // ready by the time its tab is clicked
  $('search').value = '';
  showList();
  (form.issue ? $('duration') : $('search')).focus();
}

function renderAttributes(values) {
  // Optional attributes are not shown; editing keeps whatever they hold.
  $('attributes').replaceChildren(...data.attributes.filter((a) => a.required).map((a) => {
    const value = values[a.key] ?? '';
    if (a.type !== 'STATIC_LIST') return h('label', { textContent: a.name }, h('input', { name: a.key, value }));
    return h('div', { role: 'radiogroup', 'aria-label': a.name },
      h('div', { className: 'group-name', textContent: a.name }),
      h('div', { className: 'choices-grid' }, ...a.options.map((o) => h('label', { className: 'choice', title: o.name, data: { tone: jobTypeTone(o.name) } },
        h('input', { type: 'radio', name: a.key, value: o.value, checked: o.value === value }),
        jobTypeIcon(o.name), h('span', { textContent: o.name })))));
  }));
}

function renderChosen() {
  const { issue } = form;
  $('chosen').classList.toggle('empty', !issue);
  if (issue) $('chosen').replaceChildren(projectIcon(issue), h('small', { textContent: issue.key }), h('span', { className: 'name', textContent: issue.summary, title: issue.summary }));
  else $('chosen').textContent = 'No work item chosen yet';
  for (const b of $('issues').querySelectorAll('button[data-id]')) b.setAttribute('aria-pressed', String(Number(b.dataset.id) === issue?.id));
}

function renderHint() {
  const text = $('duration').value;
  const seconds = parseDuration(text);
  $('duration-hint').textContent = !text.trim() ? '' : seconds ? `Logs ${formatDuration(seconds)}` : 'Try 1h 30m, 45m or 1.5h';
}

// Adds the projects of these issues to the filter.
function offerProjects(issues) {
  const before = projects.size;
  for (const i of issues) if (!i.key.startsWith('#')) projects.set(projectOf(i), i.project);
  if (projects.size === before) return;
  $('project').replaceChildren(h('option', { value: '', textContent: 'All projects' }),
    ...[...projects].sort(([a], [b]) => a.localeCompare(b)).map(([key, name]) => h('option', { value: key, textContent: name ? `${key} · ${name}` : key })));
  $('project').value = project;
}

function setProject(key) {
  project = key;
  $('project').value = key;
  showList();
}

function note(...content) { $('issues').replaceChildren(h('div', { className: 'note' }, ...content)); }

function renderIssues(issues, empty, heading) {
  if (!issues.length) {
    return note(empty, ...(project ? [h('button', { type: 'button', textContent: 'Show all projects', onclick: () => setProject('') })] : []));
  }
  $('issues').replaceChildren(...(heading ? [h('p', { className: 'day-name', textContent: heading })] : []), ...issues.map((issue) => h('button', {
    type: 'button', data: { id: issue.id }, 'aria-pressed': String(issue.id === form.issue?.id),
    onclick: () => { form.issue = issue; renderChosen(); $('duration').focus(); },
  }, projectIcon(issue), h('span', {}, issue.summary, h('small', { textContent: [issue.key, issue.status, issue.how].filter(Boolean).join(', ') })))));
  $('issues').scrollTop = 0;
}

// Fills the list from the search box, or from the chosen tab when it is empty.
async function showList() {
  const run = ++searchRun;
  clearTimeout(searchTimer);
  const query = $('search').value.trim();
  const inProject = (i) => !project || projectOf(i) === project;
  for (const b of $('tabs').children) b.setAttribute('aria-pressed', String(!query && b.dataset.tab === form.tab));
  $('project').classList.toggle('on', !!project);
  const where = project ? ` in ${project}` : '';
  try {
    if (query) {
      note(...spinner('Searching'));
      const { issues } = await request('GET', `search?q=${encodeURIComponent(query)}&project=${project}`);
      if (run === searchRun) renderIssues(issues, `Nothing found for “${query}”${where}.`);
      return;
    }
    if (form.tab === 'interacted') {
      const date = $('date').value;
      if (!date) return note('Pick a date to see what you opened or changed that day.');
      const asked = getInteracted(date);
      if (!asked.now) note(...spinner('Asking Jira'));
      const { issues } = await asked.promise;
      offerProjects(issues);
      const day = formatDate(date, { weekday: 'short', day: 'numeric', month: 'short' });
      if (run === searchRun) renderIssues(issues.filter(inProject), `Nothing opened or changed${where} on ${day}.`, `Opened or changed on ${day}`);
      return;
    }
    const asked = getLists();
    if (!asked.now) note(...spinner('Loading work items'));
    const found = await asked.promise;
    offerProjects([...found.recent, ...found.assigned]);
    if (run === searchRun) {
      renderIssues(found[form.tab].filter(inProject),
        form.tab === 'recent' ? `Nothing logged${where} in the last three weeks.` : `No open work items${where} assigned to you.`);
    }
  } catch (e) {
    if (run === searchRun) note(e.message, h('button', { type: 'button', textContent: 'Try again', onclick: showList }));
  }
}

function readForm() {
  const fail = (id, message) => { say('entry-message', message); (typeof id === 'string' ? $(id) : id).focus(); return null; };
  if (!form.issue) return fail('search', 'Choose a work item.');
  if (!$('date').value) return fail('date', 'Pick a date.');
  const seconds = parseDuration($('duration').value);
  if (!seconds) return fail('duration', 'Enter the time spent, such as 1h 30m. The most is 24h.');
  if (!$('description').value.trim()) return fail('description', 'Enter a description.');
  const attributes = {};
  for (const a of data.attributes.filter((x) => x.required)) {
    const inputs = [...$('attributes').querySelectorAll('input')].filter((i) => i.name === a.key);
    const value = (a.type === 'STATIC_LIST' ? inputs.find((i) => i.checked) : inputs[0])?.value.trim();
    if (!value) return fail(inputs[0], a.type === 'STATIC_LIST' ? `Choose a ${a.name.toLowerCase()}.` : `${a.name} is required.`);
    attributes[a.key] = value;
  }
  // Tempo stores a start time. New entries follow the last one of the day; edits keep theirs.
  const start = form.edit?.start ?? nextStart(onDay($('date').value));
  return { issueId: form.issue.id, date: $('date').value, start, seconds, description: $('description').value.trim(), attributes };
}

// Runs one change against Tempo with the dialog covered until it is finished.
async function commit(text, action) {
  say('entry-message', '');
  setBusy($('entry'), text);
  try {
    const result = await action();
    setBusy($('entry'), '');
    return { result };
  } catch (e) {
    setBusy($('entry'), '');
    unsure ||= e.uncertain || e.halfDone;
    if (e.halfDone) $('save').disabled = true;
    say('entry-message', e.uncertain ? `${e.message} The change may have gone through anyway. Cancel to reload the week and check.` : e.message);
    return { failed: true };
  }
}

async function save(another) {
  if (isBusy($('entry'))) return;
  const body = readForm();
  if (!body) return;
  const { edit } = form;
  const moving = edit && edit.issueId !== body.issueId;
  const { result, failed } = await commit(moving ? `Moving to ${form.issue.key}` : 'Saving to Tempo', async () => {
    const saved = await (edit ? request('PUT', `entries/${edit.id}`, body) : request('POST', 'entries', body));
    await learnColors([saved.issue]);
    return saved;
  });
  if (failed) return ($('save').disabled ? $('cancel') : $('save')).focus();

  data.entries = data.entries.filter((e) => e.id !== result.id && e.id !== edit?.id); // moving gives it a new id
  const visible = result.date >= week && result.date <= addDays(week, 6);
  if (visible) data.entries.push(result);
  // Also when the lists are still on their way: they may have been read before this was saved.
  lists?.promise.then((l) => { l.recent = [result.issue, ...l.recent.filter((i) => i.id !== result.issue.id)]; }, () => {});
  renderWeek();

  if (!another) {
    $('entry').close();
    if (!visible) loadWeek(mondayOf(result.date));
    return;
  }
  $('duration').value = '';
  $('description').value = '';
  renderHint();
  say('entry-message', `Logged ${formatDuration(result.seconds)} to ${result.issue.key} on ${formatDate(result.date, { weekday: 'short', day: 'numeric', month: 'short' })}.`, true);
  $('duration').focus();
}

function confirmDelete(on) {
  $('entry-actions').hidden = on;
  $('delete-confirm').hidden = !on;
  $('entry-fields').disabled = on;
}

async function remove() {
  const { edit } = form;
  const { failed } = await commit('Deleting from Tempo', () => request('DELETE', `entries/${edit.id}`));
  confirmDelete(false);
  if (failed) return;
  data.entries = data.entries.filter((e) => e.id !== edit.id);
  renderWeek();
  $('entry').close();
}

$('entry').addEventListener('close', () => {
  searchRun++;
  clearTimeout(searchTimer);
  if (unsure) { unsure = false; loadWeek(week); }
});
$('entry').querySelector('form').addEventListener('submit', (e) => { e.preventDefault(); save(false); });
$('entry').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.ctrlKey && $('delete-confirm').hidden && !$('save').disabled) { e.preventDefault(); save(false); }
});
$('save-another').onclick = () => save(true);
$('cancel').onclick = () => $('entry').close();
$('duplicate').onclick = () => openEntry({ copy: form.edit });
$('delete').onclick = () => { confirmDelete(true); $('delete-no').focus(); };
$('delete-no').onclick = () => { confirmDelete(false); $('delete').focus(); };
$('delete-yes').onclick = remove;
$('duration').oninput = renderHint;
$('date').onchange = () => { if (form.tab === 'interacted' && !$('search').value.trim()) showList(); };
$('project').onchange = (e) => setProject(e.target.value);
$('search').oninput = () => {
  clearTimeout(searchTimer);
  searchRun++;
  if (!$('search').value.trim()) return showList();
  note(...spinner('Searching'));
  searchTimer = setTimeout(showList, 300);
};
$('tabs').onclick = (e) => {
  if (!e.target.dataset.tab) return;
  form.tab = e.target.dataset.tab;
  $('search').value = '';
  showList();
};
$('picker').addEventListener('keydown', (e) => {
  const items = [...$('issues').querySelectorAll('button[data-id]')];
  const at = items.indexOf(document.activeElement);
  if (e.key === 'Enter' && e.target === $('search') && !e.ctrlKey) {
    e.preventDefault();
    items[0]?.click();
  } else if (e.key === 'ArrowDown' && items.length) {
    e.preventDefault();
    items[Math.min(at + 1, items.length - 1)].focus();
  } else if (e.key === 'ArrowUp' && at >= 0) {
    e.preventDefault();
    (items[at - 1] ?? $('search')).focus();
  }
});

// ---------------------------------------------------------------- Settings

$('settings').classList.add('narrow');

const fonts = Promise.allSettled([...document.fonts].map((f) => f.load()));

// Display options are kept in this browser and apply at once, unlike the connection.
function colorKeys(on) {
  document.documentElement.dataset.keys = on ? 'color' : 'plain';
  $('color-keys').checked = on;
}
try { colorKeys(localStorage.getItem('color-keys') !== 'off'); } catch { colorKeys(true); }
$('color-keys').onchange = (e) => {
  colorKeys(e.target.checked);
  try { localStorage.setItem('color-keys', e.target.checked ? 'on' : 'off'); } catch { /* lasts until the page is closed */ }
};

function openSettings() {
  $('settings-title').textContent = status.configured ? 'Settings' : 'Connect to Jira and Tempo';
  $('display').hidden = !status.configured;
  $('jira-url').value = status.jiraUrl.replace('https://', '');
  $('email').value = status.email;
  $('region').value = status.region;
  for (const id of ['jira-token', 'tempo-token']) {
    $(id).value = '';
    $(id).placeholder = status.configured ? 'Saved. Leave empty to keep it.' : '';
  }
  $('settings-cancel').hidden = !status.configured;
  say('settings-message', '');
  $('settings').closedBy = status.configured ? 'closerequest' : 'none';
  $('settings').showModal();
}

$('settings-cancel').onclick = () => $('settings').close();
$('open-settings').onclick = openSettings;
$('settings').querySelector('form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (isBusy($('settings'))) return;
  say('settings-message', '');
  setBusy($('settings'), 'Checking both tokens');
  try {
    await request('POST', 'settings', {
      jiraUrl: $('jira-url').value, email: $('email').value, region: $('region').value,
      jiraToken: $('jira-token').value, tempoToken: $('tempo-token').value,
    });
    status = await request('GET', 'status');
    setBusy($('settings'), '');
    $('settings').close();
    lists = null;
    prepared.clear();
    projects.clear(); // it may be another Jira
    project = '';
    loadWeek(week);
  } catch (err) {
    setBusy($('settings'), '');
    if (!status.configured) $('settings').closedBy = 'none';
    say('settings-message', err.message);
  }
});

// ---------------------------------------------------------------- Start

$('prev').onclick = () => loadWeek(addDays(week, -7));
$('next').onclick = () => loadWeek(addDays(week, 7));
$('this-week').onclick = () => loadWeek(mondayOf(today()));
$('reload').onclick = () => { lists = null; loadWeek(week); };
// Back after a while: have fresh lists ready again.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && data && !loading && !document.querySelector('dialog[open]')) prepare();
});
$('new').onclick = () => openEntry({});

document.addEventListener('keydown', (e) => {
  if (document.querySelector('dialog[open]') || e.ctrlKey || e.altKey || e.metaKey || loading) return;
  const button = { ArrowLeft: 'prev', ArrowRight: 'next', n: 'new', r: 'reload' }[e.key];
  if (button) { e.preventDefault(); $(button).click(); }
});

try {
  $('title').textContent = weekName(week);
  status = await request('GET', 'status');
  $('sample').hidden = !status.sample;
  if (status.configured) loadWeek(week);
  else { setLoading(false); openSettings(); }
} catch (e) {
  $('board-busy').hidden = false;
  $('board-busy').firstElementChild.replaceChildren(h('div', { textContent: e.message, role: 'alert' }),
    h('button', { className: 'primary', textContent: 'Try again', onclick: () => location.reload() }));
}
