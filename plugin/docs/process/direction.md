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
