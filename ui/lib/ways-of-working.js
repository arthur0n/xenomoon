// The project's way of working (#124): the `waysOfWorking` block of
// `<project>/.xenomoon/settings.json`, its one reader, its one writer, and what it means for
// a push target, the How-far options and the session text. Node builtins + ui/lib pure modules
// only: the Claude Code hook process imports it, so never `ui/server/core/config.js`.
import { readProjectSetting, writeProjectSettings } from "./project-settings.js";
import { MAX_MEANING, SETUP_ORDER } from "./question-preset.js";
import {
  STOP_IDS,
  STOP_LABELS,
  STOP_TRADE_OFFS,
  stopOfLabel,
  stopPoints,
  stopRoute,
} from "./stop-points.js";

/** @typedef {import("./stop-points.js").StopId} StopId */
/** @typedef {import("./stop-points.js").StopPoint} StopPoint */
/** @typedef {import("./types.js").Task} Task */

/** @typedef {"ci" | "none"} GoLive */
/**
 * The validated block. `develop` is set only under `pr-into-develop`; `worktree: false` turns
 * built-in worktrees off under a way that uses branches (it only ever turns them off);
 * `defaultStop` (#151) is the project's default How-far stop, a stop id on the way's route.
 * @typedef {{ way: Way, main: string, develop?: string, goLive: GoLive, worktree?: false, defaultStop?: StopId }} WaysOfWorking
 */
/** One How-far option (#151): a stop point of the project's route. @typedef {StopPoint} HowFarOption */

export const GO_LIVE = /** @type {const} */ (["ci", "none"]);

/** Settings key of the block. */
export const WAYS_KEY = "waysOfWorking";

/** Develop branch name under `pr-into-develop` when the repo shows no other. */
export const DEFAULT_DEVELOP = "develop";

/**
 * One option of a setup question.
 * @typedef {{ id: string } & import("./question-preset.js").WrittenOption} SetupOption
 */
/**
 * One way of working: a setup option plus whether each change goes on its own branch.
 * @typedef {SetupOption & { branches: boolean }} WayOption
 */

/** @typedef {import("./question-preset.js").TradeOff} TradeOff */
/** What pushing straight to main gives and costs (#350): one text for the way and its setup answer. */
const STRAIGHT = /** @type {const} */ ({
  upside: "The fastest way: a finished change needs no extra step.",
  downside: "Nobody checks a change before it counts, so a mistake reaches everyone at once.",
});
/** What a branch for each change gives and costs. */
const BRANCHED = /** @type {const} */ ({
  upside: "Each change can be read and checked alone before it is merged.",
  downside: "Every change takes an extra step, and finished work can wait for its merge.",
});
/** What a develop branch gives and costs. */
const DEVELOPED = /** @type {const} */ ({
  upside: "Changes can be tried together before they reach the main code.",
  downside: "The slowest way: every change is merged twice, and finished work can wait in between.",
});

/** The ways of working, defined once: WAYS, the Way type and SETUP_QUESTIONS.way derive from it. */
const WAY_OPTIONS = /** @satisfies {readonly WayOption[]} */ (
  /** @type {const} */ ([
    {
      id: "push-to-main",
      label: "Push directly to main (POC, MVP, experiments)",
      meaning:
        "Every change is committed and pushed straight to main. No branches, no pull requests.",
      ...STRAIGHT,
      branches: false,
    },
    {
      id: "pr-into-main",
      label: "Branch, then pull request into main",
      meaning: "Each change goes on its own branch; a pull request merges it into main.",
      ...BRANCHED,
      branches: true,
    },
    {
      id: "pr-into-develop",
      label: "Branch, then pull request into develop, then main",
      meaning: `Each change goes on its own branch; a pull request merges it into ${DEFAULT_DEVELOP}, which is merged into main later.`,
      ...DEVELOPED,
      branches: true,
    },
  ])
);

/** @typedef {(typeof WAY_OPTIONS)[number]["id"]} Way */

export const WAYS = WAY_OPTIONS.map((o) => o.id);

/**
 * The one lookup from a way id to its entry.
 * @param {Way} way @returns {WayOption | undefined} */
const wayOption = (way) => WAY_OPTIONS.find((o) => o.id === way);

