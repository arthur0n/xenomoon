// Setup answers (#124, #151): a setup question task's answer records the project's waysOfWorking
// block through its one writer; the outcome goes on the task's note. The one-question `way` form
// with `go-live` writes once both are answered; the #151 kinds (develop, branches, worktree,
// default-stop, go-live) write once nextSetupKind says none is left. Words the owner typed, or
// text that is no option (a typed develop branch name too), are Other (#288): the question closes
// with `other` and nothing is recorded; only a click on an option records. The same holds for
// how-far. A click that records nothing is kept in the task's `ownWords` field (#151 C5/C8).
import { PROJECT_DIR } from "../../core/config.js";
import {
  DEFAULT_DEVELOP,
  SETUP_QUESTIONS,
  blockAnswers,
  developDefault,
  nextSetupKind,
  proposeWays,
  readWaysOfWorking,
  setupAnswers,
  setupMain,
  wayOf,
  writeWaysOfWorking,
} from "../../../lib/ways-of-working.js";
import { projectBranchFacts } from "../../../lib/git-branches.js";
import { stopOfLabel, stopRoute } from "../../../lib/stop-points.js";
import { NO_BASE_REPO, baseRepoSettingsDir, writeBaseRepo } from "../../cli/base-repo.js";
import { SAVE_SPEND, spendTarget, writeSpendAnswer } from "../../../lib/spend-answer.js";
import { ownerBoardDir } from "../../../lib/workspace.js";
import { MAX_OTHER_WORDS, closedByOther, isOther, otherWords } from "./tasks-store.other.js";

/** @typedef {import("../../../lib/types.js").Task} Task */
/** @typedef {import("../../../lib/ways-of-working.js").SetupKind} SetupKind */
/** @typedef {import("../../../lib/ways-of-working.js").WaysOfWorking} WaysOfWorking */
/** @typedef {import("../../../lib/stop-points.js").StopId} StopId */

/** @typedef {"way" | "go-live"} SetupPreset */

/** The setup kinds whose typed words are kept rather than recorded: every one (#151 fix). */
const OWN_WORDS_KINDS = /** @type {const} */ ([
  "way",
  "develop",
  "branches",
  "worktree",
  "default-stop",
  "go-live",
]);
/** @typedef {(typeof OWN_WORDS_KINDS)[number]} OwnWordsKind */

/** @type {Record<Exclude<OwnWordsKind, "way">, "develop" | "branches" | "worktree" | "defaultStop" | "goLive">} */
const ANSWER_KEY = {
  develop: "develop",
  branches: "branches",
  worktree: "worktree",
  "default-stop": "defaultStop",
  "go-live": "goLive",
};

/** The longest own words kept (#151 C8): longer words are refused whole, never cut. */
export const MAX_OWN_WORDS = MAX_OTHER_WORDS;

/** The owner's words a note keeps, or undefined. Read fallback only, for tasks written before
 * own words had their field (`Owner's words: "<json>". …`). @param {string | undefined} note */
export function ownWordsOf(note) {
  const m = /^Owner's words: ("(?:[^"\\]|\\.)*")/.exec(note ?? "");
  if (!m) return undefined;
  try {
    return String(JSON.parse(m[1] ?? ""));
  } catch {
    return undefined;
  }
}

/** The owner's words kept on a task: its `ownWords`, else (a task written before) its note.
 * @param {Task | undefined} task @returns {string | undefined} */
export const keptOwnWords = (task) => task?.ownWords ?? ownWordsOf(task?.note);

/** The setup option an answer names (its exact label), or undefined.
 * @param {SetupPreset} preset @param {string | undefined} answer */
const setupOption = (preset, answer) =>
  SETUP_QUESTIONS[preset].options.find((o) => o.label === answer);

/** The newest answered question task of a setup preset (latest `created`; on a tie, the later
 * one in the list). @param {Task[]} list @param {OwnWordsKind} preset @returns {Task | undefined} */
function newestAnswered(list, preset) {
  /** @type {Task | undefined} */
  let best;
  for (const t of list) {
    if (t.kind !== "question" || t.preset !== preset || t.answer == null) continue;
    if (!best || String(t.created) >= String(best.created)) best = t;
  }
  return best;
}

