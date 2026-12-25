import { parseDuration, formatDuration, addDays, mondayOf, formatDate, isDate, today, nextStart } from './time.js';
import { learnColors, projectOf } from './colors.js';
import { createDashboard } from './dashboard.js';
import { createSuggestions } from './suggest.js';
import { $, h, request, spinner, projectIcon, keyLabel, setBusy, isBusy, say } from './dom.js';
import { jobTypeIcon, jobTypeTone, dayIcon } from './icons.js';

// Something asked for once, for everyone who turns out to need it. `now` is filled in when it is here.
function ask(path) {
  const asked = { at: Date.now(), now: null, failed: false };
  asked.promise = request('GET', path).then((r) => (asked.now = r));
  asked.promise.catch(() => { asked.failed = true; }); // whoever waits for it shows the error
  return asked;
}

// ---------------------------------------------------------------- Week

let status = null;
let week = mondayOf(today());
let data = null; // what is on screen: { user, attributes, required, entries }
let loading = false;
let loadedAt = 0;
let drawnOn = null; // the date that was marked as today
let view = 'week'; // or 'dashboard', which shows one day out of the same week
let day = today(); // the day on the dashboard
const STALE_MS = 10 * 60 * 1000;

const weekDays = (monday) => Array.from({ length: 7 }, (_, i) => addDays(monday, i));
const weekName = (monday) => {
  const sunday = addDays(monday, 6);
  const sameMonth = monday.slice(0, 7) === sunday.slice(0, 7);
  return `${formatDate(monday, sameMonth ? { day: 'numeric' } : { day: 'numeric', month: 'short' })} – ${formatDate(sunday, { day: 'numeric', month: 'short', year: 'numeric' })}`;
};
const sum = (entries) => entries.reduce((n, e) => n + e.seconds, 0);
const onDay = (date) => (data?.entries ?? []).filter((e) => e.date === date).sort((a, b) => a.start.localeCompare(b.start) || a.id - b.id);

const allowHeader = (on) => { for (const id of ['prev', 'next', 'this-week', 'reload', 'open-settings', 'to-week', 'to-dashboard']) $(id).disabled = !on; };
function setLoading(on) {
  loading = on;
  allowHeader(!on);
  allowEntries(!on && !!data);
  if (!on) queueMicrotask(followAddress); // it may have changed meanwhile
}

// Whether entries can be opened and added. They cannot while the week is covered.
function allowEntries(on) {
  $('board').inert = $('today').inert = !on;
  $('new').disabled = !on;
  dashboard.allowLogging(on);
  suggestions.allowLogging(on);
}