/** The project setup questions the ask tool puts, one at a time, in this order (#151). The
 * route questions come first and together, so default-stop follows the answers it depends on;
 * go-live is last: no other answer depends on it and it reads naturally once the route to main
 * is known. @typedef {"develop" | "branches" | "worktree" | "default-stop" | "go-live"} SetupKind */
/** One home: question-preset.js (browser-safe, the board imports it). */
export { SETUP_ORDER };

/** A setup question: `why` is the fixed sentence of why the owner is asked now, the card's
 * why-now line (#230, ui/lib/card-context.js). @typedef {{ question: string, why: string, options: SetupOption[] }} SetupQuestion */
/** @typedef {import("./question-preset.js").WrittenOption} WrittenOption */
/** @param {WrittenOption} yes @param {WrittenOption} no @returns {SetupOption[]} */
const yesNo = (yes, no) => [
  { id: "yes", ...yes },
  { id: "no", ...no },
];

/** The develop option's meaning, whole and inside MAX_MEANING (#230): a branch name too long for
 * it is quoted shortened (ending "…"), never the sentence around it.
 * @param {string} develop @returns {string} */
function developMeaning(develop) {
  /** @param {string} name */
  const text = (name) =>
    `Changes land on \`${name}\` first; it is merged into main later. To name another branch (staging, …), type its name as your own answer.`;
  const room = MAX_MEANING - text("").length;
  return text(develop.length > room ? `${develop.slice(0, room - 1)}…` : develop);
}

/**
 * The setup questions, defined once: the install picklist and the ask tool both read them.
 * Option ids are the answers' values; the order here is the definition order, callers reorder
 * by evidence. `way` is the install's one-question form of develop + branches (#124);
 * default-stop lists every stop point: setupQuestion narrows it to the route.
 * Each carries its fixed why (#230): the sentence the card shows as why the owner is asked now.
 * @type {{ way: { question: string, why: string, options: WayOption[] } } & Record<SetupKind, SetupQuestion>}
 */
export const SETUP_QUESTIONS = {
  way: {
    question: "How do changes reach main?",
    why: "The project has no recorded way of working, and the flow pushes or merges nothing until it knows how a change reaches main.",
    options: [...WAY_OPTIONS],
  },
  develop: {
    question: "Do changes reach main directly, or through a develop branch first?",
    why: "The project has no recorded way of working yet; this first setup answer decides the branch a change lands on before main.",
    options: [
      {
        id: "main-only",
        label: "Main only",
        meaning: "Changes reach main; there is no develop branch.",
        upside: "One step less: a merged change is at its last place.",
        downside: "There is no place to try changes together before they count.",
      },
      {
        id: "develop",
        label: "Main plus a develop branch",
        meaning: developMeaning(DEFAULT_DEVELOP),
        ...DEVELOPED,
      },
    ],
  },
  branches: {
    question: "Does each change go on its own feature branch?",
    why: "The way of working is being set up; the flow must know whether a change gets its own branch before it commits anything.",
    options: yesNo(
      {
        label: "Yes, a feature branch per change",
        meaning: "Each change goes on its own branch; a pull request merges it.",
        ...BRANCHED,
      },
      {
        label: "No, push to main",
        meaning:
          "Every change is committed and pushed straight to main. No branches, no pull requests.",
        ...STRAIGHT,
      },
    ),
  },
  worktree: {
    question: "Does each feature branch get its own git worktree?",
    why: "The way of working is being set up; the flow must know where a change's branch is checked out before it starts one.",
    options: yesNo(
      {
        label: "Yes, a worktree per change",
        meaning: "The framework creates a separate git worktree for each change's branch.",
        upside: "Several changes can be worked on at the same time without mixing their files.",
        downside: "Each copy takes disk space and needs its own installed packages.",
      },
      {
        label: "No worktrees",
        meaning: "Each change's branch is checked out in the project folder itself.",
        upside: "Everything stays in one folder, with its packages installed once.",
        downside: "Only one change can be worked on at a time.",
      },
    ),
  },
  "default-stop": {
    question: "How far does a change go unless its issue says otherwise?",
    why: "The way of working is being set up; every issue that names no stop of its own goes as far as this answer.",
    options: STOP_IDS.map((id) => ({
      id,
      label: STOP_LABELS[id],
      meaning: "The project's default stop; an issue can set its own.",
      ...STOP_TRADE_OFFS[id],
    })),
  },
  "go-live": {
    question: "What happens after a change lands on main?",
    why: "This is the last setup question; the flow must know whether landing on main also deploys, to know where a change ends.",
    options: [
      {
        id: "ci",
        label: "A CI workflow deploys what lands on main",
        meaning: "A workflow that runs on push to main deploys it.",
        upside: "A change that lands goes out without work by hand.",
        downside: "A mistake that lands goes out too, with no stop in between.",
      },
      {
        id: "none",
        label: "Nothing deploys after main",
        meaning: "Landing on main is the last step; nothing deploys it.",
        upside: "Nothing goes out by accident when a change lands.",
        downside: "If the project runs somewhere, somebody must put each change there by hand.",
      },
    ],
  },
};

