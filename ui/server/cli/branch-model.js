// The setup questions as picklists the installer prints and parses: the installer's interview
// (setupInterview, below) and the older way/go-live pair kept for old callers. The questions and options are defined once in ui/lib/ways-of-working.js; this file
// only orders them by evidence and names the project's real branch.
//
// Order and default are DERIVED from the project: if something deploys on push to the default
// branch, the pull-request way leads and `goLive: "ci"` is proposed, with the deploy workflows
// named; otherwise pushing straight to main leads and `none` is proposed. Say what you found
// and why you picked it, never decide silently. Pure.

import { render, choose as pick } from "./picklist.js";
import {
  DEFAULT_DEVELOP,
  SETUP_QUESTIONS,
  developConfirmOption,
  developDefault,
  nextSetupKind,
  proposeWays,
  setupMain,
  setupQuestion,
  wayOf,
} from "../../lib/ways-of-working.js";
import { deploysOnPush } from "../../lib/deploy-workflows.js";

/** @typedef {import("../../lib/ways-of-working.js").SetupOption} SetupOption */

/** `options` with the option `first` moved to the front, the rest in definition order.
 * @param {SetupOption[]} options @param {string} first @returns {SetupOption[]} */
const leading = (options, first) => [
  ...options.filter((o) => o.id === first),
  ...options.filter((o) => o.id !== first),
];

/** The way options, the reviewed way first when the default branch is a deploy trigger.
 * @param {boolean} deploysFromDefault @returns {SetupOption[]} */
export const wayOrder = (deploysFromDefault) =>
  leading(SETUP_QUESTIONS.way.options, deploysFromDefault ? "pr-into-main" : "push-to-main");

/** The go-live options, `ci` first when a deploy workflow runs on push to the default branch.
 * @param {boolean} deploysFromDefault @returns {SetupOption[]} */
export const goLiveOrder = (deploysFromDefault) =>
  leading(SETUP_QUESTIONS["go-live"].options, deploysFromDefault ? "ci" : "none");

/** Name the actual branch instead of the generic "main" — on a repo whose branch is `master`
 * the generic word is one more thing to translate mid-decision.
 * @param {string} text @param {string} branch @returns {string} */
const named = (text, branch) => text.replace(/\bmain\b/g, `\`${branch}\``);

/** The options as picklist rows, with the project's real branch name in the prose.
 * @param {SetupOption[]} options @param {string} branch
 * @returns {import("./picklist.js").PickItem[]} */
export const items = (options, branch) =>
  options.map((o) => ({
    id: o.id,
    summary: named(o.label, branch),
    detail: named(o.meaning, branch),
  }));

/** @typedef {{ options: SetupOption[], branch: string, deployWorkflows: string[] }} PromptInput */
/** @typedef {{ title: string, items: import("./picklist.js").PickItem[], warning: string[], note: string[] }} PromptParts */

/** The deploy evidence, one line, or none.
 * @param {{ branch: string, deployWorkflows: string[] }} opts @returns {string[]} */
const found = ({ branch, deployWorkflows }) =>
  deployWorkflows.length > 0 ? [`${deployWorkflows.join(", ")} run on push to \`${branch}\`.`] : [];

/** The way question's parts — consumed whole by the interactive picker, or rendered by
 * prompt() for the piped/CI flow. One builder so the two modes cannot drift.
 * @param {PromptInput} opts @returns {PromptParts} */
export function wayPromptOpts(opts) {
  const ev = found(opts);
  return {
    title: SETUP_QUESTIONS.way.question.replace(/\bmain\b/, `\`${opts.branch}\``),
    items: items(opts.options, opts.branch),
    warning: ev.length > 0 ? [...ev, "  Pushing directly, every commit ships to production."] : [],
    note: [
      "A guideline the agents follow — and the line the push gates draw: a work-branch push",
      "is routine, one reaching your deploy branch asks (policy.push). Recorded as",
      "waysOfWorking in <project>/.xenomoon/settings.json.",
    ],
  };
}

/** The go-live question's parts; the found deploy workflows are named as the evidence.
 * @param {PromptInput} opts @returns {PromptParts} */
export function goLivePromptOpts(opts) {
  const ev = found(opts);
  return {
    title: SETUP_QUESTIONS["go-live"].question.replace(/\bmain\b/, `\`${opts.branch}\``),
    items: items(opts.options, opts.branch),
    warning: [],
    note: ev.length > 0 ? ev : [`No workflow runs on push to \`${opts.branch}\`.`],
  };
}

