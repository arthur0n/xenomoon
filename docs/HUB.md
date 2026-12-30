# The hub

The hub is one page that starts, stops and watches every project of an install. This file is the reference for what the page does, its routes and how it is built. The start command is in the [README](../README.md) and the install steps are in [INSTALL.md](INSTALL.md).

```bash
npm run hub              # http://127.0.0.1:3110 (XENOMOON_HUB_PORT); serves the hub page there
```

## The build

`npm run hub` builds `ui/app/` (the hub page and the project page) when it is missing or its inputs changed. A failed build stops the hub with the error.
A project server serves the built project page from `ui/app/dist/` at `/`. The build starts once the server listens; `/` answers 503 while the build runs, and after a failed build only when no earlier built page exists; else the last built page is served. `/app` and `/app/` redirect to `/`.

## The page

The page lists every project with its state: needs you, working, idle, off. Other states show as they are: held, unbound, unknown, and "on, update this install" for a project whose install is not updated.
Projects that need you come first, with the text of what they wait for.
The list follows `GET /api/hub/stream`; there is no reload.
Each project has start and stop. A project that is on shows its own address, `http://127.0.0.1:<port>/`, as text. Next to the address is an Open button. It asks the browser for the tab with the name of that project and port. A tab the hub opened before has that name: it is not reloaded, and the hub asks the browser to bring it to the front. When the browser finds none, a new tab opens at the address and shows a new session of the project.
The hub page shows no project page inside itself and talks only to the hub.
`xenomoon hub` prints what the hub page shows, in text: the groups, each project with its state and address, and what it waits for.
Adding a project stays a command: `npm run install-project -- <dir>`.

## Notifications

While the hub runs on a Mac, the Mac shows a notification with the project's name and its question when a project starts to wait for you. When more than 20 are waiting to be shown at once, the oldest of them are dropped.
Start the hub with `XENOMOON_HUB_NOTIFY=0` to turn the notifications off.

## The weekly Mac check

While the hub runs on a Mac, it checks the Mac once a week with `claude doctor`, `claude -p /skill-doctor` and `claude -p /doctor`, in an empty temp folder; they change nothing (`/doctor` gets reading tools only and may read only `CLAUDE.md`, skills, agents, commands and plugins in `~/.claude`; it uses your Claude plan, at most 2 USD a run). The hub page shows the last check's date and how many points are new, with a link to the full report. A Mac message comes only for new points of `claude doctor` and `/skill-doctor` (a new settings warning, a skill that costs context and was never used) or for a failed check; a point is not told again once its message was shown. What `/doctor` finds is only in the report: it is not counted and sends no message. The state and the report stay in `~/.xenomoon/mac-check`. A failed try is tried again after 6 hours; after a second one the check counts as failed and waits a week. Start the hub with `XENOMOON_HUB_MAC_CHECK=0` to turn the check off.

## Routes

The hub keeps one connection to the status stream of every running project. Its routes:

- `GET /api/hub/status` — the rows (every project with its state).
- `GET /api/hub/stream` — the same rows as server-sent events: one at connect, one on each change.
- `GET /api/hub/ping` — answers `{ "hub": true, "pid": … }`; a starting hub uses it to see that a hub already runs on the port.
- `GET /api/hub/mac-check` — the last Mac check's report as plain text, or 404 when there is none.
- `GET /` and the page's files — the built page from `ui/app/dist/`.
- `POST /api/hub/rows/<id>/start` and `/stop` — start or stop one project.

Every GET route (the page too) and the start and stop routes need the hub's own Host, and an Origin that is absent or the hub's own; otherwise 403.
A method other than GET or POST is answered 405.
A row carries `watch: "no-stream"` when the project's status stream route answers 404, which is the case for an install that is not updated yet.
