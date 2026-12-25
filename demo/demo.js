// The demo page: the app with sample data, all in the browser, so it can be hosted as plain files.
// The local server's handler and the fake services run here; fetch is pointed at them.

import { createHandler } from './lib/handler.js';
import { createFakeApi, FAKE_EMAIL, FAKE_JIRA_TOKEN, FAKE_TEMPO_TOKEN } from './fake/fake-api.js';
import { FAKE_CALENDAR, FAKE_GITHUB_TOKEN } from './fake/fake-services.js';
import { createFakeSuggester } from './fake/fake-suggest.js';

const FAKE = 'https://fake.invalid'; // the services' address; nothing is sent there
const ROOT = new URL('./', import.meta.url).pathname; // where the site is, such as /job-helper/

const fake = createFakeApi({ delayMs: 600 });
fake.state.base = FAKE; // icon addresses start with it
const sample = { jiraUrl: 'https://sample.atlassian.net', email: FAKE_EMAIL, region: 'global', jiraToken: FAKE_JIRA_TOKEN, tempoToken: FAKE_TEMPO_TOKEN, githubToken: FAKE_GITHUB_TOKEN, calendarAddress: FAKE_CALENDAR };
const handle = await createHandler({
  fixedBases: { jira: FAKE, tempo: FAKE, github: FAKE, calendar: FAKE },
  createSuggester: () => createFakeSuggester(),
  store: { load: async () => sample, save: async () => {} }, // everything is forgotten on reload
});

const real = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const request = new Request(input, init);
  const url = new URL(request.url);
  const text = request.method === 'GET' ? '' : await request.text();
  if (url.origin === FAKE) { // the handler asking the services
    const answer = await fake.respond(request.method, url, Object.fromEntries(request.headers), text ? JSON.parse(text) : null);
    if (answer.drop) throw new TypeError('Failed to fetch');
    const body = answer.out === undefined ? null : typeof answer.out === 'string' ? answer.out : JSON.stringify(answer.out);
    return new Response(body, { status: answer.status, headers: { 'content-type': answer.type ?? 'application/json' } });
  }
  if (url.origin === location.origin && url.pathname.startsWith(`${ROOT}api/`)) { // the page asking the handler
    const { status, headers, body } = await handle({ method: request.method, path: `/${url.pathname.slice(ROOT.length)}${url.search}`, contentType: request.headers.get('content-type') ?? '', text });
    return new Response(body, { status, headers });
  }
  return real(input, init);
};

// Images do not go through fetch, so a service worker (sw.js) passes icon requests back to this page.
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', async (e) => {
    if (typeof e.data?.path !== 'string') return;
    e.ports[0].postMessage(await handle({ method: 'GET', path: e.data.path }));
  });
  navigator.serviceWorker.startMessages();
  try {
    const registration = await navigator.serviceWorker.register('sw.js');
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) { // the first visit, or a reload that skipped the worker
      const taken = new Promise((resolve) => navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true }));
      registration.active.postMessage('claim');
      await Promise.race([taken, new Promise((resolve) => setTimeout(resolve, 2000))]);
    }
  } catch (e) {
    console.warn('No service worker, so project icons show letters.', e);
  }
}

await import('./app.js');
