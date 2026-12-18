# Jobs

A bloat-free, fast frontend for the [Tempo](https://www.tempo.io/) API in Jira Cloud. It runs locally with your own API tokens and needs only Node.js: no dependencies, no build step.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/week-dark.png">
  <img src="docs/screenshots/week-light.png" alt="The week view">
</picture>

## Start

Needs [Node.js](https://nodejs.org/) 22 or newer.

```sh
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

**Windows tray app:** `npm run app` builds `Jobs.exe` with the C# compiler that comes with Windows. It starts the server without a window and adds a tray icon to open the page, restart the server, start with Windows, or quit.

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

## Keyboard

`N` log time · `←` `→` previous or next week or day · `D` week or dashboard · `R` reload · `Ctrl+Enter` save · `Esc` close

## Tokens

Kept in `%APPDATA%\jobs-tool` (`~/.config/jobs-tool` elsewhere). Tokens and the calendar address go in `keys.dat`, encrypted with DPAPI for your Windows account; on Linux and macOS in `keys.json`, readable only by you. Each is sent only to its own service, never to the page. The server listens on `127.0.0.1` only.

## Notes

- Logging time lowers the task's remaining estimate, as Tempo's own page does.
- Timesheet approvals and team views are not included.
- Jira Cloud only.

## Develop

```sh
npm test             # against the fake services only
npm run fake:setup   # sample data, from the setup screen
```

`PORT` sets an exact port. See [docs/how-it-works.md](docs/how-it-works.md) for the design and API details.

## License

[MIT](LICENSE). [Inter](https://github.com/rsms/inter) is included under the SIL Open Font License. Not affiliated with Tempo Software or Atlassian.
