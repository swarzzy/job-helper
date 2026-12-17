// Building blocks shared by the parts of the page.

import { projectHue } from '/colors.js';

export const $ = (id) => document.getElementById(id);

export function h(tag, props = {}, ...children) {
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

export async function request(method, path, body) {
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

export const spinner = (text) => [h('div', { className: 'spinner' }), h('div', { textContent: text })];

// The project's icon from Jira, or the first letter of its key. The icon may
// arrive later; its box has a fixed size, so nothing moves when it does.
const missingIcons = new Set();
export function projectIcon(issue) {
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

export function keyLabel(issue) {
  const el = h('span', { className: 'key', textContent: issue.key });
  const hue = projectHue(issue);
  if (hue !== null) el.style.setProperty('--hue', hue);
  el.classList.toggle('plain', hue === null);
  return el;
}

// Covers a dialog while something runs; an empty text uncovers it.
export function setBusy(dialog, text) {
  const busy = dialog.querySelector(':scope > .busy');
  busy.hidden = !text;
  dialog.closedBy = text ? 'none' : 'closerequest';
  dialog.querySelector('form').inert = !!text;
  if (text) busy.firstElementChild.replaceChildren(...spinner(text));
}
export const isBusy = (dialog) => !dialog.querySelector(':scope > .busy').hidden;

export function say(id, text, ok = false) {
  $(id).textContent = text;
  $(id).classList.toggle('ok', ok);
}
