// npm run app: builds Jobs.exe, the tray app, next to server.js.
// Uses the C# compiler that comes with Windows, so nothing has to be installed.

import { execFileSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const csc = `${process.env.WINDIR ?? 'C:\\Windows'}\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe`;
if (process.platform !== 'win32' || !existsSync(csc)) {
  console.error('The tray app is for Windows only. Elsewhere, run npm start.');
  process.exit(1);
}

// The page's icon: a dark rounded square with the hands of a clock, plus a faint
// edge so it stays visible on a dark taskbar. Drawn at each size, 4x4 samples a pixel.
function draw(size) {
  const s = size / 16, px = Buffer.alloc(size * size * 4);
  const hands = [[8, 4, 8, 8.2], [8, 8.2, 10.6, 9.8]];
  const nearHand = (x, y) => hands.some(([ax, ay, bx, by]) => {
    const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
    return Math.hypot(x - ax - t * dx, y - ay - t * dy) <= 0.8;
  });
  const square = (x, y, inset) => { // distance inside a rounded square of radius 4
    const r = 4 - inset, cx = Math.max(4, Math.min(12, x)), cy = Math.max(4, Math.min(12, y));
    return Math.hypot(x - cx, y - cy) <= r;
  };
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) {
      const ux = (x + (sx + 0.5) / 4) / s, uy = (y + (sy + 0.5) / 4) / s;
      if (!square(ux, uy, 0)) continue;
      const [cr, cg, cb] = nearHand(ux, uy) ? [255, 255, 255] : square(ux, uy, Math.max(0.6, 1 / s)) ? [17, 18, 20] : [70, 74, 80];
      r += cr; g += cg; b += cb; a++;
    }
    const i = (y * size + x) * 4;
    if (a) px.set([r / a, g / a, b / a, (a / 16) * 255].map(Math.round), i);
  }
  return px;
}

function png(size) {
  const rgba = draw(size), rows = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) rgba.copy(rows, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  const chunk = (type, data) => {
    const head = Buffer.alloc(8); head.writeUInt32BE(data.length); head.write(type, 4);
    const tail = Buffer.alloc(4); tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])));
    return Buffer.concat([head, data, tail]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size); ihdr.writeUInt32BE(size, 4); ihdr.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

// Small sizes as plain bitmaps, which every part of Windows reads; 256 as PNG.
function bitmap(size) {
  const rgba = draw(size), mask = Math.ceil(size / 32) * 4 * size;
  const out = Buffer.alloc(40 + size * size * 4 + mask);
  out.writeUInt32LE(40); out.writeInt32LE(size, 4); out.writeInt32LE(size * 2, 8); out.writeUInt16LE(1, 12); out.writeUInt16LE(32, 14);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { // bottom row first, blue first
    const i = (y * size + x) * 4, o = 40 + ((size - 1 - y) * size + x) * 4;
    out.set([rgba[i + 2], rgba[i + 1], rgba[i], rgba[i + 3]], o);
  }
  return out;
}

const sizes = [16, 20, 24, 32, 40, 48, 64, 256], images = sizes.map((n) => (n === 256 ? png(n) : bitmap(n)));
const head = Buffer.alloc(6 + 16 * sizes.length);
head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4);
let offset = head.length;
sizes.forEach((size, n) => {
  const e = 6 + 16 * n;
  head[e] = size % 256; head[e + 1] = size % 256; head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6);
  head.writeUInt32LE(images[n].length, e + 8); head.writeUInt32LE(offset, e + 12);
  offset += images[n].length;
});
const ico = here('./jobs.ico'), exe = here('../Jobs.exe');
writeFileSync(ico, Buffer.concat([head, ...images]));

try {
  execFileSync(csc, ['/nologo', '/optimize', '/target:winexe', `/out:${exe}`, `/win32icon:${ico}`, `/win32manifest:${here('./Jobs.manifest')}`, `/resource:${ico},jobs.ico`,
    '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', here('./Jobs.cs')], { stdio: 'inherit' });
} catch {
  console.error('\nCould not build Jobs.exe. If it is running, choose Quit in its tray menu and try again.');
  process.exit(1);
}
console.log('Built Jobs.exe. Double-click it to start the app.');
