// Job types come from Tempo as plain names, so the icon and colour are picked by
// what the name says. The first match wins; anything unknown is a grey tag.

const TYPES = [
  [/optimi[sz]|performance/i, 'cyan', 'M4 18a9 9 0 1 1 16 0M12 15l4-6'],
  [/review/i, 'cyan', 'M2 12c4-7 16-7 20 0-4 7-16 7-20 0zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z'],
  [/devops|deploy|infrastructure|release/i, 'red', 'M7 8c-5 0-5 8 0 8 4 0 6-8 10-8 5 0 5 8 0 8-4 0-6-8-10-8z'],
  [/architect/i, 'violet', 'M12 3 3 8l9 5 9-5zM3 13l9 5 9-5'],
  [/valid|verif|test|quality|\bqa\b/i, 'green', 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM8 12l3 3 5-6'],
  [/manage|planning|estimat/i, 'amber', 'M6 5h12v16H6zM9 3h6v4H9zM9 12h6M9 16h4'],
  [/meeting|communicat|call/i, 'amber', 'M4 5h16v11H10l-5 4v-4H4z'],
  [/design|\bui\b|\bux\b/i, 'pink', 'M4 20l1-5L16 4l4 4L9 19zM13.5 6.5l4 4'],
  [/document|writing/i, 'gray', 'M6 3h8l4 4v14H6zM9 12h6M9 16h6'],
  [/research|analy|investigat/i, 'violet', 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM16 16l5 5'],
  [/support|maint|bug|fix/i, 'red', 'M14 7a4 4 0 0 1 5-4l-2.5 2.5 2 2L21 5a4 4 0 0 1-5 5L7 19a2 2 0 0 1-3-3z'],
  [/train|learn|educat|mentor/i, 'pink', 'M4 5c3-1 6-1 8 1 2-2 5-2 8-1v14c-3-1-6-1-8 1-2-2-5-2-8-1zM12 6v14'],
  [/cod(e|ing)|develop|program/i, 'blue', 'M8 7l-5 5 5 5M16 7l5 5-5 5M14 5l-4 14'],
];
const UNKNOWN = [null, 'gray', 'M3 3h8l10 10-8 8L3 11zM7.5 7.5h.01'];
const find = (name) => TYPES.find(([words]) => words.test(name)) ?? UNKNOWN;

function draw(className, ...paths) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', `type-icon ${className}`);
  svg.setAttribute('aria-hidden', 'true');
  for (const d of paths) {
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

export const jobTypeTone = (name) => find(name)[1];
export const jobTypeIcon = (name) => draw('', find(name)[2]);

// How full a day is: 'none', 'part' or 'done'.
const RING = 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z';
export const dayIcon = (state) => draw(`state ${state}`, ...{
  none: [RING],
  part: [RING, 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z'],
  done: [RING, 'M8 12.2l2.8 2.8L16 9.5'],
}[state]);
