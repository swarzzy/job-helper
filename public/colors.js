// A lasting colour for each project, by name. The style sheet holds the shades.

// The clearest colours come first, and neighbours are easy to tell apart. Each
// has its hue in OKLab, to compare with icons.
const COLORS = [['blue', 259], ['green', 160], ['amber', 75], ['violet', 288], ['pink', 356], ['cyan', 220], ['red', 26], ['purple', 318], ['orange', 44], ['teal', 184]];
const apart = (a, b) => { const d = Math.abs(a - b) % 360; return Math.min(d, 360 - d); };

// Close to the icon's hue when it has one, otherwise the next clear one. A colour
// is used again only when all are taken.
export function pickColor(iconHue, used) {
  const times = (name) => used.filter((u) => u === name).length;
  const least = Math.min(...COLORS.map(([name]) => times(name)));
  const free = COLORS.filter(([name]) => times(name) === least);
  const near = iconHue === null ? [] : free.filter(([, hue]) => apart(hue, iconHue) <= 45).sort((a, b) => apart(a[1], iconHue) - apart(b[1], iconHue));
  return (near[0] ?? free[0])[0];
}

// The main hue of RGBA pixels, or null when they are mostly black, white or grey.
// Measured in OKLab, the space the style sheet's oklch() colours use.
export function mainHue(pixels) {
  const linear = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  let a = 0, b = 0, coloured = 0, solid = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 128) continue;
    solid++;
    const [R, G, B] = [linear(pixels[i]), linear(pixels[i + 1]), linear(pixels[i + 2])];
    const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
    const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
    const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
    const pa = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
    const pb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
    if (Math.hypot(pa, pb) < 0.06) continue;
    coloured++;
    a += pa;
    b += pb;
  }
  if (!solid || coloured / solid < 0.08) return null;
  return ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
}

async function iconHue(src) {
  const img = new Image();
  img.src = src;
  await img.decode();
  const size = 32;
  const canvas = Object.assign(document.createElement('canvas'), { width: size, height: size });
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, size, size);
  return mainHue(ctx.getImageData(0, 0, size, size).data);
}

const STORED = 'project-color-names';
let known = {}; // { project key: colour name }
try {
  known = JSON.parse(localStorage.getItem(STORED)) ?? {};
  localStorage.removeItem('project-colors'); // from an earlier version, which kept hues
} catch { /* start afresh */ }

export const projectOf = (issue) => issue.key.replace(/-\d+$/, '');
export const projectColor = (issue) => known[projectOf(issue)] ?? null;

// Gives projects that have no colour yet a lasting one. Call before drawing them.
// Only these wait for their icon, once; after that the colour is known.
// One call at a time, so that two parts of the page never pick different colours.
let learning = Promise.resolve();
export const learnColors = (issues) => (learning = learning.then(() => learn(issues)));

async function learn(issues) {
  const fresh = new Map(); // project key -> its icon
  for (const issue of issues) {
    const key = projectOf(issue);
    if (!issue.key.startsWith('#') && !known[key]) fresh.set(key, issue.icon);
  }
  if (!fresh.size) return;
  const found = await Promise.all([...fresh].map(async ([key, icon]) => {
    try { return [key, icon ? await iconHue(icon) : null]; } catch { return [key, null]; }
  }));
  // Coloured icons choose first, so the other projects cannot take theirs.
  for (const [key, hue] of found.sort(([, a], [, b]) => (a === null) - (b === null))) {
    known[key] = pickColor(hue, Object.values(known));
  }
  try { localStorage.setItem(STORED, JSON.stringify(known)); } catch { /* lasts until the page is closed */ }
}
