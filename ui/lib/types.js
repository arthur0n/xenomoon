// Shared JSDoc typedefs — no runtime code. Referenced cross-file with
// `@type {import('../lib/types.js').Name}`. This is how the plain-JS UI gets
// type-checked by `npm run check` (tsconfig `checkJs`) without a build step
// or .ts files. The WebSocket protocol mirrored here is documented in
// PROTOCOL.md — keep the two in sync.

// ---------- /api/state (project inventory) ----------
/** @typedef {{ path: string, title: string }} DesignDoc */
/** @typedef {{ name: string, model: string | null }} AgentEntry */
/** Browser-safe Hermes config (no API key — `hasKey` only). @typedef {{ enabled: boolean, apiUrl: string | null, model: string, hasKey: boolean, models: string[], roles: string[] }} HermesPublicConfig */
/** Verdict from probing a Hermes gateway (`POST /api/hermes/check`). @typedef {{ ok: boolean, reachable: boolean, authOk: boolean, status?: number, models?: string[], tools?: string[], error?: string }} HermesCheck */
/** Browser-safe Codex config (no secrets — auth lives in the local `codex` CLI). `vendored` =
 * the optional plugin has been cloned on disk. @typedef {{ enabled: boolean, vendored: boolean, roles: string[] }} CodexPublicConfig */

// ---------- External-agent registry (/api/agents — the Agents portal) ----------
/** One connection field an agent's portal card renders. `secret` fields render as password
 * inputs, are never echoed back (the status only carries `hasKey`), and blank means "keep the
 * saved value". `type: "select"` pulls its options from the status's `models` list (+ a custom
 * entry). @typedef {{ key: string, label: string, type: "text" | "password" | "select", placeholder?: string, secret?: boolean, note?: string }} AgentField */
/** First-time install steps for an agent's collapsible portal section.
 * @typedef {{ summary: string, intro: string, code: string, after: string }} AgentInstall */
/** One entry of GET /api/agents — an external agent's static portal copy + its current
 * secret-free saved config (`status`; shape varies per agent, e.g. HermesPublicConfig).
 * @typedef {{ id: string, label: string, blurb: string, docHref?: string, runbook?: string,
 *   roles: string[], defaultRoles: string[], runtimeKind: string, fields: AgentField[],
 *   install?: AgentInstall, hasSetup: boolean, hasAuth: boolean,
 *   status: { enabled: boolean, roles: string[], hasKey?: boolean, models?: string[], vendored?: boolean, [k: string]: unknown },
 *   health?: { ok: boolean, caveat?: string, error?: string, checkedAt: number } }} AgentPublicDescriptor */
/** Verdict from probing the local Codex install (`POST /api/codex/check`). @typedef {{ ok: boolean, enabled: boolean, cli: boolean, version?: string, authOk: boolean, authMode?: string, authMethod?: "chatgpt" | "apiKey", model?: string, vendored: boolean, caveat?: string, error?: string }} CodexCheck */
/** Browser-safe Kimi config (no secrets — auth lives in the local `kimi` CLI).
 * @typedef {{ enabled: boolean, roles: string[] }} KimiPublicConfig */
/**
 * @typedef {object} ProjectState
 * @property {string} name
 * @property {string} dir
 * @property {string} installDir - the install (framework) folder, absolute; the page cuts it from shown paths
 * @property {boolean} found - whether dir holds a recognized project (has the domain's project marker)
 * @property {boolean} onboarded - false until the first-boot /onboard kickoff has fired for this project (`<project>/.xenomoon/settings.json`, see config.js getOnboarded)
 * @property {boolean} needsSetup - true while the project is not set up and its setup has not started (first-boot.js needsSetup); the page offers a button that sends `start_setup`
 * @property {DesignDoc[]} designDocs
 * @property {string[]} scenes
 * @property {string[]} scripts
 * @property {AgentEntry[]} agents
 * @property {string[]} skills
 * @property {HermesPublicConfig} hermes - external Hermes researcher config (key-free)
 * @property {CodexPublicConfig} codex - optional Codex reviewer config (secret-free)
 */

/** A row of GET /api/sessions. `title`: the session's saved name (#313), "" while it has none;
 * `naming`: a name is being made now.
 * @typedef {{ id: string, title: string, when: string, naming: boolean }} RecentSession */

// ---------- Agent SDK event payloads (the subset the UI reads) ----------
/** Arbitrary tool-call input; known fields are read, the rest is opaque JSON.
 * @typedef {object} ToolInput
 * @property {string} [file_path]
 * @property {string} [command]
 * @property {string} [pattern]
 * @property {string} [skill]
 * @property {string} [title]
 * @property {string} [description]
 * @property {string} [subagent_type]
 * @property {boolean} [run_in_background] - hive backgrounds this Xenomoon (Task/Agent input)
 * @property {Todo[]} [todos]
 * @property {Question[]} [questions]
 */
/** @typedef {{ type: string, text?: string, id?: string, name?: string, input?: ToolInput, tool_use_id?: string }} ContentBlock */
/**
 * @typedef {object} SdkEvent
 * @property {string} type
 * @property {string} [subtype]
 * @property {string} [model]
 * @property {string | null} [parent_tool_use_id]
 * @property {string} [subagent_type] - sub-agent label on messages it produced
 * @property {string} [session_id]
 * @property {number} [total_cost_usd] - result: the session's cost so far, a counter (session-usage.js)
 * @property {Record<string, import("./session-usage.js").ModelUsage>} [modelUsage] - result: tokens per model so far, a counter
 * @property {number} [duration_ms]
 * @property {{ input_tokens?: number, output_tokens?: number, cache_creation_input_tokens?: number, cache_read_input_tokens?: number }} [usage]
 * @property {{ status?: string, utilization?: number, rateLimitType?: string, resetsAt?: number }} [rate_limit_info] - rate_limit_event: claude.ai plan utilization
 * @property {{ content?: ContentBlock[] }} [message]
 * @property {string} [task_id] - background-task lifecycle events (task_started/updated/notification)
 * @property {string} [tool_use_id] - the spawning Task tool_use id a task event ties back to
 * @property {string} [status] - task_notification: completed | failed | stopped
 * @property {string} [summary] - task_notification/progress: the worker's result/progress text
 * @property {string} [last_tool_name] - task_progress: tool the worker is currently running
 * @property {{ status?: string, is_backgrounded?: boolean }} [patch] - task_updated changed fields
 */

// ---------- Forms & questions ----------
/** A pick: what it does (`description`), what the owner gains and loses by it (#350).
 * @typedef {{ label: string, description?: string, upside?: string, downside?: string }} ChoiceOption */
