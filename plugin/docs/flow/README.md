# The flow of one issue

One issue moves through twelve steps. Each step has one job, its agent and one checklist file. Open the checklist of the step the issue is in, and only that one.

```
Screening → Triage ⇄ Direction → Contract → Design → Plan → Build → Review ⇄ Fix → Commit → Publish → Proof → DONE
```

| Step      | Agent                        | Job                                                          | Checklist      |
| --------- | ---------------------------- | ------------------------------------------------------------ | -------------- |
| Screening | `junior-analyst`             | Can this issue enter the flow?                               | `screening.md` |
| Triage    | `junior-analyst`             | Read the code and bring the facts                            | `triage.md`    |
| Direction | `product-owner`              | The goal from the business side, confirmed by the owner      | `direction.md` |
| Contract  | orchestrator                 | Write the issue once, product side only                      | `contract.md`  |
| Design    | `senior-analyst`             | The technical shape and the slices, attacked before any code | `design.md`    |
| Plan      | `senior-analyst`             | The checks green; the approved slices as the tool wrote them | `plan.md`      |
| Build     | `developer`, `tester`        | The code and its tests, slice by slice                       | `build.md`     |
| Review    | Codex                        | One full review of the whole change                          | `review.md`    |
| Fix       | `developer`, same reviewer   | Close the findings of the review                             | `fix.md`       |
| Commit    | orchestrator                 | Record the change                                            | `commit.md`    |
| Publish   | orchestrator, `publish` tool | Send it as far as the contract allows                        | `publish.md`   |
| Proof     | `uat-runner`                 | Confirm it works in production                               | `proof.md`     |

## How to read a checklist

Every line carries one mark:

- `[code]` a program enforces it or answers it. You cannot get it wrong.
- `[code, not built]` it will be a program. Until then you do it by hand and record the result.
- `[check]` a command you run. Read its exit code, never its text through a pipe.
- `[judgment]` you decide, and you write the reason in one line.

## States where an issue can wait

An issue is in one step or in one of these states, never in two. A state is saved with the exact thing it waits for, written with `issuekit record <N> --kind waiting` (`state`, then `established` + `needed` for Needs information, or one `decision` or one `missing` for Waiting for the owner).

- **Needs information**: facts are missing from the author. Fixed shape: "What we established so far" and "What we still need from you", with specific questions. When the author answers, the work goes on from where it stopped. Nothing is asked twice and no counter starts again.
- **Waiting for the owner**: the work cannot go on without him. Either one named decision he can really take (he could say no, and the work would differ), or one named thing that is missing and only he can give. A missing thing is stated, never dressed as a question. Silence is never a yes.
- `[code]` A move to Waiting for the owner carries `why`, one sentence on why the owner is asked now: `{op:"flow", issue:84, to:"waiting-owner", why:"…"}`.
- `[code]` A move from Fix to Waiting for the owner that asks the owner to accept known problems carries `accept: true`, and `why` names the problems. A wait for something missing, such as a test login, carries no `accept`.
- `[code]` The owner answers a Waiting for the owner by picking an option on its card, and the pick makes that move. Other, his typed words, closes the card and moves, approves and saves nothing; the answer turn gives the agent his words and the moves it may make, and it acts on them at once: it moves the issue or asks him again.
- **Waiting issue #X**: the issue only waits for another issue (#X) to land. Nobody is asked and no card opens. Use it in place of Waiting for the owner when the owner has nothing to decide. Enter it from any step with `{op:"flow", issue:85, to:"waiting-issue", waitsFor:84}`. It goes back by itself to the step it left when #X reaches Waiting for the proof or Done.
- **Ready, not committed**: built and reviewed, the issue's stop is `no commit`. Nothing is committed. The owner's word moves it to Commit.
- **Ready, not published**: committed (stop `commit`), or built and reviewed. Publishing waits for an approval, for the owner's word, or for the owner's own push when the project sets `github.noAgentPush` (`plugin/docs/process/project-github.md`).
- **Waiting for the proof**: published, not yet proved. An agent starts the proof; the owner is not asked.
- **Proof failed**: published and not working. It is also the one exit from Done.

