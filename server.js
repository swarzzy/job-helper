// npm start          the real thing, on http://localhost:5178, or the next free port up to 5188
// npm run fake       sample data, no tokens needed, on http://localhost:5179
// npm run fake:setup sample data, starting at the setup screen

import { createApp } from './lib/app.js';
import { createStore } from './lib/store.js';
import { createSuggester } from './lib/suggest.js';

const fake = process.argv.includes('--fake');
const fixed = Number(process.env.PORT); // exactly this port, or stop
// The same order every time, so the page usually lands on the same address and keeps
// what the browser saved for it (theme, colours, filters). 5179 is for sample data.
const ports = fixed ? [fixed] : fake ? [5179] : [5178, 5180, 5181, 5182, 5183, 5184, 5185, 5186, 5187, 5188];

// Billing reminders go to the tray app, which shows them as Windows notifications: one line each,
// "Jobs-notify: title<TAB>text". Run without it (npm start), they are not shown.
const oneLine = (t) => t.replace(/[\t\r\n]+/g, ' ');
const notify = process.env.JOBS_TRAY ? ({ title, text }) => console.log(`Jobs-notify: ${oneLine(title)}\t${oneLine(text)}`) : null;

let options;
if (fake) {
  const { createFakeApi, FAKE_EMAIL, FAKE_JIRA_TOKEN, FAKE_TEMPO_TOKEN } = await import('./fake/fake-api.js');
  const { FAKE_CALENDAR, FAKE_GITHUB_TOKEN } = await import('./fake/fake-services.js');
  const { createFakeSuggester } = await import('./fake/fake-suggest.js');
  const base = await createFakeApi({ delayMs: 600 }).start();
  const sample = { jiraUrl: 'https://sample.atlassian.net', email: FAKE_EMAIL, region: 'global', jiraToken: FAKE_JIRA_TOKEN, tempoToken: FAKE_TEMPO_TOKEN, githubToken: FAKE_GITHUB_TOKEN, calendarAddress: FAKE_CALENDAR };
  const empty = process.argv.includes('--setup');
  // Sample mode never reads or writes the settings file: changes last until it stops.
  let saved = empty ? null : sample;
  options = { notify, createSuggester: () => createFakeSuggester(), fixedBases: { jira: base, tempo: base, github: base, calendar: base }, store: { load: async () => saved, save: async (c) => { saved = c; } } };
  if (empty) console.log(`Setup values: sample.atlassian.net, ${FAKE_EMAIL}, ${FAKE_JIRA_TOKEN}, ${FAKE_TEMPO_TOKEN}\nFor the dashboard: ${FAKE_GITHUB_TOKEN}, ${FAKE_CALENDAR}`);
} else {
  options = { notify, createSuggester, store: createStore() }; // in %APPDATA%\jobs-tool, with the tokens encrypted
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
