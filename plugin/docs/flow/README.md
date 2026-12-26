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
- `[code]` A move to Waiting for the owner carries `why`, one sentence on why the owner is asked now: `{op:"flow", issue:84, to:"waiting-owner", why:"…"}`. The card shows what it is about (its title), that why, and what each option does; a move with no `why` is refused and nothing moves. A package or adopt wait, a Publish review, a rejected P0, a red slice and a used budget bring their own why. The why is kept on the flow, so a lost card is opened again with it (`ui/lib/card-context.js`, `ui/server/features/tasks/tasks-store.wait.js`).
- `[code]` A move from Fix to Waiting for the owner that asks the owner to accept known problems carries `accept: true`, and `why` names the problems (at most 500 characters; longer is refused and nothing moves). The card then offers "Go on at Fix" (the agent repairs these problems) and "Accept" (nobody fixes them; the work goes on to Commit, and the review pass lists them). A wait for something missing, such as a test login, carries no `accept` and has no "Accept". The tool refuses `accept` on any other move, also with `package` or `adopt`.
- `[code]` The owner answers a Waiting for the owner by picking an option on its card. Each option is a move the machine allows. Its label, apart from "Accept" below, is "Go on at <step>" (the step the issue came from), "Go to <step>" or "Back to <step>" (a move that drops something), and it carries a meaning: "keeps every approval" or "cancels <what it drops>" (`waitOptions`, `ui/server/features/tasks/tasks-store.wait.js:60`). The card that asks to accept known problems has one more option, "Accept" (the problems are not fixed; the work goes on to Commit). The pick makes that move as the owner's confirmed move (`ui/server/features/tasks/tasks-store.js:332`); typed words are kept and the card stays open. A wait from Publish after the review hit the used fix budget has its own card: the complete findings and the answers "Merge as it is" and "One more fix round" (`publish.md`). The findings reach the owner on the card; the orchestrator does not retype them in chat and does not ask him in chat what to do.
- **Waiting issue #X**: the issue only waits for another issue (#X) to land. Nobody is asked and no card opens. Use it in place of Waiting for the owner when the owner has nothing to decide. Enter it from any step with `{op:"flow", issue:85, to:"waiting-issue", waitsFor:84}`. It goes back by itself to the step it left when #X reaches Waiting for the proof or Done (`releaseWaiting`, `ui/server/features/tasks/flow-task.js:499`). The turn-end nudge does not fire for an issue in this state.
- `[code]` The tool refuses `waitsFor` without `to:"waiting-issue"`, `to:"waiting-issue"` without `waitsFor`, a wait for itself, a wait for an issue that is not an open flow issue on the board, a wait for an issue at Done or at Waiting for the proof (nothing to wait for), and a wait for an issue that itself waits for an issue (no chain, no circle) (`waitIssueRefusal`, `ui/server/features/tasks/flow-task.js:480`).
- **Ready, not committed**: built and reviewed, the issue's stop is `no commit`. Nothing is committed. The owner's word moves it to Commit.
- **Ready, not published**: committed (stop `commit`), or built and reviewed. Publishing waits for an approval, for the owner's word, or for the owner's own push when the project sets `github.noAgentPush` (`plugin/docs/process/project-github.md`).
- **Waiting for the proof**: published, not yet proved. An agent starts the proof; the owner is not asked.
- **Proof failed**: published and not working. It is also the one exit from Done (below).

- `[code]` The turn-end nudge is silent wherever op next says May stop: yes: both read one stop rule (`mayStopAt`, `ui/server/features/tasks/flow-task.js`). At Waiting for the proof, and at Proof with no session at work, the reminder tells the agent to start the proof (`proof.md`).

Only Proof delivers an issue to DONE. Done is live and confirmed working, live when the owner decided no proof is needed, or closed on the offline proof when the agent could not run the Design's proof line: the proof record's `notRun` names what was not run, and a later live failure reopens the issue and sends it to Proof failed. coghatch has no offline close: the owner confirms production.

- `[code]` Done has exactly one exit: Proof failed. It needs the newest proof comment of the issue to say `failed`. It works when the Done task is still on the board, and when it already left it (a new task then starts at Proof failed).
- `[code]` A closed issue that op `flow` places at a step (the first call, or a call with the step it already stands at, not Fix) is reopened on GitHub. A closed issue whose newest proof says `works` or `none` cannot be placed at a step. If GitHub cannot be read, the placement is refused: try again. Reads and normal moves never reopen.

