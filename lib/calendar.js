// Reads one day of events from a Google calendar's secret iCal address.
//
// Repeating events are worked out on wall-clock time, kept as milliseconds as if
// it were UTC, and turned into real moments afterwards. That way a meeting at
// 10:00 stays at 10:00 when the clocks change.

import { ApiError } from './api.js';

const DAY = 864e5;
const HOST = 'calendar.google.com';

export function calendarAddress(input) {
  let url;
  try { url = new URL(input); } catch { /* reported below */ }
  if (url?.protocol !== 'https:' || url.host !== HOST || !/^\/calendar\/ical\/[^/]+\/[^/]+\/basic\.ics$/.test(url.pathname)) {
    throw new ApiError(400, 'That is not a calendar address. It should start with https://calendar.google.com/calendar/ical/ and end with basic.ics.');
  }
  return `https://${HOST}${url.pathname}`;
}

// ---------------------------------------------------------------- Reading the file

const LINE = /^([\w-]+)((?:;[\w-]+=(?:"[^"]*"|[^";:,]*)(?:,(?:"[^"]*"|[^";:,]*))*)*):(.*)$/;
const plain = (s) => s.replace(/\\([nN,;\\])/g, (_, c) => (c.toLowerCase() === 'n' ? '\n' : c));

function readEvents(text) {
  const events = [];
  const zone = /^X-WR-TIMEZONE:(.+?)\r?$/m.exec(text)?.[1] ?? null;
  let event = null;
  let inside = 0; // depth of parts within an event, such as alarms
  for (const line of text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/)) {
    if (line === 'BEGIN:VEVENT') { event = { attendees: [], exdates: [] }; inside = 0; continue; }
    if (!event) continue;
    if (line === 'END:VEVENT') { events.push(event); event = null; continue; }
    if (line.startsWith('BEGIN:')) { inside++; continue; }
    if (line.startsWith('END:')) { inside--; continue; }
    const m = inside ? null : LINE.exec(line);
    if (!m) continue;
    const name = m[1].toUpperCase();
    const params = Object.fromEntries([...m[2].matchAll(/;([\w-]+)=("[^"]*"|[^;]*)/g)].map(([, k, v]) => [k.toUpperCase(), v.replaceAll('"', '')]));
    const prop = { value: m[3], params };
    if (name === 'ATTENDEE') event.attendees.push(prop);
    else if (name === 'EXDATE') event.exdates.push(...m[3].split(',').map((value) => ({ value, params })));
    else event[name] ??= prop;
  }
  return { events, zone };
}

// ---------------------------------------------------------------- Time zones

const formats = new Map();
function format(zone) {
  if (!formats.has(zone)) {
    try {
      formats.set(zone, new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }));
    } catch { formats.set(zone, null); }
  }
  return formats.get(zone);
}
function offset(zone, at) {
  const p = Object.fromEntries(format(zone).formatToParts(at).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - at;
}
// `zone` is null for this computer's own.
function moment(wall, zone) {
  if (zone === 'UTC') return wall;
  if (!zone) {
    const d = new Date(wall);
    return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()).getTime();
  }
  const first = wall - offset(zone, wall);
  return wall - offset(zone, first);
}

// -> { wall, zone, allDay }
function readTime(prop, calendarZone) {
  const m = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)(Z?))?$/.exec(prop?.value ?? '');
  if (!m) return null;
  const wall = Date.UTC(m[1], m[2] - 1, m[3], m[4] ?? 0, m[5] ?? 0, m[6] ?? 0);
  if (m[4] === undefined) return { wall, zone: null, allDay: true };
  if (m[7]) return { wall, zone: 'UTC', allDay: false };
  return { wall, zone: [prop.params.TZID, calendarZone].find((z) => z && format(z)) ?? null, allDay: false };
}
const at = (t) => moment(t.wall, t.zone);

function readDuration(text) {
  const m = /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(text ?? '');
  if (!m) return null;
  const [w, d, h, min, s] = m.slice(1).map((x) => Number(x ?? 0));
  return ((((w * 7 + d) * 24 + h) * 60 + min) * 60 + s) * 1000;
}

// ---------------------------------------------------------------- Repeating

const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

