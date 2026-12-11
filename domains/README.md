# Domain packs

A **domain pack** retargets this framework from one kind of work to another (React/Node web apps
today; Salesforce, etc. next) without forking the spine. A domain is **chosen per project**:
`install-project --domain <name>` writes it as the `domain` of the project's entry in
`.xenomoon.json`. Nothing is copied into `plugin/` and no descriptor is baked: a session loads the
framework's `plugin/` and `domains/<name>/plugin/` in place, and reads `domains/<name>/domain.json`
and `orchestrator.md` through `ui/server/core/project-domain.js` and `config.js`. A pack's plugin
name equals its folder name.

## Picking the domain (per project)

A domain is chosen **once per project**: `install-project --domain <name>` (`ui/server/cli/new.js`)
writes it into the project's entry in the framework copy's `.xenomoon.json`. One copy holds
projects of several domains. Without `--domain`, a later project takes the one domain the existing
projects share, and the command stops when they share none. A project whose entry names no domain
takes the copy's root `domain` (an old single-project copy keeps one); with neither, and no
`XENOMOON_DOMAIN` or project lock, the server refuses to start: there is **no silent default**.

`xenomoon update` runs `ui/server/cli/install-capabilities.js`, which migrates a copy installed the
old way once (`ui/server/cli/migrate-one-copy.js`): pack copies leave `plugin/`, locally edited ones
move to `plugin/.xenomoon/migrated/`, and the root `domain` moves onto the project entries.

Records: library search reads the framework library and the project's domain library. A write goes
only to the framework library. A domain record is changed in the framework repo under
`domains/<name>/plugin/library/`.

## What a pack declares (`domains/<name>/domain.json`)

| Field                                       | Used by                | Meaning                                                                                       |
| ------------------------------------------- | ---------------------- | --------------------------------------------------------------------------------------------- |
| `engine.name` / `engine.projectFile`        | `config.js` (`ENGINE`) | runtime name + on-disk project marker                                                         |
| `inventory.scenes` / `.scripts` / `.ignore` | `project-state.js`     | file extensions the live inventory scans, plus dirs to skip                                   |
| `plugin`                                    | `session.js`           | the domain's capability plugin (loaded alongside CORE `plugin/`, read in place)               |
| `orchestrator`                              | `config.js`            | the DOMAIN block of the session prompt (appended after the shared `ui/orchestrator-spine.md`) |
| `commands`                                  | `gen-manifest.js`      | build/verify commands written into the manifest                                               |
| `populated`                                 | `doctor.js`            | ships capabilities (hard checks) vs. learns the project                                       |
| `materializeIntoProject`                    | `materialize.js`       | write framework files into the project tree (default false)                                   |

A pack may also ship `templates/CLAUDE.md` — a project-facts template `npm run install-project` seeds into a
freshly-bound project (falling back to the CORE neutral `plugin/templates/CLAUDE.md`; an existing
`CLAUDE.md` is never overwritten). For a workspace parent the template is fixed framework lines, and the install adds one line per repo linking that repo's own `CLAUDE.md` (`ui/server/cli/prepare-project.js:82-100`).

## Shared CORE infrastructure (free to every pack)

Beyond what a pack declares, every session inherits the spine's shared capabilities — the
cross-session task board, the promotions graduation path, autonomous mode, the user-ask channels, and
the seeded convention floor. The domain-agnostic orchestrator doctrine (dispatch, tasks, background,
asking, serial discipline) lives in `ui/orchestrator-spine.md` and is prepended to EVERY pack's
`orchestrator.md` at session start — a pack's `orchestrator.md` is the domain block only (roster,
routing table, pipeline) and must not restate the spine. A pack should **use** these, not reinvent
them. See
[`plugin/PATTERNS.md`](../plugin/PATTERNS.md).

## Shipped packs

- **`webapp`** — a populated HEAD-START for React + Node apps: an issue-driven, human-gated pipeline
  (the flow of twelve steps in `plugin/docs/flow/`, run by the CORE agents; the intake and the
  build commands are the pack's own). The steps are **CORE**, the pack routes to them — see
  `plugin/docs/process/promote-agent-to-core.md`. The orchestrator then learns the specific project
  and promotes broadly-useful capabilities back into the pack for the next project.
- **`expoapp`** — a populated React Native / Expo pack (one pack, both platforms — platform is a
  UAT/launch concern, not a domain boundary): the acceptance lanes for the CORE `uat-runner`, and
  Android/iOS local-run, local-UAT, identity and Play-ship skills.
- **`coghatch`** (working name) — a pack for a multi-repo tech stack, knowledge and build: decisions,
  conventions and client-shareable docs as library records (the decision-first loop), and code issues
  in the child repos through the core flow. The project is a workspace folder holding the repos and
  `.xenomoon/workspace.json` (its `engine.projectFile`); its `CLAUDE.md` carries the gate and proof
  commands. It ships a `stack-conventions` skill and uses the CORE `library-record-*` skills.

- **`framework`** — a pack for a project that is a clone of this repo (a Node tool whose checks are
  its own gate). Clone the repo into the workspace's `projects/` folder and add the clone with
  `npm run install-project -- <clone> --domain=framework`; the dev checkout itself stays unbound.
  Decision-only for now: issues are opened and the decision steps run in the hub, the build is
  done in a terminal.

Future native-toolchain domains (Swift, Kotlin) would be new packs (`iosapp`, `androidapp`) — created
when a real project needs them, never as empty placeholders. An empty starter pack existed once
(`app`) and was removed; recover from git history if ever needed.
