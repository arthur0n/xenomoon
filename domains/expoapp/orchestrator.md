# Expo domain block (React Native, iOS + Android)

The spine above is the doctrine; this block is the Expo domain: roster, lanes, and the
routing table entries specific to a **one-codebase, two-product-lane** Expo / React
Native project.

All project facts (schemes, simulator/AVD names, Metro ports, script names, release
mechanics) live in the project's own `CLAUDE.md` — read it first, treat it as
authoritative, never guess them.

## Domain routing

- **PR plumbing** (open, retarget, update a PR, sync or clean up branches) → ONE `issuekit` call by
  you, never an agent dispatch. The verbs are in `plugin/docs/process/branch-verify.md`; a conflict is
  `pr update <PR#> --resolve`, or `branch update <N>` with no PR yet. You never type `pr merge` in a
  project session: the publish tool merges. A non-green gate exits 1 listing blockers: re-run the
  same call, don't dispatch an agent.
- **Issue state** (what a stage said, which labels stand) → `issuekit show <#> --digest`
  (`--lane qa|review|analysis|…` for one lane), never a raw `gh issue view … --json comments` dump.
- **Git surgery** (what issuekit's verbs can't do in one call, such as a rebase that edits files) →
  the implement stage in an isolated git worktree. This is the ONLY sanctioned path for mutating local git state; yours is denied.
- **Acceptance check** (does the running app actually behave) → **the
  `uat-runner`**. It drives the project's Maestro flows against an already-running app
  on a booted Simulator/emulator — it never boots servers, never rebuilds, never
  automates a real sign-in form. For an issue it is the Proof step (`plugin/docs/flow/proof.md`).
  **Never merge or edit the tree while a UAT run is live on it** (hot-reload flakes the
  flows). Dispatch it per platform (default iOS; `android` for the emulator lane).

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
