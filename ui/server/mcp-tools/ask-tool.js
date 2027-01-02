// Ask tool: an ASYNC human-gate for background workers. Unlike mcp__ui__form
// (which pauses the session until the browser replies — impossible for a
// fire-and-forget background sub-agent, whose tool calls have no interactive
// approver), this files the question onto the persistent board as an
// owner:"user" item and returns IMMEDIATELY. The user answers it inline in the
// UI; the orchestrator reads the answer on a later turn and relays/acts on it.
// Use it from a backgrounded agent that hits a human decision; foreground agents
// should still use mcp__ui__form (a real, blocking form) instead.
import { tool } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { addQuestion, normalizeQ, readTasks } from "../features/tasks/tasks-store.js";
import { keptOwnWords } from "../features/tasks/tasks-store.setup.js";
import { isWaitCard } from "../features/tasks/tasks-store.wait.js";
import { named, refuseQuestion } from "./question-gate.js";
import { inReachOf } from "../features/tasks/tasks-store.reach.js";
import { sessionOfTask } from "../../lib/task-reach.js";
import { ownerText, questionTexts } from "../../lib/db-ask.js";
import { questionIssue } from "../features/tasks/flow-task.js";
import { PROJECT_DIR } from "../core/config.js";
import { sessionNow } from "../core/session-ref.js";
import { projectConfig } from "../cli/issuekit-lib.js";
import { homeOfKey, resolveGithubContext } from "../../lib/github-context.js";
import {
  DEFAULT_DEVELOP,
  SETUP_ANSWER_KEY,
  blockAnswers,
  developDefault,
  HOW_FAR_WHY,
  howFarOptions,
  nextSetupKind,
  readWaysOfWorking,
  setupAnswers,
  setupMain,
  setupQuestion,
  SETUP_QUESTIONS,
} from "../../lib/ways-of-working.js";
import { projectBranchFacts } from "../../lib/git-branches.js";
import {
  cardOption,
  isSetupPreset,
  MAX_MEANING,
  MAX_TRADE_OFF,
  presetFields,
} from "../../lib/question-preset.js";
import { issueTitle } from "../../lib/issue-title.js";
import { issueLabel } from "../../lib/issue-ref.js";
import { resolveToolIssue, toolIssueScope } from "./issue-ctx.js";
import { assertIdentityCurrent } from "../core/gh-token.js";
import { baseRepoQuestion } from "./ask-tool.base-repo.js";
import { SPEND_COMMANDS_FIELD, spendQuestion } from "./ask-tool.spend.js";
import { ISSUES_FIELD, askRemoval } from "./ask-tool.remove.js";

/** @typedef {import("../../lib/types.js").QuestionPreset} QuestionPreset */
/** @typedef {{ question?: string, why?: string, recommendation?: string, defaultAction?: string, options?: import("../../lib/types.js").TaskOption[], issue?: number | string, repo?: string, kind?: QuestionPreset, suggest?: string, redo?: boolean, commands?: string[] }} AskInput */
/** @typedef {{ content: { type: "text", text: string }[], isError: true }} ErrorResult */
/** @typedef {{ id?: string } & import("../../lib/question-preset.js").WrittenOption} BuiltOption */
/** @typedef {{ question: string, why: string, options: BuiltOption[] }} BuiltQuestion */
/** @typedef {{ text: string, why: string, options: BuiltOption[], preset: { preset: QuestionPreset, repo?: string, issue?: number | string, project?: string, commands?: string[] } }} BuiltPreset */
/** @typedef {import("../../lib/types.js").Task} Task */
/** @typedef {import("../../lib/ways-of-working.js").WaysOfWorking} WaysOfWorking */
/** @typedef {import("../../lib/ways-of-working.js").SetupKind} SetupKind */

/** @param {string} text @returns {ErrorResult} */
const fail = (text) => ({ content: [{ type: "text", text }], isError: true });

/** The repo holding the project's issues (`owner/name`), resolved on every call (#140): the
 * settings' `github.issuesRepo`, else the code repo issuekit names (workspace child, else
 * `.issuekit.json` repo), else null when none is named. A binding that exists but cannot be read
 * is an error naming its file, never "no repo". @returns {{ repo: string | null } | ErrorResult} */
