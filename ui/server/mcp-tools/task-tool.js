// Tasks tool: the orchestrator's control surface over its persistent to-do
// list (see tasks-store.js). Unlike mcp__ui__form, it does NOT pause the
// session — it mutates the store, broadcasts the new list to the browser, and
// returns immediately. Tasks can be owned by the agent or handed to the user.
import { tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import {
  applyTaskOp,
  closeOpenAgentTasks,
  readTasks,
  summarize,
} from "../features/tasks/tasks-store.js";
import { RED_LIMIT } from "../features/tasks/design-record.js";
import {
  DONE,
  FIX_LIMIT,
  FLOW_IDS,
  TRIAGE_LIMIT,
  WAITING_ISSUE,
} from "../features/tasks/flow-machine.js";
import { continueOp, isPaused, pauseNoticeFor, pauseOp } from "../features/tasks/pause.js";
import { moreWorkLine, projectBuildOutside } from "../features/tasks/more-work.js";
import { isHelperSmallOp, LOST_NUMBERS, shortAnswer } from "../features/tasks/short-answer.js";
import { postRecordComments, realPostDeps, writeComment } from "../features/tasks/record-comments.js"; // prettier-ignore
import { PROJECT_DIR } from "../core/config.js";
import { runningNow } from "../core/http/status.js";
import { findByKey, liveSessions } from "../core/registry.js";
import { releaseHeldRetries } from "../core/stream.js";
import { firstMoveNote, routedOp } from "./task-tool.route.js";
import { waitingLines } from "../features/tasks/next-issue.js";
import { afterFlow, openOrder, orderCheck } from "./task-tool.order.js";
import { readOwnerTyped } from "../core/owner-requests.js";
import { findOpenFlow } from "../../lib/flow-key.js";
import { parseIssueRef } from "../../lib/issue-ref.js";
import { sessionNow } from "../core/session-ref.js";
import { lastTyped, PERSISTENT, pinCheck } from "./task-tool.pin.js";

/** @typedef {import("../core/owner-requests.js").OwnerRequest} OwnerRequest */

/** The ids op "flow" accepts in `to`, from the flow machine (never retyped). */
const FLOW_TO = /** @type {[string, ...string[]]} */ ([...FLOW_IDS]);

/** The tool's ops; "pause" and "continue" are the owner's pause (pause.js). */
const OPS = /** @type {const} */ ([
  ...["add", "update", "remove", "complete_open", "objective", "flow", "next"],
  ...["pause", "continue", "restart"],
]);

const TASK_SPEC = z.object({
  title: z.string().describe("Short, discrete task title"),
  owner: z
    .enum(["agent", "user"])
    .optional()
    .describe('Who must do it (default "agent"); "user" = an ASYNC TODO, a real to-do only'),
  note: z.string().optional().describe("Optional one-line detail"),
  issue: z
    .union([z.number(), z.string()])
    .optional()
    .describe(
      'the issue this task is about; the board draws it under that issue. Default: the top-level `issue`. An ASYNC TODO then reads "#N: <title>"',
    ),
});

/** The top-level `issue` of the tool: op "flow" / "next", and the issue of the tasks an add files
 * (#211; agent tasks too, #305). */
const ISSUE = z
  .union([z.number(), z.string()])
  .optional()
  .describe(
    'flow/next: the issue number (84, "84" or "#84"), or its repo key ("x#84"); add: the issue the task is about, also each `tasks` item that names none; the board draws it under that issue',
  );

/** The `repo` of op "flow" (#283): the issue's home repo, kept in its key (`x#243`). */
const REPO = z
  .string()
  .optional()
  .describe(
    'flow, in a project whose repos keep their own issue lists: the repo the issue lives in, by its workspace name ({op:"flow", issue:243, repo:"x", to:"publish"}); the issue is then x#243 on the board, and a flow kept under the number alone is renamed x#243 with its cards. Needed for a new bare number there; refused with one repo or one shared list, a repo the project does not have, or "x#N" with another repo',
  );

/** The `why` of op "flow" to waiting-owner (#230): the wait card shows it under its title. */
const WHY = z
  .string()
  .optional()
  .describe(
    'flow, with to:"waiting-owner": why the owner is asked now, one sentence the card shows under its title ({op:"flow", issue:84, to:"waiting-owner", why:"The contract names no test account and only the owner has one"}). Refused without it, except with `package`, `adopt` or `records`, whose cards carry their own',
  );

/** The `records` of op "flow" to waiting-owner (#333): the record card, right before the write. */
const RECORDS = z
  .object({
    count: z.number(),
    trial: z.string(),
    command: z.string(),
    cwd: z.string(),
    undo: z.string(),
  }) // prettier-ignore
  .optional()
  .describe(
    'flow, only with to:"waiting-owner" from Build, Fix or Proof (built outside the hub: from Proof only), never with `package`, `adopt` or `accept`: a change of records the approved Design\'s DB line names. Run its trial first; `trial` is that output, `count` the number of records it changes, `command` and `cwd` the exact write, `undo` how it is undone. Opens the owner\'s "Yes, change them" / "No" card; the command runs only after his Yes, while the issue stays at its step ({op:"flow", issue:84, to:"waiting-owner", records:{count:29, trial:"29 rows", command:"node fix.js", cwd:"/path", undo:"node fix.js --undo"}})',
  );

/** The `accept` of op "flow" from Fix to waiting-owner (#240): the card of known problems. */
const ACCEPT = z
  .boolean()
  .optional()
  .describe(
    'flow, only true and only with to:"waiting-owner" from Fix, never with `package`, `adopt` or `records`: asks the owner to accept known problems, which `why` names (at most 500 characters); the card offers "Go on at Fix" (fix them, no round counted) and "Accept" (not fixed, on to Commit) ({op:"flow", issue:84, to:"waiting-owner", accept:true, why:"P2: the empty list shows no hint"})',
  );

/** The routes of op "flow" (#319 bug, #324 small), on an issue's first move, with the owner's request. */
const ROUTE = z
  .enum(["bug", "small"])
  .optional()
  .describe(
    "flow, only on an issue's first move and only by the main agent: \"bug\" when the owner's request says bug or outage; the issue starts at Triage and Direction opens only once its Triage record says the cause is found. " +
      '"small" when his request says small: Contract goes straight to Build, with no Design and no Plan; a request with both words takes small. ' +
      "Needs `request`. A request that fails the check takes today's path, and the answer says why",
  );
/** The `red` of op "flow": a failed slice (#83), or on the small route the failed build (#324). */
const RED = z
  .boolean()
  .optional()
  .describe(
    'flow, with `slice`: marks slice n red instead, its checks failed in Build ({op:"flow", issue:84, slice:2, red:true}). ' +
      `Reds count per slice, apart from the fix rounds; red ${RED_LIMIT} of a slice moves the issue to waiting-owner with a card for the owner. ` +
      `On the small route there are no slices: send it with no slice ({op:"flow", issue:84, red:true}), only at Build; red ${RED_LIMIT} of the build opens the card`,
  );
const REQUEST = z
  .string()
  .optional()
  .describe(
    'flow, with `route`: the owner\'s request this issue came from, copied word for word from what he typed in this chat ({op:"flow", issue:84, route:"bug", request:"the login page is down, it\'s an outage"}); any issue numbers in it must include this issue',
  );

/** The `nextIssue` of op "add" (#331): a change to CLAUDE.md, .gitignore or library entries waits
 * on the board for the next real issue. */
const NEXT_ISSUE = z
  .object({
    change: z.string(),
    repo: z.string().optional(),
    state: z.enum(["to do", "already changed"]).optional(),
    files: z
      .array(z.string())
      .optional()
      .describe(
        "The owner's order in this chat to change files of the repo's own folder now (CLAUDE.md, .claude/CLAUDE.md, .gitignore, library entries, README, text files in docs/ and design/), relative to the repo; with `words`. They open for every agent of this chat until the turn ends; code is refused",
      ),
    words: z
      .string()
      .optional()
      .describe(
        "With `files`: the owner's words that order the change, copied from what he typed in this chat",
      ),
  })
  .optional()
  .describe(
    'add, main agent only: a change only to CLAUDE.md, .gitignore or library entries, which gets no issue of its own; it waits as one row for the next real issue ({op:"add", nextIssue:{change:"CLAUDE.md — add the test command"}}). `repo`: the repo\'s workspace name, in a project of several repos. A move of an issue to Direction or Contract names each waiting row: put it in that issue\'s contract, then close the row',
  );

/** The work still running besides the caller's own turn, which made this call (#168). */
const othersRunning = () => Math.max(0, runningNow() - 1);

/** One op of the tool: "complete_open" closes the caller's tasks; "pause" / "continue" write or
 * remove the pause file (pause.js) and only read the board; every other op is applyTaskOp's.
 * @param {Parameters<typeof applyTaskOp>[0] & { _by: string }} input @param {string} now
 * @param {string} [key] the calling session's key (#156): continue's caller
 * @param {string} [session] its SDK id (#327): the session its tasks, goal and wait cards belong to
 * @returns {{ list: import("../../lib/types.js").Task[], error?: string, info?: string, issue?: string | number }} */
function runOp(input, now, key, session) {
  if (input.op === "complete_open") return { list: closeOpenAgentTasks(input._by, input._agentId, session) }; // prettier-ignore
  if (input.op === "pause") {
    return { list: readTasks(), info: pauseOp(input.op, PROJECT_DIR, now, othersRunning()) };
  }
  // The calling session (`key`) acts on the owner's word itself: no pushed turn for it (#168).
  if (input.op === "continue") {
    const deps = { projectDir: PROJECT_DIR, now, sessions: liveSessions(), caller: key };
    return { list: readTasks(), info: continueOp({ ...deps, release: releaseHeldRetries }) };
  }
  // Before Done of outside work, each client record with no comment yet gets one (#294).
  const posted = input.op === "flow" && input.to === DONE && input.issue !== undefined ? postRecordComments(input.issue) : null; // prettier-ignore
  const res = applyTaskOp(input, now, { session });
  return posted ? { ...res, info: res.info ? `${posted}\n${res.info}` : posted } : res;
}

/** The more-work line (#244) after an op, read with the owner's pause and the project's build.
 * @param {{ op: string, issue?: string | number }} input @param {import("../../lib/types.js").Task[]} list
 * @param {string} now @param {string} [key] */
const moreWorkFor = (input, list, now, key) =>
  moreWorkLine({
    op: input.op,
    issue: input.issue,
    list,
    key,
    now,
    paused: isPaused(PROJECT_DIR),
    buildOutside: projectBuildOutside(),
  });

/** What the tool is for, as the model reads it. */
const DESCRIPTION =
  "Manage your persistent task list — the to-do board shown in the UI's right rail and " +
  "stored at .xenomoon/tasks.json. Use it to track your own multi-step work " +
  '(owner "agent") and to hand the owner an ASYNC TODO (owner "user"): a real to-do only, ' +
  "never a question or a reminder (a title ending in ? is refused; a question goes through the " +
  "ask tool). Each raises an alert for the owner and never blocks the agents. It does " +
  "NOT pause the session. Keep tasks small and discrete. Every result of the main agent lists the tasks " +
  "still OPEN, so you can always see what's unfinished. " +
  "Your list holds only this session's tasks and goal, the persistent tasks and the issues no other open session works on; " +
  "change, remove and complete_open reach only those, and a persistent task may be finished, never removed. A helper agent gets one line after add, update, remove " +
  `and complete_open: the new task numbers, the task and its state, or the tasks complete_open closed and those of yours still open. ${LOST_NUMBERS} ` +
  "Before you hand off or end " +
  'your run, call op "complete_open" once to close all your own open tasks. ' +
  'op "objective" pins the human\'s standing ask for the session (title = the ask, your ' +
  "words); every result echoes it first — read it before each dispatch, and close it " +
  'with status "done" only when it is met. With several issues it also takes `tag` ' +
  '({shape, limit, issues}), which op "next" with no issue reads. ' +
  'op "flow" moves ONE issue through the flow: {op:"flow", issue:84, to:"design"} — one call ' +
  "per step change (the first call may omit `to`: Screening, or name a later step to place it " +
  "there). No title or status: the tool keeps the step and counts the budgets itself " +
  `(triage ${TRIAGE_LIMIT}; fix ${FIX_LIMIT} for the code review: Review → Fix and Fix → Fix; PR fix ${FIX_LIMIT} for the PR review: Publish → Fix with its review kept, plus each round the owner grants on a wait card; over one, the issue is parked in a waiting state). ` +
  "Any other move into Fix (Commit, Ready not published, Proof failed, Publish with no kept review) is free: never counted, never refused; the status line says how Fix was entered. " +
  "It refuses a move the flow does not have and names the allowed ones; every result starts " +
  "with where the issue is and its allowed next moves. One task per issue; it survives " +
  `complete_open and every other close, and only to "${DONE}" closes it: from proof, or from screening, direction or waiting-owner entered from them once the GitHub issue is closed (\`issuekit close <N>\` first; refused while it is open). That early close is no delivery. ` +
  `Done has one exit, to "proof-failed", only when the newest proof comment says failed; a closed issue placed at a step is reopened on GitHub first. ` +
  `An issue that cannot go on until another issue is merged goes to "${WAITING_ISSUE}" with ` +
  `\`waitsFor\` ({op:"flow", issue:85, to:"${WAITING_ISSUE}", waitsFor:84}): no card, nobody is asked; ` +
  "it goes back to its step by itself when that issue reaches waiting-proof or done. " +
  "A move that drops something (a return to Design drops the approval, the attack and the slices) is refused once with what it cancels; tell the owner, then call again with `confirmed: true`. " +
  'A move to "waiting-owner" carries `why`, why the owner is asked now; its card shows it. ' +
  'In a project built outside the hub, an issue at Contract or Design whose commit is already on main goes to Proof: {op:"flow", issue:84, to:"proof"}, by the main agent, with no question to the owner; refused until its contract is written. The answer names the steps the code skipped. ' +
  'op "next" reads ONE issue and writes nothing: {op:"next", issue:84} — where the issue is, ' +
  "whether you may stop there, each move with where it lands, and the way out. With no issue, and " +
  "an objective that has a `tag`, it gives one guidance line per tagged issue. " +
  'When the owner says pause, call op "pause"; when the owner says continue, call op "continue". ' +
  'To remove open issues from the board when the owner asks: the ask tool, kind "remove-issues", issues:[84, 85]; his Yes on that one card removes them all. ' +
  'A removed issue stays off: op "flow" on it is refused. Only when the owner asks to start it again: {op:"restart", issue:84}, from zero.';

/** The checks before the store sees an op: `persistent` on the owner's word (#327, pinCheck), the
 * route of the owner's requests (#319, routedOp), the owner's order (#334, ownFolderStep). A
 * refusal's text, or the op to run with its route note and its own-folder step.
 * @param {Parameters<typeof answerOp>[0]} given @param {string | undefined} key
 * @param {OwnerRequest[]} requests @param {{ session?: string, typed?: string }} who */
function checkedOp(given, key, requests, who) {
  const pinned = pinCheck(given, who.typed);
  if (pinned.error) return { refused: `${pinned.error}\n${summarize(readTasks(), who.session)}` };
  const { op: input, note } = routedOp(pinned.op, requests);
  const own = ownFolderStep(/** @type {Parameters<typeof ownFolderStep>[0]} */ (input), key);
  return "refused" in own ? { refused: own.refused } : { input, note, own };
}

/** One call of the tool: run the op, broadcast the board, and give the answer's text. `route` and
 * `request` (#319) are checked against the owner's typed requests of the calling session
 * (task-tool.route.js) before the store sees the op.
 * @param {Parameters<typeof applyTaskOp>[0] & { _by?: string, _agentId?: string, route?: string, request?: string }} given
 * @param {(obj: import("../../lib/types.js").OutMsg) => void} send @param {string} [key]
 * @param {OwnerRequest[]} [requests] the calling session's kept requests
 * @param {{ session?: string, typed?: string }} [who] the calling session's SDK id and the owner's
 *   newest typed text in it (#327)
 * @returns {string} */
function answerOp(given, send, key, requests = [], who = {}) {
  const checked = checkedOp(given, key, requests, who);
  if (checked.refused !== undefined) return checked.refused;
  const { input, note, own } = /** @type {Exclude<typeof checked, { refused: string }>} */ (
    checked
  );
  const session = who.session;
  // canUseTool stamps `_by` with the caller's label ("main" for the main agent); a sub-agent
  // is granted by the allow-subagent-ui-control hook (which bypasses canUseTool), and the
  // hook stamps `_by: "background"`. A call with no stamp is attributed to "background" too.
  const by = input._by ?? "background";
  // The hook also stamps a helper's own id (#262); it counts only for a "background" caller.
  const agentId = by === "background" ? input._agentId : undefined;
  // A helper's small change gets one line, not the board (#250): read on the RAW `_by`.
  const short = isHelperSmallOp(input);
  const before = short ? readTasks() : [];
  const now = new Date().toISOString();
  const ran = runOp({ ...input, _by: by, _agentId: agentId }, now, key, session);
  const { list, error, issue } = ran;
  const info = [ran.info, ...own.after(error, issue)].filter(Boolean).join("\n") || undefined;
  send({ type: "tasks", tasks: list });
  // A refusal is reported first, then op "flow"'s or op "next"'s status line, then the board.
  const notice = pauseNoticeFor(PROJECT_DIR, input.op, [error, info], othersRunning());
  // The more-work question is the main agent's only: a helper's call neither gets it nor uses it up.
  const more = error || by !== "main" ? null : moreWorkFor(input, list, now, session);
  const tail = !short
    ? summarize(list, session)
    : !error && shortAnswer(input, by, before, list, agentId);
  const routeNote = note ?? firstMoveNote(input, list);
  // A move to Direction or Contract names the changes waiting for the next issue (#331).
  // Read with the issue key the store resolved for the move, never the raw input (`repo` is in it).
  const waiting = error || issue === undefined ? undefined : waitingLines({ ...input, issue }, list); // prettier-ignore
  return [error, routeNote, info, waiting, more, notice, tail].filter(Boolean).join("\n");
}

/** The repo's own folder around one op (#334): the owner's order is checked before the store sees
 * the op; after it ran, the order opens its files and a flow move ends the setup, gives changes
 * back, or posts them (built outside the hub).
 * @param {{ op: string, to?: string, issue?: string | number, nextIssue?: import("../features/tasks/next-issue.js").NextIssueInput }} input
 * @param {string} [key]
 * @returns {{ refused: string } | { after: (error: string | undefined, issue: string | number | undefined) => (string | undefined)[] }} */
function ownFolderStep(input, key) {
  const ctx = orderContext(key);
  const order = orderCheck(input, ctx);
  if (order && "refused" in order) return { refused: `op "add" refused: ${order.refused}` };
  const landed = input.op === "flow" && landedBefore(input.issue);
  const outside = { outside: projectBuildOutside(), post: postOwnChanges };
  return {
    after: (error, issue) =>
      error
        ? []
        : [
            order && "files" in order ? openOrder(ctx, order) : undefined,
            ...afterFlow(input, landed, issue === undefined ? undefined : String(issue), PROJECT_DIR, outside), // prettier-ignore
          ],
  };
}

/** The calling chat for an order (#334): its SDK id and the owner's last typed messages.
 * @param {string} [key] @returns {import("./task-tool.order.js").OrderContext} */
function orderContext(key) {
  const ls = key ? findByKey(key) : undefined;
  const session = ls?.id ?? null;
  return { projectDir: PROJECT_DIR, session, typed: ls?.ownerTyped ?? readOwnerTyped(session) };
}

/** Post the waiting changes of the repo's own folder on issue `issue` (#334, built outside the
 * hub): the comment's line, or null when it was not posted. @param {string} issue @param {string} body */
function postOwnChanges(issue, body) {
  const deps = realPostDeps();
  const at = deps.target(issue);
  if ("error" in at) return null;
  const r = writeComment(at, undefined, body, deps.gh);
  return "id" in r ? `comment ${r.id}` : null;
}

/** Whether the issue's open flow saw its change land, before a move (FlowState.landing).
 * @param {string | number | undefined} issue */
function landedBefore(issue) {
  const k = parseIssueRef(issue)?.key;
  return k ? findOpenFlow(readTasks(), k)?.flow?.landing === "merged" : false;
}

/** A tool result of one text. @param {string} text */
const textResult = (text) => ({ content: [{ type: /** @type {const} */ ("text"), text }] });

/** The kept bug requests of the live session with `key` (owner-requests.js, #319). @param {string} [key]
 * @returns {OwnerRequest[]} */
const sessionRequests = (key) => (key ? (findByKey(key)?.ownerRequests ?? []) : []);

/** @param {(obj: import("../../lib/types.js").OutMsg) => void} send
 * @param {string} [key] the session's LiveSession.key (#156): its live session (the owner's kept
 *   requests and newest typed text) and continue's caller
 * @param {(key: string | undefined) => OwnerRequest[]} [requestsOf] the owner's kept requests of
 *   the session (#319; a test passes its own)
 * @param {import("../core/session-ref.js").SessionRef} [session] the session's SDK id or its reader
 *   (#327): the session its tasks, goal and moves belong to
 * @param {(key: string | undefined) => string | undefined} [typedOf] the owner's newest typed text in
 *   the session (#327; a test passes its own) */
// prettier-ignore
export function makeTaskTool(send, key, requestsOf = sessionRequests, session = undefined, typedOf = lastTyped) {
  // prettier-ignore
  return tool(
    "tasks",
    DESCRIPTION,
    {
      op: z
        .enum(OPS)
        .describe(
          'Mutation to apply. "complete_open" marks ALL your own open tasks done at once. ' +
            '"objective" sets/replaces the session objective (title), or closes it (status "done"). ' +
            '"flow" moves one issue to the step or state named in `to`, or marks one slice finished (`slice`). ' +
            '"next" reads one issue (`issue`): where it is, may you stop, the moves; writes nothing. ' +
            '"pause" / "continue": only on the owner\'s word; they touch no task. ' +
            '"restart" (`issue`): only when the owner asks, starts an issue his removal card removed again, from zero.',
        ),
      // add
      title: z
        .string()
        .optional()
        .describe(
          "add: the task title (or use `tasks` for a batch); objective: your words; " +
            "not for flow (refused)",
        ),
      owner: z
        .enum(["agent", "user"])
        .optional()
        .describe('add/update: owner (default "agent"); "user" = an ASYNC TODO, a real to-do only'),
      note: z.string().optional().describe("add/update: optional one-line detail"),
      tasks: z.array(TASK_SPEC).optional().describe("add: several tasks at once"),
      // update / remove
      id: z.string().optional().describe("update/remove: target task id (e.g. t3)"),
      status: z
        .enum(["pending", "in_progress", "done"])
        .optional()
        .describe('update: new status; objective: "done" closes it; not for flow (refused)'),
      tag: z
        .object({
          shape: z.string(),
          limit: z.number(),
          // An issue as a number or as its text (#265): 84, "84" or "#84".
          issues: z.array(z.union([z.number(), z.string()])),
        })
        .optional()
        .describe(
          'objective: how the request\'s issues run, {shape:"parallel"|"serial", limit:3, issues:[84, 85]}; omitted keeps the stored tag',
        ),
      // flow
      issue: ISSUE,
      repo: REPO,
      to: z
        .enum(FLOW_TO)
        .optional()
        .describe(
          "flow: the step or waiting state to move to (optional on the first call = screening)",
        ),
      waitsFor: z
        .union([z.number(), z.string()])
        .optional()
        .describe(
          `flow, only with to:"${WAITING_ISSUE}": the issue this one waits for (an open flow issue, not at waiting-proof, not waiting itself)`,
        ),
      confirmed: z
        .boolean()
        .optional()
        .describe(
          'flow: true only after the owner was told what the move cancels; a move that drops something (its next-moves entry says "drops: …") is refused without it',
        ),
      why: WHY,
      slice: z
        .number()
        .optional()
        .describe(
          'flow: marks slice n of the issue finished ({op:"flow", issue:84, slice:2}), only while ' +
            "the issue is in Build; slices cannot be added, removed or renamed here; never with `to`",
        ),
      red: RED,
      package: z
        .object({ command: z.string(), cwd: z.string() })
        .optional()
        .describe(
          'flow, only with to:"waiting-owner" from Build or Fix: the package change the gate refused, the exact `command` and its folder `cwd` as the refusal names them; opens the owner\'s yes/no card ({op:"flow", issue:84, to:"waiting-owner", package:{command:"npm i -D -E x@1.2.3", cwd:"/path"}})',
        ),
      adopt: z
        .boolean()
        .optional()
        .describe(
          'flow, only with to:"waiting-owner" from a step before Publish (Screening to Commit): opens the owner\'s adopt card for the open pull requests into the way\'s target branch that cite the issue; the owner\'s pick sets How far and moves the issue to Publish ({op:"flow", issue:84, to:"waiting-owner", adopt:true}). Refused with no such pull request, on the push-to-main way and in a workspace of 2+ repos',
        ),
      accept: ACCEPT,
      records: RECORDS,
      route: ROUTE,
      request: REQUEST,
      nextIssue: NEXT_ISSUE,
      persistent: PERSISTENT,
      // Internal: the creating agent, set by the server (canUseTool) — do not set it yourself.
      _by: z.string().optional().describe("internal — server-set; ignore"),
      // Internal: a helper's own id, set by the sub-agent grant hook (#262) — do not set it yourself.
      _agentId: z.string().optional().describe("internal — server-set; ignore"),
    },
    async (input) =>
      textResult(answerOp(input, send, key, requestsOf(key), { session: sessionNow(session), typed: typedOf(key) })), // prettier-ignore
    // The task board and flow tool must always be loaded: tool search never defers this schema.
    { alwaysLoad: true },
  );
};
