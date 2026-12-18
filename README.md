# Jobs

A small, fast local page for logging work time to [Tempo](https://www.tempo.io/) in Jira Cloud, with a dashboard of your day.

It replaces the everyday part of Tempo's own page: see your week, then add, edit, move or delete time entries. It runs on your computer, uses your own API tokens, and needs nothing but Node.js: no dependencies, no build step, nothing to sign up for.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/week-dark.png">
  <img src="docs/screenshots/week-light.png" alt="The week view">
</picture>

## Features

- **The week at a glance**: time logged and required per day, entries as cards, drag an entry to another day to move it.
- **Quick logging**: find a task by key or title, or pick it from what you logged recently, touched in Jira that day, or have assigned. Write time as `1h 30m`, `45m` or `1.5h`.
- **A dashboard of your day**: Jira tasks you opened or changed, notifications, your GitHub pull requests and commits, and your calendar, each with a **+ Log** button that fills in what it knows.
- **Light and dark themes**, keyboard shortcuts, and project colours on task keys.
- **Honest loading**: nothing is shown as saved before Tempo confirms it, and nothing on the page jumps around while it loads.
- **Your tokens stay on your computer**, encrypted on Windows, and each is sent only to its own service.
- **A Windows tray app**, if you want one: double-click to start, no console window.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/dashboard-dark.png">
  <img src="docs/screenshots/dashboard-light.png" alt="The dashboard of a day">
</picture>

## Start

You need [Node.js](https://nodejs.org/) 22 or newer and a Jira Cloud site with Tempo.

```sh
git clone <this repository>
cd jobs-tool
npm start
```

Open http://localhost:5178. If that port is busy, it takes the next free one up to 5188 and prints the address.

**Try it first on made-up data**, without any tokens, at http://localhost:5179:

```sh
npm run fake
```

### Connect to Jira and Tempo

The first time, the page asks for:

| Field | Where to find it |
|---|---|
| Jira address | `your-company.atlassian.net` |
| Jira email | The email you sign in to Jira with |
| Jira API token | [id.atlassian.com](https://id.atlassian.com/manage-profile/security/api-tokens), under **Security > API tokens**. Choose **Create API token**, not the one with scopes |
| Tempo API token | In Jira, open **Tempo > Settings > API integration**. It needs to view and manage worklogs, and view work attributes and schedules |
| Tempo region | Leave on **Automatic** unless your Tempo data is kept in Europe or the Americas |

Both tokens are checked before they are saved. Each token field has a step-by-step guide to creating it, with the exact permissions.

### As a tray app on Windows

```powershell
npm run app
```

This builds `Jobs.exe` next to `server.js`, with the C# compiler that comes with Windows. Double-click it: the server starts without a window, the page opens, and a clock icon appears in the tray.

- Click the icon to open the page.
- Right-click it to **Restart server**, turn on **Start with Windows**, or **Quit**, which stops the server.
- Starting it again while it runs just opens the page.
- If the server stops by itself, a notification says why.

Keep `Jobs.exe` in this folder. After changing the app's code, choose **Restart server**; after changing `tray/`, quit and run `npm run app` again.

## Use

### The week

- Each day shows the time logged and the time required. Green means the day is full, orange is today and pink is the weekend. Saturday and Sunday stay narrow until you log time on them.
- Click an entry to edit, duplicate or delete it. Choosing another work item moves the entry there.
- Drag an entry to another day to move it. For a day in another week, click the entry and change its date.
- Task keys are coloured by project. You can turn this off in **Settings**, the gear button.

### Logging time

![The entry window](docs/screenshots/entry-light.png)

- Find the work item by key or title, or pick one from a list:
  - **Recent**: what you logged time on in the last three weeks.
  - **Interacted**: what you opened or changed in Jira on the date of the entry.
  - **Assigned**: open work items assigned to you.
- The project filter narrows all three lists and the search. A full key is always found, whatever the filter.
- The start time is set for you: it follows the last entry of that day.
- Required work attributes from a list, such as a job type, are shown as buttons.

### The dashboard

Click **Dashboard** to see a whole day on one page. It opens on today; use the arrows or the calendar button for another day.

- **Jira tasks**: what you opened or changed, with who it is assigned to and the time already logged.
- **Notifications**: what others did: mentions, comments, assignments and status changes. Today includes yesterday. It is close to Jira's bell, but not the same list.
- **GitHub** (optional): two tabs. **Activity** lists pull requests and issues you opened, reviewed, merged, pushed to or commented on. **Commits** lists every commit of yours that day, on any branch.
- **Calendar** (optional): the day's events from Google Calendar, with **Join** for online meetings.
- The time entries of that day, as in the week.

<img src="docs/screenshots/commits-dark.png" alt="The Commits tab of the GitHub card" width="560">

**+ Log** opens the entry window with what is known already filled in:
- The task, when a pull request, commit, branch or event names one, such as `ABC-123`.
- The job type, if your Tempo has one: **Coding** for your own pull requests and commits, **Validation** for pull requests you reviewed. It is chosen by name, so it works when a value starts with those words.
- The length and title of an event.

A day you have opened before shows its last known cards at once and renews them in the background; a spinner in a card's header means fresh data is on its way.

### Keyboard

| Key | Action |
|---|---|
| `N` | Log time for today, or for the day on the dashboard |
| `←` `→` | Previous or next week, or day on the dashboard |
| `D` | Switch between the week and the dashboard |
| `R` | Reload |
| `↑` `↓` | Move through the list of work items |
| `Ctrl+Enter` | Save |
| `Esc` | Close the window |

## Connect GitHub and Google Calendar

Both are optional. Add them in **Settings**, under **Dashboard**, or with **Connect** on their cards, which opens the same place. Each field has a guide with the exact permissions.

| | What to paste | Where to find it |
|---|---|---|
| GitHub | A fine-grained personal access token | [github.com/settings/personal-access-tokens](https://github.com/settings/personal-access-tokens). Give it read-only access to contents, issues and pull requests of your work repositories. Your organization may have to approve it |
| Google Calendar | The secret address in iCal format | In Google Calendar on the web, the settings of your calendar, under **Integrate calendar**. If it is missing, your organization has turned it off |

Commits count as yours when GitHub links their author email to your account. Commits made with another email, for example on a computer whose git uses a different one, can be added under **Other commit emails** in Settings.

Google may take a while to show changed events at the secret address.

## Your tokens and privacy

Settings are kept in `%APPDATA%\jobs-tool` on Windows and `~/.config/jobs-tool` elsewhere:

- `settings.json`: the Jira address, email, Tempo region and other commit emails. Nothing secret.
- `keys.dat`: the tokens and the calendar address, encrypted with Windows' DPAPI, so only your Windows account on this computer can read it. A copy, a backup or a synced folder shows nothing. Programs running under your account can still read it, as they can read your browser's sign-ins. On Linux and macOS the keys are plain JSON in `keys.json`, readable only by you.
- `cache.json`: titles of tasks you have seen, so weeks open faster. No tokens; safe to delete.

Each key is sent only to the service it belongs to, and never to the page. The server listens on `127.0.0.1` only and refuses requests from other sites. There is no telemetry: the app talks to Jira, Tempo, GitHub and Google Calendar, and nothing else.

What the dashboard's cards last showed is kept in your browser, in this site's data. To disconnect completely, stop the app, delete the settings folder, clear this site's data in your browser, and revoke the tokens where you created them.

## Good to know

- Logging time lowers the task's remaining estimate in Jira, exactly as Tempo's own page does.
- Jira remembers only your latest view of a task. A task opened on Monday and again on Friday shows under **Interacted** for Friday only. Changes do not have this limit.
- Submitting timesheets for approval and team views are not included; use Tempo for those.
- Only Jira Cloud is supported, not Jira Server or Data Center.

## Develop

```sh
npm test
```

| Command | What it does |
|---|---|
| `npm start` | The real thing, port 5178 or the next free one |
| `npm run app` | Builds `Jobs.exe`, the Windows tray app |
| `npm run fake` | Sample data, port 5179 |
| `npm run fake:setup` | Sample data, starting at the setup screen |
| `npm test` | Tests, against the fake services only |

Set `PORT` to use exactly that port. After changing files in `public/`, refresh the page; after changing anything else, restart the app.

See [docs/how-it-works.md](docs/how-it-works.md) for the design, the rules the page follows, and the Tempo, Jira and GitHub details behind it.

## License

[MIT](LICENSE).

[Inter](https://github.com/rsms/inter) is included under the SIL Open Font License; its licence text is in `public/fonts`.

This project is not affiliated with or endorsed by Tempo Software or Atlassian. Jira is a trademark of Atlassian.