function projectRepo() {
  try {
    const config = (/** @type {string} */ dir) => projectConfig(dir);
    const ctx = resolveGithubContext(PROJECT_DIR, { config });
    assertIdentityCurrent(ctx.github); // a token of a user the settings no longer name (#140)
    return { repo: ctx.issuesRepo };
  } catch (e) {
    return fail(
      `ask refused: the project's GitHub binding could not be read: ${/** @type {Error} */ (e).message}`,
    );
  }
}

/** The repo a preset question carries: the explicit `repo` input, else the project's.
 * @param {AskInput} input @returns {{ repo?: string } | ErrorResult} */
function presetRepo(input) {
  if (input.repo !== undefined) {
    const repo = presetFields({ repo: input.repo }).repo;
    return repo ? { repo } : fail(`ask refused: repo "${input.repo}" is not owner/name.`);
  }
  const found = projectRepo();
  if ("isError" in found) return found;
  return found.repo ? { repo: found.repo } : {};
}

/** The project's main branch (setupMain: `main` / `master` when it exists, even when the default
 * branch is a develop branch) and the develop branch a "Main plus a develop branch" answer names
 * (developDefault over its branches); "main" / DEFAULT_DEVELOP when git cannot say. They only
 * name branches in option meanings; the block records the same main (tasks-store.setup.js).
 * @returns {{ main: string, develop: string }} */
function branchNames() {
  try {
    const f = projectBranchFacts(PROJECT_DIR);
    const main = setupMain(f.branches, f.guess) ?? f.guess; // guess = the default when known
    return { main, develop: developDefault(f.branches, main) ?? DEFAULT_DEVELOP };
  } catch {
    return { main: "main", develop: DEFAULT_DEVELOP };
  }
}

/** A project setup question (#151): way as before; develop, branches, worktree, default-stop and
 * go-live only when it is the next one the board's answers leave open (one at a time, go-live
 * last; refused once answered or decided by an earlier answer).
 * @param {Exclude<QuestionPreset, "how-far" | "base-repo" | "spend" | "remove-issues">} kind
 * @returns {BuiltQuestion | ErrorResult} */
function setupKindQuestion(kind) {
  if (kind === "way") return SETUP_QUESTIONS.way;
  const names = branchNames();
  const answers = setupAnswers(readTasks(), names.develop);
  const next = nextSetupKind(answers);
  if (next !== kind) {
    return fail(
      `ask refused: setup question "${kind}" is not the next one: it is already answered or decided by an earlier answer, or an earlier one is still open. ` +
        (next ? `Ask kind "${next}" next.` : "Every setup question is answered."),
    );
  }
  return setupQuestion(kind, answers, names, keptWords(kind));
}

/** The branch names of the recorded block, else the repo's (branchNames).
 * @param {WaysOfWorking | null} ways @returns {{ main: string, develop: string }} */
function namesFor(ways) {
  const n = branchNames();
  return ways ? { main: ways.main, develop: ways.develop ?? n.develop } : n;
}

/** The setup answers in force: the recorded block's (blockAnswers), else the board's.
 * @param {WaysOfWorking | null} ways @param {{ develop: string }} names */
const answersInForce = (ways, names) =>
  ways ? blockAnswers(ways) : setupAnswers(readTasks(), names.develop);

/** A setup question rebuilt with its own answer left out: a correction (redo), or a question a
 * correction reopened while the block is recorded. @param {SetupKind} kind
 * @param {WaysOfWorking | null} ways @returns {BuiltQuestion} */
function rebuilt(kind, ways) {
  const names = namesFor(ways);
  const answers = { ...answersInForce(ways, names) };
  delete answers[SETUP_ANSWER_KEY[kind]];
  return setupQuestion(kind, answers, names, keptWords(kind));
}

/** A correction (`redo: true`): only a setup kind that has an answer (on the board, or in the
 * recorded block); the question is rebuilt and filed again, and the owner's next click on it
 * replaces the answer (tasks-store.setup.js).
 * @param {Exclude<QuestionPreset, "how-far" | "base-repo" | "spend" | "remove-issues">} kind @param {WaysOfWorking | null} ways
 * @returns {BuiltQuestion | ErrorResult} */