/** Does this task's answer give its setup kind a value: a `way` option label, else setupAnswers'
 * own reading with the other answers of that kind left out? Typed develop words never do (#151
 * fix); the develop confirmation option's label does.
 * @param {Task[]} list @param {Task} task @param {OwnWordsKind} kind @returns {boolean} */
function validAnswer(list, task, kind) {
  if (kind === "way") return !!setupOption("way", task.answer);
  // On a set-up project a default stop is checked against the recorded route (#278).
  const recorded = kind === "default-stop" ? readWaysOfWorking(PROJECT_DIR) : null;
  if (recorded) return recordedStop(task.answer, recorded) !== undefined;
  const others = list.filter((t) => t === task || t.preset !== kind);
  return setupAnswers(others, "develop")[ANSWER_KEY[kind]] !== undefined;
}

/** A default-stop answer's stop when it is on the recorded block's route (stopRoute: `live` when
 * it deploys), else undefined (#278). @param {unknown} answer @param {WaysOfWorking} ways
 * @returns {StopId | undefined} */
function recordedStop(answer, ways) {
  const stop = stopOfLabel(answer);
  return stop && stopRoute(ways).includes(stop) ? stop : undefined;
}

/** The repo's main branch (setupMain: `main` / `master` when it exists, else the verified
 * default branch) and its branches, or a "Not recorded" line. @returns {{ branch: string, branches: string[] } | string} */
function branchFacts() {
  let facts;
  try {
    facts = projectBranchFacts(PROJECT_DIR);
  } catch (e) {
    return `Not recorded: ${e instanceof Error ? e.message : String(e)}`;
  }
  const main = setupMain(facts.branches, facts.branch);
  if (!main) return `Not recorded: ${facts.why}.`;
  return { branch: main, branches: facts.branches };
}

/** Write a proposed block through the one writer; the outcome line.
 * @param {WaysOfWorking | null} block @param {string} way @param {string} branch @returns {string} */
function writeBlock(block, way, branch) {
  if (!block || !writeWaysOfWorking(PROJECT_DIR, block))
    return `Not recorded: way "${way}" with main \`${branch}\` is not a valid block (branch names: letters, digits and / . _ - only; develop not main), or .xenomoon/settings.json could not be written.`;
  const extra = [
    block.develop ? `, develop \`${block.develop}\`` : "",
    block.worktree === false ? ", no worktrees" : "",
    block.defaultStop ? `, default stop "${block.defaultStop}"` : "",
  ].join("");
  return `Recorded: way of working "${block.way}", main \`${block.main}\`${extra}, go live "${block.goLive}" → .xenomoon/settings.json.`;
}

/** The #151 block once every setup kind is settled (nextSetupKind none); undefined while one is
 * open. @param {Task[]} list @returns {string | undefined} */
function setupKindsOutcome(list) {
  if (nextSetupKind(setupAnswers(list, "develop")) !== null) return undefined;
  const facts = branchFacts();
  if (typeof facts === "string") return facts;
  const a = setupAnswers(list, developDefault(facts.branches, facts.branch) ?? "develop");
  const way = wayOf(a);
  if (!way) return `Not recorded: a develop branch needs a feature branch per change.`;
  const block = proposeWays({
    way,
    branch: facts.branch,
    deployWorkflows: [],
    branches: facts.branches,
    goLive: a.goLive,
    ...(a.develop ? { develop: a.develop } : {}),
    ...(a.worktree === false ? { worktree: false } : {}),
    ...(a.defaultStop ? { defaultStop: a.defaultStop } : {}),
  });
  return writeBlock(block, way, facts.branch);
}

/** The one-question `way` form: the block once `way` and `go-live` both have a valid newest
 * answer; undefined while one is missing. @param {Task[]} list @returns {string | undefined} */
function wayFormOutcome(list) {
  const way = setupOption("way", newestAnswered(list, "way")?.answer)?.id;
  const goLive = setupOption("go-live", newestAnswered(list, "go-live")?.answer)?.id;
  if (!way || !goLive) return undefined;
  const facts = branchFacts();
  if (typeof facts === "string") return facts;
  const block = proposeWays({ way, ...facts, deployWorkflows: [], goLive });
  return writeBlock(block, way, facts.branch);
}