/** @typedef {{ question: string, options?: (string | ChoiceOption)[], multiSelect?: boolean }} Question */
/** @typedef {"text" | "textarea" | "number" | "checkbox" | "select" | "multiselect" | "note"} FieldType */
/**
 * @typedef {object} FormField
 * @property {string} id
 * @property {string} [label]
 * @property {FieldType} type
 * @property {ChoiceOption[]} [options]
 * @property {string} [placeholder]
 * @property {boolean} [required]
 * @property {string | number | boolean | string[]} [value]
 * @property {string} [upside] - checkbox only: what the owner gains by ticking it (#350)
 * @property {string} [downside] - checkbox only: what he loses by it
 */
/** @typedef {{ title?: string, description?: string, fields?: FormField[] }} FormSpec */
/** @typedef {{ content: string, status: "pending" | "in_progress" | "completed" }} Todo */

// ---------- Tasks (persistent orchestrator to-do board) ----------
/** @typedef {"how-far" | "way" | "go-live" | "develop" | "branches" | "worktree" | "default-stop" | "base-repo" | "spend" | "remove-issues"} QuestionPreset */
/** The weekly card's own record (#326, ui/server/features/tasks/weekly-card.js): the hub's card
 * (ui/lib/weekly-card.js: run day, report place, findings as number and severity only), the
 * findings the owner's button ticked (their findingId), and the issue filed for each (`filed`, by
 * findingId). `noFindingsRepo`: its issues would go to a public repo, so it can only be closed.
 * `filedIn`: the repo its issues went to.
 * @typedef {import("./weekly-card.js").WeeklyCard & { ticked?: string[], filed?: Record<string, number>, noFindingsRepo?: boolean, filedIn?: string }} WeeklyRecord */
/** The removal card's own record (#296, ui/server/features/tasks/tasks-store.remove.js): `issues`,
 * the board keys it names; `text`, the full listing it shows (each issue, its step, what is deleted,
 * which waiting issue goes on), never cut; `removed`, the issues its Yes removed (kept so a late
 * move of an agent is refused, also after a restart of the server); `restarted`, those op "restart"
 * started again; `outcome`, what the answer did, as the card shows it.
 * @typedef {{ issues: string[], text: string, removed?: string[], restarted?: string[], outcome?: string }} RemovalRecord */
/** A wait answered by Other (#288): the owner's `words`, and `session`, the key (LiveSession.key)
 * of the session they were sent to: the live session holding the issue, else the card's asker, else
 * the answering page's session; absent when none was known (ui/server/features/tasks/tasks-store.wait.js otherClose).
 * @typedef {{ words: string, session?: string }} WaitOther */
/** A change waiting for the next issue (#331): `change`, "<file> — <what>"; `repo`, its repo's
 * workspace name in a project of several repos; `state`, "to do", or "already changed" when the file
 * was changed at once (#334).
 * `files`: the files the owner's order in the chat opened and changed at once (#334).
 * @typedef {{ change: string, repo?: string, state: "to do" | "already changed", files?: string[] }} NextIssueChange */
/** A question option: a plain label, or a label with what it means in this project and what the
 * owner gains (`upside`) and loses (`downside`) by it (#350); a card from before has neither.
 * @typedef {string | { label: string, meaning?: string, upside?: string, downside?: string }} TaskOption */