function redoQuestion(kind, ways) {
  if (kind === "way")
    return fail(
      'ask refused: redo is for the setup kinds develop, branches, worktree, default-stop, go-live, not "way".',
    );
  if (answersInForce(ways, namesFor(ways))[SETUP_ANSWER_KEY[kind]] === undefined)
    return fail(
      `ask refused: redo of "${kind}": it has no answer to correct (not answered yet, or decided by an earlier answer). Ask it without redo when it is the next one.`,
    );
  return rebuilt(kind, ways);
}

/** Is a question of this setup kind open on the board (e.g. reopened by a correction)?
 * @param {QuestionPreset} kind */
const openSetupTask = (kind) =>
  readTasks().some((t) => t.kind === "question" && t.preset === kind && t.status !== "done");

/** The owner's words on the newest question of a setup kind: his Other answer (#288, `other`) when
 * that question was closed by Other, else the words kept on it while open (its `ownWords`; a task
 * written before, its note: keptOwnWords), or undefined. @param {QuestionPreset} kind */
function keptWords(kind) {
  const newest = readTasks()
    .filter((t) => t.kind === "question" && t.preset === kind)
    .at(-1);
  if (newest?.status === "done") return newest.answer == null ? newest.other : undefined;
  return keptOwnWords(newest);
}

/** The options with the suggested one first, its meaning first and then that it was matched from
 * the owner's words (#151 row 10, #230): only that appended part is cut to the meaning limit,
 * never the meaning. Refused when the id is no option of the built question. The check runs on the option
 * ids, before they are dropped for the board.
 * @param {QuestionPreset} kind @param {BuiltOption[]} options @param {string} suggest
 * @returns {BuiltOption[] | ErrorResult} */
function suggestFirst(kind, options, suggest) {
  const hit = options.find((o) => o.id === suggest);
  if (!hit) {
    const ids = options.flatMap((o) => (o.id ? [`"${o.id}"`] : []));
    return fail(
      `ask refused: suggest "${suggest}" is no option of kind "${kind}"; valid ids: ${ids.join(", ")}.`,
    );
  }
  const words = keptWords(kind);
  const from = words == null ? "the owner's words" : `the owner's words ${JSON.stringify(words)}`;
  const said = ` Matched from ${from}.`;
  const room = MAX_MEANING - hit.meaning.length;
  // Only the appended part is cut to fit the meaning limit, never the meaning (#230).
  const tail = said.length <= room ? said : room > 1 ? `${said.slice(0, room - 1)}…` : "";
  const first = { ...hit, meaning: `${hit.meaning}${tail}` };
  return [first, ...options.filter((o) => o !== hit)];
}

/** A setup kind's question: a correction (redo); with the block recorded, only a question a
 * correction reopened, or default-stop while the block has no default (#278: its choices are the
 * recorded route's, go live when it deploys); else refused, naming the block. With no block, the
 * next one (setupKindQuestion).
 * @param {Exclude<QuestionPreset, "how-far" | "base-repo" | "spend" | "remove-issues">} kind @param {WaysOfWorking | null} ways
 * @param {boolean} redo @returns {BuiltQuestion | ErrorResult} */
function setupBuilt(kind, ways, redo) {
  if (redo) return redoQuestion(kind, ways);
  if (!ways) return setupKindQuestion(kind);
  if (kind !== "way" && openSetupTask(kind)) return rebuilt(kind, ways);
  if (kind === "default-stop" && !ways.defaultStop) return rebuilt(kind, ways);
  return fail(
    `ask refused: the way of working is already recorded: ${ways.way}, main \`${ways.main}\`` +
      (ways.develop ? `, develop \`${ways.develop}\`` : "") +
      `, go live ${ways.goLive}. Do not ask it again; to correct one answer the owner says is wrong, pass redo: true.`,
  );
}

/** The issue a preset ask names, read against the board (#265): `{ issue }` (none, or not a number:
 * each kind says what it needs), or the refusal when the resolver refuses it.
 * @param {AskInput["issue"]} raw @returns {{ issue?: number | string } | ErrorResult} */
function presetIssue(raw) {
  if (raw === undefined) return {};
  const r = resolveToolIssue(raw);
  if (r.ok) return { issue: presetFields({ issue: r.key }).issue };
  return r.reason === "not-an-issue" ? {} : fail(`ask refused: ${r.error}`);
}