/** The setup kinds whose correction changes the route, so the default stop is asked again: develop
 * and branches, and go-live (#278: it adds or removes `live`) once the block is recorded. */
const ROUTE_KINDS = new Set(["develop", "branches", "go-live"]);

/** A recorded block with the one field a click on a setup kind answers rewritten through the one
 * writer (a correction, ask redo). A develop, branches or go-live click also drops defaultStop:
 * that question is reopened (its options depend on the route). A default-stop click is read
 * against the recorded route (#278, recordedStop). @param {WaysOfWorking} existing
 * @param {Task[]} list @param {Exclude<OwnWordsKind, "way">} kind @returns {string} */
function rewriteField(existing, list, kind) {
  const facts = branchFacts();
  const branches = typeof facts === "string" ? [] : facts.branches;
  const dev = existing.develop ?? developDefault(branches, existing.main) ?? DEFAULT_DEVELOP;
  const key = ANSWER_KEY[kind];
  const value =
    kind === "default-stop"
      ? recordedStop(newestAnswered(list, kind)?.answer, existing)
      : setupAnswers(list, dev)[key];
  const a = { ...blockAnswers(existing), [key]: value };
  if (kind === "develop" && a.develop) a.branches = true; // a develop branch implies them
  if (ROUTE_KINDS.has(kind)) delete a.defaultStop;
  const way = wayOf(a);
  if (!way) return `Not recorded: a develop branch needs a feature branch per change.`;
  const block = proposeWays({
    way,
    branch: existing.main,
    deployWorkflows: [],
    branches,
    goLive: a.goLive,
    ...(a.develop ? { develop: a.develop } : {}),
    ...(a.worktree === false ? { worktree: false } : {}),
    ...(a.defaultStop ? { defaultStop: a.defaultStop } : {}),
  });
  return writeBlock(block, way, existing.main);
}

/** What a valid setup answer does to the waysOfWorking block, as one line (undefined: nothing to
 * say yet). A recorded block keeps the `way` form's answers; a setup kind's click rewrites its
 * one field (rewriteField). @param {Task[]} list @param {OwnWordsKind} kind
 * @returns {string | undefined} */
function writeOutcome(list, kind) {
  const existing = readWaysOfWorking(PROJECT_DIR);
  if (existing && kind !== "way") return rewriteField(existing, list, kind);
  if (existing)
    return `Not recorded: the project already records its way of working (${existing.way}, go live "${existing.goLive}"); it is kept.`;
  return setupKindsOutcome(list) ?? wayFormOutcome(list);
}

/** A setup answer replaces the earlier ones of its kind (a correction, ask redo): their answers
 * are cleared. A develop or branches answer, and a go-live answer on a recorded block (#278; in
 * the first setup go-live comes after default-stop), reopens an answered default-stop question
 * (status open, answer and own words cleared): its options depend on the route.
 * @param {Task[]} list @param {Task} task the answered task @param {OwnWordsKind} kind
 * @returns {{ list: Task[], reopened: boolean }} */
function settleCorrection(list, task, kind) {
  /** @param {Task} t @returns {Task} */
  const cleared = ({ answer: _a, ...t }) => t;
  let next = list.map((t) =>
    t !== task && t.kind === "question" && t.preset === kind && t.answer != null ? cleared(t) : t,
  );
  const reroutes = kind === "go-live" ? !!readWaysOfWorking(PROJECT_DIR) : ROUTE_KINDS.has(kind);
  if (!reroutes) return { list: next, reopened: false };
  const stop = newestAnswered(next, "default-stop");
  if (!stop) return { list: next, reopened: false };
  const { ownWords: _w, ...open } = cleared(stop);
  /** @type {Task} */
  const reopened = { ...open, status: "pending", note: REOPENED };
  next = next.map((t) => (t === stop ? reopened : t.preset === "default-stop" && t.answer != null ? cleared(t) : t)); // prettier-ignore
  return { list: next, reopened: true };
}

/** The note on a default-stop question a develop, branches or go-live correction reopened. */
const REOPENED = `Reopened: the route changed; ask kind "default-stop" again.`;

