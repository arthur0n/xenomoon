# Deploy: put the pushed code on an install

Use this when the owner says "install the changes", "deploy" or "restart the hub". Do these steps
and nothing else. No research, no review, no other tools.

`<install>` is the install folder (the one where `npm run hub` runs). The hub is at
`http://127.0.0.1:3110`.

Run the install from a terminal outside the hub, never from a project session: `idle` refuses there
(a session that runs the install waits for itself, and the install stops its own project).

0. Go idle: `cd <install> && node ui/server/cli/xenomoon.js idle`. It waits, with no time limit,
   until every project that is on is paused with nothing running, and ends with
   `all idle, safe to install` (exit 0). Exit 2 or `unknown verb` = STOP: report BLOCKED to the
   owner with the output. Do not go on, do not drain another way.
   When the line says a project is `waiting for your answer on a card`, tell the owner which
   project; the owner answers the card in that project, and idle goes on by itself.
   The first install of the change that adds `idle` answers `unknown verb`: the owner drains by
   hand (types pause in each project, waits until it shows idle), then says go on.
1. Note which projects are on: `curl -s http://127.0.0.1:3110/api/hub/status` (keep the `id` of
   every row that is not `off`).
2. Stop each of them: `curl -s -X POST http://127.0.0.1:3110/api/hub/rows/<id>/stop`.
3. Stop the hub (the process that runs `npm run hub`).
4. Update: `cd <install> && node ui/server/cli/xenomoon.js update`. It pulls, installs the
   dependencies and runs the install outputs (`ui/server/cli/install-capabilities.js`), which also
   migrates a copy installed the old way once. It must end with exit 0.
5. Check: `git -C <install> log --oneline -1` shows the commit that was pushed.
6. Start the hub: `cd <install> && npm run hub`. Wait for `hub listening`.
7. Start each project from step 1: `curl -s -X POST http://127.0.0.1:3110/api/hub/rows/<id>/start`.
8. Continue: `cd <install> && node ui/server/cli/xenomoon.js continue`. It waits until the
   projects of step 0 are on again, then continues each one; it must end with `continued:`, or with
   `no project to continue.` when no project was on at step 0 (exit 0).
   Each project resumes, with no browser attached, the sessions that were live at step 0, and each
   one gets the continue turn; open one from the hub to watch it.
   Exit 1 names the projects that did not answer ok: report them. When step 0 was drained by hand,
   it answers that there is no target list: the owner continues each project from the hub.
9. Read the status again and note the commit, the hub and the projects.
10. Update the issues the install delivered:
    `gh issue list --repo arthur0n/xenomoon --state all --label "waiting install"`. On each one, add
    a comment that says it is installed, with the date and the commit of step 5, then remove the
    label (`gh issue edit <N> --repo arthur0n/xenomoon --remove-label "waiting install"`). The list
    must be empty at the end.
11. Report in four lines: the commit, the hub, the projects, the issues updated.

A step that fails: stop there and report the output. Do not try another way.

## Rollback

`git revert` the change, push, and install it with the steps above. Then delete each project's
`<project>/.xenomoon/continue-note.json` (else the old continue turn replays on a later reinstall).
`<project>/.xenomoon/pause.json` stays: a pause ends only on continue. The reverted code has no
`continue` verb, so step 8 answers `unknown verb`: the owner types continue in each project.
