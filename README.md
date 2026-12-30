<p align="center">
  <img src="assets/xm-logo-brown.png" alt="XenoMoon" width="380" />
</p>

# Xenomoon

![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)
![Status: experimental](https://img.shields.io/badge/Status-experimental-orange.svg)
![Skills: 34](https://img.shields.io/badge/Skills-34-b08d57)
![Agents: 10](https://img.shields.io/badge/Agents-10-b08d57)
![Domains: coghatch · expoapp · framework · webapp](https://img.shields.io/badge/Domains-coghatch_·_expoapp_·_framework_·_webapp-b08d57)

> **Early, but real.** Xenomoon is experimental. Names and APIs still move. Everything described here runs today, except the Roadmap.

Xenomoon gives one developer a full AI team. An orchestrator and specialized agents take each issue through twelve human-gated steps: Screening, Triage, Direction, Contract, Design, Plan, Build, Review, Fix, Commit, Publish and Proof. You run it in a web page, so you do not live in the terminal.

It is built on the Claude Agent SDK (`@anthropic-ai/claude-agent-sdk`) and it is domain-neutral. You add your project, pick a domain pack, and the same flow runs for whatever you build.

## Why Xenomoon

- **You stay in control.** Anything with consequences, such as a push to the deploy branch, a merge or a paid API call, asks you first.
- **Your project stays pure.** The framework reads it in place. Its own state sits in `<project>/.xenomoon/`.
- **One hub, many projects.** One install holds projects of several domains. Start, stop and watch them from one page.
- **It learns your project.** Sessions end in a debrief. Lessons become project-local skills and agents. A lesson moves up to the domain only when you approve it.
- **Safety gates are policy.** They live in the project's settings and in hooks, not in an agent's memory.
- **Other workers, used and not rebuilt.** Hermes (research) and Codex (code review) are optional and you switch them on at setup.
- **Domain packs.** `webapp` (React and Node) and `expoapp` (React Native and Expo, both platforms) run the full flow. A `framework` pack lets you work on Xenomoon with Xenomoon.

## Quick start

Create a workspace folder and run one command in it. Your project must already exist.

```bash
mkdir -p workspace && cd workspace
npx github:arthur0n/xenomoon install ../myapp --domain=webapp
```

It creates one copy named `framework` in the workspace, asks for a port and your optional workers, and links the `xenomoon` CLI.

Add a second project from inside the copy, then start the hub:

```bash
cd framework
npm run install-project -- ../shop --domain=expoapp
npm run hub              # http://127.0.0.1:3110
```

The hub lists every project with its state and starts and stops each one.

The `xenomoon` CLI:

```bash
xenomoon doctor          # health check of one project
xenomoon update          # pull the latest framework
xenomoon promote         # apply approved promotions
xenomoon list            # every project on this machine, with its folder and port
xenomoon idle            # before an install: wait until every project is idle
xenomoon continue        # after an install: continue those projects
```

Install details, flags and the safety rules are in [docs/INSTALL.md](docs/INSTALL.md).

## How it's put together

```
xenomoon/                  the framework copy; your projects are added to it
├── plugin/                the framework's plugin: loaded into every session
├── domains/<name>/        domain packs: domain.json, orchestrator.md, plugin/
├── ui/                    the server and the web app that run sessions
└── docs/  scripts/        repo meta
```

- A session loads two plugins, both read in place: `plugin/` and the project's `domains/<name>/plugin/`.
- A project is a separate repo. It hosts none of the framework. See [repo-boundary](plugin/docs/process/repo-boundary.md).
- A project never changes the framework. An install takes no commits on `main`.
- Lessons route between framework, domain and project by [updates-routing](plugin/docs/process/updates-routing.md).

## Roadmap

The big direction is hands-free work: you drive the flow without sitting at the keyboard. Next to it comes wiring satellite hardware into the flow, such as glasses and a Raspberry Pi. This is where the project is going. It does not work today.

Smaller items: more domain packs, and the open [agentskills.io](https://agentskills.io) `SKILL.md` standard. See [docs/VISION.md](docs/VISION.md).

## Learn more

- [The flow of one issue](plugin/docs/flow/README.md): the twelve steps, their checklists and the states an issue can wait in.
- [The hub](docs/HUB.md): the page, its routes and the weekly Mac check.
- [Install reference](docs/INSTALL.md) and [updating an install](docs/DEPLOY.md).
- [Framework orientation](docs/FRAMEWORK.md) and [direction](plugin/docs/process/direction.md).
- [GitHub setup per project](plugin/docs/process/project-github.md).

## License

[MIT](LICENSE).
