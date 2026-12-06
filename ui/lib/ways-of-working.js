// The project's way of working (#124): the `waysOfWorking` block of
// `<project>/.xenomoon/settings.json`, its one reader, its one writer, and what it means for
// a push target, the How-far options and the session text. Node builtins + ui/lib pure modules
// only: the Claude Code hook process imports it, so never `ui/server/core/config.js`.
import { readProjectSetting, writeProjectSettings } from "./project-settings.js";

/** @typedef {"ci" | "none"} GoLive */
/**
 * The validated block. `develop` is set only under `pr-into-develop`; `worktree: false` turns
 * built-in worktrees off under a way that uses branches (it only ever turns them off).
 * @typedef {{ way: Way, main: string, develop?: string, goLive: GoLive, worktree?: false }} WaysOfWorking
 */
/**
 * One How-far option.
 * @typedef {{ id: "pr" | "merged" | "live", label: "pull request opened" | "merged" | "go live", meaning: string }} HowFarOption
 */

export const GO_LIVE = /** @type {const} */ (["ci", "none"]);

/** Settings key of the block. */
export const WAYS_KEY = "waysOfWorking";

/** Develop branch name under `pr-into-develop` when the repo shows no other. */
export const DEFAULT_DEVELOP = "develop";

/**
 * One option of a setup question.
 * @typedef {{ id: string, label: string, meaning: string }} SetupOption
 */
/**
 * One way of working: a setup option plus whether each change goes on its own branch.
 * @typedef {SetupOption & { branches: boolean }} WayOption
 */

/** The ways of working, defined once: WAYS, the Way type and SETUP_QUESTIONS.way derive from it. */
const WAY_OPTIONS = /** @satisfies {readonly WayOption[]} */ (
  /** @type {const} */ ([
    {
      id: "push-to-main",
      label: "Push directly to main (POC, MVP, experiments)",
      meaning:
        "Every change is committed and pushed straight to main. No branches, no pull requests.",
      branches: false,
    },
    {
      id: "pr-into-main",
      label: "Branch, then pull request into main",
      meaning: "Each change goes on its own branch; a pull request merges it into main.",
      branches: true,
    },
    {
      id: "pr-into-develop",
      label: "Branch, then pull request into develop, then main",
      meaning: `Each change goes on its own branch; a pull request merges it into ${DEFAULT_DEVELOP}, which is merged into main later.`,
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

/**
 * The two setup questions, defined once: the install picklist and the ask tool both read them.
 * Option ids are the block's values (`way`, `goLive`); the order here is the definition order,
 * callers reorder by evidence.
 * @type {{ way: { question: string, options: WayOption[] }, "go-live": { question: string, options: SetupOption[] } }}
 */
export const SETUP_QUESTIONS = {
  way: {
    question: "How do changes reach main?",
    options: [...WAY_OPTIONS],
  },
  "go-live": {
    question: "What happens after a change lands on main?",
    options: [
      {
        id: "ci",
        label: "A CI workflow deploys what lands on main",
        meaning: "A workflow that runs on push to main deploys it.",
      },
      {
        id: "none",
        label: "Nothing deploys after main",
        meaning: "Landing on main is the last step; nothing deploys it.",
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
  if (way !== "pr-into-develop") return { way, main: r.main, goLive, ...wt };
  if (!isSafeBranch(r.develop) || r.develop === r.main) return null;
  return { way, main: r.main, develop: r.develop, goLive, ...wt };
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
 * @param {{ way: string, branch: string | null, deployWorkflows: string[], branches?: string[],
 *   goLive?: string, develop?: string }} opts
 * @returns {WaysOfWorking | null} */
export function proposeWays({ way, branch, deployWorkflows, branches = [], goLive, develop }) {
  if (branch === null) return null;
  const go = goLive ?? (deployWorkflows.length > 0 ? "ci" : "none");
  const dev = way === "pr-into-develop" ? (develop ?? developDefault(branches, branch)) : null;
  return parseWaysOfWorking({ way, main: branch, goLive: go, ...(dev ? { develop: dev } : {}) });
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

/** @param {WaysOfWorking} w @returns {string} */
const goLiveSentence = (w) =>
  w.goLive === "ci" ? " A CI workflow then deploys it." : ` Nothing deploys after \`${w.main}\`.`;

/** @param {WaysOfWorking} w @returns {[string, string, string]} pr, merged, live meanings */
function meanings(w) {
  const main = `\`${w.main}\``;
  if (w.way === "push-to-main") {
    const none = `No such step in this project: changes are pushed straight to ${main}.`;
    return [none, none, `Pushed to ${main}.${goLiveSentence(w)}`];
  }
  if (w.way === "pr-into-main") {
    return [
      `A pull request into ${main} is opened, not merged.`,
      `Merged into ${main}. In this project that is the go-live step, so this value stops at the pull request.`,
      `Merged into ${main}.${goLiveSentence(w)}`,
    ];
  }
  const dev = `\`${w.develop}\``;
  return [
    `A pull request into ${dev} is opened, not merged.`,
    `Merged into ${dev}. Nothing reaches ${main}.`,
    `Merged from ${dev} into ${main}.${goLiveSentence(w)}`,
  ];
}

const NOT_RECORDED = "This project has not recorded its way of working yet.";

/**
 * The three How-far options, always in this order, with their meaning in this project.
 * @param {WaysOfWorking | null} ways @returns {HowFarOption[]}
 */
export function howFarOptions(ways) {
  const [pr, merged, live] = ways ? meanings(ways) : [NOT_RECORDED, NOT_RECORDED, NOT_RECORDED];
  return [
    { id: "pr", label: "pull request opened", meaning: pr },
    { id: "merged", label: "merged", meaning: merged },
    { id: "live", label: "go live", meaning: live },
  ];
}

const DELETE_AT_MERGE = "The work branch is deleted at merge, in the same task.";

/**
 * One short paragraph for the session prompt, in Git terms.
 * @param {WaysOfWorking | null} ways @returns {string}
 */
export function sessionText(ways) {
  if (!ways) {
    return "This project has not recorded its way of working. Ask the owner the two setup questions (how changes reach main, and what happens after main) once, before any push or merge.";
  }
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
