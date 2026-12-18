// npm run demo: builds the demo and serves it at http://localhost:5190/demo/, below a folder
// as GitHub Pages does, so a path that only works at the top shows up here.

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import './build.mjs';

const out = new URL('../_site/', import.meta.url);
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', woff2: 'font/woff2' };

http.createServer(async (req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  if (!path.startsWith('/demo/')) { res.writeHead(302, { location: '/demo/' }); return res.end(); }
  const file = path.slice('/demo/'.length) || 'index.html';
  const content = /^[\w/-]+\.(html|js|css|woff2)$/.test(file) && !file.includes('..') ? await readFile(new URL(file, out)).catch(() => null) : null;
  if (!content) { res.writeHead(404); return res.end('Not found'); }
  res.writeHead(200, { 'content-type': TYPES[file.split('.').pop()], 'cache-control': 'no-cache' });
  res.end(content);
}).listen(5190, '127.0.0.1', () => console.log('Demo: http://localhost:5190/demo/'));
