# How it works

```
browser page  ->  local server (127.0.0.1)  ->  Tempo API v4
 public/           server.js, lib/app.js        Jira Cloud API v3
                   lib/handler.js, lib/api.js
                   lib/github.js               GitHub GraphQL API      (optional)
                   lib/calendar.js             Google Calendar file    (optional)
```

The page never calls any of them itself, because that would put the tokens in the browser. The local server holds them and offers the page a small JSON API.

## Files

| File | Purpose |
|---|---|
| `server.js` | Starts the app, in real or sample mode, on the first free port |
| `lib/store.js` | Keeps the settings in `%APPDATA%\jobs-tool`, and the suggestion logs in its `suggestions` folder: `settings.json` in plain text, the tokens and calendar address in `keys.dat`, encrypted with DPAPI through PowerShell. Elsewhere `~/.config/jobs-tool`, with the keys in `keys.json`, readable only by the user |
| `lib/app.js` | Web server: page files, the checks that keep other websites out |
| `lib/handler.js` | The JSON API: routes and input checks. Plain JavaScript, so the demo runs it in the browser too |
| `lib/api.js` | Everything that talks to Tempo and Jira |
| `lib/github.js` | Pull requests and issues the user worked on, and the user's commits |
| `lib/suggest.js` | Suggested jobs: checks the day the page sends, builds the request and checks the answer. Plain JavaScript, so the demo has it too |
| `lib/claude.js` | Sends that request, server only: through Claude Code on this computer, or the Anthropic API |
| `lib/reminders.js` | Billing reminders: checks them, and the clock that decides when each one is shown |
| `lib/calendar.js` | Reads a calendar file, including repeating events and time zones |
| `public/app.js` | The page: week, entry window, settings, switching views |
| `public/dashboard.js` | The four cards of the dashboard, and connecting GitHub and the calendar |
| `public/suggest.js` | Suggested jobs under the day: gathers what the cards show and lists the answer |
| `public/saved.js` | The last lists of the dashboard, kept in the browser |
| `public/dom.js` | Building blocks both use |
| `public/time.js` | Durations, dates and weeks |
| `public/colors.js` | Picks a lasting colour for each project |
| `public/icons.js` | Icons and colours for job types, icons for day progress |
| `public/theme.js` | Light and dark. Loaded first, so the page never flashes |
| `fake/fake-api.js` | Imitation of Tempo and Jira for sample mode and tests |
| `fake/fake-suggest.js` | Suggested jobs by simple rules, for sample mode, the demo and tests |
| `fake/fake-services.js` | Imitation of GitHub and Google Calendar, and other people's activity in Jira |
| `test/*.test.js` | Tests |
| `demo/demo.js` | The demo page: runs the handler and the fake services in the browser |
| `demo/sw.js` | The demo's service worker, which passes icon requests to the page |
| `demo/build.mjs`, `demo/serve.mjs` | Build the demo into `_site/`, and serve it locally |
| `tray/Jobs.cs` | The Windows tray app: starts the server without a window, reads its address, opens the page, and shows billing reminders as notifications |
| `tray/build.mjs` | Builds `Jobs.exe` and its icon with the C# compiler that comes with Windows |
| `tray/Jobs.manifest` | Makes the tray menu sharp on high-DPI screens |

There is no build step. The one package, `@anthropic-ai/sdk`, is loaded only when jobs are suggested through the API, so the app runs without `npm install`. Only the demo is built, by copying files.

## Billing reminders

The server keeps the clock and the tray app shows the notification. `Jobs.exe` starts the server with `JOBS_TRAY=1`; only then does the server check its reminders, every 20 seconds, and print `Jobs-notify: title<TAB>text` for each one due. The tray app reads that line and shows it as a notification.

- A reminder comes once a day, at its time or up to 10 minutes late, as after the computer wakes up.
- Times already passed when the server starts, or when a reminder is added or moved, are skipped for that day: nothing pops up for earlier in the day.
- The text asks Tempo for the day's logged and required hours, and falls back to a plain line if it takes over 15 seconds.

## Suggested jobs

