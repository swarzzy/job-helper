// A lasting colour for each project, as a hue. The style sheet turns the hue into
// readable light and dark shades, so it never has to match the icon exactly.

const HUES = Array.from({ length: 12 }, (_, i) => 10 + i * 30);
const apart = (a, b) => { const d = Math.abs(a - b) % 360; return Math.min(d, 360 - d); };

// Close to the icon's hue when it has one. Otherwise picked by the project key,
// preferring hues far from those other projects already use.
export function pickHue(key, iconHue, used) {
  if (iconHue !== null) {
    const near = [...HUES].sort((a, b) => apart(a, iconHue) - apart(b, iconHue));
    return near.find((h) => apart(h, iconHue) <= 45 && !used.includes(h)) ?? near[0];
  }
  let hash = 0;
  for (const c of key) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
  const start = hash % HUES.length;
  const order = [...HUES.slice(start), ...HUES.slice(0, start)];
  for (const gap of [80, 50, 20]) {
    const free = order.find((h) => used.every((u) => apart(h, u) >= gap));
    if (free !== undefined) return free;
  }
  return order[0];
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

// { project key: { hue, seen } }; seen means the icon was available to judge.
let known = {};
try { known = JSON.parse(localStorage.getItem('project-colors')) ?? {}; } catch { /* start afresh */ }

export const projectOf = (issue) => issue.key.replace(/-\d+$/, '');
export const projectHue = (issue) => known[projectOf(issue)]?.hue ?? null;

// Settles the colours of these issues' projects. Call before drawing them.
export async function learnColors(issues) {
  const before = JSON.stringify(known);
  const fresh = new Map(); // project key -> { hue from the icon or null, seen }
  for (const issue of issues) {
    const key = projectOf(issue);
    if (issue.key.startsWith('#') || fresh.has(key) || known[key]?.seen || (known[key] && !issue.icon)) continue;
    let hue = null;
    let seen = !!issue.icon;
    if (seen) try { hue = await iconHue(issue.icon); } catch { seen = false; }
    fresh.set(key, { hue, seen });
  }
  // Coloured icons choose first, so the other projects can keep away from them.
  for (const [key, { hue, seen }] of [...fresh].sort(([, a], [, b]) => (a.hue === null) - (b.hue === null))) {
    if (known[key] && hue === null) { known[key].seen = seen; continue; }
    const used = Object.entries(known).filter(([k]) => k !== key).map(([, v]) => v.hue);
    known[key] = { hue: pickHue(key, hue, used), seen };
  }
  if (JSON.stringify(known) === before) return;
  try { localStorage.setItem('project-colors', JSON.stringify(known)); } catch { /* lasts until the page is closed */ }
}
