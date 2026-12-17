// The last lists of the dashboard's cards, kept in this browser so that a day
// that was opened before shows at once. Fresh ones are always asked for as well.

const PREFIX = 'card:';
const OWNER = 'cards-of';
const MOST = 240; // four cards for about two months of days

let era = 0; // goes up when something is forgotten
const names = () => Object.keys(localStorage).filter((k) => k.startsWith(PREFIX));

// The list last received for this request, or null.
export function recall(path) {
  try { return JSON.parse(localStorage.getItem(PREFIX + path)); } catch { return null; }
}

// Call before asking for a list. The result saves the answer, unless the list
// was forgotten in between, such as by disconnecting.
export function keeper(path) {
  const asked = era;
  return (data) => {
    if (asked !== era) return;
    const text = JSON.stringify({ at: Date.now(), data });
    try {
      localStorage.setItem(PREFIX + path, text);
      if (names().length > MOST) dropOldest();
    } catch {
      try { dropOldest(); localStorage.setItem(PREFIX + path, text); } catch { /* no room, or storage is off */ }
    }
  };
}

function dropOldest() {
  const age = (k) => recall(k.slice(PREFIX.length))?.at ?? 0;
  const old = names().map((k) => [age(k), k]).sort((a, b) => a[0] - b[0]);
  for (const [, k] of old.slice(0, Math.ceil(old.length / 4))) localStorage.removeItem(k);
}

// Forgets the lists whose request starts with this, or all of them.
export function forget(start = '') {
  era++;
  try { for (const k of names()) if (k.startsWith(PREFIX + start)) localStorage.removeItem(k); } catch { /* storage is off */ }
}

// Lists belong to one account. Those of any other are forgotten.
export function keepFor(owner) {
  try {
    if (localStorage.getItem(OWNER) === owner) return;
    forget();
    localStorage.setItem(OWNER, owner);
  } catch { /* storage is off */ }
}