// Every start of a repeating event up to `last`, in order, as wall-clock time.
function* repeats(start, rule, last) {
  const list = (name) => (rule[name] ? rule[name].split(',') : null);
  const interval = Math.max(1, Number(rule.INTERVAL) || 1);
  const months = list('BYMONTH')?.map(Number);
  const monthDays = list('BYMONTHDAY')?.map(Number);
  const weekdays = list('BYDAY')?.map((d) => ({ nth: parseInt(d, 10) || 0, day: WEEKDAYS.indexOf(d.slice(-2)) }));
  const positions = list('BYSETPOS')?.map(Number);
  const time = start % DAY;
  const first = start - time;
  const d0 = new Date(first);

  const inMonth = (year, month) => {
    const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const out = [];
    for (let d = 1; d <= days; d++) {
      const weekday = new Date(Date.UTC(year, month, d)).getUTCDay();
      const okWeekday = !weekdays || weekdays.some((w) => w.day === weekday
        && (!w.nth || (w.nth > 0 ? Math.ceil(d / 7) === w.nth : Math.ceil((days - d + 1) / 7) === -w.nth)));
      const okDay = monthDays ? monthDays.some((n) => (n > 0 ? n : days + 1 + n) === d) : weekdays || d === d0.getUTCDate();
      if (okWeekday && okDay) out.push(Date.UTC(year, month, d));
    }
    return out;
  };
  const weekStart = Math.max(0, WEEKDAYS.indexOf(rule.WKST ?? 'MO'));
  const fromWeekStart = (day) => (day - weekStart + 7) % 7;

  for (let n = 0; n < 40000; n++) {
    const step = n * interval;
    let begins, days;
    if (rule.FREQ === 'DAILY') {
      begins = first + step * DAY;
      const d = new Date(begins);
      const days31 = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
      days = (!weekdays || weekdays.some((w) => w.day === d.getUTCDay())) && (!months || months.includes(d.getUTCMonth() + 1))
        && (!monthDays || monthDays.some((x) => (x > 0 ? x : days31 + 1 + x) === d.getUTCDate())) ? [begins] : [];
    } else if (rule.FREQ === 'WEEKLY') {
      begins = first - fromWeekStart(d0.getUTCDay()) * DAY + step * 7 * DAY;
      days = (weekdays ?? [{ day: d0.getUTCDay() }]).map((w) => begins + fromWeekStart(w.day) * DAY).sort((a, b) => a - b)
        .filter((x) => !months || months.includes(new Date(x).getUTCMonth() + 1));
    } else if (rule.FREQ === 'MONTHLY') {
      begins = Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth() + step, 1);
      const d = new Date(begins);
      days = !months || months.includes(d.getUTCMonth() + 1) ? inMonth(d.getUTCFullYear(), d.getUTCMonth()) : [];
    } else if (rule.FREQ === 'YEARLY') {
      const year = d0.getUTCFullYear() + step;
      begins = Date.UTC(year, 0, 1);
      days = (months ?? [d0.getUTCMonth() + 1]).sort((a, b) => a - b).flatMap((m) => inMonth(year, m - 1));
    } else {
      yield start;
      return;
    }
    if (begins > last) return;
    if (positions) days = days.filter((_, i) => positions.includes(i + 1) || positions.includes(i - days.length));
    for (const d of days) if (d + time >= start) yield d + time;
  }
}

// ---------------------------------------------------------------- One day