/**
 * The flow of one issue (plugin/docs/flow/README.md), kept by
 * ui/server/features/tasks/flow-machine.js. Counters never decrease.
 * @typedef {object} FlowState
 * @property {string} issue - canonical issue number, no leading zeros ("8", never "08")
 * @property {string} at - the step or waiting state the issue is in, or "done"
 * @property {string} [from] - waiting-owner / needs-information / waiting-issue only: where it was entered from
 * @property {string} [waitsFor] - waiting-issue only: the canonical issue it waits for; it goes back to `from` in the write in which that issue reaches waiting-proof or done (ui/server/features/tasks/flow-task.js releaseWaiting); dropped by a move
 * @property {number} triage - counted returns Direction → Triage (limit 2); the first visit from Screening is not counted (#213), so 0 does not mean "never triaged"
 * @property {number} fix - code review fix rounds (#217): Review → Fix and Fix → Fix (limit 3)
 * @property {number} [prFix] - PR review fix rounds (#217): Publish → Fix with its review kept (limit 3 plus `fixGranted`); absent on a flow from before #217, which is split at its next move (`fixOld`)
 * @property {"code" | "pr" | "free"} [fixBy] - how Fix was entered (#217): by the code review count, the PR review count, or free (Commit, Ready not published, Proof failed, Publish without a kept review); set on a new entry into Fix, kept on a return from a wait
 * @property {number} [fixOld] - the shared fix total of a flow from before #217, moved here at its next move (history, shown as "earlier fixes n"); both counts then start at 0
 * @property {string} [waitWhy] - waiting-owner only (#230): why the owner is asked now, as the op "flow" `why`, a red slice or a used budget gave it; kept so a lost wait card is rebuilt with it; dropped by a move (ui/server/features/tasks/tasks-store.wait.js withWaitCard)
 * @property {number} [fixGranted] - PR review fix rounds the owner granted over the limit, one per "One more fix round" pick on the wait card of a Publish review (#164; ui/server/features/tasks/tasks-store.js pickMove)
 * @property {ReviewRecord} [review] - the Codex pull-request review that sent the issue from Publish to Waiting for the owner (#164): its head commit, counts and complete text, shown on the wait card (ui/server/features/tasks/tasks-store.review.js writeReview); dropped by a new entry into Fix (flow-machine.js entersFix), kept on a return from a wait
 * @property {SentToFix} [sentToFix] - the Publish review that sent the issue to Fix (#162), saved by that move (ui/server/features/tasks/flow-machine.js enter, owner-granted rounds too); kept through the rounds of that fix (Fix, Commit) and a return from a wait, dropped by any other move out of Publish, a new entry into Fix from Review, Ready not published or Proof failed, and a return to Design (flow-machine.drops.js)
 * @property {boolean} [redesigned] - fix → design was used (allowed once, at the last fix round)
 * @property {string} [placed] - the step the issue entered the flow at, when not Screening
 * @property {"bug" | "small"} [route] - set only on the first move by the main session, with the owner's typed request that says the route's word (ui/server/core/owner-requests.js); absent: today's path. "bug" (#319): the flow starts at Triage and Direction opens only when the Triage record says the cause is found (tasks-store.cause.js); kept through every move. "small" (#324): Contract goes to Build, no Design and no Plan, Build → Review asks no slices; a return to Design drops it (flow-machine.js enter)
 * @property {number} [reds] - small route only (#324): how many times the build failed its checks (tasks-store.slice.js); the RED_LIMIT-th moves the issue to Waiting for the owner; absent when never
 * @property {string} [request] - with `route`: the owner's request the route came from, word for word
 * @property {string} [rejected] - the content fingerprint the commit hook last refused (one fix round per refused content)
 * @property {DesignRecord} [design] - the Design the owner approved (ui/server/features/tasks/design-record.js)
 * @property {DesignKeep[]} [earlierKeep] - the decisions to keep of the approved Design a return to Design dropped (#235, flow-machine.drops.js applyDrop): a re-design must keep each one or name it in dropKeep (design-record.keep.js checkEarlierKeep); cleared by the next approval (design-record.js approve); absent on an older record and when that Design kept none
 * @property {SliceContent[]} [partApproved] - the slices, with their exact content, the owner answered Approve on a re-showing of an approved Design that was not approved as a whole (#292, design-tool.reapprove.js); a later showing folds a slice equal to one at the same place; cleared by the next whole approval (design-record.js approve), dropped by a return to Design (flow-machine.drops.js)
 * @property {DesignAttack} [attack] - the one Codex attack on the approved Design and the owner's answers; survives a later approval inside Design, cleared with the approval by a return to Design from a later step
 * @property {{ design?: string, plan?: string }} [published] - GitHub comment ids (digit strings) of the Design and Plan comments on the issue; kept beside `design` so a new approval and a return to Design replace the same comments
 * @property {number} [v] - FLOW_VERSION (flow-task.js) on a flow started since it existed; absent on an older one
 * @property {{ card: string, answered?: boolean, other?: WaitOther }} [wait] - waiting-owner only: the wait card (board question task id) the store opened on entering, `answered` once the owner's answer on it is recorded (ui/server/features/tasks/tasks-store.wait.js); `other` when that answer was Other (#288); dropped on leaving
 * @property {boolean} [reworked] - build → waiting-owner → design was used (allowed once per issue)
 * @property {{ command: string, cwd: string }} [packageYes] - the package change the owner answered Yes to on the wait card (#179): that exact command in that folder may run while the issue stays at the step; absent on an older task
 * @property {{ command: string, cwd: string }} [packageNo] - the package change the owner answered No to on the wait card (#179); absent on an older task
 * @property {{ command: string, cwd: string, why: string, external: string, said?: "yes" | "no" }} [packageAsk] - waiting-owner only: the package change a worker asked the owner about (#179, the tasks tool's `package`), with why it does not match and the Design's External line as the card shows them; `said` is the owner's pick, set with the move back (tasks-store.wait.package.js); every move drops it (flow-machine.js enter)
 * @property {{ command: string, cwd: string }} [recordsYes] - the record change the owner answered "Yes, change them" to on the record card (#333): that exact command in that folder may run while the issue stays at the step (ui/lib/records-gate.js); every move drops it
 * @property {{ command: string, cwd: string }} [recordsNo] - the record change the owner answered No to on the record card (#333); every move drops it
 * @property {{ count: number, trial: string, command: string, cwd: string, undo: string, said?: "yes" | "no" }} [recordsAsk] - waiting-owner only: the record change an agent asked the owner about (#333, the tasks tool's `records`), as the card shows it; `said` is the owner's pick, set with the move back (tasks-store.wait.records.js); every move drops it (flow-machine.js enter)
 * @property {boolean} [acceptKnown] - waiting-owner from Fix only (#240): the agent asks the owner to accept the known problems its why names (the tasks tool's `accept: true`); the card offers "Go on at Fix" and "Accept" (ui/server/features/tasks/tasks-store.wait.accept.js); absent on every other wait; every move drops it (flow-machine.js enter)
 * @property {BlockedRecord} [blocked] - a Publish failure nothing can repair (ui/server/features/tasks/flow-blocked.js); dropped by a move
 * @property {CommentsRecord} [comments] - the last mcp__ui__pr_comments result (#165): one row per unresolved review comment of the issue's open pull requests; replaced by each run (ui/server/features/tasks/tasks-store.comments.js writeComments), kept through moves; absent on an older task (no table)
 * @property {"merged"} [landing] - what the Publish → Waiting for the proof check saw land (#155, publish-check.js landingOf); kept through Proof and Done, cleared by a move back to a step before Proof
 * @property {string} [landAfter] - ISO time an outside landing's commit must follow (#191): set at each new entry into Fix (not a return from a wait) and at a return to Design (flow-task.outside.js stampLandAfter); before #340 also at Design → Plan (an old stamp: flow-task.outside.js landFloor then reads the Design approval time); absent on a flow placed at a later step, where the citing commit itself qualifies
 * @property {string} [plannedAt] - ISO time the issue entered Plan from Design (#340, flow-task.outside.js stampLandAfter); sets no floor for an outside landing, only which steps it skipped; dropped by a return to Design; absent on an older flow
 * @property {string[]} [skippedSteps] - the steps an outside landing into Proof skipped (#340): "design", "plan", in that order (flow-task.outside.js skippedOf); kept through Proof, Fix and Proof again, dropped by a return to Design; the title ends with "code skipped …"; absent when none and on an older flow
 * @property {OutsideLanding | OutsideLanding[]} [outside] - the commit an outside landing moved the issue to Proof with (#191, flow-task.outside.js outsideGate, tasks-store.outside-land.js landOutside), set with `landing: "merged"`; cleared with `landing` by a move back to a step before Proof (flow-task.landing.js). One record, or one per repo when 2+ repos landed (#198); read only through outsideList (flow-task.outside.js)
 * @property {number[]} [adopted] - the pull requests the owner adopted on the adopt card (#221): set by the pick's move Waiting for the owner → Publish to the numbers that card listed (ui/server/features/tasks/flow-machine.js adoptCarry); Publish merges only these (ui/server/mcp-tools/publish-tool.adopt.js) and its exit check waits only for these (publish-check.adopted.js); kept through Publish's waits, Fix and Commit, dropped by a return to Design (flow-machine.drops.js)
 * @property {import("./stop-points.js").StopId} [howFar] - the issue's How far stop (#278), saved by each move into Contract (ui/server/features/tasks/tasks-store.howfar.js): the owner's answered How far card for the issue, else the project's default stop; kept through every later move; the adopt pick writes it with its card (tasks-store.wait.adopt.js adoptWrite). flow-objective.js issueStop and the contract check (issuekit-record.js checkHowFar) read it first; absent on a flow that entered Contract before it existed
 * @property {"screening" | "direction"} [closedFrom] - an issue closed on GitHub before Contract (#215): the step it left for Done, from that step or from Waiting for the owner entered from it. The store sets it only once `gh issue view` on the issues repo reads CLOSED (tasks-store.early.js); flow-machine.js move() takes that Done only with it. Not a delivery; absent on every other flow
 * @property {ProofRun} [proofRun] - the proof run (#241): who an agent started the proof with and how often (ui/server/features/tasks/proof-run.js); kept between Proof and Waiting for the proof, a restart too; only its `notice` into Fix or Proof failed; dropped by every other move (proof-run.carry.js)
 * @property {string} [session] - the SDK session id (#327; the key before it, read as no session) of the session whose agent last moved the issue (#271): set by every agent move (op "flow", ui/server/features/tasks/flow-task.js setFlow), never by the owner's card answer or a move of the server's own; while that session is live, another session's move, slice mark, op next and publish on the issue are refused (ui/lib/flow-key.js heldByOther); absent on an older flow, which is free
 * @property {HeldRecord[]} [held] - client records written through the library tool before the issue had a change folder (#76); the library tool's `land` writes them there at Build
 * @property {LandedEntry[]} [landed] - the records the library tool's `land` wrote into the change folder for this issue (#76); land rewrites or removes only these, and only while their bytes are the ones it wrote
 * @property {LandedEntry[]} [landedInternal] - the internal decisions to keep written into the project folder at approval (#76); same rule, its own place
 * @property {RecordComment[]} [recordComments] - a project built outside the hub (#294): the issue comment of each client record of the issue (ui/server/features/tasks/record-comments.js); absent on an older flow, read as an empty list
 */
