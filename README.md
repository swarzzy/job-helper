# Jobs

A small, fast local page for logging work time to [Tempo](https://www.tempo.io/) in Jira Cloud. It replaces the everyday part of Tempo's own page: see your week, then add, edit, move or delete time entries.

It runs on your computer, uses your own API tokens, and has no dependencies beyond Node.js.

## Start

You need [Node.js](https://nodejs.org/) 22 or newer.

```powershell
npm start
```

Open http://localhost:5178. The first time, it asks for:

| Field | Where to find it |
|---|---|
| Jira address | `your-company.atlassian.net` |
| Jira email | The email you sign in to Jira with |
| Jira API token | [id.atlassian.com](https://id.atlassian.com/manage-profile/security/api-tokens), under **Security > API tokens** |
| Tempo API token | In Jira, open **Tempo > Settings > API integration**. It needs to view and manage worklogs, and view work attributes and schedules |
| Tempo region | Leave on **Automatic** unless your Tempo data is kept in Europe or the Americas |

Both tokens are checked before they are saved.

To try it without tokens, run it on made-up data at http://localhost:5179:

```powershell
npm run fake
```

## Use

**The week**
- Each day shows the time logged and the time required. Green means the day is full, orange is today and pink is the weekend.
- Click an entry to edit, duplicate or delete it. Choosing another work item moves the entry there.
- Drag an entry to another day to move it. For a day in another week, click the entry and change its date.
- Task keys are coloured by project. You can turn this off in **Settings**.

**Logging time**
- Time spent can be written as `1h 30m`, `45m` or `1.5h`.
- The start time is set for you: it follows the last entry of that day.
- Find the work item by key or title, or pick one from a list:
  - **Recent**: what you logged time on in the last three weeks.
  - **Interacted**: what you opened or changed in Jira on the date of the entry.
  - **Assigned**: open work items assigned to you.
- The project filter narrows all three lists and the search. A full key is always found, whatever the filter.

**Keyboard**

| Key | Action |
|---|---|
| `N` | Log time for today |
| `←` `→` | Previous or next week |
| `R` | Reload |
| `↑` `↓` | Move through the list of work items |
| `Ctrl+Enter` | Save |
| `Esc` | Close the window |

## Your tokens

They are stored **as plain text** in `config.json` in this folder. That file is ignored by git; do not share it. The tokens are sent only to Jira and Tempo, and never back to the page. The server accepts connections only from this computer.

Titles of tasks you have seen are kept in `cache.json`, so weeks open faster. It is ignored by git too, holds no tokens, and is safe to delete.

To disconnect, stop the app, delete `config.json` and `cache.json`, and revoke both tokens where you created them.

## Good to know

- Logging time lowers the task's remaining estimate in Jira, exactly as Tempo's own page does.
- Jira remembers only your latest view of a task. A task opened on Monday and again on Friday shows under **Interacted** for Friday only. Changes do not have this limit.
- Submitting timesheets for approval and team views are not included; use Tempo for those.

## Develop

```powershell
npm test
```

| Command | What it does |
|---|---|
| `npm start` | The real thing, port 5178 |
| `npm run fake` | Sample data, port 5179 |
| `npm run fake:setup` | Sample data, starting at the setup screen |
| `npm test` | Tests, against the fake API only |

Set `PORT` to use another port. After changing files in `public/`, refresh the page; after changing anything else, restart the app.

See [docs/how-it-works.md](docs/how-it-works.md) for the design and the Tempo and Jira details behind it.

## Fonts

[Inter](https://github.com/rsms/inter) and [Geist Mono](https://github.com/vercel/geist-font) are included under the SIL Open Font License. The licence texts are in `public/fonts`.
