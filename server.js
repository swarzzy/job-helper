// npm start          the real thing, on http://localhost:5178, or the next free port up to 5188
// npm run fake       sample data, no tokens needed, on http://localhost:5179
// npm run fake:setup sample data, starting at the setup screen

import { readFile, rename, writeFile } from 'node:fs/promises';
import { createApp } from './lib/app.js';

const fake = process.argv.includes('--fake');
const fixed = Number(process.env.PORT); // exactly this port, or stop
// The same order every time, so the page usually lands on the same address and keeps
// what the browser saved for it (theme, colours, filters). 5179 is for sample data.
const ports = fixed ? [fixed] : fake ? [5179] : [5178, 5180, 5181, 5182, 5183, 5184, 5185, 5186, 5187, 5188];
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
  let address;
  for (const port of ports) {
    try { address = await app.start(port); break; } catch (e) { if (e.code !== 'EADDRINUSE' || port === ports.at(-1)) throw e; }
  }
  if (ports.length > 1 && !address.endsWith(`:${ports[0]}`)) console.log(`Port ${ports[0]} is in use, so this copy uses another one.`);
  console.log(`Jobs${fake ? ' (sample data)' : ''}: ${address}`); // the tray app reads this line
} catch (e) {
  const busy = ports.length > 1 ? `Ports ${ports[0]} and ${ports[1]}–${ports.at(-1)} are all in use.` : `Port ${ports[0]} is already in use.`;
  console.error(e.code === 'EADDRINUSE' ? `${busy} Is the app already running?` : e);
  process.exit(1);
}