// Safe git ref: letters, digits, `/._-`; no leading `-` (would read as a flag to git/gh).
const REF_RE = /^[A-Za-z0-9/._-]+$/;

/**
 * A branch name `git check-ref-format --branch` accepts, inside REF_RE's character set.
 * Rules from `git help check-ref-format` (git 2.51): 1 no component begins with `.` or ends
 * with `.lock`; 3 no `..`; 6 no leading/trailing `/`, no `//`; 7 no trailing `.`; `--branch`
 * also refuses a leading `-` and the name `HEAD`.
 * @param {unknown} v @returns {v is string}
 */
function isSafeBranch(v) {
  if (typeof v !== "string" || !REF_RE.test(v) || v === "HEAD") return false;
  if (v.startsWith("-") || v.includes("..") || v.endsWith(".")) return false;
  return v.split("/").every((c) => c !== "" && !c.startsWith(".") && !c.endsWith(".lock"));
}

/**
 * The block as a validated value, or null for anything outside the closed set. Pure.
 * @param {unknown} raw @returns {WaysOfWorking | null}
 */
export function parseWaysOfWorking(raw) {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const r = /** @type {Record<string, unknown>} */ (raw);
  const way = WAYS.find((w) => w === r.way);
  const goLive = GO_LIVE.find((g) => g === r.goLive);
  if (!way || !goLive || !isSafeBranch(r.main)) return null;
  if ("worktree" in r && r.worktree !== false) return null;
  const wt = "worktree" in r ? { worktree: /** @type {const} */ (false) } : {};
  const stop = defaultStopField(r, { way, main: r.main, goLive });
  if (!stop) return null;
  if (way !== "pr-into-develop") return { way, main: r.main, goLive, ...wt, ...stop };
  if (!isSafeBranch(r.develop) || r.develop === r.main) return null;
  return { way, main: r.main, develop: r.develop, goLive, ...wt, ...stop };
}

/** The block's optional defaultStop: {} when absent, null when it is no stop id on the route.
 * @param {Record<string, unknown>} r @param {WaysOfWorking} base
 * @returns {{ defaultStop?: StopId } | null} */
function defaultStopField(r, base) {
  if (!("defaultStop" in r)) return {};
  const id = stopRoute(base).find((s) => s === r.defaultStop);
  return id ? { defaultStop: id } : null;
}

/** The setup answers so far (#151): develop is the develop branch name, null for main only.
 * @typedef {{ develop?: string | null, branches?: boolean, worktree?: boolean,
 *   defaultStop?: StopId, goLive?: GoLive }} SetupAnswers */

/** The one derivation of the stored way from the develop and branches answers: a develop branch
 * means pull requests into it (branches implied), else branches decide; null while unknown or
 * for a develop branch without feature branches. @param {SetupAnswers} a @returns {Way | null} */
export function wayOf({ develop, branches }) {
  if (develop) return branches === false ? null : "pr-into-develop";
  if (develop !== null || branches === undefined) return null;
  return branches ? "pr-into-main" : "push-to-main";
}

/** Is a setup kind settled: answered, or decided by an earlier answer (a develop branch implies
 * feature branches; pushing to main skips worktrees)? @param {SetupKind} kind
 * @param {SetupAnswers} a @returns {boolean} */
function settled(kind, a) {
  if (kind === "develop") return a.develop !== undefined;
  if (kind === "branches") return a.branches !== undefined || !!a.develop;
  if (kind === "worktree") return a.worktree !== undefined || wayOf(a) === "push-to-main";
  if (kind === "default-stop") return a.defaultStop !== undefined;
  return a.goLive !== undefined;
}

/** The next setup question to ask, in SETUP_ORDER, skipping settled ones; null when all are.
 * Pure. @param {SetupAnswers} answers @returns {SetupKind | null} */