// Loads a week and swaps it in all at once. Until then the old one stays, covered.
async function loadWeek(monday) {
  if (loading) return;
  setLoading(true);
  const box = $('board-busy').firstElementChild;
  box.replaceChildren(...(view === 'dashboard' // quiet there: only a spinner
    ? [h('div', { className: 'spinner', role: 'img', 'aria-label': 'Fetching', title: 'Fetching…' })]
    : spinner(`Loading ${weekName(monday)}`)));
  $('board-busy').hidden = false;
  try {
    const loaded = await request('GET', `week?from=${monday}&to=${addDays(monday, 6)}`);
    await fonts; // so text never changes shape once it is shown
    await learnColors(loaded.entries.map((e) => e.issue));
    data = loaded;
    loadedAt = Date.now();
    week = monday;
    render();
    $('board-busy').hidden = true;
    setLoading(false);
    prepare();
  } catch (e) {
    setLoading(false);
    allowEntries(false);
    const retry = h('button', { className: 'primary', textContent: 'Try again', onclick: () => loadWeek(monday) });
    const back = data && (view === 'week' || hasDay()) && h('button', { textContent: view === 'week' ? `Back to ${weekName(week)}` : 'Keep the old one', onclick: () => {
      $('board-busy').hidden = true;
      allowEntries(true);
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
    render();
    $('board-busy').hidden = true;
    setLoading(false);
    $('board').querySelector(`[data-id="${moved.id}"]`)?.focus({ preventScroll: true });
  } catch (e) {
    setLoading(false);
    allowEntries(false);
    const button = h('button', { className: 'primary', textContent: e.uncertain ? 'Reload the week' : 'OK', onclick: () => {
      if (e.uncertain) return loadWeek(week);
      $('board-busy').hidden = true;
      allowEntries(true);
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

// The required attributes of an entry: those picked from a list, such as the job
// type, as icons with the name on hover, and any others as text.
function attributeSummary(entry) {
  const icons = [], texts = [];
  for (const a of data.attributes) {
    const value = a.required && entry.attributes[a.key];
    if (!value) continue;
    if (a.type !== 'STATIC_LIST') { texts.push(h('span', { className: 'type', textContent: value })); continue; }
    const name = a.options.find((o) => o.value === value)?.name ?? value;
    icons.push(h('span', { className: 'job', title: name, role: 'img', 'aria-label': name }, jobTypeIcon(name)));
  }
  return { icons, texts };
}

function card(entry) {
  const { icons, texts } = attributeSummary(entry);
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
  h('span', { className: 'work' }, ...icons, h('span', { className: 'what', textContent: entry.description || 'No description' })),
  h('span', { className: 'types' }, ...texts));
}

function daySection(date) {
  const entries = onDay(date);
  const logged = sum(entries);
  const required = data.required?.[date] ?? 0;
  const state = !logged ? 'none' : logged >= required ? 'done' : 'part';
  const weekend = date > addDays(mondayOf(date), 4);
  const fill = h('i');
  fill.style.width = `${required ? Math.min(100, (logged / required) * 100) : 0}%`;
  return acceptDrops(h('section', { className: `day${required && state === 'done' ? ' done' : ''}${weekend ? ' weekend' : ''}${weekend && !entries.length && !required ? ' free' : ''}${date === today() ? ' today' : ''}`, 'aria-label': formatDate(date, { weekday: 'long', day: 'numeric', month: 'long' }) },
  h('div', { className: 'band' },
    h('div', { className: 'day-head' },
      dayIcon(state),
      h('h3', { textContent: formatDate(date, { weekday: 'short', day: 'numeric' }) }),
      h('span', {}, h('b', { textContent: formatDuration(logged) }), required ? ` of ${formatDuration(required)}` : '')),
    h('div', { className: 'meter' }, fill)),
  h('button', { className: 'add', textContent: '+ Log time', onclick: () => openEntry({ date }) }),
  ...entries.map(card)), date);
}

// Whether the week that is loaded has the day on the dashboard.
const hasDay = () => !!data && week === mondayOf(day);

// The header works the same in both views, only in steps of a week or a day.
function renderHeader() {
  const on = view === 'dashboard';
  const unit = on ? 'day' : 'week';
  $('title').textContent = on ? formatDate(day, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : weekName(week);
  $('this-week').textContent = on ? 'Today' : 'This week';
  for (const [id, text, key] of [['prev', 'Previous', '←'], ['next', 'Next', '→']]) {
    $(id).setAttribute('aria-label', `${text} ${unit}`);
    $(id).title = `${text} ${unit} (${key})`;
  }
  $('new').title = on && day !== today() ? 'Log time for this day (N)' : 'Log time for today (N)';
  $('to-dashboard').hidden = $('board').hidden = on;
  $('to-week').hidden = $('pick-day').hidden = $('dashboard').hidden = !on;
  $('day').value = day;
}
const renderDay = () => {
  if (!hasDay()) return;
  if (status.ai) suggestions.show(day);
  $('today').replaceChildren(daySection(day), ...(status.ai ? [suggestions.element] : []));
};

// Draws what came from Tempo in both views, so that switching takes no time.
function render() {
  drawnOn = today();
  renderHeader();
  const days = weekDays(week);
  $('board').replaceChildren(...days.map(daySection));
  renderDay();
  dashboard.draw();
  suggestions.draw();
  const required = data.required ? days.reduce((n, d) => n + (data.required[d] ?? 0), 0) : 0;
  $('total').replaceChildren(h('strong', { textContent: formatDuration(sum(data.entries)) }), required ? ` of ${formatDuration(required)}` : '');
}

// ---------------------------------------------------------------- Dashboard

const dashboard = createDashboard({
  ready: () => fonts,
  services: () => status,
  logged: (issue) => (hasDay() ? sum(onDay(day).filter((e) => e.issueId === issue.id)) : 0),
  logTime: ({ jobType, ...preset }) => openEntry({ preset: { ...preset, attributes: jobTypeNamed(jobType) }, date: day }),
  connect: (service) => openSettings(service),
});

// The names of the job types, as the Log time window offers them.
const jobTypeNames = () => data.attributes.filter((a) => a.type === 'STATIC_LIST' && a.required).flatMap((a) => a.options.map((o) => o.name));
const jobTypeOf = (entry) => {
  for (const a of data.attributes) {
    const option = a.type === 'STATIC_LIST' && a.required && a.options.find((o) => o.value === entry.attributes[a.key]);
    if (option) return option.name;
  }
  return '';
};

const suggestions = createSuggestions({
  gather: async (date) => ({
    contents: await dashboard.contents(),
    logged: onDay(date).map((e) => ({ ...e, jobType: jobTypeOf(e) })),
    required: data.required?.[date] ?? 0,
    jobTypes: jobTypeNames(),
  }),
  logTime: ({ jobType, ...preset }) => openEntry({ preset: { ...preset, attributes: jobTypeNamed(jobType) }, date: day }),
  loggedOn: (issue) => (hasDay() ? sum(onDay(day).filter((e) => e.issueId === issue.id)) : 0),
  settings: () => { openSettings(); $('ai-via').focus(); },
});

// The address decides what is open, so reloading and Back work as expected:
// nothing for the week, #dashboard for today, #dashboard/2026-12-31 for another day.
function followAddress() {
  if (loading || !status?.configured) return;
  const [, name, date] = /^#(dashboard)(?:\/(\d{4}-\d\d-\d\d))?$/.exec(location.hash) ?? [];
  const wanted = name ?? 'week';
  const wantedDay = isDate(date) ? date : today();
  if (wanted === view && (view === 'week' || wantedDay === day)) return;
  view = wanted;
  day = wantedDay;
  const on = view === 'dashboard';
  (on ? $('today-column') : $('board').parentElement).append($('board-busy')); // it covers what comes from Tempo
  renderHeader();
  if (!on) return;
  renderDay();
  loadDashboard(!hasDay() || !$('board-busy').hidden || Date.now() - loadedAt > STALE_MS);
}

// Replaces the address, so that Back leaves the dashboard instead of going through days.
function goToDay(date) { location.replace(date === today() ? '#dashboard' : `#dashboard/${date}`); }

function loadDashboard(withEntries = true) {
  dashboard.load(day);
  if (withEntries) loadWeek(mondayOf(day));
}

// Nothing is going on that a reload could disturb.
const idle = () => !document.hidden && !loading && !dragged && !document.querySelector('dialog[open]');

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

// The attribute value of the job type whose name starts like this, such as
// "Validation" for "Validation & Verification". Empty if there is none.
function jobTypeNamed(name) {
  if (!name) return {};
  for (const a of data.attributes) {
    const option = a.type === 'STATIC_LIST' && a.required && a.options.find((o) => o.name.toLowerCase().startsWith(name.toLowerCase()));
    if (option) return { [a.key]: option.value };
  }
  return {};
}

// `preset` holds what is known about a new entry: { issue, seconds, description, attributes }.
function openEntry({ date = today(), edit = null, copy = null, preset = null }) {
  const from = edit ?? copy ?? preset;
  form = { edit, issue: from?.issue ?? null, tab: 'recent' };
  $('entry-title').textContent = edit ? 'Edit time' : 'Log time';
  $('save').disabled = false;
  $('delete').hidden = $('duplicate').hidden = !edit;
  $('save-another').hidden = !!edit;
  confirmDelete(false);
  $('date').value = from?.date ?? date;
  $('duration').value = from?.seconds ? formatDuration(from.seconds) : '';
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
      if (!asked.now) note(...spinner('Fetching…'));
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
  if (result.issue.key.startsWith('#')) lists = null; // its title did not load: ask again
  else lists?.promise.then((l) => { l.recent = [result.issue, ...l.recent.filter((i) => i.id !== result.issue.id)]; }, () => {});
  render();

  if (!another) {
    $('entry').close();
    if (!visible && view === 'week') loadWeek(mondayOf(result.date));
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
  render();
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
  if (e.target === $('project')) return; // the arrows choose a project there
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

// Billing reminders: saved on the server as soon as they change, so the tray app can show them.
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
let reminders = [];
let savingReminders = null;
function remindersSay(text, error = false) {
  $('reminders-message').textContent = text;
  $('reminders-message').classList.toggle('error', error);
}
function saveReminders() {
  clearTimeout(savingReminders);
  remindersSay('');
  savingReminders = setTimeout(async () => {
    try {
      status.reminders = (await request('PUT', 'reminders', { reminders: reminders.filter((r) => r.time) })).reminders;
      remindersSay('Saved.');
    } catch (e) { remindersSay(e.message, true); }
  }, 600);
}
function drawReminders() {
  $('reminders').replaceChildren(...reminders.map((r) => {
    const card = h('div', { className: `reminder${r.on ? '' : ' off'}` });
    const time = h('input', { type: 'time', value: r.time, required: true, 'aria-label': 'Time' });
    time.onchange = () => { r.time = time.value; saveReminders(); };
    const days = h('div', { className: 'reminder-days', role: 'group', 'aria-label': 'Days' }, ...DAY_ORDER.map((d) => {
      const b = h('button', { type: 'button', textContent: DAY_NAMES[d].slice(0, 2), title: DAY_NAMES[d], 'aria-pressed': String(r.days.includes(d)) });
      b.onclick = () => {
        if (r.days.includes(d) && r.days.length === 1) return; // at least one day
        r.days = r.days.includes(d) ? r.days.filter((x) => x !== d) : [...r.days, d].sort();
        b.setAttribute('aria-pressed', String(r.days.includes(d)));
        saveReminders();
      };
      return b;
    }));
    const on = h('input', { type: 'checkbox', checked: r.on });
    on.onchange = () => { r.on = on.checked; card.classList.toggle('off', !r.on); saveReminders(); };
    const remove = h('button', { type: 'button', className: 'icon', textContent: '×', title: 'Remove', 'aria-label': `Remove the ${r.time} reminder` });
    remove.onclick = () => { reminders = reminders.filter((x) => x !== r); drawReminders(); saveReminders(); };
    const message = h('input', { className: 'reminder-message', value: r.message, maxLength: 200, placeholder: 'Billing reminder', 'aria-label': 'Title' });
    message.onchange = () => { r.message = message.value.trim(); saveReminders(); };
    card.append(time, days, h('div', { className: 'reminder-end' }, h('label', { className: 'check' }, on, h('span', { textContent: 'On' })), remove), message);
    return card;
  }));
  $('add-reminder').disabled = reminders.length >= 20;
}
$('add-reminder').onclick = () => {
  const last = reminders.at(-1);
  reminders.push({ id: Math.random().toString(36).slice(2, 10), time: last ? nextHour(last.time) : '17:30', days: [1, 2, 3, 4, 5], message: '', on: true });
  drawReminders();
  $('reminders').lastElementChild.querySelector('input[type=time]').focus();
  saveReminders();
};
const nextHour = (time) => `${String(Math.min(23, Number(time.slice(0, 2)) + 1)).padStart(2, '0')}:${time.slice(3)}`;
$('test-reminder').onclick = async () => {
  remindersSay('Sending…');
  try {
    await request('POST', 'reminders/test', { message: reminders[0]?.message ?? '' });
    remindersSay('Sent. Check the corner of the screen.');
  } catch (e) { remindersSay(e.message, true); }
};

// The instructions for Claude: loaded with Settings, saved as they change.
let promptSaving = 0;
let promptDefault = '';
function promptSay(text, error = false) {
  $('prompt-message').textContent = text;
  $('prompt-message').classList.toggle('error', error);
}
async function loadPrompt() {
  promptSay('');
  $('suggest-prompt').disabled = true;
  try {
    const { prompt, edited, default: original } = await request('GET', 'suggest-prompt');
    promptDefault = original;
    $('suggest-prompt').value = prompt;
    $('reset-prompt').disabled = !edited;
    promptSay(edited ? 'Edited.' : 'The default.');
  } catch (e) { promptSay(e.message, true); }
  $('suggest-prompt').disabled = false;
}
function savePrompt(text) {
  clearTimeout(promptSaving);
  promptSay('');
  promptSaving = setTimeout(async () => {
    try {
      const { edited } = await request('PUT', 'suggest-prompt', { prompt: text });
      $('reset-prompt').disabled = !edited;
      promptSay(edited ? 'Saved.' : 'Saved: the default.');
    } catch (e) { promptSay(e.message, true); }
  }, 800);
}
$('suggest-prompt').oninput = () => savePrompt($('suggest-prompt').value);
$('reset-prompt').onclick = () => {
  $('suggest-prompt').value = promptDefault;
  savePrompt('');
};

// The Anthropic key matters only when suggestions go through the API.
function showVia() { $('anthropic-field').hidden = $('anthropic-guide').hidden = $('ai-via').value !== 'api'; }
$('ai-via').onchange = showVia;

// GitHub and the calendar: their input, and whether Remove was pressed.
const OPTIONAL = { github: 'github-token', calendar: 'calendar-address', anthropic: 'anthropic-key' };
const removing = new Set();
function markRemoved(service, on) {
  const input = $(OPTIONAL[service]);
  if (on) removing.add(service); else removing.delete(service);
  input.value = '';
  input.disabled = on;
  input.placeholder = on ? 'Removed when you save.' : status[service] ? 'Saved. Leave empty to keep it.' : 'Not connected.';
  $(`${service}-remove`).textContent = on ? 'Undo' : 'Remove';
  $(`${service}-remove`).hidden = !status[service];
}
for (const service of Object.keys(OPTIONAL)) $(`${service}-remove`).onclick = () => markRemoved(service, !removing.has(service));

// `focus` names the key to start at: github or calendar, from the dashboard.
function openSettings(focus) {
  $('settings-title').textContent = status.configured ? 'Settings' : 'Connect to Jira and Tempo';
  $('display').hidden = $('optional-keys').hidden = !status.configured;
  $('ai-keys').hidden = !status.configured || !status.ai;
  $('ai-via').value = status.aiVia ?? 'claude-code';
  showVia();
  if (status.configured && status.ai) loadPrompt();
  $('jira-url').value = status.jiraUrl.replace('https://', '');
  $('email').value = status.email;
  $('region').value = status.region;
  for (const id of ['jira-token', 'tempo-token']) {
    $(id).value = '';
    $(id).placeholder = status.configured ? 'Saved. Leave empty to keep it.' : '';
  }
  for (const service of Object.keys(OPTIONAL)) markRemoved(service, false);
  $('commit-emails').value = (status.commitEmails ?? []).join(', ');
  reminders = structuredClone(status.reminders ?? []);
  drawReminders();
  remindersSay('');
  for (const guide of $('settings').querySelectorAll('.guide')) guide.open = false;
  $('settings-cancel').hidden = !status.configured;
  say('settings-message', '');
  $('settings').closedBy = status.configured ? 'closerequest' : 'none';
  $('settings').showModal();
  if (typeof focus !== 'string' || !OPTIONAL[focus]) return;
  const input = $(OPTIONAL[focus]);
  if (!status[focus]) input.closest('label').nextElementSibling.open = true; // how to get it
  input.focus();
  input.closest('label').nextElementSibling.scrollIntoView({ block: 'nearest' });
}

$('settings-cancel').onclick = () => $('settings').close();
$('open-settings').onclick = openSettings;
$('settings').querySelector('form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (isBusy($('settings'))) return;
  say('settings-message', '');
  setBusy($('settings'), 'Checking the keys');
  try {
    const optional = (service) => (removing.has(service) ? null : $(OPTIONAL[service]).value);
    const changedKeys = Object.keys(OPTIONAL).filter((s) => removing.has(s) || $(OPTIONAL[s]).value.trim());
    const emails = $('commit-emails').value;
    const sameEmails = emails.trim().toLowerCase().split(/[\s,;]+/).filter(Boolean).join() === (status.commitEmails ?? []).join();
    if (!sameEmails && !changedKeys.includes('github')) changedKeys.push('github'); // the Commits tab changes
    await request('POST', 'settings', {
      jiraUrl: $('jira-url').value, email: $('email').value, region: $('region').value,
      jiraToken: $('jira-token').value, tempoToken: $('tempo-token').value,
      githubToken: optional('github'), calendarAddress: optional('calendar'), anthropicKey: optional('anthropic'), aiVia: $('ai-via').value, commitEmails: emails,
    });
    for (const service of changedKeys) dashboard.reset(service);
    const before = status;
    status = await request('GET', 'status');
    if (before.jiraUrl !== status.jiraUrl || before.email !== status.email) { // nothing of the other account stays
      data = null;
      for (const id of ['board', 'today', 'total']) $(id).replaceChildren();
    }
    setBusy($('settings'), '');
    $('settings').close();
    lists = null;
    prepared.clear();
    projects.clear(); // it may be another Jira
    project = '';
    if (view === 'dashboard') loadDashboard();
    else loadWeek(week);
  } catch (err) {
    setBusy($('settings'), '');
    if (!status.configured) $('settings').closedBy = 'none';
    say('settings-message', err.message);
  }
});

// ---------------------------------------------------------------- Start

const step = (n) => (view === 'dashboard' ? goToDay(addDays(day, n)) : loadWeek(addDays(week, n * 7)));
$('prev').onclick = () => step(-1);
$('next').onclick = () => step(1);
$('this-week').onclick = () => (view === 'dashboard' ? goToDay(today()) : loadWeek(mondayOf(today())));
$('day').onclick = () => { try { $('day').showPicker(); } catch { /* it can still be typed */ } };
$('day').onchange = () => { if ($('day').validity.valid) goToDay($('day').value); };
$('reload').onclick = () => { lists = null; if (view === 'dashboard') loadDashboard(); else loadWeek(week); };
$('to-dashboard').onclick = () => { location.hash = 'dashboard'; };
$('to-week').onclick = () => { location.hash = ''; };
window.addEventListener('hashchange', followAddress);
// The page may stay open past midnight.
const markToday = () => { if (data && drawnOn !== today()) render(); };
// Back after a while: have fresh lists ready again. The dashboard is about now, so it loads anew.
document.addEventListener('visibilitychange', () => {
  if (!idle() || !data) return;
  markToday();
  if (view === 'dashboard' && day === today() && Date.now() - loadedAt > STALE_MS) loadDashboard();
  else prepare();
});
setInterval(() => {
  if (!idle()) return;
  markToday();
  if (view !== 'dashboard') return;
  followAddress(); // without a date it means today, which may have changed at midnight
  dashboard.tick();
}, 30000);
$('new').onclick = () => openEntry({ date: view === 'dashboard' ? day : today() });

document.addEventListener('keydown', (e) => {
  if (document.querySelector('dialog[open]') || e.target === $('day') || e.ctrlKey || e.altKey || e.metaKey || loading) return;
  const button = { ArrowLeft: 'prev', ArrowRight: 'next', n: 'new', r: 'reload', d: view === 'week' ? 'to-dashboard' : 'to-week' }[e.key];
  if (button && !$(button).closest('[hidden]')) { e.preventDefault(); $(button).click(); }
});

allowHeader(false); // until it is known who is connected
allowEntries(false);
try {
  $('title').textContent = weekName(week);
  status = await request('GET', 'status');
  $('sample').hidden = !status.sample;
  if (status.configured) {
    followAddress();
    if (view === 'week') loadWeek(week);
  } else { setLoading(false); openSettings(); }
} catch (e) {
  $('board-busy').hidden = false;
  $('board-busy').firstElementChild.replaceChildren(h('div', { textContent: e.message, role: 'alert' }),
    h('button', { className: 'primary', textContent: 'Try again', onclick: () => location.reload() }));
}
