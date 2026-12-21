// Billing reminders: times of day at which a notification asks to log the day's time.
// The server keeps the clock; the tray app shows the notification (see tray/Jobs.cs).

export const MAX_REMINDERS = 20;
const LATE_MS = 10 * 60 * 1000; // a reminder that slept through its minute still comes, up to this late
const WEEKDAYS = [1, 2, 3, 4, 5];

// What the page sends -> a clean list, or an error message for the first bad one.
export function readReminders(list) {
  if (!Array.isArray(list)) return { error: 'Reminders must be a list.' };
  if (list.length > MAX_REMINDERS) return { error: `At most ${MAX_REMINDERS} reminders.` };
  const out = [];
  for (const r of list) {
    if (typeof r !== 'object' || r === null) return { error: 'Bad reminder.' };
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(r.time ?? '')) return { error: 'Each reminder needs a time.' };
    const days = Array.isArray(r.days) ? [...new Set(r.days)].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort() : WEEKDAYS;
    if (!days.length) return { error: `The ${r.time} reminder has no days.` };
    const message = typeof r.message === 'string' ? r.message.trim().slice(0, 200) : '';
    const id = typeof r.id === 'string' && /^[\w-]{1,40}$/.test(r.id) ? r.id : Math.random().toString(36).slice(2, 10);
    out.push({ id, time: r.time, days, message, on: r.on !== false });
  }
  return { list: out.sort((a, b) => a.time.localeCompare(b.time)) };
}

// Local midnight-based helpers: reminders follow this computer's clock.
const localDate = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const at = (d, time) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), time.slice(0, 2), time.slice(3, 5)).getTime();

// The reminders to show now. `shown` holds "id date" for those shown already, and is updated.
export function due(reminders, now, shown) {
  const out = [];
  for (const r of reminders) {
    if (!r.on || !r.days.includes(now.getDay())) continue;
    const key = `${r.id} ${localDate(now)}`;
    const when = at(now, r.time);
    if (shown.has(key) || now.getTime() < when || now.getTime() >= when + LATE_MS) continue;
    shown.add(key);
    out.push(r);
  }
  return out;
}

// Marks today's reminders whose time has passed as shown: after a restart or an edit,
// a reminder from earlier in the day does not pop up again.
export function skipPassed(reminders, now, shown) {
  for (const r of reminders) if (at(now, r.time) <= now.getTime()) shown.add(`${r.id} ${localDate(now)}`);
}

export { localDate };

// Checks the clock every 20 seconds. `list()` gives the current reminders; `fire(r)` shows one.
export function createScheduler({ list, fire, every = 20000, clock = () => new Date() }) {
  const shown = new Set();
  const sig = (r) => `${r.id} ${r.time} ${r.days}`;
  let known = new Set(list().map(sig));
  skipPassed(list(), clock(), shown);
  const timer = setInterval(() => {
    const now = clock();
    for (const key of shown) if (!key.endsWith(localDate(now))) shown.delete(key); // yesterday's
    for (const r of due(list(), now, shown)) Promise.resolve(fire(r)).catch((e) => console.error(e));
  }, every);
  timer.unref?.();
  return {
    // Only new or moved reminders skip today's passed time: one about to come still comes.
    changed: () => {
      const current = list();
      skipPassed(current.filter((r) => !known.has(sig(r))), clock(), shown);
      known = new Set(current.map(sig));
    },
    stop: () => clearInterval(timer),
  };
}
