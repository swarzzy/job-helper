// The local web server: serves the page, and passes API requests to the handler.

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { createHandler } from './handler.js';

const PUBLIC = new URL('../public/', import.meta.url);
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', woff2: 'font/woff2' };

// Takes what createHandler does: `store`, and `fixedBases` to point the app at the fake API.
export async function createApp(options) {
  const handle = await createHandler(options);

  const server = http.createServer(async (req, res) => {
    const send = (status, error) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify({ error }));
    };
    try {
      // Other websites open in the same browser must not be able to use this server.
      const { port } = server.address();
      const hosts = [`localhost:${port}`, `127.0.0.1:${port}`];
      const { host, origin } = req.headers;
      if (!hosts.includes(host) || (origin && !hosts.some((h) => origin === `http://${h}`))) {
        return send(403, 'Open this app at localhost.');
      }

      const url = new URL(req.url, `http://${host}`);
      // Plain names only, so nothing outside the public folder can be asked for.
      const file = url.pathname === '/' ? 'index.html' : url.pathname.match(/^\/([a-z]+\.(?:js|css)|fonts\/[a-z-]+\.woff2)$/)?.[1];
      if (req.method === 'GET' && file) {
        const content = await readFile(new URL(file, PUBLIC)).catch(() => null);
        if (!content) return send(404, 'Not found.');
        res.writeHead(200, {
          'content-type': TYPES[file.split('.')[1]], 'cache-control': 'no-cache',
          'content-security-policy': "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'",
        });
        return res.end(content);
      }

      let text = '';
      req.setEncoding('utf8'); // or a letter split between two chunks would be lost
      for await (const chunk of req) {
        text += chunk;
        if (text.length > 100000) return send(400, 'Request too large.');
      }
      const { status, headers, body } = await handle({ method: req.method, path: req.url, contentType: req.headers['content-type'], text });
      res.writeHead(status, headers);
      res.end(body);
    } catch (e) {
      console.error(e);
      send(500, 'Something broke in the local server. See its terminal window.');
    }
  });

  return {
    start: async (port) => {
      await new Promise((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve));
      return `http://localhost:${server.address().port}`;
    },
    stop: () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }),
  };
}