export function nextSetupKind(answers) {
  return SETUP_ORDER.find((k) => !settled(k, answers)) ?? null;
}

/** A provisional block for the route the answers imply, to name branches in meanings; null
 * while the way is unknown. @param {SetupAnswers} a @param {string} main
 * @returns {WaysOfWorking | null} */
function routeOf(a, main) {
  const way = wayOf(a);
  if (!way) return null;
  const goLive = a.goLive ?? "none";
  return { way, main, goLive, ...(a.develop ? { develop: a.develop } : {}) };
}

/** The label of the develop confirmation option (#151 fix): it names the branch the owner typed.
 * @param {string} name @returns {string} */
const developNamedLabel = (name) => `Main plus a develop branch named \`${name}\``;

/** The develop branch a confirmation option's label names, or undefined.
 * @param {string} label @returns {string | undefined} */
function developOfLabel(label) {
  const name = /^Main plus a develop branch named `([^`]+)`$/.exec(label)?.[1];
  return isSafeBranch(name) ? name : undefined;
}

/** The develop confirmation option built from the owner's kept words (#151 fix): only when the
 * words are a safe branch name other than main; its id is stable, `develop:<name>`.
 * @param {string | undefined} words @param {string} main @returns {SetupOption | undefined} */
export function developConfirmOption(words, main) {
  const name = words?.trim();
  if (!isSafeBranch(name) || name === main) return undefined;
  const label = developNamedLabel(name);
  return { id: `develop:${name}`, label, meaning: developMeaning(name), ...DEVELOPED };
}

/** A setup question as the ask tool puts it: develop names the develop branch and, from the
 * owner's kept words, may add the confirmation option (developConfirmOption); default-stop
 * offers only the stop points of the route the answers imply (every point while unknown).
 * @param {SetupKind} kind @param {SetupAnswers} answers
 * @param {{ main: string, develop: string }} names the main and the proposed develop branch
 * @param {string} [words] the owner's words kept on the open question's note
 * @returns {SetupQuestion} */
export function setupQuestion(kind, answers, names, words) {
  const q = SETUP_QUESTIONS[kind];
  if (kind === "develop") {
    const options = q.options.map((o) =>
      o.id === "develop" ? { ...o, meaning: developMeaning(names.develop) } : o,
    );
    const confirm = developConfirmOption(words, names.main);
    return { question: q.question, why: q.why, options: confirm ? [...options, confirm] : options };
  }
  if (kind !== "default-stop") return q;
  return { question: q.question, why: q.why, options: stopPoints(routeOf(answers, names.main)) };
}

/** One answer's value, or undefined for no valid answer. Typed develop words are no answer
 * (#151 fix): only an option label counts, the confirmation option's label naming its branch.
 * @param {SetupKind} kind @param {string} answer
 * @param {SetupAnswers} a @param {string} develop @returns {string | boolean | null | undefined} */
function answerValue(kind, answer, a, develop) {
  const id = SETUP_QUESTIONS[kind].options.find((o) => o.label === answer.trim())?.id;
  if (kind === "develop") {
    if (id) return id === "develop" ? develop : null;
    return developOfLabel(answer.trim());
  }
  if (kind === "branches" || kind === "worktree") return id ? id === "yes" : undefined;
  if (kind === "go-live") return id;
  const stop = stopOfLabel(answer);
  const route = routeOf(a, "main");
  // `live` only where the route has it (goLive ci, #201); with the way unknown, any other point.
  return stop && (route ? stopRoute(route).includes(stop) : stop !== "live") ? stop : undefined;
}

/** The SetupAnswers key each setup kind answers. @type {Record<SetupKind, keyof SetupAnswers>} */
export const SETUP_ANSWER_KEY = {
  develop: "develop",
  branches: "branches",
  worktree: "worktree",
  "default-stop": "defaultStop",
  "go-live": "goLive",
};

/** The setup answers on the board: per kind, the newest answered question task of that preset
 * (latest `created`; on a tie, the later one), read in SETUP_ORDER. Pure.
 * @param {Task[]} tasks @param {string} develop the develop branch "Main plus a develop branch" names
 * @returns {SetupAnswers} */
export function setupAnswers(tasks, develop) {
  /** @type {Record<string, unknown>} */
  const a = {};
  for (const kind of SETUP_ORDER) {
    /** @type {Task | undefined} */
    let best;
    for (const t of tasks) {
      if (t.kind !== "question" || t.preset !== kind || t.answer == null) continue;
      if (!best || String(t.created) >= String(best.created)) best = t;
    }
    const v = best?.answer == null ? undefined : answerValue(kind, best.answer, a, develop);
    if (v !== undefined) a[SETUP_ANSWER_KEY[kind]] = v;
  }
  return /** @type {SetupAnswers} */ (a);
}

/**
 * Does the way of working put each change on its own branch? False for null.
 * @param {WaysOfWorking | null} ways @returns {boolean} */
export function waysUseBranches(ways) {
  return !!ways && wayOption(ways.way)?.branches === true;
}

/**
 * Does the framework create a worktree per change? Only under a way that uses branches, and
 * never when the block says `worktree: false`. False for null.
 * @param {WaysOfWorking | null} ways @returns {boolean} */
export function builtInWorktrees(ways) {
  return waysUseBranches(ways) && ways?.worktree !== false;
}

/** The develop branch name: an existing `develop` or `development` (other than main), else
 * DEFAULT_DEVELOP; null when every candidate is main itself.
 * @param {string[]} branches @param {string} main @returns {string | null} */
export function developDefault(branches, main) {
  const existing = ["develop", "development"].find((b) => b !== main && branches.includes(b));
  if (existing) return existing;
  return DEFAULT_DEVELOP !== main ? DEFAULT_DEVELOP : null;
}

/** The main branch of setup options and of the recorded block: the branch named `main`, else
 * `master`, when it exists locally or on the remote (`branches`), even when the repo's default
 * branch is another one (a develop branch is never main); else the default branch given. An
 * unknown default (null: e.g. workspace children that disagree) stays unknown, never filled.
 * The one derivation, used by the ask tool, the board's setup writer and the install.
 * @param {string[]} branches @param {string | null} branch @returns {string | null} */
export function setupMain(branches, branch) {
  if (branch === null) return null;
  return ["main", "master"].find((b) => branches.includes(b)) ?? branch;
}

/** The setup answers a recorded block stands for: what a correction (ask redo) starts from.
 * worktree is unset under push-to-main (decided there). Pure.
 * @param {WaysOfWorking} ways @returns {SetupAnswers} */
export function blockAnswers(ways) {
  const branches = ways.way !== "push-to-main";
  return {
    develop: ways.develop ?? null,
    branches,
    ...(branches ? { worktree: ways.worktree !== false } : {}),
    ...(ways.defaultStop ? { defaultStop: ways.defaultStop } : {}),
    goLive: ways.goLive,
  };
}

/** The main branch an install may record, or null: the VERIFIED default branch
 * (projectBranchFacts `branch`; null when git only allows a guess), else the human's answer when
 * it names one of `branches` (local or remote-tracking) and is a safe branch name. A guess is
 * never returned: a guessed branch would become the push policy (#124).
 * @param {{ verified: string | null, answer?: string, branches: string[] }} opts
 * @returns {string | null} */
export function installMain({ verified, answer, branches }) {
  if (verified) return isSafeBranch(verified) ? verified : null;
  const a = (answer ?? "").trim();
  return branches.includes(a) && isSafeBranch(a) ? a : null;
}

/** The block an install records: the picked way, the detected default branch as main, the
 * go-live answered (else the one the deploy scan found: `ci` when a workflow deploys on push to
 * it), the develop branch answered (else developDefault over `branches`). null when the result
 * is outside the closed set (e.g. an unsafe branch name) or when `branch` is null (unknown:
 * never filled with a guess) — the caller says so.
 * The answered `defaultStop` and `worktree: false` are carried as given (#151).
 * @param {{ way: string, branch: string | null, deployWorkflows: string[], branches?: string[],
 *   goLive?: string, develop?: string, defaultStop?: string, worktree?: boolean }} opts
 * @returns {WaysOfWorking | null} */
export function proposeWays(opts) {
  const { way, branch, deployWorkflows, branches = [], goLive, develop, defaultStop } = opts;
  if (branch === null) return null;
  const go = goLive ?? (deployWorkflows.length > 0 ? "ci" : "none");
  const dev = way === "pr-into-develop" ? (develop ?? developDefault(branches, branch)) : null;
  return parseWaysOfWorking({
    way,
    main: branch,
    goLive: go,
    ...(dev ? { develop: dev } : {}),
    ...(opts.worktree === false ? { worktree: false } : {}),
    ...(defaultStop !== undefined ? { defaultStop } : {}),
  });
}

/** The project's recorded way of working, or null. @param {string} projectDir @returns {WaysOfWorking | null} */
export function readWaysOfWorking(projectDir) {
  if (!projectDir) return null;
  return parseWaysOfWorking(readProjectSetting(projectDir, WAYS_KEY));
}

/**
 * The one writer of the block. False, nothing written, for a value outside the closed set or
 * when the settings write refuses (see writeProjectSettings).
 * @param {string} projectDir @param {unknown} value @returns {boolean}
 */
export function writeWaysOfWorking(projectDir, value) {
  const ways = parseWaysOfWorking(value);
  if (!ways) return false;
  return writeProjectSettings(projectDir, { [WAYS_KEY]: ways });
}

/**
 * Does a push to `target` land on main? null when no line can be drawn (no recorded way, or
 * no target): callers gate on null, like `deployReaching` in branch-doctrine.js.
 * @param {string | null | undefined} target @param {WaysOfWorking | null} ways
 * @returns {boolean | null}
 */
export function landsOnMain(target, ways) {
  if (!ways || !target) return null;
  return target === ways.main;
}

/** The fixed why of a How-far question (#230): the card's why-now line. */
export const HOW_FAR_WHY =
  "Work on this issue goes no further than the stop picked here, and the flow needs it before the issue moves on.";

/**
 * The How-far options (#151): the stop points of the project's route (stop-points.js labels,
 * meanings naming its branches), the project's defaultStop first and marked as the default.
 * @param {WaysOfWorking | null} ways @returns {HowFarOption[]}
 */
export function howFarOptions(ways) {
  const points = stopPoints(ways);
  const def = points.find((p) => p.id === ways?.defaultStop);
  if (!def) return points;
  const marked = { ...def, meaning: `${def.meaning} This is the project's default stop.` };
  return [marked, ...points.filter((p) => p !== def)];
}