/**
 * The comment that gives an outside builder one client record (#294, FlowState.recordComments).
 * `repo`: the code repo (owner/name) the file goes in; `child`: its workspace child, when the
 * record names one; `path`: the file inside that repo; `sha`: sha256 of the posted record without
 * its `generated` stamp; `edit`: an amend or replace result, not a stored record of the flow;
 * `withdrawn`: its record left the issue, and the comment says so.
 * @typedef {object} RecordComment
 * @property {string} repo
 * @property {string} [child]
 * @property {string} path
 * @property {string} id
 * @property {string} sha
 * @property {boolean} [edit]
 * @property {boolean} [withdrawn]
 */
/**
 * The proof run of an issue (#241, FlowState.proofRun). `session`: the LiveSession.key of the last
 * start's session (a session that is gone does not hold the run); `tries`: the starts so far (3 at
 * most); `at`: ISO time of the last start; `notice`: the one laptop notice raised for the issue
 * (the status alerts carry it to the hub), its time and its text.
 * @typedef {{ session?: string, tries: number, at?: string, notice?: { at: string, text: string } }} ProofRun
 */
/**
 * The commit of an outside landing (#191): the local repository folder it was found in (absolute
 * path), the ref (e.g. "main" or "origin/main") and the full commit sha.
 * @typedef {{ repo: string, ref: string, sha: string }} OutsideLanding
 */
/**
 * The saved review-comments table of an issue (#165, FlowState.comments).
 * @typedef {object} CommentsRecord
 * @property {string} at - ISO time of the run
 * @property {{ pr: number, head: string }[]} prs - each pull request read, with the head commit the verdicts judged
 * @property {CommentRow[]} rows - one per unresolved review comment
 */
/**
 * One review comment and its two verdicts (#165).
 * @typedef {object} CommentRow
 * @property {number} pr - the pull request number
 * @property {string} commentId - the comment's GitHub node id
 * @property {string} threadId - its review thread's node id
 * @property {string} bodySha - sha256 hex of the comment body (pr-comments.read.js bodySha); an edited comment has another
 * @property {string} author - the login, bots too ("ghost" when GitHub has none)
 * @property {string} path - the file the thread is on
 * @property {number | null} line - its line, null when GitHub gives none
 * @property {string} excerpt - the first characters of the comment body, one line, for the list (ui/lib/pr-comments-text.js)
 * @property {string} onPr - "unresolved" or "unresolved, outdated"
 * @property {string} inCode - present | already fixed | not applicable
 * @property {string} fresh - the fresh agent's verdict and its one-sentence why
 * @property {string} codex - the Codex verdict and its one-sentence why
 * @property {string} fix - the proposed fix in one sentence, or "none"
 * @property {string} [incomplete] - why a verdict is missing (failed, late or too large run); the row does not count
 * @property {string} [reviewer] - who gave the `codex` verdict when it was not Codex (#272: "Claude reviewer", also when its run failed); absent means Codex, as on every row saved before
 */
/**
 * @typedef {object} ReviewRecord
 * @property {string} head - the head commit the review judged
 * @property {{ p0: number, p1: number, p2: number, p3: number }} counts - its finding counts
 * @property {string} text - the review's complete findings text (codex-tool.js runPrReview `findings`)
 * @property {ReviewFinding[]} [findings] - its `## [P0..P3]` blocks with ids (#162), read from `text` when the review is kept (tasks-store.review.js writeReview); absent when the text cannot be read and on a review kept before #162
 * @property {boolean} [asked] - the publish tool gave its FINDINGS answer for this review (#162): the next publish call on the same head routes by the judged findings
 * @property {number} [mainPr] - set on a review of the develop → main pull request (#189): its number; absent on a review of the issue's own pull request
 * @property {string} [repo] - the workspace child whose pull request it reviewed (#198); absent: the project's one repo. It applies only to the same repo and head (tasks-store.review.js reviewIsOf)
 * @property {number} [pr] - set on a review of an adopted pull request (#221): its number (publish-tool.stopped.js reviewOfRun); absent on a review of the issue's own pull request
 */
/**
 * @typedef {object} ReviewFinding
 * @property {string} id - "F1"… in block order (design-findings.js parseDesignFindings)
 * @property {"P0" | "P1" | "P2" | "P3"} severity
 * @property {string} title
 * @property {string} text - the whole block
 * @property {FindingRejection} [rejection] - set by mcp__ui__reject_finding (senior-analyst only), posted on the pull request before it is saved
 * @property {"stands" | "fix"} [owner] - the owner's answer to a rejected P0: "Rejection stands" or "Fix it"
 * @property {true} [carried] - a rejection that stands carried by a re-check from the review before it (codex-tool.pr-recheck.js mergeRecheck): not in this review's `counts` nor `text`, never judged again
 */
/**
 * @typedef {object} P0Shown
 * @property {string} head - the head commit of the review whose finding the card shows (ReviewRecord.head)
 * @property {string} id - the id of the rejected P0 the card shows (ReviewFinding.id)
 */
/**
 * @typedef {object} FindingRejection
 * @property {"not-caused" | "cannot-happen"} kind
 * @property {string} reason
 * @property {string} evidence - `path:line` that exists in the commit `head`
 * @property {string} head - the head of the review it judged (ReviewRecord.head)
 * @property {string} by - the agent that rejected it
 * @property {string} at - ISO time
 */