/** A click on a preset question that records nothing (its value cannot be written): the label
 * kept in `ownWords` (the newest replaces older ones), the question's answer and status untouched
 * (an unanswered one stays open), the note asking for a confirmation. Typed words are Other
 * (presetOther), never kept here.
 * @param {Task[]} list @param {Task} task @param {string} text
 * @returns {{ list: Task[], info?: string, error?: string }} */
function keepOwnWords(list, task, text) {
  const words = text.trim();
  if (!words) return { list, error: `answer refused: ${task.id} got no words; nothing was stored.` }; // prettier-ignore
  if (words.length > MAX_OWN_WORDS)
    return {
      list,
      error: `answer refused: the typed words are ${words.length} characters; at most ${MAX_OWN_WORDS} are kept. Shorten them and send again; nothing was stored.`,
    };
  const kind = task.preset;
  const how =
    kind === "how-far"
      ? "and the issue"
      : kind === "base-repo"
        ? "and the code repo"
        : kind === "spend"
          ? "with the commands the owner named"
          : "suggesting the option that matches";
  const info = `Not recorded: kept as the owner's own words; a confirmation is needed. Ask again with the ask tool, kind "${kind}", ${how}; only the owner's click on it records it.`;
  /** @type {Task} */
  const next = { ...task, ownWords: words, note: info };
  if (task.answer == null) next.status = "pending";
  console.log(`tasks: ${task.id} (${kind}) — own words kept, not recorded`);
  return { list: list.map((t) => (t === task ? next : t)), info };
}

/** A click on an option of a preset question: how-far records it as is; a setup kind records
 * into the waysOfWorking block, its outcome on the note (the board shows it) and to the log.
 * Undefined when a setup click gives its kind no value (kept as words instead).
 * @param {Task[]} list the list with `task` answered @param {Task} task
 * @returns {{ list: Task[], info?: string } | undefined} */
function recordClick(list, task) {
  if (task.preset === "base-repo") return recordBaseRepo(list, task);
  if (task.preset === "spend") return recordSpend(list, task);
  const kind = OWN_WORDS_KINDS.find((k) => k === task.preset);
  if (!kind) return { list };
  if (!validAnswer(list, task, kind)) return undefined;
  const settled = kind === "way" ? { list, reopened: false } : settleCorrection(list, task, kind);
  const outcome = writeOutcome(settled.list, kind);
  const info = outcome && settled.reopened ? `${outcome} ${REOPENED}` : outcome;
  // No outcome yet: drop an earlier answer's outcome, so the note never reports a stale one.
  const { note: _stale, ...rest } = task;
  if (info) console.log(`tasks: ${task.id} (${kind}) — ${info}`);
  const next = info ? { ...rest, note: info.slice(0, 500) } : rest;
  return { list: settled.list.map((t) => (t === task ? next : t)), ...(info ? { info } : {}) };
}

/** A click on a `base-repo` card (#236): its address, or "No base repo" (null), recorded under
 * the card's code repo (`task.repo`) through base-repo.js's one writer, in the settings of the
 * board's folder; never `github.issuesRepo`. The outcome goes on the note. Undefined (kept as
 * words, the question stays open) when it cannot be written.
 * @param {Task[]} list the list with `task` answered @param {Task} task
 * @returns {{ list: Task[], info: string } | undefined} */
function recordBaseRepo(list, task) {
  const address = task.answer === NO_BASE_REPO ? null : String(task.answer);
  const repo = task.repo ?? "";
  const why = (() => {
    try {
      return writeBaseRepo(baseRepoSettingsDir(PROJECT_DIR), repo, address);
    } catch (e) {
      return /** @type {Error} */ (e).message; // a broken workspace manifest
    }
  })();
  if (why) {
    console.log(`tasks: ${task.id} (base-repo) — not recorded: ${why}`);
    return undefined;
  }
  const info = `Recorded: the base repo of ${repo} is ${address ?? "none (No base repo)"} → .xenomoon/settings.json.`; // prettier-ignore
  console.log(`tasks: ${task.id} (base-repo) — ${info}`);
  const { note: _stale, ...rest } = task;
  return { list: list.map((t) => (t === task ? { ...rest, note: info } : t)), info };
}