/** The repo a how-far question is kept with: the explicit `repo`, else for a repo key (#265) its
 * home (where its How far lives and flow-objective.js issueStop looks), else the project's.
 * @param {AskInput} input @param {string | undefined} repo @param {number | string | undefined} issue
 * @returns {string | undefined} */
function howFarRepo(input, repo, issue) {
  if (input.repo !== undefined || typeof issue !== "string") return repo;
  try {
    return homeOfKey(issue, PROJECT_DIR) ?? repo;
  } catch {
    return repo;
  }
}

/** The how-far preset: its question, why, options and fields, or why it is refused.
 * @param {AskInput} input @param {string | undefined} repo @param {number | string | undefined} issue
 * @returns {BuiltPreset | ErrorResult} */
function howFarPreset(input, repo, issue) {
  const extra = ["suggest", "redo"].find((k) => input[/** @type {keyof AskInput} */ (k)] !== undefined); // prettier-ignore
  if (extra) return fail(`ask refused: ${extra} is for a setup kind only, not "how-far".`);
  if (!issue) return fail('ask refused: kind "how-far" needs the issue number (issue: <n>).');
  if (!repo) {
    return fail(
      'ask refused: kind "how-far" needs the repo; this project names no single repo, pass repo: "owner/name".',
    );
  }
  return {
    text: `How far does ${issueLabel(issue)} go?`,
    why: HOW_FAR_WHY,
    options: howFarOptions(readWaysOfWorking(PROJECT_DIR)),
    preset: { preset: "how-far", repo, issue },
  };
}

/** The question, its fixed why, options and preset fields of a preset kind, built here, never by
 * the agent.
 * @param {AskInput & { kind: QuestionPreset }} input @returns {BuiltPreset | ErrorResult} */
function buildPreset(input) {
  const { kind } = input;
  const written = ["question", "why", "options", "recommendation", "defaultAction"].filter(
    (k) => input[/** @type {keyof AskInput} */ (k)] !== undefined,
  );
  if (written.length) {
    return fail(
      `ask refused: kind "${kind}" builds its own question and options; drop ${written.join(", ")} ` +
        `and call with kind + issue only (and repo when the project names no single repo).`,
    );
  }
  // The base repo names a code repo, never the issues repo presetRepo defaults to (#236).
  if (kind === "base-repo") return baseRepoQuestion(input);
  // The paid commands of the project that asks (#259): its folder, never a repo.
  if (kind === "spend") return spendQuestion(input);
  if (kind === "remove-issues") return fail('ask refused: kind "remove-issues" is filed by its own path.'); // prettier-ignore
  if (input.commands !== undefined)
    return fail(`ask refused: commands is for kind "spend" only, not "${kind}".`);
  const r = presetRepo(input);
  if ("isError" in r) return r;
  const named = presetIssue(input.issue);
  if ("isError" in named) return named;
  const { issue } = named;
  if (kind === "how-far") return howFarPreset(input, howFarRepo(input, r.repo, issue), issue);
  const ways = readWaysOfWorking(PROJECT_DIR);
  const q = setupBuilt(kind, ways, input.redo === true);
  if ("isError" in q) return q;
  const options =
    input.suggest === undefined ? q.options : suggestFirst(kind, q.options, input.suggest);
  if ("isError" in options) return options;
  return {
    text: q.question,
    why: q.why,
    options,
    preset: { preset: kind, ...(r.repo ? { repo: r.repo } : {}), ...(issue ? { issue } : {}) },
  };
}