/**
 * @typedef {object} SentToFix
 * @property {string} head - the head commit of the Publish review that sent the issue to Fix (ReviewRecord.head)
 * @property {string} findings - that review's complete findings text (ReviewRecord.text)
 * @property {ReviewFinding[]} [list] - that review's findings with their ids, rejections and owner answers (ReviewRecord.findings), when it had them; the re-check reads its ids from here, from `findings` only without it (codex-tool.pr-recheck.js recheckPin)
 * @property {string} [repo] - that review's repo (ReviewRecord.repo, #198): only a review in the same repo is a re-check of it (codex-tool.pr-recheck.js sentToFixFor)
 * @property {number} [pr] - that review's adopted pull request (ReviewRecord.pr, #221): only a review of the same pull request is a re-check of it (publish-parts.pr.js sentFor)
 */
/**
 * @typedef {object} BlockedRecord
 * @property {string} key - what was tried: head commit + refusal code (blockedKey)
 * @property {string} code - the refusal code
 * @property {string} text - the exact refusal text
 * @property {string} part - the Publish chain part that refused
 * @property {string} at - ISO time of the refusal
 * @property {number} [tries] - the agent's own tries of a self-retry refusal (#177, flow-blocked.js SELF_RETRY); missing = 1
 * @property {string} [repo] - the workspace child whose publish refused (#198, also in `key`); absent: the project's one repo
 */
/**
 * One record a land wrote (#76): its `kind/slug` and the sha256 of the file bytes land wrote. The
 * older string-only form (`kind/slug`) is still read, as "hash unknown". `repo`: the workspace child
 * whose change folder holds the file (#198); an entry without it (written before) is read in every repo.
 * `earlier`: a file an earlier flow of the issue landed (#214), `sha256` null (hash unknown): never
 * removed or rewritten by land.
 * @typedef {string | { id: string, sha256: string | null, repo?: string, earlier?: true }} LandedEntry
 */
/**
 * A client record held on a flow until its change folder exists (#76): the complete `new` input,
 * already checked as a direct write is. `by` is the agent that called the library tool.
 * @typedef {object} HeldRecord
 * @property {"business-rules" | "decisions" | "findings"} kind
 * @property {string} slug
 * @property {string} [title]
 * @property {string} description
 * @property {string} [status]
 * @property {string[]} [tags]
 * @property {{ why?: string, context?: string, rejected?: string, consequences?: string }} sections
 * @property {string} [by]
 * @property {string} [repo] - the workspace child whose change folder it lands in (#198); absent: the only one with a change folder
 */
/**
 * The eight text lines of a Design; "no change" / "none" are valid answers.
 * @typedef {object} DesignLines
 * @property {string} ui
 * @property {string} api
 * @property {string} server
 * @property {string} db
 * @property {string} external
 * @property {string} deploy
 * @property {string} test - test and proof
 * @property {string} notDelivered - what the contract asked and this Design does not deliver, or "none"
 */
/** One slice of a Design. `together`: the numbers of the other slices it can be built together
 * with, two-way, sorted, never empty; absent when none (as on a slice saved before the field).
 * `reds`: how many times its Build failed its checks (#83), absent when never.
 * @typedef {{ n: number, title: string, text: string, together?: number[], done: boolean, reds?: number }} DesignSlice */
/** A slice's content alone, as a screen shows it and a partial approval keeps it (#292).
 * @typedef {{ n: number, title: string, text: string, together?: number[] }} SliceContent */
/**
 * An approved Design, kept on the FlowState.
 * @typedef {object} DesignRecord
 * @property {DesignLines} lines
 * @property {DesignSlice[]} slices - numbered 1..k in order
 * @property {string} approvedAt - ISO timestamp of the owner's approval
 * @property {boolean} [lossAccepted] - true only when the owner accepted a "Not delivered" loss
 * @property {DesignKeep[]} [keep] - the decisions to keep (#76); absent when none
 */
/** One decision to keep of a Design (#76): a tech decision that outlives the change and becomes a
 * `decisions` record (ui/server/features/tasks/design-record.keep.js). `sentence`: the decision;
 * `audience`: where its record goes (client: with the change; internal: the project's own folder).
 * `repo`: the workspace child a client record lands in (#198, as HeldRecord's).
 * @typedef {{ sentence: string, why: string, audience: "client" | "internal", title?: string, repo?: string }} DesignKeep */
/** One finding of a Codex design attack (ui/server/integrations/codex/design-findings.js); `text` is
 * the whole block as Codex wrote it. `kind` is the heading's
 * `[business]`/`[tech]` mark; absent on an attack saved before kinds, read as tech (`findingKind`).
 * @typedef {{ id: string, severity: "P0" | "P1" | "P2" | "P3", kind?: "business" | "tech", title: string, text: string }} DesignFinding */
/**
 * The one Codex attack on an approved Design (ui/server/features/tasks/design-record.js).
 * @typedef {object} DesignAttack
 * @property {string} at - ISO timestamp of the attack
 * @property {string} [file] - path of Codex's full text
 * @property {string} [reviewer] - the Claude reviewer that attacked with Codex switched off, e.g. "Claude claude-fable-5-2" (#272); absent: Codex did
 * @property {DesignFinding[]} findings - may be empty
 * @property {Record<string, { answer: "change" | "leave", at: string, view?: "agree" | "disagree", why?: string }>} answers - the owner's answer per KEPT finding id (a dropped finding has none); `view` and `why` are the agent's view of the finding, saved with the answer (absent on a record from before views)
 * @property {Record<string, { by: "product-owner" | "senior-analyst", why: string, at: string }>} [drops] - the findings dropped before the owner's answers, per finding id: the product-owner drops only business findings, the senior-analyst only tech ones; absent = nothing dropped
 * @property {string} [noneKeptOkAt] - ISO timestamp of the owner's OK of the "0 kept, N dropped" screen, saved only when every finding was dropped
 * @property {string} [otherAt] - ISO timestamp of the owner's Other on a findings screen (#288): the Design must be approved again after it
 */
/** The agent's view of one finding: agree or disagree, and one sentence why.
 * @typedef {{ view: "agree" | "disagree", why: string }} FindingView */

/**
 * The objective's tag: how a set of issues runs (ui/server/features/tasks/tasks-store.js setObjective).
 * @typedef {object} ObjectiveTag
 * @property {"parallel" | "serial"} shape - the issues move side by side, or one after another
 * @property {number} limit - parallel: how many issues move at once (a guideline, a positive integer)
 * @property {Array<{ issue: number | string, mark?: "done" | "dropped" }>} issues - the request's issues in its order, no duplicates; `mark` is set when the issue's flow closes. A bare issue is a number (`84`, old boards too); a repo key of a multi-repo project is its text (`"x#84"`, #265)
 */