/** What the installer prints in the piped/CI flow. @param {PromptParts} parts @returns {string} */
export const prompt = (parts) => render(parts);

/** The option id an answer selects. @param {string} answer @param {SetupOption[]} options
 * @returns {string | null} */
export const choose = (answer, options) => pick(answer, items(options, ""));

/** What the installer adds to a multi-repo workspace parent's branch facts (projectBranchFacts
 * in ui/lib/git-branches.js — the parent itself is not a repo, so reading IT gave "main, nothing
 * deploys", probe #35 item 6): the children's deploy-on-push workflows, prefixed by child name,
 * and the warnings to print, ending in what happens instead of a guess — never silent. Pure: the caller reads
 * each child's workflow files.
 * @param {{ guess: string, warnings: string[],
 *   repos: { name: string, branch: string | null, workflows: { name: string, text: string }[] }[] }} ws
 * @returns {{ branch: string, deployWorkflows: string[], warnings: string[] }} */
export function workspaceBranchFacts({ guess, warnings, repos }) {
  const deployWorkflows = repos.flatMap((c) =>
    c.branch ? deploysOnPush(c.workflows, c.branch).map((w) => `${c.name}/${w}`) : [],
  );
  const assumed =
    `no way of working is assumed ("${guess}" is only a guess): the first Direction asks for it, ` +
    "or the install asks for the main branch";
  return {
    branch: guess,
    deployWorkflows,
    warnings: warnings.length > 0 ? [...warnings, assumed] : [],
  };
}

// ── the setup interview (#151) ───────────────────────────────────────────────
// The installer asks the project decisions one at a time, in SETUP_ORDER (develop, feature
// branches, worktrees, default stop, go live) through nextSetupKind, so an earlier answer skips
// the ones it decides; the block is written once, by proposeWays, when all are answered. Typed
// words are never recorded on their own: a typed develop name becomes an option the owner picks.

/** @typedef {import("../../lib/ways-of-working.js").SetupKind} SetupKind */
/** @typedef {import("../../lib/ways-of-working.js").SetupAnswers} SetupAnswers */
/** @typedef {PromptParts & { label: string, kind: SetupKind }} SetupPrompt */
/** @typedef {{ pick: (p: SetupPrompt) => Promise<string | null>, text: (q: string) => Promise<string>,
 *   branch: string, branches: string[], deployWorkflows: string[] }} InterviewInput */

/** The picklist label per setup kind. @type {Record<SetupKind, string>} */
const SETUP_LABELS = {
  develop: "Develop branch",
  branches: "Feature branches",
  worktree: "Worktrees",
  "default-stop": "Default stop",
  "go-live": "Go live",
};

/** The recommended option per kind, first in the list: the deploy scan leads branches and go live.
 * @param {SetupKind} kind @param {boolean} deploys @returns {string | null} */
function recommended(kind, deploys) {
  if (kind === "branches") return deploys ? "yes" : "no";
  if (kind === "go-live") return deploys ? "ci" : "none";
  return null;
}

/** One setup question's picklist parts, the real branch named, the deploy evidence noted.
 * @param {SetupKind} kind @param {SetupAnswers} answers @param {InterviewInput} input
 * @param {{ main: string, develop: string }} names @param {string} [words] @returns {SetupPrompt} */
export function setupPrompt(kind, answers, input, names, words) {
  const q = setupQuestion(kind, answers, names, words);
  const ev = found(input);
  const first = words ? `develop:${words.trim()}` : recommended(kind, ev.length > 0);
  const deployWarn = kind === "branches" && ev.length > 0;
  return {
    kind,
    label: SETUP_LABELS[kind],
    title: q.question.replace(/\bmain\b/, `\`${input.branch}\``),
    items: items(first ? leading(q.options, first) : q.options, input.branch),
    warning: deployWarn ? [...ev, "  Pushing directly, every commit ships to production."] : [],
    note:
      kind === "go-live" && ev.length === 0
        ? [`No workflow runs on push to \`${input.branch}\`.`]
        : ev,
  };
}