function joinLink(event) {
  const links = [event['X-GOOGLE-CONFERENCE']?.value, ...[event.LOCATION, event.DESCRIPTION]
    .map((p) => /https:\/\/(?:meet\.google\.com|[\w.-]*zoom\.us|teams\.microsoft\.com|teams\.live\.com|[\w.-]*webex\.com)\/[^\s"'<>]+/.exec(plain(p?.value ?? ''))?.[0].replaceAll('&amp;', '&'))]; // a formatted description is HTML
  return links.find((l) => l && /^https:\/\//.test(l) && URL.canParse(l)) ?? null;
}

// What may name the Jira task of an event: its title, or else the description when
// it has just one key. A list of tasks, such as an agenda, says nothing about which one.
function taskText(event) {
  const title = plain(event.SUMMARY?.value ?? '');
  const key = /\b[A-Z][A-Z0-9_]+-\d+\b/g;
  if (title.toUpperCase().match(key)) return title;
  const keys = new Set(plain(event.DESCRIPTION?.value ?? '').match(key));
  return keys.size === 1 ? [...keys][0] : '';
}

// Events that touch the time between two moments. Declined and cancelled ones are left out.
export function eventsBetween(text, from, to, owner = '') {
  const { events, zone } = readEvents(text);
  // A changed or cancelled occurrence is listed on its own and replaces the planned one.
  const replaced = new Set();
  const mark = (uid, t) => `${uid} ${t.allDay ? t.wall : at(t)}`;
  for (const e of events) {
    const t = e['RECURRENCE-ID'] && readTime(e['RECURRENCE-ID'], zone);
    if (t) replaced.add(mark(e.UID?.value, t));
    for (const x of e.exdates) { const gone = readTime(x, zone); if (gone) replaced.add(mark(e.UID?.value, gone)); }
  }

  const out = [];
  for (const e of events) {
    const start = readTime(e.DTSTART, zone);
    if (!start || e.STATUS?.value === 'CANCELLED') continue;
    const me = owner ? e.attendees.find((a) => a.value.toLowerCase() === `mailto:${owner.toLowerCase()}`) : null;
    if (me?.params.PARTSTAT === 'DECLINED') continue;
    const end = readTime(e.DTEND, zone);
    const length = end ? (start.allDay ? end.wall - start.wall : at(end) - at(start)) : readDuration(e.DURATION?.value) ?? (start.allDay ? DAY : 0);

    const rule = e.RRULE && !e['RECURRENCE-ID'] ? Object.fromEntries(e.RRULE.value.split(';').map((p) => p.split('='))) : null;
    const until = rule?.UNTIL && readTime({ value: rule.UNTIL, params: {} }, zone);
    let left = Number(rule?.COUNT) || Infinity;
    for (const wall of rule ? repeats(start.wall, rule, to + 2 * DAY) : [start.wall]) {
      if (left-- <= 0) break;
      const t = { ...start, wall };
      if (wall > to + 2 * DAY) break;
      if (until && (until.zone === 'UTC' ? at(t) > until.wall : wall > until.wall + (until.allDay ? DAY - 1 : 0))) break;
      if (wall + length < from - 2 * DAY) continue; // long gone; not worth the exact moment
      if (rule && replaced.has(mark(e.UID?.value, t))) continue;
      const begins = at(t);
      const ends = start.allDay ? at({ ...t, wall: wall + length }) : begins + length;
      if (begins >= to || (ends <= from && begins < from)) continue;
      out.push({
        id: `${e.UID?.value} ${wall}`, title: plain(e.SUMMARY?.value ?? '') || 'Busy', allDay: start.allDay,
        start: new Date(begins).toISOString(), end: new Date(ends).toISOString(), join: joinLink(e), taskText: taskText(e),
      });
    }
  }
  return out.sort((a, b) => b.allDay - a.allDay || a.start.localeCompare(b.start) || a.title.localeCompare(b.title));
}

export function createCalendar(address, { base = `https://${HOST}`, timeoutMs = 20000 } = {}) {
  const { pathname } = new URL(address);
  const owner = decodeURIComponent(pathname.split('/')[3]); // the main calendar is named after its owner's email

  async function read() {
    let res, text;
    try {
      res = await fetch(base + pathname, { redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
      text = await res.text();
    } catch (e) {
      throw new ApiError(504, e.name === 'TimeoutError' ? `Google Calendar did not answer within ${Math.round(timeoutMs / 1000)} seconds.` : 'Could not reach Google Calendar. Check your connection.');
    }
    if (res.status === 404 || res.status === 403) throw new ApiError(401, 'Google does not accept this calendar address. It may have been reset, or turned off by your company.');
    if (!res.ok) throw new ApiError(502, `Google Calendar returned an error (HTTP ${res.status}).`);
    if (!text.startsWith('BEGIN:VCALENDAR')) throw new ApiError(502, 'Google Calendar sent something that is not a calendar.');
    return text;
  }

  return {
    async check() { await read(); },
    between: async (from, to) => eventsBetween(await read(), from, to, owner),
  };
}