- `[code]` One exception, an early close that is not a delivery: an issue closed on GitHub before Contract (a duplicate, a won't-do) goes to Done from Screening, Direction, or Waiting for the owner entered from one of them. The tool reads the issue's state on the issues repo first and refuses while it is open or cannot be read: close it with `issuekit close <N>`, then move it to `done`. Its open wait card closes in the same write, and the flow keeps `closedFrom` (`ui/server/features/tasks/tasks-store.early.js`).

## Work built outside the hub

`"build": "outside"` in the project's `.xenomoon/settings.json` says the building is done outside the hub. Any other value, or none, means the hub builds, and every step works as its checklist says.

- `[code]` Four moves go to Proof on the evidence of a commit: Plan → Proof, Build → Proof and Ready, not published → Proof. Plan → Proof and Build → Proof exist only in a project built outside; Ready, not published → Proof in every project. A fourth, Fix → Proof, exists only in a project built outside: after a failed proof, Fix waits quietly for the new commit, which moves the issue to Proof; no repair turn, no question. Each is refused unless a commit of the issue is on main: a commit on the local main branch or on the remote's main branch of one of the project's repositories (never on another branch main tracks), whose subject cites the issue in that repository's reference form (`(#N)` or `(issue N)`), made after the flow's last start of work. That time is set at Design → Plan, at each new entry into Fix (counted or not; a return from a wait is no new entry) and at a return to Design. A flow placed at a later step has no such time: the citation alone is enough (`outsideGate`, `commitLands` in `ui/server/features/tasks/flow-task.outside.js`).
- `[code]` The hub makes these moves by itself, with no question, at start and every 5 minutes (`ui/server/features/tasks/outside-landing.js`). Nothing moves while the owner's pause or a sync hold is on. git runs without blocking the hub, each repository is fetched at most once a round, and a round still running when the next is due is skipped. A failed git read moves nothing; the next round reads again. The move records the commit on the flow (repo, ref, sha), marks the landing as merged and releases the issues that wait for this one.
- `[code]` Ready, not published → Fix is open in every project. It is not counted and never refused: the fix count limits only the loops of a Codex review (Review → Fix, Fix → Fix, Publish → Fix), and a fix no Codex review asked for is free. The same holds for Proof failed → Fix and for Commit → Fix (`FLOW_TABLE`, `ui/server/features/tasks/flow-machine.js`).
- `[code]` In a project built outside, an issue at Build waits quietly (`build.md`). A move from Build to Waiting for the owner is refused.
- `[code]` The Proof of such an issue runs at the landed commit, and Done is refused while a stored client record is missing there (`proof.md`).

## Writing on an issue

- `[code]` Every text an agent leaves on an issue has its own template: `issuekit record <N> --kind screening|triage|waiting|qa|review|proof|contract --from-file <json|-> [--evidence-file <path>]`. The agent gives fields as a JSON object. The tool builds and writes the text. Free text is not written.
- `[code]` Screening and Triage keep one comment each, replaced in place. Waiting, QA, Review and Proof add a comment each time. The contract is the body of the issue.
- `[code]` A text over its limit is refused, never cut. The refusal writes nothing and names the field, the limit and the fields of the kind. The code holds the limits. The size of a text field is also written where the agent reads how to fill it (the skill or the tool help), and a test keeps that number equal to the code.
- `[code]` Long output goes to a file. `--evidence-file` saves it in the project's git-ignored evidence folder of that issue and puts its path in the comment. A path typed into the `evidence` field is refused. `issuekit attempt` and `issuekit resolve` take the same way: `--commands-file` and `--evidence-file` put the path in the comment; inline `commands` and `evidence` are short.
- `[code]` The Design and the Plan are written by the design tool at approval, the epic by the epic tool. They are not written here.
- `[code]` A raw issue write (`gh issue create|edit|comment|close`, a `gh api` or GraphQL write on an issue or comment) is refused for every agent, and the refusal names the issuekit command to use. The block reads the command text: a write hidden in a variable, an alias or a script is not seen.
- `[code]` `issuekit new` takes fields (`--from-file`), `patch` takes title and labels only, `close` takes no text.
- `[judgment]` The command does not check which agent writes a kind. The step's checklist names who writes it.

## Rules that hold in every step

- `[judgment]` A blocker that makes the result unusable → state Waiting for the owner, naming the one missing thing. Do not build around it.
- `[judgment]` Outside the owner stops below there is no question to the owner. Work inside what the approved Design covers: do it. Work that cannot go on: the blocker rule above. Never ask him to confirm something he cannot refuse.
- `[code]` A question about the work of an issue names the issue: `issue: <N>` on `mcp__ui__ask` and `mcp__ui__form`. The tool refuses it unless the issue is at Direction, Design, Needs information, Waiting for the owner or Ready not published; nothing is filed or shown, and the refusal says where the issue is and what to do instead. Each refusal leaves one line in the session log; after it, write in your report or your comment on the issue what you did instead of asking. A question with no issue is judged as the one open flow issue when exactly one is open; with two or more open, the main session's question passes (a debrief, a new request) and a sub-agent's must name its issue; with none it passes. An issue with no flow task passes. The built-in `AskUserQuestion` is not in a project session; ask with `mcp__ui__ask` and the issue number.
- `[code]` `mcp__ui__design` always names its issue and works only while that issue is at Design. At any other step it refuses and shows nothing.
- `[judgment]` A new issue is created only on the owner's word. Something you notice on the way is one line on the owner's list.
- `[code]` The step, the state, the returns from Direction to Triage and the fix rounds are kept by the tasks tool's op `flow`: one task on the board per issue, moved once at every step change. The tool refuses a move this flow does not have and a round over a budget, and names where the issue goes. Only the owner removes that task. The comment each agent leaves on the issue is the record of its step.
- `[code]` The tool also refuses Design → Plan unless the Design is approved, attacked and every kept finding answered, and Build → Review while a slice is open. These two checks hold for a flow started after they were introduced. A new flow cannot be started at Plan or Build; it starts at Design or earlier. A return to Design from a later step drops the approval, the attack and the slices, and needs `confirmed: true` (`design.md`, "Next"). That direct return needs `confirmed: true` each time and has no count limit; the count limit of the route through Waiting for the owner is unchanged. A board made before flow version 2 does not ask for a fresh Design approval after the return; such a board is finished or re-created, it is not migrated.
- `[judgment]` The Design names the files of the change and the review reads the real diff. No code keeps a list of files.
- `[judgment]` An issue runs under one flow. For an issue on this flow, older routing text does not apply.
- `[judgment]` Write to the tracker in the project's language. Headings, markers and label names are never translated: code reads them as written.

## Several issues at once

- `[judgment]` A request that names several issues and gives no shape: ask once with `mcp__ui__form`, naming no issue. Two fields: the shape, parallel (recommended) or serial, and how many issues at once (3 recommended); the form's `description` says why the owner is asked now and each select option's `description` what picking it does. One issue: ask nothing. A shape the owner states is followed without asking.
- `[judgment]` Then call the tasks tool's op `objective` with `tag:{shape, limit, issues}`, the issues in the request's order. Then call op `next` with no issue.
- `[code]` Op `objective` refuses a bad tag. Op `next` with no issue gives one line per issue: move now, over the guideline, behind another issue for the owner's answer, behind another issue for Commit and Publish, or done. Op `flow` writes the marks done and dropped.
- `[judgment]` The tool gives guidance and refuses nothing. The lines are lines to follow by your own decision, and the number at once is a guideline.
- `[judgment]` The owner's stops reach him one issue at a time, in the tag's order. Issues that need no answer keep moving. No code holds the order.
- `[judgment]` Each issue moves as far as it can go. A step is never finished for every issue before the next step starts for one: no "every interview first, then every Design". No code holds this.
- `[judgment]` When the owner's answer for an issue is in, dispatch that issue's next agent work (Triage, Design, Plan, Build) in the same turn, and only then open the next issue's interview. The agents of the first issue run while the owner answers the second.
- `[judgment]` When several things can be done, the issue furthest along goes first: Build, then Plan, then Design, then a new interview. A builder that can start never waits for another issue's interview.
- `[judgment]` Commit and Publish run one issue at a time, because both write `main`. No code holds this. Before an issue takes the Commit or Publish turn, it updates from current `main` and re-runs its checks.
- `[judgment]` Serial shape: one issue travels its whole flow before the next starts. No code holds this.
- `[code]` After op `flow` or `next` on an issue at Direction or Design, the board tool can add one line that starts with `MORE WORK:`. It comes when places are free; not while the owner paused the work, not when the issues run one after the other, and at most once a day in a chat. Places are the owner's number, or 3 until they pick. An issue that only waits (proof, another issue, information, a build outside the hub) takes no place.
- `[judgment]` On that line, check the open issues first. When none can start, show nothing. When one can, show `mcp__ui__form` before the interview: title "Add more work to the queue?", picks No, One after the other, Up to 2, 3 or 5 at once (another number goes in the text box).
- `[judgment]` No: add nothing. One after the other: op `objective` with tag `{shape:"serial", limit:1, issues:[running, then new]}`; what runs goes on, the new issues wait. A number: op `objective` with tag `{shape:"parallel", limit:<number>, issues:[running, then new]}`, then op `next` with no issue, and start in the background each issue whose line reads `#N start: …` before the interview opens. Issues marked done or dropped stay out of the list. Every gate and every owner approval stays as it is.

## The owner stops, and nothing else

Direction (he confirms the goal and the decisions), Design (twice: the design, then the kept findings of the attack), the fix budget used up, and a publishing move past what he allowed. At Proof, the go-live question of `proof.md` reaches him directly (the procedure with its parameters, then the result); nothing he approved in Direction or in the contract is asked again. Waiting for the proof and Proof failed are not owner stops: a failed proof goes on to Fix at once and the owner gets a notice, not a question. On his word an issue also goes back to Design from any step after it; the tool makes that move only with `confirmed: true`, after he was told what it cancels. The project's settings may approve only the publishing moves. Everywhere else the work goes on without asking.

- `[code]` The flow's own actions ask nothing: the main session's dispatch of an agent of the installed roster, a Codex run and a Hermes run (`flowAction` in `ui/server/core/session-permissions.js`).
- `[code]` The owner pass (`mcp__ui__pass`, the orchestrator only): a step the framework's guards refuse, when no tool or verb of the flow can do it. No issue is needed: in the same turn, make one call with the exact command, its folder, the refusal, 2 to 4 search words for the gap and the report you would file (title, what happened, expected); the project issue only if there is one. Never ask in chat, never try another spelling of the refused command. A refusal that names the tool or agent to use is followed, not passed. The tool refuses for search words that are not 2 to 4 words, a report with an empty part, a folder outside the project, a command the destructive guards refuse and while the owner's pause is on. A project name in the report text or the search words makes the tool refuse and tell the agent to reword; no card is shown. The search words go to one title search of the framework's issues, only when the project-name list was read and holds names; a failed search does not stop the card. The card shows the refusal, the command word for word and the folder, and the project issue only when there is one. An older issue found shows with its number, title and state, and the card offers "Run once" and "No". When none is found and filing is possible, the card shows the new issue's full title and text and offers a third button, "Run once and file an issue". There is no file button, and the card says why, when the framework repo owner's account is not logged in, a project-name list exists but cannot be read, or no project names are found. Words typed on the card count as no. "Run once" runs the command once (5 minutes at most); "Run once and file an issue" runs it once, then files exactly the text shown; "No" runs nothing and files nothing. When a project issue was given, its blocked record is cleared after exit 0; the pass writes no QA, review or publish receipt, so call the flow's own tool again (`ui/server/mcp-tools/pass-tool.js`).
- `[code]` Every approval card names the agent that asked, the main session included. A card of a consequential action (push, merge or promote, packages, spend, migration, branch creation) and the card of an image read offer "Allow once" and "Deny". Only a card the server remembers also offers "Always": the card for any other tool, and Kimi's card. The server lists the buttons in the card (`ui/lib/permission-buttons.js`).

## A wait on the owner is a card or a blocked report

- `[judgment]` A wait on the owner is never written only in chat. It is a card (`mcp__ui__ask`) or a blocked report (the tasks tool). A final text whose first line starts with `QUESTION` or `BLOCKED`, or says "waits on you", is no card.
- `[code]` At the end of a main-session turn with such a first line, while no card is open, no agent runs and no issue is reported blocked, the server sends the session back once with this sentence: "The owner sees no card for this. Ask it with the ask tool, report the issue blocked with the tasks tool, or go on." Once only, until the owner's next message (`textWaitDecision`, `ui/server/core/turn-end.text-wait.js:52`).
- `[code]` If the same kind of wait is still there at a later turn end before the owner's next message, the project status is "waiting" with that first line, so the hub shows "needs you". It clears on the owner's next message or when a card opens (`ui/server/core/http/status.js:99`).
- `[code]` The turn-end nudge for an issue that is mid-work has priority over this check on the same turn end (`makeTurnEnd`, `ui/server/core/turn-end.js:143`).