/** A click on a `spend` card (#259): "Save these commands" adds the card's commands to
 * `policy.spendPatterns`, "None of them" adds none; both set the answered mark, through
 * spend-answer.js's one writer, in the card's project folder (spendTarget: only a project that
 * answers on this board). Undefined (kept as words, the question stays open) when nothing could be
 * written. @param {Task[]} list the list with `task` answered @param {Task} task
 * @returns {{ list: Task[], info: string } | undefined} */
function recordSpend(list, task) {
  const commands = task.answer === SAVE_SPEND ? (task.commands ?? []) : [];
  const dir = spendTarget(task.project, ownerBoardDir(PROJECT_DIR, { lenient: true }));
  const why = dir
    ? writeSpendAnswer(dir, commands, new Date().toISOString())
    : `the card's project (${task.project ?? "none"}) does not answer on this board`;
  if (why) {
    console.log(`tasks: ${task.id} (spend) — not recorded: ${why}`);
    return undefined;
  }
  const info = commands.length
    ? `Recorded: paid commands ${commands.join(", ")} → policy.spendPatterns in ${dir}/.xenomoon/settings.json; a command that contains one asks the owner first.`
    : `Recorded: no paid commands; the question is not asked again (${dir}/.xenomoon/settings.json).`;
  console.log(`tasks: ${task.id} (spend) — ${info}`);
  const { note: _stale, ...rest } = task;
  return { list: list.map((t) => (t === task ? { ...rest, note: info.slice(0, 500) } : t)), info };
}

/** The owner's Other on a preset question (#288): the card closes with `other`, nothing is
 * recorded or saved (no stop, no setting, no paid command); the note tells the agent how to record
 * a setting. @param {Task[]} list @param {Task} task @param {string} text
 * @returns {{ list: Task[], info?: string, error?: string }} */
function presetOther(list, task, text) {
  const checked = otherWords(task, text);
  if ("error" in checked) return { list, error: checked.error };
  const info = `Other: nothing was recorded or saved. Act on the owner's words; to record a setting, ask again with the ask tool, kind "${task.preset}".`; // prettier-ignore
  console.log(`tasks: ${task.id} (${task.preset}) — closed by Other, nothing recorded`);
  const closed = closedByOther(task, checked.words, { note: info });
  return { list: list.map((t) => (t === task ? closed : t)), info };
}

/** An answer on a preset question (setup kinds and how-far; #151 C5): only a click on one of the
 * question's option labels (`typed` not true) records; typed words, or text that is no option
 * label, are Other (#288, presetOther): the card closes and nothing is recorded. A click that
 * records nothing is kept (keepOwnWords). Undefined when the op is no answer on a preset question.
 * Words kept before (or on a legacy note) move to `ownWords` and stay.
 * @param {Task[]} list @param {{ id?: string, answer?: string, typed?: boolean }} op
 * @returns {{ list: Task[], info?: string, error?: string } | undefined} */
export function presetAnswer(list, op) {
  if (op.answer == null) return undefined;
  const found = list.find((t) => t.id === op.id);
  if (found?.kind !== "question" || !found.preset) return undefined;
  // A spend card takes one answer: a second one (a stale page) would save a list the owner replaced.
  if (found.preset === "spend" && (found.answer != null || found.status === "done"))
    return { list, error: `answer refused: ${found.id} is already answered; nothing was stored.` }; // prettier-ignore
  // A card closed by Other (#288) takes no later answer (a stale tab's click): nothing is saved.
  if (found.other != null)
    return { list, error: `answer refused: ${found.id} is already closed; nothing was stored.` }; // prettier-ignore
  const words = keptOwnWords(found);
  const task = words == null ? found : { ...found, ownWords: words };
  const base = list.map((t) => (t === found ? task : t));
  const text = String(op.answer);
  if (isOther(task, op)) return presetOther(base, task, text);
  /** @type {Task} */
  const answered = { ...task, answer: text, status: "done" };
  const res = recordClick(
    base.map((t) => (t === task ? answered : t)),
    answered,
  );
  return res ?? keepOwnWords(base, task, text);
}
