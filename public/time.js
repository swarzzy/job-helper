// Durations and dates. Dates are 'YYYY-MM-DD' strings handled in UTC, so
// daylight saving never shifts a day.

// '1h 30m', '90m', '1.5h', '1:30', '1.5' (hours) -> seconds, or null
export function parseDuration(text) {
  const s = text.trim().toLowerCase().replace(',', '.');
  let minutes = null;
  let m;
  if ((m = s.match(/^(\d{1,2}):([0-5]\d)$/))) minutes = m[1] * 60 + Number(m[2]);
  else if ((m = s.match(/^(\d*\.?\d+)\s*h?$/))) minutes = m[1] * 60;
  else if ((m = s.match(/^(?:(\d*\.?\d+)\s*h)?\s*(\d+)\s*m?$/)) && (m[1] || s.endsWith('m'))) minutes = (m[1] ?? 0) * 60 + Number(m[2]);
  if (minutes === null) return null;
  const seconds = Math.round(minutes) * 60;
  return seconds >= 60 && seconds <= 86400 ? seconds : null;
}

export function formatDuration(seconds) {
  const total = Math.round(seconds / 60);
  const h = Math.floor(total / 60);
  const m = total % 60;
  return [h && `${h}h`, m && `${m}m`].filter(Boolean).join(' ') || '0h';
}

// Also refuses days that do not exist, which Date.parse would move to the next month.
export const isDate = (s) => /^\d{4}-\d\d-\d\d$/.test(s ?? '') && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
const utc = (s) => new Date(`${s}T00:00:00Z`);
export const addDays = (s, n) => { const d = utc(s); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const mondayOf = (s) => addDays(s, -((utc(s).getUTCDay() + 6) % 7));
export const formatDate = (s, options) => utc(s).toLocaleDateString('en-GB', { timeZone: 'UTC', ...options });
export function today() {
  const d = new Date();
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())).toISOString().slice(0, 10);
}

// Where the next entry of a day starts: after the last one, or 08:00.
export function nextStart(entries) {
  const toMinutes = (t) => t.slice(0, 2) * 60 + Number(t.slice(3, 5));
  const end = Math.max(0, ...entries.map((e) => toMinutes(e.start) + Math.ceil(e.seconds / 60)));
  const t = Math.min(end || 480, 1439);
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}