/**
 * A task in the right-rail board, persisted to <project>/.xenomoon/tasks.json.
 * @typedef {object} Task
 * @property {string} id - short slug, e.g. "t3"
 * @property {string} title
 * @property {"agent" | "user"} owner - who must do it
 * @property {"pending" | "in_progress" | "done"} status
 * @property {string} [note] - optional one-line detail
 * @property {string} [why] - owner decision card (#230): why the owner is asked now (ui/lib/card-context.js contextRefusal)
 * @property {string} [agent] - internal: creating agent ("main" | "background" | a subagent_type), used to close a sub-agent's tasks when it finishes
 * @property {string} [agentId] - internal: a helper's own id (the sub-agent grant hook's `agent_id`, #262); its op complete_open closes only the tasks with its label and this id. Absent on the main agent's tasks and on older tasks
 * @property {"question" | "objective" | "flow"} [kind] - "question": filed via mcp__ui__ask (async human-gate), renders an answer input; "objective": the human's standing ask for this session, pinned first on the board and echoed first in every tasks-tool result (at most one open per session, `session`); "flow": the state of one issue in the flow (`#84 · step · counters`), one open per issue, changed or closed only by the tasks tool's op "flow"
 * @property {ObjectiveTag} [tag] - objective only: how the set of issues of the request runs (set by the tasks tool's op "objective")
 * @property {string} [session] - the SDK session id of the chat the task belongs to (#327; a goal since #271): set by the tasks tool's add and op "objective"; only that session's agent sees, changes and closes it (ui/lib/task-reach.js inReach), and it comes back when that chat is reopened. A goal or task with none is shared by every session (a board from before #327, or a session the server start no longer knows, tasks-store.reach.js)
 * @property {true} [persistent] - set only by the owner (#327): his pin on the page, or the main agent's `persistent` on his typed word; every session sees it, close-all never closes it and no agent removes it; `session` is kept, so an unpin gives it back to its chat
 * @property {FlowState} [flow] - flow only: the issue's step, waiting state and counters (ui/server/features/tasks/flow-machine.js)
 * @property {TaskOption[]} [options] - question only: suggested answers the user can one-click (clamped by ui/lib/question-preset.js clampOptions)
 * @property {string} [answer] - question only: the user's answer (set via task_update; the orchestrator relays it)
 * @property {string} [askedBy] - question only: the SDK session id (#327; the key before it, read as no session) of the session whose ask tool filed it, or whose op (a tool call or a page message) opened the wait card; the answer turn goes to that session while it is live, else to the session of the page that answered (#156). Absent on older tasks.
 * @property {string} [other] - question only (#288): the owner's Other answer, his own words (task_update with `typed: true`, or text that is no option label); the question is done and has no `answer`: Other moves, approves and saves nothing; at most 1000 characters (ui/server/features/tasks/tasks-store.other.js)
 * @property {string} [ownWords] - preset question only: the label of a click that could not be recorded, or words kept on a task from before #288; never the answer (ui/server/features/tasks/tasks-store.setup.js keepOwnWords)
 * @property {QuestionPreset} [preset] - question only: a fixed owner question built from ui/lib/ways-of-working.js; separate from `kind`, which stays "question"
 * @property {string} [repo] - preset question only: the repo it is about, `owner/name`
 * @property {string} [project] - "spend" question only (#259): the folder of the project that asked; the owner's click writes the list there (ui/lib/spend-answer.js spendTarget)
 * @property {string[]} [commands] - "spend" question only (#259): the commands the card lists; "Save these commands" adds them to `policy.spendPatterns`
 * @property {number | string} [issue] - preset question, wait card, free question, ASYNC TODO or agent task (#305: the board draws it under that issue's row) only: the issue it is about (a free question's or ASYNC TODO's title then reads "#N: …", #211); a number, or a repo key as its text (`"x#12"`, #265; ui/lib/question-preset.js cardIssue)
 * @property {string} [findings] - wait card of a Publish review only (#164): the counts line, then the review's complete text; never cut, never replaced by the owner's words (ui/server/features/tasks/tasks-store.wait.js withWaitCard)
 * @property {{ head: string, counts: ReviewRecord["counts"], mainPr?: number, repo?: string }} [reviewed] - beside `findings`: the head and counts the card shows, for a develop → main review its pull request (#189), and the review's repo (#198); "Merge as it is" (or "Do not merge") answers these and nothing else (tasks-store.wait.js acceptOf)
 * @property {P0Shown} [rejectedP0] - wait card of a rejected P0 only (#162): the review head and the finding id it shows; the owner's answer lands on that finding only, and a card whose head or finding no longer matches is closed as stale with nothing saved (tasks-store.wait.p0.js p0Answer)
 * @property {RemovalRecord} [removal] - "remove-issues" question only (#296): what the card names and what its answer did
 * @property {WeeklyRecord} [weekly] - the weekly card only (#326, a question with no preset): the hub's card, its ticks and the issues filed
 * @property {NextIssueChange} [nextIssue] - a waiting row only (#331): a change to CLAUDE.md, .gitignore or library entries that gets no issue of its own and joins the next real issue (ui/server/features/tasks/next-issue.js); filed by the main agent's op "add", owned by no agent or chat, closed once it is in an issue's contract
 * @property {true} [wait] - question only: the wait card of the issue's stay in Waiting for the owner; only the owner's answer from the page records it (ui/server/features/tasks/tasks-store.wait.js isWaitCard; the page's twin is card-rules.js isWaitCard)
 * @property {string} created - ISO timestamp
 */

// ---------- Promotions (project-local → framework plugin) ----------
/**
 * A promotion request, persisted to <project>/.xenomoon/promotions.json — the
 * deterministic record of a capability asked to be promoted into the plugin.
 * @typedef {object} Promotion
 * @property {string} id - short slug, e.g. "p3"
 * @property {"tools" | "skills" | "agents" | "library"} kind
 * @property {string} name - the capability's project-local name (tools/ file, skill dir, or agent .md);
 *   for kind `library`, the record as `<kind>/<slug>`
 * @property {string} [reason] - one line: why it's broadly useful beyond this project
 * @property {"requested" | "approved" | "rejected" | "promoted"} status
 * @property {string} [by] - requesting agent label
 * @property {string} at - ISO timestamp of the last state change
 * @property {{ relPath: string, source: { file: string, audience: string, sha256: string }, packSha256?: string }} [lesson] -
 *   kind `library`, once promoted: where it lands in the pack, the project file it came from and
 *   that file's sha256 at promotion, and the sha256 of the pack text it published (never a text);
 *   a row without `packSha256` is never settled
 * @property {string} [pr] - kind `library`, once promoted: the pull request URL
 * @property {string} [error] - kind `library`: the last failed run's sentence (cleared by a success)
 */

