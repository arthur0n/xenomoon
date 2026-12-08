# Direction — framework, domain, project

This page says where the framework is going and what is true today. The two are kept apart:
a line under **Target** is not built until it moves to **Today**.

## The three levels

| Level     | What it is                                                                                                                                                            | Where its lessons stay                |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| Framework | The flow, the agents, the server and the hub. It is fixed all the time, in one place.                                                                                 | The framework repo.                   |
| Domain    | A kind of product (a web app, a mobile app, a pipeline stack). It changes how the framework works for that product and holds the lessons true for anyone building it. | The domain's pack, `domains/<name>/`. |
| Project   | One client's work.                                                                                                                                                    | The project. They never leave it.     |

A lesson moves up one level only when it has stopped being about the client, and only after the
owner approves it. Example: a project finds that a lost cookie sends the page into an endless
redirect. That can happen in any web app, so it is a lesson of the web app domain.

## Today

- One framework install per domain. A second domain on the same machine is a second install.
- Installing copies the domain's pack into `plugin/` and fixes the domain for that install.
- One hub per machine. It lists the projects of every install and starts each project through
  its own install.
- An approved promotion moves the file into the install's `plugin/`. It does not reach the
  domain's pack in `domains/<name>/` and it does not reach the framework repo.
- The research agent writes records into the install's library without an approval.

## Target

- One framework install per machine. It serves projects of several domains (#146).
- The domain is chosen per project, and the pack is read from `domains/<name>/` in place.
- A promoted lesson lands in the domain's pack and reaches the framework repo as a pull request (#147).
- A record enters a shared library only after the owner approves it (#147).
- The hub page groups the projects by domain (#149).

How a finding is routed between the three levels today: `plugin/docs/process/updates-routing.md`.

## Folders on a machine

**Today.** The install command makes one framework copy per domain, named `<domain>-xm`, in the
folder it is run from. A project is linked by its full path, saved in that copy's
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
  `.xenomoon.json` carries a `domain` key, and the hub page shows the groups. Today the key is
  optional and nothing writes it.
- A project whose repo may not be moved stays where it is and is linked by its full path. This is
  the only exception to `projects/<name>/`.
- Lessons of a project: `<project>/.claude/library/`. State of a project: `<project>/.xenomoon/`.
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

This needs human judgment, because only the owner can say whether a thing is a block or a choice.
