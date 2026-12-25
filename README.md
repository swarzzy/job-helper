# Jobs

A bloat-free, fast frontend for the [Tempo](https://www.tempo.io/) API in Jira Cloud. It runs locally with your own API tokens and needs only Node.js: no build step, and one optional dependency.

**[Try the demo](https://swarzzy.github.io/job-helper/)** with sample data, right in your browser.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/week-dark.png">
  <img src="docs/screenshots/week-light.png" alt="The week view">
</picture>

## Start

Needs [Node.js](https://nodejs.org/) 22 or newer.

```sh
npm install      # only for suggested jobs through the Anthropic API
npm start        # http://localhost:5178, or the next free port up to 5188
npm run fake     # sample data, no tokens: http://localhost:5179
```

The first time, the page asks for:

| Field | Where to find it |
|---|---|
| Jira address | `your-company.atlassian.net` |
| Jira email | The email you sign in to Jira with |
| Jira API token | [id.atlassian.com](https://id.atlassian.com/manage-profile/security/api-tokens) → **Create API token** (not the one with scopes) |
| Tempo API token | Jira → **Tempo > Settings > API integration**: view and manage worklogs, view work attributes and schedules |
| Tempo region | **Automatic**, unless your Tempo data is kept in Europe or the Americas |

## Windows tray app

```powershell
npm run app
```

Builds `Jobs.exe` next to `server.js` with the C# compiler that comes with Windows; nothing to install. Double-click it: the server starts without a console window, the page opens, and an icon appears in the tray.

- Click the icon to open the page. Starting `Jobs.exe` again while it runs does the same.
- Right-click it for **Restart server**, **Start with Windows** and **Quit**, which also stops the server.
- If 5178 is busy, it takes the next free port, and the icon opens that one.
- **Billing reminders:** add times in Settings, each with its days and an optional title. At each one a Windows notification says how much of the day is logged; clicking it opens the dashboard. They come only while `Jobs.exe` runs, so turn on **Start with Windows**.

Keep `Jobs.exe` in the project folder. After updating the code, choose **Restart server**; after changing `tray/`, quit and run `npm run app` again.

## Dashboard

**Dashboard** (`D`) shows one day: Jira tasks you opened or changed, notifications, GitHub activity and commits, calendar events, and the day's entries. **+ Log** fills in the task, job type and length it can tell.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/dashboard-dark.png">
  <img src="docs/screenshots/dashboard-light.png" alt="The dashboard">
</picture>

GitHub and Google Calendar are optional; add them in **Settings**, where each field has a guide.

| | What to paste |
|---|---|
| GitHub | A [fine-grained token](https://github.com/settings/personal-access-tokens) with read-only contents, issues and pull requests |
| Google Calendar | The **secret address in iCal format**, from your calendar's settings under **Integrate calendar** |

Commits with an email that isn't on your GitHub account can be added under **Other commit emails**.

### Suggested jobs

Under the day, **Suggest jobs** sends what the cards show for that day to Claude, with the day's entries and required hours, and lists suggested entries for the time not logged yet. Each has its task, length, job type, description and the evidence; **+ Log** opens the usual window with them filled in, and nothing is logged until you save it. Claude uses only that data: no other tools and no web.

By default it asks **Claude Code on this computer**: install it from [claude.com/claude-code](https://claude.com/claude-code), run `claude` once and sign in, with your own or your company's Claude plan. No key needed; it runs with no tools, MCP servers or settings files. In Settings you can switch to an **Anthropic API key** instead, which needs `npm install` and a Claude Console account (`ant auth login`, or paste a key). Either way, check that your company allows sending this data.

**Instructions for Claude** in Settings, under Suggested jobs, holds the prompt: edit it to change what Claude suggests and how it writes, or reset it to the default. The app's checks apply whatever it says.

**Details**, under the suggestions, shows the run: what was sent, Claude's answer, which suggestions the checks left out, the model, time and cost. Each run, failed ones too, is also saved as a file in `%APPDATA%\jobs-tool\suggestions\` (the newest 200).

## Keyboard

`N` log time · `←` `→` previous or next week or day · `D` week or dashboard · `R` reload · `Ctrl+Enter` save · `Esc` close

## Tokens

Kept in `%APPDATA%\jobs-tool` (`~/.config/jobs-tool` elsewhere). Tokens, the Anthropic key and the calendar address go in `keys.dat`, encrypted with DPAPI for your Windows account; on Linux and macOS in `keys.json`, readable only by you. Each is sent only to its own service, never to the page. The server listens on `127.0.0.1` only.

## Notes

- Logging time lowers the task's remaining estimate, as Tempo's own page does.
- Timesheet approvals and team views are not included.
- Jira Cloud only.

## Develop

```sh
npm test             # against the fake services only
npm run fake:setup   # sample data, from the setup screen
npm run demo         # the browser-only demo, at http://localhost:5190/demo/
```

`PORT` sets an exact port. See [docs/how-it-works.md](docs/how-it-works.md) for the design and API details.

## License

[MIT](LICENSE). [Inter](https://github.com/rsms/inter) is included under the SIL Open Font License. Not affiliated with Tempo Software or Atlassian.
