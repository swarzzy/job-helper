// npm run demo:build: the demo as plain files in _site/, for GitHub Pages or any static host.

import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const out = new URL('_site/', root);
const copy = (from, to = from) => cp(new URL(from, root), new URL(to, out), { recursive: true });

await rm(out, { recursive: true, force: true });
await copy('public/', './');
// The same paths as in the repository, so their imports work unchanged.
await mkdir(new URL('lib/', out));
for (const file of ['handler', 'api', 'github', 'calendar', 'reminders', 'suggest']) await copy(`lib/${file}.js`);
await copy('fake/');
await copy('public/time.js'); // lib/handler.js imports it from ../public/
await copy('demo/demo.js', 'demo.js');
await copy('demo/sw.js', 'sw.js');

const page = await readFile(new URL('index.html', out), 'utf8');
const start = '<script type="module" src="app.js"></script>';
if (!page.includes(start)) throw new Error(`index.html no longer has ${start}`);
await writeFile(new URL('index.html', out), page.replace(start, '<script type="module" src="demo.js"></script>'));
await writeFile(new URL('.nojekyll', out), ''); // serve the files as they are

console.log(`Demo built in ${fileURLToPath(out)}`);