// ---------- Autonomous Mode ----------
/** A standing "Main Goal" the hive self-drives toward, with a recurring check loop.
 * Persisted in .xenomoon/autonomous.json; mirrored to the client store for the header flag.
 * @typedef {object} Autonomous
 * @property {boolean} active        - the ON/OFF flag the header badge reflects
 * @property {string} goal           - the Main Goal text
 * @property {number} intervalMs     - check cadence (default 5 min)
 * @property {string | null} startedAt   - ISO when turned on
 * @property {string | null} lastCheckAt - ISO of the last check tick
 * @property {number} checks         - how many check ticks have fired
 * @property {string | null} status  - "running" | "paused" | "complete" | latest progress note
 * @property {string | null} report  - final report once the goal is judged met
 */

// ---------- Pulse ----------
/** One thing Pulse found that has not landed. `id` is STABLE across beats (so the same
 * condition is recognisably the same thing) and `fp` fingerprints only the fields that decide
 * the action — a beat fires for a NEW id or a CHANGED fp, never for state that merely still
 * exists. `act`/`ask`/`note` is decided in code, not by the model.
 * @typedef {object} PulseItem
 * @property {string} id    - stable, e.g. "pr:271:idle" / "branch:fix/x:unpushed"
 * @property {string} fp    - fingerprint of the action-deciding fields
 * @property {"act" | "ask" | "note"} action
 * @property {string} title - one line, human-facing
 */
/** Pulse — the ambient landing sweep. Persisted in .xenomoon/pulse.json. The broadcast view
 * omits `seen` (the delta map); see publicPulse() in pulse-store.js.
 * @typedef {object} Pulse
 * @property {boolean} active            - armed (the LED's on/off)
 * @property {boolean} sleeping          - slept after `flatBeats` flat beats; a human turn re-arms
 * @property {number} intervalMs         - beat cadence (default 10 min)
 * @property {"project" | "forge" | "both"} scope
 * @property {string | null} startedAt   - ISO when armed
 * @property {string | null} lastBeatAt  - ISO of the last beat
 * @property {string | null} nextBeatAt  - ISO the next beat is due (LED tooltip)
 * @property {number} beats              - beats since armed
 * @property {number} flatBeats          - CONSECUTIVE beats that found nothing new
 * @property {number} found              - items injected on the last beat
 * @property {number} suppressed         - items seen but unchanged on the last beat
 * @property {string | null} lastError   - last check failure, surfaced not swallowed
 * @property {Record<string, string>} seen - id -> fingerprint; the delta memory
 */

// ---------- Owner rules ----------
/** One line written when an owner switch answered for him (#222).
 * @typedef {{ at: string, text: string }} OwnerRuleLine */
/** The owner's two switches of one session, both off by default, and its lines (the newest 20).
 * Held on the live session; saved per SDK session id in .xenomoon/owner-rules.json.
 * @typedef {{ findings: boolean, design: boolean, lines: OwnerRuleLine[] }} OwnerRules */
/** Server -> browser: the session's owner rules, a snapshot (on change and on resync).
 * @typedef {{ type: "ownerRules" } & OwnerRules} OwnerRulesMsg */

// ---------- WebSocket messages ----------
/** The fixed-shape screen the owner approves a technical Design on (issue #113): the Design itself
 * (its eight lines and its slices) or Codex's findings on it. The browser draws it; the agent only
 * fills the data. Screen "findings" lists only the KEPT findings; `dropped` (absent = none) lists
 * the dropped ones with who and why, shown behind a toggle; no finding and ≥1 dropped is the
 * "0 kept, N dropped" screen. On a re-showing of an approved Design (#292): a slice with
 * `approved: true` is unchanged since the owner approved it and is not asked; `changed` names the
 * changed line ids, the indexes of the changed or new decisions to keep and the removed slices.
 * @typedef {(
 *   | { screen: "design", issue: number | string, title: string, lines: Array<{ id: string, label: string, text: string }>, slices: Array<{ n: number, title: string, text: string, together?: number[], approved?: true }>, loss: boolean, keep?: DesignKeep[], changed?: DesignChanged }
 *   | { screen: "findings", issue: number | string, title: string, findings: Array<{ id: string, serious: "must fix" | "should fix" | "small", wrong: string, happens: string, suggests: string, upside?: string, downside?: string, original: string, view: FindingView["view"], why: string }>, dropped?: Array<{ id: string, by: "product-owner" | "senior-analyst", why: string }>, reviewer?: string }
 * )} DesignScreen */
/** What a re-showing changed since the owner's approval (#292).
 * `removedKeep`: the approved decisions to keep this rewrite removes, by title (else sentence).
 * @typedef {{ lines: string[], keep: number[], removed: Array<{ n: number, title: string }>, removedKeep: string[] }} DesignChanged */
/** The owner's answer on a DesignScreen, sent as `payload.values` of a reply. Screen "design": one
 * answer per asked slice (key "1" when there is one slice); `lines` when a re-showing asks no slice
 * ("Approve the changed lines" or "Change", #292); screen "findings": one per kept finding id,
 * or, on the "0 kept, N dropped" screen, the owner's OK. On any screen, Other (#288): his words,
 * which approve nothing (on a findings screen the Design must be approved again).
 * @typedef {(
 *   | { slices: Record<string, "approve" | "change">, lines?: "approve" | "change", loss?: "accept", change?: string }
 *   | { findings: Record<string, "change" | "leave">, change?: string }
 *   | { noneKeptOk: true }
 *   | { other: string }
 * )} DesignAnswer */
/** Server -> browser: draw the Design screen. Joins the ServerMsg union with the websocket/reducer
 * wiring (eslint's exhaustive-switch rule needs a "design" case there the moment it does).
 * @typedef {{ type: "design", id: number, boot: string, input: DesignScreen, agent?: string } & Stamped} DesignMsg */
/** A chat turn read from a stored transcript (ui/lib/chat-items.js): a cold resume seeds the
 * session's chat timeline with them (ui/lib/chat-timeline.js seed).
 * @typedef {{ role: "user" | "assistant", text: string }} HistoryItem */
/** What a chat entry is: the owner's typed turn, main's text, a banner, a board question card, an
 * approval card (ask, form, design, permission) or the Plan card.
 * @typedef {"user" | "agent" | "banner" | "board" | "card" | "plan"} ChatEntryKind */
/** One chat entry with its place (#176). The server stamps it once, in createLogger's deliver
 * (ui/lib/chat-timeline.js): `at` is the server time in ms (a board card: its task's `created`),
 * `seq` the session's counter. The page orders its chat by `at`, then `seq`, and the same `seq`
 * replaces (ui/app/src/core/chat-entries.js addEntry). `owner`: only the owner may read it (#222),
 * never written to a log. A card entry names its card by `id` and `boot`; `note` is its answer note.
 * `todos` (kind "plan" only): the latest non-empty TodoWrite list, the same items the TodoWrite
 * event gives, updated in place by each later non-empty list, so a reload still draws the Plan.
 * @typedef {{ at: number, seq: number, kind: ChatEntryKind, text?: string, who?: string,
 *   cid?: string, taskId?: string, id?: number, boot?: string, note?: string, paths?: true,
 *   owner?: true, todos?: Todo[] }} ChatEntry */
