# Jobs

A small, fast local page for logging work time to [Tempo](https://www.tempo.io/) in Jira Cloud. It replaces the everyday part of Tempo's own page: see your week, then add, edit, move or delete time entries.

It runs on your computer, uses your own API tokens, and has no dependencies beyond Node.js.

## Start

You need [Node.js](https://nodejs.org/) 22 or newer.

```powershell
npm start
```

Open http://localhost:5178. If that port is busy, it takes the next free one up to 5188 and prints the address. The first time, it asks for:

| Field | Where to find it |
|---|---|
| Jira address | `your-company.atlassian.net` |
| Jira email | The email you sign in to Jira with |
| Jira API token | [id.atlassian.com](https://id.atlassian.com/manage-profile/security/api-tokens), under **Security > API tokens**. Choose **Create API token**, not the one with scopes |
| Tempo API token | In Jira, open **Tempo > Settings > API integration**. It needs to view and manage worklogs, and view work attributes and schedules |
| Tempo region | Leave on **Automatic** unless your Tempo data is kept in Europe or the Americas |

Both tokens are checked before they are saved.

To try it without tokens, run it on made-up data at http://localhost:5179:

```powershell
npm run fake
```

**As a tray app on Windows**

```powershell
npm run app
```

This builds `Jobs.exe` next to `server.js`, with the C# compiler that comes with Windows. Double-click it: the server starts without a window, the page opens, and a clock icon appears in the tray. Click the icon to open the page. Right-click it to **Restart server**, turn on **Start with Windows**, or **Quit**, which stops the server. If 5178 is busy, for example because `npm start` is running too, it takes the next free port, and the icon opens that one. Theme, colours and filters are kept per address, so they start fresh there. If the server stops by itself, a notification says why.

Keep `Jobs.exe` in this folder. After changing the app's code, choose **Restart server**; after changing `tray/`, quit and run `npm run app` again.

## Use

**The week**
- Each day shows the time logged and the time required. Green means the day is full, orange is today and pink is the weekend. Saturday and Sunday are narrow until you log time on them.
- Click an entry to edit, duplicate or delete it. Choosing another work item moves the entry there.
- Drag an entry to another day to move it. For a day in another week, click the entry and change its date.
- Task keys are coloured by project. You can turn this off in **Settings**, the gear button.

**The dashboard**

Click **Dashboard** to see a whole day on one page. It opens on today; use the arrows or the calendar button for another day.
- **Jira tasks**: what you opened or changed, with the time already logged and a **+ Log** button.
- **Notifications**: what others did that day: mentions, comments, assignments and status changes. Today includes yesterday. It is close to Jira's bell, but not the same list.
- **GitHub** and **Calendar**: optional. See [Connect GitHub and Google Calendar](#connect-github-and-google-calendar). A GitHub item also shows the time already logged to its task that day. The GitHub card has two tabs: **Activity**, for pull requests and issues, and **Commits**, for every commit of yours that day on any branch. **+ Log** on a commit chooses the "Coding" job type. Commits count as yours when GitHub links their email to your account, or when their email is in **Other commit emails** in Settings.
- The time entries of that day, as in the week.

**+ Log** opens the entry window with what is known already filled in:
- The task, if a pull request or event names one, such as `ABC-123`. For an event this can also be in the description, if it names only one task.
- The job type for pull requests: **Coding** for your own, **Validation** for those you reviewed.
- The length and title of an event.

The circle on a Jira task shows who it is assigned to.

A day you have opened before shows its last known cards at once and renews them in the background. "Fetching…" at the top of a card means that fresh data is still on its way.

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
| GitHub | A personal access token | [github.com/settings/personal-access-tokens](https://github.com/settings/personal-access-tokens). Give it read-only access to pull requests, issues and contents of your work repositories. Your company may have to approve it |
| Google Calendar | The secret address in iCal format | In Google Calendar on the web, the settings of your calendar, under **Integrate calendar**. If it is missing, your company has turned it off |

Google may take a while to show changed events at this address.

## Your tokens

Settings are kept in `%APPDATA%\jobs-tool`, in two files:
- `settings.json`: the Jira address, email and Tempo region. Nothing secret.
- `keys.dat`: the tokens and the calendar address, which lets anyone who has it read your calendar. It is encrypted with Windows' DPAPI, so only your Windows account on this computer can read it. A copy, a backup or a synced folder shows nothing. Programs running under your account can still read it, as they can read your browser's sign-ins.

If the keys cannot be read, for example after moving to another computer, the app asks for them again. On Linux and macOS the folder is `~/.config/jobs-tool`, and the keys are plain JSON in `keys.json`, readable only by you.

Each key is sent only to the service it belongs to, and never back to the page. The server accepts connections only from this computer.

Titles of tasks you have seen are kept in `cache.json` in the same folder, so weeks open faster. It holds no tokens and is safe to delete. What the dashboard's cards last showed is kept in your browser, in this site's data.

To disconnect, stop the app, delete the `%APPDATA%\jobs-tool` folder, clear this site's data in your browser, and revoke the tokens where you created them. The calendar address can be reset in Google Calendar.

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
| `npm start` | The real thing, port 5178 or the next free one |
| `npm run app` | Builds `Jobs.exe`, the Windows tray app |
| `npm run fake` | Sample data, port 5179 |
| `npm run fake:setup` | Sample data, starting at the setup screen |
| `npm test` | Tests, against the fake API only |

Set `PORT` to use exactly that port. After changing files in `public/`, refresh the page; after changing anything else, restart the app.

See [docs/how-it-works.md](docs/how-it-works.md) for the design and the Tempo and Jira details behind it.

## Fonts

[Inter](https://github.com/rsms/inter) is included under the SIL Open Font License. The licence text is in `public/fonts`.