/** The ask tool's description, read by the agent. */
const ASK_DESCRIPTION =
  "The BACKGROUND counterpart to mcp__ui__form. Ask the user a question WITHOUT blocking — " +
  "files it onto the task board (the task panel) for " +
  "them to answer asynchronously, and returns immediately. Use this from " +
  "background/autonomous/headless work where you can't pause for a reply; the orchestrator " +
  "relays the answer on a later turn. Do NOT wait on it — file the question, then " +
  "continue with your best judgment or wrap up. (Foreground agents that can pause " +
  "should use mcp__ui__form instead.) A free question needs `why` (why the owner is asked now) " +
  "and on each option a `meaning` (what picking it does), an `upside` and a `downside` (what the owner gains and loses): one without them is refused, the " +
  "refusal names the missing part, and nothing is filed. A question that names an issue is refused when that " +
  "issue is not at an owner stop. Fixed owner questions: pass `kind` (how-far + issue; way or " +
  "go-live, or the setup kinds develop, branches, worktree, default-stop, go-live, one at a time in that " +
  "order, when the project has no recorded way of working; default-stop also once when the recorded " +
  "way of working has no default stop) and nothing else; the tool writes " +
  "the question and its options. How far: each issue follows the project's default stop, with no " +
  "how-far card; ask how-far only when the owner says this issue is different. No default stop: " +
  "ask default-stop once, then every issue follows it. A setup question, and a how-far question while at most one " +
  "flow issue is in progress, is shown in the chat as a card: stop and wait for the answer; " +
  "one card at a time, another kind is refused while one is open. " +
  "`redo: true` with an answered setup kind asks it again (also after the way of working is " +
  "recorded); the owner's next click replaces the answer. Use redo only when the owner says " +
  "an answer is wrong. " +
  'Main session only: when the owner asks to remove issues from the board, pass kind "remove-issues" with `issues` (all of them, one card); ' +
  "the server writes the card, his Yes removes them all, and their GitHub issues stay open.";

/** The ask tool's `kind` field: the fixed owner questions it builds. */
const KIND_FIELD = z
  .enum([
    "how-far",
    "way",
    "go-live",
    "develop",
    "branches",
    "worktree",
    "default-stop",
    "base-repo",
    "spend",
    "remove-issues",
  ])
  .optional()
  .describe(
    "A fixed owner question the tool builds: how-far (needs issue; only when the owner says " +
      "this issue is different from the project's default stop); the setup kinds develop, " +
      "branches, worktree, default-stop, go-live (way: the older one-question form; " +
      "default-stop also when the recorded way of working has no default stop); " +
      "base-repo: in Build, which repo a code repo takes its updates from, once per code repo " +
      "(repo: the code repo when the project has several; no issue); " +
      "spend: which of the project's commands cost money, once per project (commands: the " +
      "list; no issue, no repo); remove-issues: main session only, the owner asked to remove " +
      "issues from the board (issues: all of them). With a kind, " +
      "do not pass question, why, options, recommendation or defaultAction: the tool writes them.",
  );

/**
 * @param {(obj: import("../../lib/types.js").OutMsg) => void} send
 * @param {import("../core/connection.js").LiveSession["log"]} log
 * @param {import("../core/session-ref.js").SessionRef} [key] the session's SDK id or its reader
 *   (#327): a question filed here remembers it as `askedBy`, so its answer goes back to this
 *   session (#156)
 */
export function makeAskTool(send, log, key) {
  return tool(
    "ask",
    ASK_DESCRIPTION,
    {
      kind: KIND_FIELD,
      commands: SPEND_COMMANDS_FIELD,
      issues: ISSUES_FIELD,
      suggest: z
        .string()
        .optional()
        .describe(
          "Setup kinds only: the id of the option that matches the owner's own words kept on the " +
            "open question (e.g. develop:<name>). It goes first; only the owner's click records it.",
        ),
      redo: z
        .boolean()
        .optional()
        .describe(
          "Setup kinds only: ask an answered setup question again because the owner says the " +
            "answer is wrong. Never on your own initiative.",
        ),
      repo: z
        .string()
        .optional()
        .describe(
          "owner/name, only with kind, when the project names no single repo (a workspace).",
        ),
      question: z
        .string()
        .optional()
        .describe("The single question to put to the user (required without kind)."),
      why: z
        .string()
        .optional()
        .describe(
          "REQUIRED without kind: one sentence on why the owner is asked now (what waits on the " +
            "answer). The card shows it under the question; a free question without it is refused.",
        ),
      // Ask-shape contract (D9): three bands — human GATES (commit/ship/promote/scope)
      // must ask; PROCEDURE (how to run something, which of two equivalent paths) must
      // NOT ask — pick the default and proceed; the judgment middle asks ONLY with a
      // recommendation. An ask with no recommendation is a hedge, not a question.
      recommendation: z
        .string()
        .optional()
        .describe(
          "REQUIRED without kind: your recommended answer + the one-line why. Decide first, then ask to confirm — " +
            "never offload an open decision. If you cannot form a recommendation, you are missing " +
            "context an agent should go get instead.",
        ),
      defaultAction: z
        .string()
        .optional()
        .describe(
          "What you proceed with if no answer arrives (this tool is non-blocking — state the path you take meanwhile).",
        ),
      options: z
        .array(
          z.union([
            z.string(),
            z.object({
              label: z.string(),
              meaning: z.string().optional(),
              upside: z.string().optional(),
              downside: z.string().optional(),
            }),
          ]),
        )
        .optional()
        .describe(
          "Optional answers the user can pick with one click, each { label, meaning, upside, downside }: " +
            "what picking it does, what the owner gains and what he loses by it (the last two at " +
            `most ${MAX_TRADE_OFF} characters each). An option without all of them is refused.`,
        ),
      issue: z
        .union([z.number(), z.string()])
        .optional()
        .describe(
          "The issue this question is about; a question about an issue's work must name it. " +
            "With two or more issues open, only the main session asks without one. The card reads " +
            '"#N: <question>" (the one open flow issue when none is named): do not write the number in the question.',
        ),
      // Internal: the creating agent, set by the server (canUseTool) — do not set it yourself.
      _by: z.string().optional().describe("internal — server-set; ignore"),
    },
    async (input) => {
      const id = sessionNow(key); // the asking session, read at each call (#327)
      // Around chatBusy and the question gate: it opens at any step, beside any card (#296).
      if (input.kind === "remove-issues") return askRemoval(send, input, id);
      if (input.kind) return askPreset(send, log, { ...input, kind: input.kind }, id);
      return askFree(send, log, input, id);
    },
    // The owner-facing question tools must always be loaded: tool search never defers this schema.
    { alwaysLoad: true },
  );
}