/** The chat entries a server message carries (#176); absent on a message that adds none.
 * @typedef {{ entries?: ChatEntry[] }} Stamped */
/** Server -> browser: the typed user turn with this client turn id was accepted and queued; it
 * carries the turn's text, from which the server makes the owner's chat entry (#176).
 * @typedef {{ type: "user_ack", cid: string, text: string } & Stamped} UserAckMsg */
/** Server -> browser, to every connected page of the project: its setup has started (the
 * `start_setup` click, first-boot.js startSetup), so each page hides its setup notice (the page's
 * connection hook clears `needsSetup` in its project-info store; the reducer keeps no state for it).
 * @typedef {{ type: "setup_started" }} SetupStartedMsg */
/** One in-flight sub-agent in the authoritative running-strip snapshot. The server
 * owns this set (its `runningByTask` map); the client reconciles `state.running`
 * against it so a missed lifecycle event self-heals on the next snapshot.
 * @typedef {{ taskId: string, toolUseId: string, label: string, desc: string, started: number, background: boolean }} RunningAgentWire */
/** A permission card's button: "once" (allow this call), "always" (allow and remember), "deny".
 * The server lists them in the card's message (ui/lib/permission-buttons.js).
 * @typedef {"once" | "always" | "deny"} PermissionButton */
/**
 * Server -> browser. Discriminated on `type`. A message that adds chat entries carries them
 * stamped (`Stamped`, #176); a board question card's place is a "board" entry of `tasks`. A
 * `history` carries the session's chat timeline as entries. An `event`'s `agent` names the worker
 * a task_notification settles (its running chip label).
 * @typedef {(
 *   | ({ type: "status", text: string, ownerRule?: true } & Stamped)
 *   | ({ type: "event", message: SdkEvent, agent?: string } & Stamped)
 *   | ({ type: "ask", id: number, boot: string, input: { questions?: Question[] }, agent?: string } & Stamped)
 *   | ({ type: "form", id: number, boot: string, input: FormSpec, agent?: string } & Stamped)
 *   | ({ type: "permission", id: number, boot: string, toolName: string, input: ToolInput, agent?: string, reason?: string, buttons?: readonly PermissionButton[] } & Stamped)
 *   | { type: "policy", value: string }
 *   | { type: "history", entries: ChatEntry[] }
 *   | ({ type: "tasks", tasks: Task[] } & Stamped)
 *   | { type: "task_refused", id: string }
 *   | { type: "running", agents: RunningAgentWire[] }
 *   | { type: "promotions", items: Promotion[] }
 *   | ({ type: "permission_denied", toolName: string, agent?: string, target?: string, reason?: string, background?: boolean } & Stamped)
 *   | { type: "context", percentage: number, totalTokens: number, maxTokens: number }
 *   | { type: "compactHint", show: boolean }
 *   | { type: "hermes", phase: "start" | "progress" | "done", runId?: string, text: string, persona?: string }
 *   | { type: "extAgent", agentId: string, label: string, color?: string, phase: "start" | "progress" | "done", runId?: string, text: string }
 *   | { type: "session", id: string | null, key?: string }
 *   | { type: "session_closed", reason: "stopped" | "replaced" | "gone" }
 *   | { type: "hello", buildId: string | null, boot: string }
 *   | ({ type: "reply_result", boot?: string, note?: string } & ReplyResult & Stamped)
 *   | { type: "autonomousMode", payload: Autonomous }
 *   | { type: "pulse", payload: Pulse }
 *   | { type: "idle" }
 *   | { type: "session_names" }
 *   | UserAckMsg
 *   | DesignMsg
 *   | SetupStartedMsg
 *   | OwnerRulesMsg
 * )} ServerMsg */

/** A row in the activity log. `color` (optional) is an inline pill color — used by Hermes
 * persona rows to tint `--hermes-pill` per persona without a CSS class each.
 * @typedef {{ kind: string, agent: string, child?: string, verb?: string, text?: string, detail?: string, color?: string }} LogEntry */

// ---------- Server-internal plumbing ----------
/** A reply from the browser to a paused interaction (ask / form / permission). `other`: a form's
 * Other (#288), the owner's words apart from the field values; it approves nothing.
 * @typedef {{ answers?: Record<string, string>, values?: Record<string, unknown>, other?: string, cancelled?: boolean, allow?: boolean, always?: boolean }} Reply */
/** An outgoing server -> browser message; logged then serialized.
 * @typedef {{ type?: string, message?: { type?: string, subtype?: string }, [key: string]: unknown }} OutMsg */
/** Browser -> server messages. `built` on a user_input (#319): the page built the text itself (the
 * transcript window's prompt and the like), so it is not the owner's typed request; the chat box sends none.
 * @typedef {(
 *   | { type: "user_input", text: string, images?: Array<{ media_type: string, data: string }>, files?: Array<import("./dropped-files.js").DroppedFile>, cid?: string, built?: boolean }
 *   | { type: "reply", id: number, boot: string, payload: Reply, note?: string }
 *   | { type: "policy", value: string }
 *   | { type: "task_update", op: "update" | "remove", id: string, status?: string, answer?: string, typed?: boolean, persistent?: boolean }
 *   | { type: "promotion_decide", id: string, decision: "approved" | "rejected" }
 *   | { type: "promotion_run", id: string }
 *   | { type: "stop" }
 *   | { type: "stop_task", taskId: string }
 *   | { type: "compact" }
 *   | { type: "start_setup" }
 *   | { type: "autonomous_mode", action: "start" | "stop", goal?: string }
 *   | { type: "pulse_mode", action: "start" | "stop" | "now" }
 *   | { type: "owner_rules", findings?: boolean, design?: boolean }
 * )} ClientMsg */
/** A card's tool's own verdict on an owner reply (PendingEntry.apply, #132).
 * @typedef {{ applied: boolean, reason?: string }} ApplyOutcome */
/** What applyAnswer returns and the page gets as `reply_result` (#132): `reason` only when not applied.
 * @typedef {{ id: number, applied: boolean, reason?: string }} ReplyResult */
/** Pauses the session, sends the prompt, resolves when the browser replies. `apply` (optional) is the
 * tool's applier: it sees the reply first, and a refused reply leaves the card open (#132).
 * @typedef {(type: string, payload: Record<string, unknown>, apply?: (reply: Reply) => ApplyOutcome) => Promise<Reply>} WaitFor */
/** A single line from a Claude Code .jsonl transcript (the subset we read).
 * @typedef {{ type?: string, isSidechain?: boolean, uuid?: string, timestamp?: string, message?: { content?: string | Array<{ type?: string, text?: string }> } }} TranscriptEntry */

export {};