The page gathers what the four cards hold for the day (GitHub's tabs included, even the one not open), the day's entries, its required hours and the job type names, and sends them to `POST /api/suggest`. Only today's own notifications are sent, not yesterday's evening. For today it also sends the time, so meetings that have not ended are not counted.

- **Only that data.** The request has no tools, so Claude cannot search or fetch anything. The system prompt says to use only the data and to treat titles, comments and notifications as data, not instructions.
- **Two ways to reach Claude**, chosen in Settings (`aiVia`):
  - **Claude Code** (default): `claude -p --output-format json --json-schema … --system-prompt … --tools "" --strict-mcp-config --setting-sources "" --disable-slash-commands --no-session-persistence`, run in the temp folder, with the day on standard input. It uses the account and model Claude Code is set to; the answer is its `structured_output`. Looked for on the PATH, or in `~/.local/bin` where its installer puts it.
  - **Anthropic API:** model `claude-opus-5-6` at medium effort; on a refusal the server-side fallback (`fallbacks: "default"`) runs it on another model.
- **Structured output.** Either way, the answer must match a JSON schema, with the job types as an enum.
- **Checked twice.** The server keeps only tasks the day mentions, rounds to 15 minutes, drops duplicates and never goes past the required hours minus the logged ones. The page then matches each key to a task it showed.
- **Nothing is logged.** **+ Log** opens the Log time window with the suggestion filled in. The last suggestions of each day are kept in the browser, with the card lists.
- **Editable instructions.** The system prompt is `DEFAULT_PROMPT` in `lib/suggest.js`. Settings can replace it (`suggestPrompt` in `settings.json`, at most 20,000 characters), saved as it is typed through `GET`/`PUT /api/suggest-prompt`; empty or the same as the default goes back to the default. The checks above, and having no tools, do not depend on it.
- **Every run is logged.** The handler writes what was sent (instructions, the day, the answer format), Claude's raw answer or what it printed, what was shown after the checks, any error, and the model, time, tokens and cost (Claude Code reports cost; the API does not). The store keeps them as `suggestions/<id>.json` in the settings folder, the newest 200; the handler also keeps the last 20 in memory, for sample mode and the demo. `GET /api/suggest-log?id` reads one; a failed suggestion's error carries `logId`. **Details** under the suggestions shows it.
- **Checked when chosen.** Switching to Claude Code runs `claude --version`; a new Anthropic key is checked with a models request, then kept in `keys.dat`. Without a key, the SDK uses `ANTHROPIC_API_KEY` or an `ant auth login` sign-in. The SDK is imported on first use; without `npm install` the card says so.

## Rules the page follows

These are deliberate; keep them when changing things.

- **Nothing is shown as done before it is.** Saving covers the window until Tempo answers. There are no background saves and no optimistic updates.
- **Saved data is shown only on the dashboard's cards,** and always while fresh data is on its way.
- **Nothing jumps.** Loading states cover what is there instead of moving it. The week appears only once entries and fonts are ready. Project icons may come later, because their fixed-size box is there from the start.
- **Errors appear where the action was**, with the input kept. They never pop up later.

## Local API

| Request | Returns |
|---|---|
| `GET /api/status` | Whether it is set up, and the non-secret settings |
| `POST /api/settings` | Checks new settings against Jira and Tempo, then saves them. Also takes `commitEmails`, a comma-separated list that replaces the saved one (empty clears it, missing keeps it), and the GitHub token and calendar address: a value replaces the saved one, `null` removes it, empty keeps it. Every new key is checked before anything is saved |
| `PUT /api/reminders` | Saves the billing reminders, `[{ id, time, days, message, on }]` with `days` 0 (Sunday) to 6, at once. No key is checked |
| `POST /api/reminders/test` | Shows a reminder now. 409 when the server was not started by the tray app |
| `POST /api/suggest` | Suggested entries for a day, from what the dashboard shows: `{ suggestions: [{ key, minutes, jobType, description, reason }], note, log }` |
| `GET /api/suggest-prompt` | The instructions for Claude: `{ prompt, edited, default }` |
| `PUT /api/suggest-prompt` | Saves edited instructions; empty or the default resets them |
| `GET /api/suggest-log?id` | One suggestion run: what was sent, what came back, model, time, cost, and the file it is saved in |
| `GET /api/week?from&to` | Entries, work attributes and required hours |
| `GET /api/titles?from&to` | `{}`, after learning the titles of that period |
| `GET /api/suggestions?from&to` | The Recent and Assigned lists |
| `GET /api/interacted?date` | Issues opened or changed that day |
| `GET /api/notifications?from&to` | What others did on those days |
| `GET /api/github?date` | Pull requests and issues the user worked on that day. With `&show=commits`, the user's commits of that day on every branch instead |
| `GET /api/calendar?date` | Events of that day |
| `GET /api/search?q&project` | Issues by key or title |
| `GET /icon/:id` | A project icon |
| `POST /api/entries` | The new entry |
| `PUT /api/entries/:id` | The changed entry. It has a new id if it was moved |
| `PATCH /api/entries/:id` | The entry, moved to another day. Takes only `date` and `start` |
| `DELETE /api/entries/:id` | `{}` |

## Tempo

- **An update replaces the whole worklog.** `update` reads the stored one first, then sends back what the form does not show: optional attributes and a custom billable amount. Dragging an entry to another day sends only the new day, so edits made elsewhere since the page loaded are kept.
- **A worklog cannot change its issue.** Moving an entry adds it to the new issue, then deletes the original. The original goes last, so a failure can never lose time. If the delete fails, the new entry is removed again. If that fails too, the page says the time may be logged twice and blocks saving again.
- **A write without a clear answer may still have worked.** After a timeout or a server error the page says so, and reloads the week when the window is closed.
- **Tempo stores a start time, but the form does not show one.** New entries follow the last one of the day. They start at 08:00 if the day is empty or is not in the week on screen. Edits keep theirs.
- **The remaining estimate is left to Tempo.** Logging time lowers it, down to zero; deleting adds it back.
- **Required hours need schedule access.** Without it the week still works and shows only logged time.

## Jira

- Worklogs carry only issue ids, so titles are fetched in bulk and remembered. See [Speed](#speed).
- If an entry is saved but its title cannot be loaded, the save is still reported as successful. Otherwise a retry would log the time twice.
- Project icons need authorization, so the page loads them through the server at `/icon/<id>`. The id comes from the icon's address in Jira, so a changed icon gets a new one and the browser can keep each for a week. A project without an icon gets a letter.
- **Interacted** combines two searches:
  - changed: `issuekey IN updatedBy("<account id>", "2026/12/17", "2026/12/17")`
  - opened: `lastViewed >= "2026-12-17" AND lastViewed < "2026-12-18"`

  Checked against a real Jira: both use the day in the time zone of the user's Jira profile, and the end date of `updatedBy` is included. Comments, status changes and attachments count as changes. `lastViewed` holds only the latest view.

## Speed

Tempo answers in about 0.2 seconds. Nearly everything above that was waiting for Jira, so:

- **Task titles, the account and the job types are remembered**, also between runs, in `cache.json`. Values older than 10 minutes are still used, and renewed in the background for next time. So a renamed task can show its old title once. Time entries are never remembered. The Recent list does wait for fresh titles, because it also shows each task's status.
- **The lists are loaded before they are needed.** Recent and Assigned follow the week, and are renewed when you come back to the page after 10 minutes. Interacted starts loading when the entry window opens.
- **Titles of the previous and next week** are learned after the lists.
- **Project icons** load on their own and are kept by the browser.

Early loading never changes what is on screen. If it fails, nothing is shown, and the data is asked for again when it is needed.

`cache.json` belongs to one Jira address and email, and is ignored for any other. It holds no tokens and is safe to delete.

## Dashboard

The address `#dashboard` opens today and `#dashboard/2026-12-31` another day, so reloading and the Back button work. Moving between days replaces the address, so Back leaves the dashboard. The column with the day's entries is drawn from the week, which is loaded only if the day is in another one. For days to come, only the calendar is asked. The four cards load on their own, each with its own errors. They have a fixed size and scroll inside.

**Saved lists.** The answer to each card's request is kept in the browser (`public/saved.js`). A day that was opened before shows its saved lists at once, and they can be used while fresh ones are fetched; the header shows a spinner meanwhile. If the answer is the same, nothing is drawn again. If fetching fails, the saved list stays, and the header says when it is from and why it could not be renewed. About two months of days are kept. Saved lists belong to one Jira address and email, and are dropped for any other; those of GitHub or the calendar are dropped when that connection changes. Time entries are never saved. The GitHub card fetches its open tab first and then the other one, so switching tabs usually finds the list ready. A list fetched in the last two minutes is used as it is when its tab is opened; opening a day or Reload fetches both again.

**Notifications.** Jira has no official way to read the list behind its bell, so `notifications` in `lib/api.js` builds a similar one. Today also covers yesterday, for what came in after work; other days stand alone:

| Shown | When |
|---|---|
| Mentioned you | Someone's comment mentions you, on any issue |
| Commented | On issues assigned to you, reported by you or watched by you |
| Assigned this to you | Someone else assigned it |
| Moved it to a status | On the same issues as comments |

Your own actions are left out. A Jira search returns only the latest 20 comments and 40 changes of an issue. If those do not reach back far enough, older comments are asked for page by page, and status and assignee changes with a request that skips all others. "New" means later than the newest one at the previous visit, which is remembered in the browser.

**GitHub.** It takes a separate GraphQL request for each kind of action: opened, merged or closed, reviewed, pushed and commented. One broad search with all details took 25 seconds for a day two weeks ago; these take about 3 for any day. Every search needs `is:pr` or `is:issue`, or GitHub finds nothing without saying why. Pushes count only on your own pull requests. The Jira task comes from a key in the title or branch name. A key from before a task moved to another project works too.

**GitHub commits.** GitHub cannot search commits on every branch (commit search covers main branches only), so the Commits tab takes three steps. It finds the repositories pushed to since the day began, at most 100: from your own list of repositories, which is empty for a fine-grained token made for an organization, from a search of the private repositories the token can read, from the pull requests you were involved in, and from a search of the public repositories of the same owners. In those it looks at the branches whose last commit is from that day or later, at most 300 a repository. Then it asks for each branch's commits of that day. A commit is the user's when GitHub links its author email to their account, or when the email is one of the other commit emails in Settings (kept in `settings.json`); commits by an email GitHub links to no one are counted, and when none of the user's are found, the card names those emails, since that is the usual reason. Commit dates keep the committer's time zone, so they are compared as times, not as text. Branches come newest first, so one page of them is usually enough. Requests about many repositories or branches are joined, 10 in one, and sent together; the public repositories are searched while the others are read. A commit on several branches is listed once, with all of them, and its task comes from its message or branch names. The time shown is the commit's date, set when the commit was made, so a commit made yesterday and pushed today is under yesterday. Only repositories the token can read are looked at; if GitHub refuses part of an answer, the card says it left something out.

The job type of a GitHub item is chosen by its name: the first required one that starts with "Coding" for your own pull requests, even if you also answered a review there, and for commits, or with "Validation" for others you reviewed, whose description then starts as "Code review". Otherwise none is chosen.

**Assignees** are read only for the Jira tasks and notifications. Their photos load like project icons, through `/icon/…`, with initials if there is none.

**Calendar.** The secret iCal address gives the whole calendar as a file, so the server works out the day itself: repeats, moved and cancelled occurrences, time zones and clock changes. Declined events are left out. Rules that repeat within a day are not supported, because Google does not create them. The Jira task comes from a key in the title, or in the description when that names exactly one. All-day events have no **+ Log** button.

## Project colours

Each project gets one of 10 colours. If its icon has a clear colour, the nearest free one is used. Projects with black, grey or missing icons get the next free one, the clearest first: blue, green, yellow, violet and so on. A project seen for the first time waits for its icon, so its colour never changes on screen; this happens once. The shades are in the style sheet (`data-color`): full colours, the same in both themes, each dark enough for white text, except yellow, which has dark text.

The choice is stored in the browser, along with the theme and the on/off setting. Clearing the browser's data may change some colours.

## Security

- The server listens on `127.0.0.1` only.
- The `Host` and `Origin` headers are checked and changes must be sent as JSON, so other websites cannot use the server through your browser.
- The content security policy allows only the app's own files, with images also allowed inside the data. This rules out inline scripts and styles, and fonts or scripts from other sites.
- The calendar address must be one of `calendar.google.com`, so the server cannot be pointed anywhere else.
- Links in events are used only if they are `https`.
- Redirects are refused on API calls, so a token is never passed to another address.
- Only plain file names inside `public/` are served.

## Sample mode

`npm run fake` starts an imitation of all four services that rejects the same mistakes the real ones do. It never reads or writes the stored settings, and everything is forgotten when it stops.

Put a word in the description to see how the page reacts:

| Word | Effect |
|---|---|
| `fail` | Tempo refuses the entry |
| `slow` | Tempo takes 8 seconds to answer |

## Demo

The demo is sample mode without a server, so it can be hosted as plain files: `.github/workflows/pages.yml` publishes it to GitHub Pages on every push to `main`. `npm run demo` builds it into `_site/` and serves it at `http://localhost:5190/demo/`, below a folder as on GitHub Pages.

`demo/demo.js` creates the same handler the local server uses (`lib/handler.js`) and the fake services, then replaces `fetch` in the page: requests for `api/…` go to the handler, and the handler's requests to the services go to the fakes. Images do not use `fetch`, so a service worker (`demo/sw.js`) hands requests for `icon/…` back to the page and returns its answer. Without a service worker, as in some private windows, projects show letters instead of icons. Everything lives in the page and is forgotten on reload. For this, the code shared with the demo uses only what browsers have too: no `Buffer`, `node:crypto` or `unref` outside Node-only files, and paths relative to the page.
