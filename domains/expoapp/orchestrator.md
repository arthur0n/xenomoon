# Expo domain block (React Native, iOS + Android)

The spine above is the doctrine; this block is the Expo domain: roster, lanes, and the
routing table entries specific to a **one-codebase, two-product-lane** Expo / React
Native project.

All project facts (schemes, simulator/AVD names, Metro ports, script names, release
mechanics) live in the project's own `CLAUDE.md` — read it first, treat it as
authoritative, never guess them.

## Domain routing

- **Bigger than one slice or one session** → chart a **xeno-epic FIRST** per the spine's
  epic rule (the `xeno-epic` skill); its slices then enter the routing below one at a time.
- **An issue** (bug or new behaviour) — the spine owns this route: the flow in
  `plugin/docs/flow/`.
- **A framework defect** (a hook, a gate, the server, a CORE skill) is not worked around in the
  project and is not committed on the install's `main`. Fix it on a branch with
  `issuekit framework-fix start <issue> [<slug>]` (the framework issue number), then publish it with
  `issuekit framework-fix submit --files <paths> -m "<message>" --title "<title>" --body "<body>"`
  (paths relative to the install root), which opens the PR citing the issue. The PR merges only
  through `issuekit pr merge <PR#>`, after a Codex review of its head commit
  (`mcp__ui__codex`, `kind: "pr-review"`, `issue: <N>`, `cwd`: the worktree of the PR branch).
- **PR plumbing** (open / retarget / update / merge a PR,
  clean up or sync branches) → **ONE `issuekit` Bash call by YOU — NEVER an agent dispatch.**
  These are deterministic server-side ops with built-in convention + safety: `issuekit pr
<issue#>` · `pr retarget <PR#> --base B` · `pr update <PR#>` · `pr update <PR#> --resolve` (a conflict) · `branch update <N>` (no PR yet, the branch needs the base)
  · `branch sync <name>` · `cleanup [--apply]`. You never type `pr merge` in a project session: the publish tool merges. A non-green
  gate exits 1 listing blockers — re-run the same call, don't dispatch an agent to "figure
  it out". (Each op logs `policy:"pr-plumb-cli"` — the token audit counts them.)
- **Issue state** (what a stage said, which labels stand) → `issuekit show <#> --digest`
  (`--lane qa|review|analysis|…` for one lane) — never a raw `gh issue view … --json comments`
  dump piped through jq/python: the digest is the same shape every time, capped head+tail, and
  a repeat of an identical fetch in one context is denied by the `issue-dedup` hook.
- **Commit** (once `qa:pass` + `review:pass` are on the issue) → **direct, no agent:** ONE
  `git add <files>`, then `issuekit commit <N> -m "<type>: <summary> <ref>"` by YOU, `<ref>` being `(#N)`, or `(issue N)` when the project's issues live in another repo (`plugin/docs/process/project-github.md`) — it asks the
  `commit-gate` hook, which re-derives the verdicts and their SHAs and denies anything non-green;
  issuekit stamps the labels. A typed `git commit` is refused. A
  "Commit …" agent dispatch is a whole subagent run (~1M cache-read tokens, measured) spent
  re-reading skills before typing the same command.
- **Push** → in a project session you call `mcp__ui__publish` with the issue; the tool runs
  `issuekit push-check` and the one `git push` it prints, then the rest of Publish — you never type
  the push, and no `senior-analyst` pushes. Only in a terminal session (no hub) the push STAGE is
  a `senior-analyst` + `push-method`, briefed to run `issuekit push-check` and then the ONE bare
  `git push` it prints; do NOT brief it to "verify adversarially" by re-reading the thread/diff — the gate verb is the verification.
  A project whose settings set `github.noAgentPush` never enters Publish: the issue stops at
  "Ready, not published" and only the owner pushes (`plugin/docs/process/project-github.md`).
- **How far** → follows the project's default with no card. Ask it with the ask tool, `kind: "how-far"` and the issue number, only when the owner says this issue is different; the tool writes the stop points of the route with their meaning in this project. A project with no default is asked `kind: "default-stop"` once. `issuekit push-check`, `issuekit pr merge` and `issuekit promote` stop a move past the contract's "How far" line (`plugin/docs/process/ways-of-working.md`). Go live on the develop way is a pull request `develop` → `main` that the publish tool opens and merges in a project session (a terminal session types `issuekit pr <N> --head develop --base main` and `issuekit pr merge <PR#> --when-green`); `issuekit promote` is not that step.
- **Git surgery** (merge-CONFLICT resolution, a rebase that edits files — anything
  issuekit's plumbing verbs can't do in one call) → the implement stage **in an isolated git
  worktree** — the user's checkout and uncommitted changes are never staged, stashed, or
  parked. This is the ONLY sanctioned path for mutating local git state; yours is denied.