/** A free question: gated like before, then filed through the one card check (#230): no why or
 * an option without a meaning, an upside or a downside is refused, naming the missing part, and nothing is filed.
 * @param {(obj: import("../../lib/types.js").OutMsg) => void} send
 * @param {import("../core/connection.js").LiveSession["log"]} log
 * @param {AskInput & { _by?: string }} input @param {string} [key] the asking session's key */
async function askFree(send, log, input, key) {
  if (!input.question || !input.recommendation) {
    return fail(
      "ask refused: a free question needs question and recommendation (your recommended answer + why).",
    );
  }
  // canUseTool stamps `_by` for foreground callers; a backgrounded sub-agent is
  // granted by the allow-subagent-ui-control hook (which bypasses canUseTool), so
  // `_by` is absent here — attribute it to "background" (the bridge's own label).
  const agent = input._by ?? "background";
  const refused = await refuseQuestion({
    issue: input.issue,
    toolName: "mcp__ui__ask",
    agent,
    question: input.question,
    text: ownerText(input),
    texts: questionTexts(input),
    log,
    session: key,
  });
  if (refused) return refused;
  const card = freeQuestionCard(input, named(input.issue) ? readTasks() : inReachOf(readTasks(), key)); // prettier-ignore
  const { list, refusal } = addQuestion({
    question: card.title,
    options: input.options,
    agent,
    now: new Date().toISOString(),
    preset: card.issue ? { issue: card.issue } : undefined,
    askedBy: key,
    note: card.note,
    why: input.why,
  });
  if (refusal) return fail(`ask refused: ${refusal}`);
  send({ type: "tasks", tasks: list });
  return FILED;
}

/** The board card of a free question, read after the gate (#211): its issue is the named one,
 * else the one open flow issue (questionIssue, the gate's own rule); with it, the title is
 * "#N: <question>" and the recommendation is the card's note; without, title and recommendation
 * stay one text as before.
 * @param {AskInput} input @param {Task[]} list
 * @returns {{ title: string, note?: string, issue?: number | string }} */
export function freeQuestionCard(input, list) {
  const advice =
    `→ recommend: ${input.recommendation ?? ""}` +
    (input.defaultAction ? ` (proceeding with: ${input.defaultAction})` : "");
  const question = input.question ?? "";
  const { issue } = presetFields({ issue: questionIssue(list, input.issue, toolIssueScope()) });
  if (!issue) return { title: `${question}\n${advice}` };
  return { title: issueTitle(issue, question), note: advice, issue };
}

const FILED = {
  content: [
    {
      type: /** @type {const} */ ("text"),
      text:
        "Question filed to the board for the user to answer asynchronously. " +
        "Do not wait — continue or wrap up; the orchestrator will relay the answer later. " +
        "Continue means more tool work: write no message after this card in this turn.",
    },
  ],
};

