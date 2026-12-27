# Direction — framework, domain, project

This page says where the framework is going and what is true today. The two are kept apart:
a line under **Target** is not built until it moves to **Today**.

## The three levels

| Level     | What it is                                                                                                                                                            | Where its lessons stay                        |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| Framework | The flow, the agents, the server and the hub. It is fixed all the time, in one place.                                                                                 | The framework repo.                           |
| Domain    | A kind of product (a web app, a mobile app, a pipeline stack). It changes how the framework works for that product and holds the lessons true for anyone building it. | The domain's pack, `domains/<name>/`.         |
| Project   | One client's work.                                                                                                                                                    | The project, while they are about the client. |

A lesson moves up one level only when it has stopped being about the client, and only after the
owner approves it. Example: a project finds that a lost cookie sends the page into an endless
redirect. That can happen in any web app, so it is a lesson of the web app domain.

## Today

- One framework copy serves projects of several domains. A project's domain is the `domain` key
  of its entry in the copy's `.xenomoon.json` `projects` map (`ui/server/core/project-domain.js`).
- `npm run install-project -- <dir> --domain=<name>` writes the entry (`ui/server/cli/new.js`).
  A project of a second domain is accepted. Without `--domain`, a later project takes the one
  domain the existing projects share, and is refused when they share none.
- Nothing is copied from a pack into `plugin/`. A session loads two plugins, the framework's
  `plugin/` and `domains/<name>/plugin/`, both read in place (`ui/server/core/session-plugins.js`).
  The routing is `ui/orchestrator-spine.md` plus `domains/<name>/orchestrator.md`.
- Plugin folder paths are built only in `ui/server/core/plugin-dirs.js`.
  `npm run check:plugin-paths` refuses any other.
- `xenomoon update` migrates a copy installed the old way once (`ui/server/cli/migrate-one-copy.js`).
  A single-project copy keeps its root `domain`.
- Library search reads the framework library and the project's domain library. A write goes only
  to the framework library. A domain record is changed in the framework repo under
  `domains/<name>/plugin/library/`.
- One hub per machine. It lists the projects of every install and starts each project through
  its own install.
- An approved skill, agent or tool promotion moves the file into the install's `plugin/`. It does
  not reach the domain's pack in `domains/<name>/` and it does not reach the framework repo.
- A lesson (a project library record of kind `findings` or `decisions`, true for another client of
  the same stack) reaches the pack as a pull request on the framework repo, opened by the server
  with the framework owner's account when the owner approves it on the promotions board and clicks
  "Promote now". The project keeps its copy until the merged lesson arrives with an update. A
  promoted lesson is public. Not built: changing a lesson already in the pack, a private home.
  See `plugin/docs/process/promotion.md`.
- A project that is a clone of the framework repo uses the `framework` domain: the clone sits in the
  workspace's `projects/` folder and is added with `npm run install-project -- <clone> --domain=framework`.
  An issue runs the whole flow there, like in any other project.
- The research agent writes project records only. A record enters the domain library only through
  that approval.

## Target

- One framework copy per machine, in the folder layout below (#146). The copy choice and the name `framework` are done; the `projects/<name>/` folders are still open.
- The hub page groups the projects by domain (#149).

How a finding is routed between the three levels today: `plugin/docs/process/updates-routing.md`.

## Folders on a machine

**Today.** The quick-start command joins the one registered framework copy, whatever the domain of
the project. When none is registered, it makes one copy named `framework` in the folder it is run
from. When several are registered, it stops and lists them (`ui/server/cli/bootstrap-target.js:53-56,138-151`).
Old copies named after a domain, still on a machine, are handled by #150 and by the owner. A project is linked by its full path, saved in that copy's
`.xenomoon.json`; the session works inside the project's own folder, wherever that folder is.
The work on an issue is built in a folder beside the repo's main checkout, named
`<checkout folder>-<issue number>`.

**Target** (#146).

```
<workspace>/              one per machine; its name carries no domain (for example `xenomoon-hub`)
├── framework/            the one framework copy; the hub is started here
│   ├── plugin/           the framework's own agents, skills and hooks
│   └── domains/<name>/   one folder per domain: its routing, settings, skills and lessons
└── projects/<name>/      every project; the work folders of its issues are made beside its repo
```

- A folder's name says what is inside it. The framework copy is not named after the hub or after
  a domain.
- A domain is a folder inside the framework copy. It is never a folder of its own on the machine.
- Projects are not grouped by domain on disk. Every project entry in the framework copy's
  `.xenomoon.json` carries a `domain` key, and the hub page shows the groups. Today
  `install-project` writes the key, and the hub page does not group by it (#149).
- A project whose repo may not be moved stays where it is and is linked by its full path. This is
  the only exception to `projects/<name>/`.
- Lessons of a project: `<project>/docs/library/` (client) and `<project>/.claude/library/` (internal). State of a project: `<project>/.xenomoon/`.
  Lessons of a domain: `domains/<name>/plugin/library/`.
- The machine's list of framework copies, `~/.xenomoon/installs.json`, names one copy.

## When something stands in the way

This rule holds for every agent, in every project.

When the code or a document blocks the Target, or pulls a change away from it, do not work
around it and do not build toward the Target inside another task. Do this instead:

1. Say it in your report: what stands in the way, where (`file:line`), and which Target line it
   blocks.
2. Search the framework repo's issues for the same place and the same problem. When one exists,
   name it and stop there.
3. When none exists, propose one issue to the owner: a title and three lines. The issue is opened
   only after the owner approves it.

The pass card (`mcp__ui__pass`) is the only way an agent files a framework issue: with an open
issue found it proposes a line to add there, with none it proposes a new issue, and it files only
after the owner presses File. The card can be shown with no command to run.

This needs human judgment, because only the owner can say whether a thing is a block or a choice.
