# verdicts — log

## 2026-12-27

- **Update** project-state-lives-in-the-project — #254: the step-note hook (caveman-reminder.sh) is removed, so caveman-gate.log is no longer written; Context and Consequences say so.

## 2026-12-08

- **Update** one-install-per-domain-projects-as-profiles — Still what the code does; the target is one install per machine (three-levels-framework-domain-project)
- **Update** three-levels-framework-domain-project — Order changed by the owner: the one-install change (#146) comes before the first project of a second domain; no second framework copy

## 2026-11-17

- **Update** project-tab-is-an-iframe-with-status — The owner decided a click opens the project's own page in a new browser tab: no iframe.
- **Update** one-process-per-project — Process isolation stays; the hub does not frame or proxy a project page.

## 2026-11-11

- **Update** project-state-lives-in-the-project — #62 step 0: the four logs named; every log a project's session or server writes moves together
- **Update** project-state-lives-in-the-project — #62 row 5: .xm-run/ stays install-side
- **Update** project-state-lives-in-the-project — #62 Codex diff-docs: the TMPDIR exception for hooks outside a server session folded into the four-logs line (Consequences cap 3)

## 2026-11-10

- **Update** hub-owns-the-process-lifecycle — #63 (2026-11-10): confirmed in the owner's words; a client's server runs only while the owner works in it; closing the hub does not kill a running client.
- **Update** hub-reads-the-registry-and-writes-nothing — #63 (2026-11-10): narrowed to "no project state"; the hub writes only its own diagnostics under ~/.xenomoon/hub.
