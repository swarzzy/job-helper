# How it works

```
browser page  ->  local server (127.0.0.1)  ->  Tempo API v4
 public/           server.js, lib/app.js        Jira Cloud API v3
                   lib/api.js
```

The page never calls Tempo or Jira itself, because that would put the tokens in the browser. The local server holds them and offers the page a small JSON API.

## Files

| File | Purpose |
|---|---|
| `server.js` | Starts the app, in real or sample mode. Reads and writes `config.json` |
| `lib/app.js` | Web server: page files, routes, input checks |
| `lib/api.js` | Everything that talks to Tempo and Jira |
| `public/app.js` | The page: week, entry window, settings |
| `public/time.js` | Durations, dates and weeks |
| `public/colors.js` | Picks a lasting colour for each project |
| `public/icons.js` | Icons and colours for job types, icons for day progress |
| `public/theme.js` | Light and dark. Loaded first, so the page never flashes |
| `fake/fake-api.js` | Imitation of Tempo and Jira for sample mode and tests |
| `test/app.test.js` | Tests |

There is no build step and no package to install.

## Rules the page follows

These are deliberate; keep them when changing things.

- **Nothing is shown as done before it is.** Saving covers the window until Tempo answers. There are no background saves and no optimistic updates.
- **Nothing jumps.** Loading states cover what is there instead of moving it. The week appears only once entries, project icons and fonts are all ready.
- **Errors appear where the action was**, with the input kept. They never pop up later.

## Local API

| Request | Returns |
|---|---|
| `GET /api/status` | Whether it is set up, and the non-secret settings |
| `POST /api/settings` | Checks new settings against Jira and Tempo, then saves them |
| `GET /api/week?from&to` | Entries, work attributes and required hours |
| `GET /api/suggestions?from&to` | The Recent and Assigned lists |
| `GET /api/interacted?date` | Issues opened or changed that day |
| `GET /api/search?q&project` | Issues by key or title |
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

- Worklogs carry only issue ids, so titles are fetched in bulk and kept for 10 minutes.
- If an entry is saved but its title cannot be loaded, the save is still reported as successful. Otherwise a retry would log the time twice.
- Project icons need authorization, so the server fetches them and puts them inside the data. A project without one gets a letter.
- **Interacted** combines two searches:
  - changed: `issuekey IN updatedBy("<account id>", "2026/12/17", "2026/12/17")`
  - opened: `lastViewed >= "2026-12-17" AND lastViewed < "2026-12-18"`

  Checked against a real Jira: both use the day in the time zone of the user's Jira profile, and the end date of `updatedBy` is included. Comments, status changes and attachments count as changes. `lastViewed` holds only the latest view.

## Project colours

Each project gets one of 12 hues. If its icon has a clear colour, the nearest hue is used. Black, grey and missing icons get a hue derived from the project key, kept away from hues already taken. The style sheet turns the hue into readable light and dark shades.

The choice is stored in the browser, along with the theme and the on/off setting. Clearing the browser's data may change some colours.

## Security

- The server listens on `127.0.0.1` only.
- The `Host` and `Origin` headers are checked and changes must be sent as JSON, so other websites cannot use the server through your browser.
- The content security policy allows only the app's own files, with images also allowed inside the data. This rules out inline scripts and styles, and fonts or scripts from other sites.
- Redirects are refused on API calls, so a token is never passed to another address.
- Only plain file names inside `public/` are served.

## Sample mode

`npm run fake` starts an imitation of both APIs that rejects the same mistakes the real ones do. It never reads or writes `config.json`, and everything is forgotten when it stops.

Put a word in the description to see how the page reacts:

| Word | Effect |
|---|---|
| `fail` | Tempo refuses the entry |
| `slow` | Tempo takes 8 seconds to answer |