Only Proof delivers an issue to DONE. Done is live and confirmed working, live when the owner decided no proof is needed, or closed on the offline proof when the agent could not run the Design's proof line: the proof record's `notRun` names what was not run, and a later live failure reopens the issue and sends it to Proof failed. coghatch has no offline close: the owner confirms production.

- `[code]` Done has exactly one exit: Proof failed. It needs the newest proof comment of the issue to say `failed`.
- `[code]` One exception, an early close that is not a delivery: an issue closed on GitHub before Contract (a duplicate, a won't-do) goes to Done from Screening, Direction, or Waiting for the owner entered from one of them. Close it with `issuekit close <N> --reason "not planned"`, then move it to `done`.
- `[check]` The close gives its reason: `--reason "not planned"` for work that will not be done (a won't-do, a duplicate). Work already done: no reason.
- `[judgment]` Close as not planned, at any flow step: when no agent works in the folder any more, a helper agent (`developer`) removes the issue's empty worktree and local branch. It works from any place, so every git call is `git -C <main dir> …`, except `status`.
  - Folder check: `worktree list` shows the issue's branch on that folder. `git -C <folder> status --porcelain --ignored` shows only `node_modules` or build output. A hidden or ignored file (`.env`) or an unsaved file keeps the folder.
  - Branch check: `rev-list --count origin/<base>..<branch>` is 0.
  - Both pass: `worktree remove <folder>`, then `branch -D <branch>`. Never `--force`.
  - A branch with no folder is removed alone when its count is 0.
  - Any check fails: keep everything and report.
  - The branch on GitHub is not touched: the git settings do that.

## Work built outside the hub

`"build": "outside"` in the project's `.xenomoon/settings.json` says the building is done outside the hub. Any other value, or none, means the hub builds, and every step works as its checklist says.

- `[code]` Plan, Build, Fix and Ready, not published go to Proof on the evidence of a commit: a commit of the issue on main whose subject cites the issue in that repository's reference form (`(#N)` or `(issue N)`).
- `[code]` Which commit counts: any, unless it is older than the last entry into Fix, the last return to Design or the issue's newest failed proof. Entering Plan sets no time. Ready, not published → Proof exists in every project, the others only in a project built outside. After a failed proof, Fix waits quietly for the new commit: no repair turn, no question.
- `[code]` The hub makes these moves by itself, with no question, at start and every 5 minutes.
- `[code]` From Contract or Design the main session makes the move itself ({op:"flow", issue:N, to:"proof"}), with no question to the owner, once the contract is written and the commit is on main. No contract yet: write it first.
- `[code]` The board names the steps the code skipped: the row ends with "code skipped Design, Plan" or "code skipped Plan". A skipped step is never recorded as done.
- `[code]` Ready, not published → Fix is open in every project. It is not counted and never refused.
- `[code]` In a project built outside, an issue at Build waits quietly (`build.md`). A move from Build to Waiting for the owner is refused.
- `[code]` The Proof of such an issue runs at the landed commit, and Done is refused while a stored client record is missing there (`proof.md`).

## Writing on an issue

- `[code]` Every text an agent leaves on an issue has its own template: `issuekit record <N> --kind screening|triage|waiting|qa|review|proof|contract --from-file <json|-> [--evidence-file <path>]`. The agent gives fields as a JSON object. The tool builds and writes the text. Free text is not written.
- `[code]` The contract is the body of the issue.
- `[code]` A text over its limit is refused, never cut. The refusal names the field and the limit.
- `[code]` Long output goes to a file: `--evidence-file`. A path typed into the `evidence` field is refused. `issuekit attempt` and `issuekit resolve` take `--commands-file` and `--evidence-file`; inline `commands` and `evidence` are short.
- `[code]` The Design and the Plan are written by the design tool at approval, the epic by the epic tool. They are not written here.
- `[code]` A raw issue write (`gh issue create|edit|comment|close`, a `gh api` or GraphQL write on an issue or comment) is refused for every agent, and the refusal names the issuekit command to use.
- `[code]` `issuekit new` takes fields (`--from-file`), `patch` takes title and labels only, `close` takes no text.
- `[judgment]` The step's checklist names who writes a kind.

## Rules that hold in every step

- `[judgment]` A blocker that makes the result unusable → state Waiting for the owner, naming the one missing thing. Do not build around it.
- `[judgment]` Outside the owner stops below there is no question to the owner. Work inside what the approved Design covers: do it. Work that cannot go on: the blocker rule above. Never ask him to confirm something he cannot refuse.
- `[code]` A question about the work of an issue names the issue: `issue: <N>` on `mcp__ui__ask` and `mcp__ui__form`. The tool refuses it unless the issue is at Direction, Design, Needs information, Waiting for the owner or Ready not published. After a refusal, write in your report or your comment on the issue what you did instead of asking. The built-in `AskUserQuestion` is not in a project session; ask with `mcp__ui__ask` and the issue number.
- `[judgment]` A new issue is created only on the owner's word. Something you notice on the way is one line on the owner's list.
- `[code]` A change only to CLAUDE.md, .gitignore or library entries gets no issue of its own. It waits on the board for the next real issue (the tasks tool, op `add` with `nextIssue`) and goes into that issue's contract. `issuekit new` needs its `changes` lines, "<file or area> — <what>", and refuses an issue only for these files. Only the owner's own words asking for that issue open it (`--owner-said`).
- `[code]` The step, the state, the returns from Direction to Triage and the fix rounds are kept by the tasks tool's op `flow`: one task on the board per issue, moved once at every step change. A refusal names where the issue goes. Only the owner removes that task. The comment each agent leaves on the issue is the record of its step.
- `[code]` A removed issue stays off the board. Op `flow` on it is refused: stop that work and drop its handoff.
- `[code]` A new flow cannot be started at Plan or Build.
- `[judgment]` An issue runs under one flow. For an issue on this flow, older routing text does not apply.
- `[judgment]` Write to the tracker in the project's language. Headings, markers and label names are never translated: code reads them as written.

## A bug goes to its cause first

- `[judgment]` The owner's request says bug or outage: the issue takes the bug route. An outage is a bug, with nothing extra.
- `[code]` The first move carries `route: "bug"` and his request word for word: `{op:"flow", issue:84, route:"bug", request:"<his words>"}`. Only the main agent sends it.
- `[code]` The tool checks that he typed those words in this chat, that they say bug or outage, and that any issue numbers in them include this issue. A failed check: the issue starts at Screening, and the answer says why.
- `[code]` The bug route starts at Triage. Nobody asks the owner anything before the cause is written (`triage.md`).
- `[code]` Direction opens only when the Triage record says the cause is found. Then one short form: goal, done, proof (`direction.md`).
- `[judgment]` A request without either word takes the path above, from Screening.

## A small change takes the short path

- `[judgment]` The owner's request says small: the issue takes the small route. Small is up to 20 changed lines, added plus removed, code included.
- `[code]` The first move carries `route: "small"` and his request word for word, with the same checks as the bug route. A request with both words takes small.
- `[code]` Contract goes straight to Build: no Design, no Plan, no approval, no attack.
- `[code]` Tests, the code review and the commit gate still run before the commit.
- `[code]` The review record writes the changed-line count (`issuekit size <N>`). Over 20 it needs the reviewer's line on the size; the code review decides, the route stays short.
- `[code]` A return to Design on the owner's word ends the small route.

## Several issues at once

- `[judgment]` A request that says bug or outage opens no shape form: its issues run parallel, 3 at once, each on the bug route.
- `[judgment]` Any other request that names several issues and gives no shape: ask once with `mcp__ui__form`, naming no issue. Two fields: the shape, parallel (recommended) or serial, and how many issues at once (3 recommended); the form's `description` says why the owner is asked now and each select option's `description` what picking it does, with its `upside` and `downside`. One issue: ask nothing. A shape the owner states is followed without asking.
- `[judgment]` Then call the tasks tool's op `objective` with `tag:{shape, limit, issues}`, the issues in the request's order. Then call op `next` with no issue.
- `[code]` Op `next` with no issue gives one line per issue: move now, over the guideline, behind another issue for the owner's answer, behind another issue for Commit and Publish, or done.
- `[judgment]` The tool gives guidance and refuses nothing. The lines are lines to follow by your own decision, and the number at once is a guideline.
- `[judgment]` The owner's stops reach him one issue at a time, in the tag's order. Issues that need no answer keep moving.
- `[judgment]` Each issue moves as far as it can go. A step is never finished for every issue before the next step starts for one: no "every interview first, then every Design".
- `[judgment]` When the owner's answer for an issue is in, dispatch that issue's next agent work (Triage, Design, Plan, Build) in the same turn, and only then open the next issue's interview. The agents of the first issue run while the owner answers the second.
- `[judgment]` When several things can be done, the issue furthest along goes first: Build, then Plan, then Design, then a new interview. A builder that can start never waits for another issue's interview.
- `[judgment]` Commit and Publish run one issue at a time, because both write `main`. Before an issue takes the Commit or Publish turn, it updates from current `main` and re-runs its checks.
- `[judgment]` Serial shape: one issue travels its whole flow before the next starts.
- `[code]` After op `flow` or `next` on an issue at Direction or Design, the board tool can add one line that starts with `MORE WORK:`. It comes only to the main agent, at most once a day per chat while the project server runs, when places are free and no issue of the parallel list can still start.
  It does not come while a bug's issue of this chat is at Triage or Direction, or waits from one of them: a bug's first form is its short form.
- `[judgment]` On that line, check the open issues first. When none can start, show nothing. When one can, show before the interview the `mcp__ui__form` that the line writes out, as it is: title "Add more work to the queue?", picks No, One after the other, Up to 2, 3 or 5 at once (another number goes in the text box).
- `[judgment]` No: add nothing. One after the other: op `objective` with tag `{shape:"serial", limit:1, issues:[running, then new]}`; what runs goes on, the new issues wait. A number: op `objective` with tag `{shape:"parallel", limit:<number>, issues:[running, then new]}`, then op `next` with no issue, and start in the background each issue whose line reads `#N start: …` before the interview opens. Issues marked done or dropped stay out of the list. Every gate and every owner approval stays as it is.

## The owner stops, and nothing else

Direction (he confirms the goal and the decisions), Design (twice: the design, then the kept findings of the attack), the fix budget used up, and a publishing move past what he allowed. At Proof, the go-live question of `proof.md` reaches him directly (the procedure with its parameters, then the result); nothing he approved in Direction or in the contract is asked again. A change of records waits on its own record card right before the write, at Build, Fix or Proof. Waiting for the proof and Proof failed are not owner stops: a failed proof goes on to Fix at once and the owner gets a notice, not a question. On his word an issue also goes back to Design from any step after it; the tool makes that move only with `confirmed: true`, after he was told what it cancels. The project's settings may approve only the publishing moves. Everywhere else the work goes on without asking.

- `[code]` The owner pass (`mcp__ui__pass`, the orchestrator only) is the only way an agent files a framework issue, and the one card for a step the framework's guards refuse when no tool or verb of the flow can do it. In the same turn, make one call. Never ask in chat, never try another spelling of the refused command. A refusal that names the tool or agent to use is followed, not passed. Every call carries 2 to 4 plain search words (letters and digits, with `-`, `_` or `.` only inside a word) and the report you would file (title, what happened, expected), with no project name in either. With a command: `command` and `cwd` come together, with the refusal text the step got. With no command it only asks the owner to file the issue. Words typed on the card count as no. The pass writes no QA, review or publish receipt, so call the flow's own tool again.

## A wait on the owner is a card, an owner task or a blocked report

- `[judgment]` A wait on the owner is never written only in chat. A wait now is a card (`mcp__ui__ask`), a wait any time later is an owner task (ASYNC TODO), and a stopped issue is a blocked report (the tasks tool). A final text whose first line starts with `QUESTION` or `BLOCKED`, or says "waits on you", is none of these.
- `[judgment]` After the main session opens a card or a form, it writes no message in that turn. News before the card is fine.
- `[code]` A schema change is never asked of the owner: his yes to the Design covers it. A plain wait whose `why` asks one is refused at every step; an `mcp__ui__ask` or `mcp__ui__form` whose question, with its own choices, asks one is refused at any step but Direction and Design. Notes, titles and background are not read. A missing fact is asked as that fact.
- `[code]` A change of records is asked on its own record card: the tasks tool, op `flow` to `waiting-owner` with `records`.