/** A preset ask: built, gated like a free question that names its issue, then filed.
 * @param {(obj: import("../../lib/types.js").OutMsg) => void} send
 * @param {import("../core/connection.js").LiveSession["log"]} log
 * @param {AskInput & { kind: QuestionPreset, _by?: string }} input
 * @param {string} [key] the asking session's key, stored as the question's `askedBy` (#156) */
async function askPreset(send, log, input, key) {
  const built = buildPreset(input);
  if ("isError" in built) return built;
  const busy = chatBusy(input.kind, readTasks(), key);
  if (busy) return busy;
  const agent = input._by ?? "background";
  const refused = await refuseQuestion({
    issue: input.issue,
    toolName: "mcp__ui__ask",
    agent,
    question: built.text,
    log,
    preset: built.preset.preset,
    session: key,
  });
  if (refused) return refused;
  const options = built.options.map(cardOption);
  const now = new Date().toISOString();
  const { list, refusal } = addQuestion({
    question: built.text,
    options,
    agent,
    now,
    preset: built.preset,
    askedBy: key,
    why: built.why,
  });
  if (refusal) return fail(`ask refused: ${refusal}`);
  send({ type: "tasks", tasks: list });
  const task = list.find(
    (t) =>
      t.kind === "question" &&
      t.status !== "done" &&
      t.preset === built.preset.preset &&
      normalizeQ(t.title) === normalizeQ(built.text),
  );
  if (!task || !inChat(built.preset.preset, list)) return FILED;
  // The `tasks` message above placed its card in the chat: a "board" entry at the task's `created` (#176).
  return shownInChat(task.id, built.preset.preset);
}

/** Open flow issues: flow tasks not done, counted by code (#151 row 10). @param {Task[]} list */
export const openFlowCount = (list) =>
  list.filter((t) => t.kind === "flow" && t.status !== "done").length;

/** Where a preset question shows: a setup kind always in the chat (it stops the flow); how-far in
 * the chat while at most one flow issue is in progress, else on the board.
 * @param {QuestionPreset} preset @param {Task[]} list */
export const inChat = (preset, list) => preset !== "how-far" || openFlowCount(list) <= 1;

/** One chat card at a time (#151): a question that would show in the chat is refused while an
 * open, unanswered preset question of another kind shows there. The same kind shows its own
 * record again; board-only questions never block and are never blocked. Only a card of this
 * session `me`, or one of no known session, blocks; a setup card blocks a setup question of every
 * session: the setup questions are one per project (#327).
 * @param {QuestionPreset} kind @param {Task[]} list @param {string} [me]
 * @returns {ErrorResult | null} */
function chatBusy(kind, list, me) {
  if (!inChat(kind, list)) return null;
  /** @param {Task} t */
  const mine = (t) => {
    const owner = sessionOfTask(t);
    return !me || !owner || owner === me || (isSetupPreset(kind) && isSetupPreset(t.preset));
  };
  // An open wait card (#112 R11d) counts as an open chat card, by the store's one rule. A removal
  // card (#296, it carries `removal`) is the owner's own order: it never blocks, as it is never blocked.
  const open = list.find(
    (t) =>
      mine(t) &&
      t.status !== "done" &&
      !t.answer &&
      !t.removal &&
      (isWaitCard(t) ||
        (t.kind === "question" &&
          t.preset !== undefined &&
          t.preset !== kind &&
          inChat(t.preset, list))),
  );
  if (!open) return null;
  return fail(
    `ask refused: one question at a time in the chat: ${open.id} ("${open.preset ?? "wait"}") is still open. Wait for its answer; it arrives as a turn.`,
  );
}

/** The tool result of a question shown in the chat; a setup question's record is not on the board.
 * @param {string} id @param {QuestionPreset} preset */
const shownInChat = (id, preset) => ({
  content: [
    {
      type: /** @type {const} */ ("text"),
      text:
        `Question shown in the chat as a card (record ${id} ${isSetupPreset(preset) ? "holds the answer" : "on the board"}). Stop and wait: the ` +
        "owner's answer arrives as a turn. Do not ask it again, inline or with the ask tool. " +
        "Write no message after this card in this turn.",
    },
  ],
});