const DELETE_AT_MERGE = "The work branch is deleted at merge, in the same task.";

/**
 * One short paragraph for the session prompt, in Git terms.
 * @param {WaysOfWorking | null} ways @returns {string}
 */
export function sessionText(ways) {
  if (!ways) {
    return `This project has not recorded its way of working. Ask the owner the setup questions once, one at a time, before any push or merge: the ask tool with kind ${SETUP_ORDER.join(", then ")}; it refuses a question already answered or decided by an earlier answer. ${HOW_FAR_RULE}`;
  }
  return `${wayText(ways)} ${howFarText(ways)}`;
}

/** How far follows the project's default (#278): the one rule the session text states. */
const HOW_FAR_RULE =
  "How far: each issue follows the project's default stop, with no How far card; ask kind how-far for an issue only when the owner says this issue is different.";

/** The How far sentence of a recorded block: its default stop, or that it is asked once (#278).
 * @param {WaysOfWorking} ways @returns {string} */
function howFarText(ways) {
  if (ways.defaultStop)
    return `${HOW_FAR_RULE} The default stop is "${STOP_LABELS[ways.defaultStop]}".`;
  return `${HOW_FAR_RULE} This project has no default stop yet: ask the owner once, the ask tool with kind default-stop; every later issue follows it.`;
}

/** The way-of-working paragraph of a recorded block, in Git terms.
 * @param {WaysOfWorking} ways @returns {string} */
function wayText(ways) {
  const main = `\`${ways.main}\``;
  const deploy =
    ways.goLive === "ci"
      ? `A CI workflow deploys what lands on ${main}.`
      : `Nothing deploys after ${main}.`;
  if (ways.way === "push-to-main") {
    return `Way of working: changes are committed and pushed directly to ${main}. No branches, no pull requests. ${deploy}`;
  }
  if (ways.way === "pr-into-main") {
    return `Way of working: each change goes on its own branch, then a pull request into ${main}. Merging into ${main} is going live. ${DELETE_AT_MERGE} ${deploy}`;
  }
  const dev = `\`${ways.develop}\``;
  return `Way of working: each change goes on its own branch, then a pull request into ${dev}. ${dev} is merged into ${main} later; only that merge reaches ${main}. ${DELETE_AT_MERGE} ${deploy}`;
}