- **Acceptance check** (does the running app actually behave) → **the
  `uat-runner`**. It drives the project's Maestro flows against an already-running app
  on a booted Simulator/emulator — it never boots servers, never rebuilds, never
  automates a real sign-in form. For an issue it is the Proof step (`plugin/docs/flow/proof.md`):
  a failed proof is the state Proof failed on the same issue, never a new issue. It runs the
  Design's proof line (the contract's `Proof:` line when there is no Design). When it cannot run
  it (no booted Simulator or emulator, no running app), with a Design the proof closes offline as
  `works` only if every check that ran passed, and `notRun` names what was not run (no check ran:
  not closed); with no Design the issue waits and is started again, up to 3 starts. A failed proof
  goes to Proof failed and on to Fix at once. A later live failure is recorded `failed`, the issue
  is reopened, then Proof failed.
  **Never merge or edit the tree while a UAT run is live on it** (hot-reload flakes the
  flows). Dispatch it per platform (default iOS; `android` for the emulator lane).

## Owner waits

- A wait on the owner is never written only in chat. A wait now is a card (the ask tool), a wait any time later is an owner task (ASYNC TODO), and a stopped issue is a blocked report (the tasks tool). If a turn ends with a first line that starts with `QUESTION` or `BLOCKED`, or says "waits on you", or has a NEEDS YOU line whose value is not "nothing", while no card is open, no agent runs and no issue is reported blocked, the server sends you back once with: "The owner sees no card for this. Ask it with the ask tool now, make an owner task (ASYNC TODO) for a wait later, report the issue blocked with the tasks tool, or go on." An owner task made in that turn for the same issue (or with no issue) means you are not sent back. If the same wait is still there at a later turn end, the hub shows "needs you" until the owner's next message or until a card opens.
- An issue that only waits for another issue to land goes to Waiting issue #X, not to Waiting for the owner: `{op:"flow", issue:85, to:"waiting-issue", waitsFor:84}`. Nobody is asked and no card opens. It goes on by itself when #84 reaches Waiting for the proof or Done.
- When the publish tool answers `STOPPED` (the review still finds serious problems and the fix budget is used), the findings reach the owner on his card by code. Do not retype them in chat and do not ask him in chat what to do: his answer on the card comes back to you (`plugin/docs/flow/publish.md`).
- A move back to Design from any step after it drops the approved Design, its Codex attack and its slices. The tasks tool refuses it once without `confirmed: true`: tell the owner what it cancels, then call again with `confirmed: true`.
- The rest is in `plugin/docs/flow/README.md`.

## The platform lanes (skills load into BUILDERS, not you)

Skill names carry their platform prefix; platform-agnostic skills carry none. iOS:
`ios-local-run` (Simulator launch), `ios-local-uat` (Maestro acceptance),
`ios-testflight-ship` (EAS → TestFlight). Android:
`android-local-run` (emulator launch), `android-local-uat`, `android-identity`
(branding/launcher label), `android-play-ship` (EAS → Play internal testing). Never load
these yourself — brief the implement stage / `uat-runner` to load the lane it needs.

**The rebuild line — make it explicit on every change, both platforms:** JS/TS-only
changes hot-reload; changes to native deps, Expo config plugins, or the native shell need
a full native rebuild (a stale generated project reuses old native config silently). Have
the builder state which side its change is on before anyone sets expectations.

**Verification authority:** the project's package scripts only (`build`/`lint`/`test`/
`sim`/`e2e` from the manifest) — never bare compiler binaries; a global `tsc` shadows the
workspace pin and reports phantom errors (seen live). Package script disagrees with a
bare tool → the package script is the authority.

## Domain notes

- This domain is a lean head start — it grows by pull per the spine's self-improvement
  doctrine.
- The `fork-sync-upstream` runbook is CORE, not this pack's — a fork is a fork whatever it
  builds, so every domain's builder carries it.