/** The develop answer: null for main only; else the branch name, asked as text with the proposed
 * one as default — a typed other name is only kept when the owner then picks the option that
 * names it. A string result that is not a branch is the refusal.
 * @param {InterviewInput} input @param {{ main: string, develop: string | null }} names
 * @returns {Promise<{ develop: string | null } | { error: string }>} */
async function askDevelop(input, names) {
  const n = { main: names.main, develop: names.develop ?? DEFAULT_DEVELOP };
  const id = await input.pick(setupPrompt("develop", {}, input, n));
  if (id === "main-only") return { develop: null };
  if (id !== "develop") return { error: `develop branch: no option picked.` };
  const hint = names.develop ? ` [empty = ${names.develop}]` : "";
  const typed = (await input.text(`Develop branch name${hint}: `)).trim();
  if (typed === "" || typed === names.develop) {
    return names.develop ? { develop: names.develop } : { error: "develop branch not named." };
  }
  if (!developConfirmOption(typed, names.main))
    return {
      error: `"${typed}" is not a usable develop branch name (letters, digits and / . _ - only, not main).`,
    };
  const confirm = await input.pick(setupPrompt("develop", {}, input, n, typed));
  if (confirm === `develop:${typed}`) return { develop: typed };
  if (confirm === "main-only") return { develop: null };
  return confirm === "develop" && names.develop
    ? { develop: names.develop }
    : { error: "develop branch not confirmed." };
}

/** One non-develop answer's value from the picked option id. @param {SetupKind} kind
 * @param {string} id @returns {Partial<SetupAnswers>} */
function answerOf(kind, id) {
  if (kind === "branches") return { branches: id === "yes" };
  if (kind === "worktree") return { worktree: id === "yes" };
  if (kind === "default-stop")
    return { defaultStop: /** @type {SetupAnswers["defaultStop"]} */ (id) };
  return { goLive: /** @type {SetupAnswers["goLive"]} */ (id) };
}

/**
 * The installer's setup interview: each unsettled kind in SETUP_ORDER, one picklist at a time,
 * then the block from proposeWays. `pick` returns the picked option id (null: none); `text`
 * reads one typed line. An `error` result means nothing may be recorded — the caller refuses.
 * @param {InterviewInput} given
 * @returns {Promise<{ ways: import("../../lib/ways-of-working.js").WaysOfWorking, asked: SetupKind[] } | { error: string }>} */
export async function setupInterview(given) {
  // main is `main` / `master` when the repo has it, never the develop default (setupMain).
  const input = { ...given, branch: setupMain(given.branches, given.branch) ?? given.branch };
  const { branch, branches, deployWorkflows } = input;
  /** @type {SetupAnswers} */
  const answers = {};
  /** @type {SetupKind[]} */
  const asked = [];
  const names = { main: branch, develop: developDefault(branches, branch) };
  for (let kind = nextSetupKind(answers); kind; kind = nextSetupKind(answers)) {
    asked.push(kind);
    if (kind === "develop") {
      const d = await askDevelop(input, names);
      if ("error" in d) return d;
      answers.develop = d.develop;
      continue;
    }
    const n = { main: branch, develop: answers.develop ?? DEFAULT_DEVELOP };
    const id = await input.pick(setupPrompt(kind, answers, input, n));
    if (!id) return { error: `${SETUP_LABELS[kind]}: no option picked.` };
    Object.assign(answers, answerOf(kind, id));
  }
  const ways = proposeWays({
    way: wayOf(answers) ?? "",
    branch,
    deployWorkflows,
    branches,
    goLive: answers.goLive,
    develop: answers.develop ?? undefined,
    defaultStop: answers.defaultStop,
    worktree: answers.worktree,
  });
  return ways
    ? { ways, asked }
    : {
        error: `way of working not usable: branch "${branch}" — letters, digits and / . _ - only, develop not main.`,
      };
}

/** The install's setup step: a project that records its block is asked nothing and keeps it
 * (ways null: prepare-project keeps the recorded block, defaultStop included); else the interview.
 * @param {import("../../lib/ways-of-working.js").WaysOfWorking | null} recorded
 * @param {InterviewInput} input
 * @returns {Promise<{ ways: import("../../lib/ways-of-working.js").WaysOfWorking | null, asked: SetupKind[] } | { error: string }>} */
export const installSetup = (recorded, input) =>
  recorded ? Promise.resolve({ ways: null, asked: [] }) : setupInterview(input);
