// Passes the demo page's icon requests back to the page, which answers them (see demo.js).

const ROOT = new URL('./', self.location).pathname;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('message', (e) => { if (e.data === 'claim') e.waitUntil(self.clients.claim()); });

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin || !url.pathname.startsWith(`${ROOT}icon/`)) return;
  e.respondWith(ask(e.clientId, `/${url.pathname.slice(ROOT.length)}`));
});

async function ask(clientId, path) {
  const client = clientId && await self.clients.get(clientId);
  if (!client) return new Response('', { status: 404 });
  const { port1, port2 } = new MessageChannel();
  const answer = new Promise((resolve) => { port1.onmessage = (m) => resolve(m.data); });
  client.postMessage({ path }, [port2]);
  const { status, headers, body } = await Promise.race([answer, new Promise((resolve) => setTimeout(() => resolve({ status: 504 }), 10000))]);
  return new Response(body ?? null, { status, headers });
}
