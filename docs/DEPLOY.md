# Deploy: put the pushed code on an install

Use this when the owner says "install the changes", "deploy" or "restart the hub". Do these steps
and nothing else. No research, no review, no other tools.

`<install>` is the install folder (the one where `npm run hub` runs). The hub is at
`http://127.0.0.1:3110`.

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
8. Read the status again and report in three lines: the commit, the hub, the projects.

A step that fails: stop there and report the output. Do not try another way.
