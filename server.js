// npm start          the real thing, on http://localhost:5178
// npm run fake       sample data, no tokens needed, on http://localhost:5179
// npm run fake:setup sample data, starting at the setup screen

import { readFile, rename, writeFile } from 'node:fs/promises';
import { createApp } from './lib/app.js';

const fake = process.argv.includes('--fake');
const port = Number(process.env.PORT) || (fake ? 5179 : 5178);
const file = new URL('./config.json', import.meta.url);
const keptFile = new URL('./cache.json', import.meta.url); // task titles and such; safe to delete

// Written next to the file first, so a crash halfway leaves the old one whole.
async function replace(target, text) {
  const part = new URL(`${target.href}.${process.pid}`);
  await writeFile(part, text);
  await rename(part, target);
}

let options;
if (fake) {
  const { createFakeApi, FAKE_EMAIL, FAKE_JIRA_TOKEN, FAKE_TEMPO_TOKEN } = await import('./fake/fake-api.js');
  const { FAKE_CALENDAR, FAKE_GITHUB_TOKEN } = await import('./fake/fake-services.js');
  const base = await createFakeApi({ delayMs: 600 }).start();
  const sample = { jiraUrl: 'https://sample.atlassian.net', email: FAKE_EMAIL, region: 'global', jiraToken: FAKE_JIRA_TOKEN, tempoToken: FAKE_TEMPO_TOKEN, githubToken: FAKE_GITHUB_TOKEN, calendarAddress: FAKE_CALENDAR };
  const empty = process.argv.includes('--setup');
  // Sample mode never reads or writes config.json or cache.json.
  options = { fixedBases: { jira: base, tempo: base, github: base, calendar: base }, store: { load: async () => (empty ? null : sample), save: async () => {} } };
  if (empty) console.log(`Setup values: sample.atlassian.net, ${FAKE_EMAIL}, ${FAKE_JIRA_TOKEN}, ${FAKE_TEMPO_TOKEN}\nFor the dashboard: ${FAKE_GITHUB_TOKEN}, ${FAKE_CALENDAR}`);
} else {
  options = {
    store: {
      load: async () => {
        try { return JSON.parse(await readFile(file, 'utf8')); } catch (e) {
          if (e.code === 'ENOENT') return null;
          throw e;
        }
      },
      save: (c) => replace(file, JSON.stringify(c, null, 2)),
      loadKept: async () => { try { return JSON.parse(await readFile(keptFile, 'utf8')); } catch { return null; } },
      saveKept: async (kept) => {
        try { await replace(keptFile, JSON.stringify(kept)); } catch (e) { console.warn(`Could not save cache.json: ${e.message}`); }
      },
    },
  };
}

try {
  const app = await createApp(options);
  console.log(`Jobs${fake ? ' (sample data)' : ''}: ${await app.start(port)}`);
} catch (e) {
  console.error(e.code === 'EADDRINUSE' ? `Port ${port} is already in use. Is the app already running?` : e);
  process.exit(1);
}
